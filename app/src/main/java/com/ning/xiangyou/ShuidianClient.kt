package com.ning.xiangyou

import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/**
 * 智慧水电客户端。接口来自对原「湘邮」App 的静态逆向 + 官方登录页 JS 核对：
 *  - 登录 POST /wx/api/loginController/login {userName, userPwd}
 *    成功 ret="1", msg="success", data.id 即 openid
 *  - 余额 POST /wx/app/api/user/searchBindHouseList（绑定房间列表）
 *    字段 house_no / house_addr / meter_balance / wallet_balance / pay_type
 * 独立账号体系，与学号无关。
 */
class ShuidianClient {

    /** 会话 Cookie（JSESSIONID 等），登录后保持；可加密持久化以便免登录刷新。 */
    val cookies = linkedMapOf<String, String>()

    var openId: String? = null
        private set
    var userName: String? = null
        private set

    // 0.21.9：cookies 与 ChaoxingClient 同纪律，所有访问 synchronized(cookies)，
    // 否则原系统跳转(UI 线程遍历)与后台刷新(IO 线程写入)并发会 ConcurrentModificationException 闪退。
    fun restore(openId: String?, userName: String?, cookieJson: String?) {
        this.openId = openId
        this.userName = userName
        synchronized(cookies) {
            cookies.clear()
            if (!cookieJson.isNullOrBlank()) {
                try {
                    val obj = JSONObject(cookieJson)
                    obj.keys().forEach { k -> cookies[k] = obj.optString(k) }
                } catch (_: Exception) {
                }
            }
        }
    }

    fun cookieJson(): String = synchronized(cookies) {
        val obj = JSONObject()
        cookies.forEach { (k, v) -> obj.put(k, v) }
        obj.toString()
    }

    fun snapshotCookies(): Map<String, String> = synchronized(cookies) { LinkedHashMap(cookies) }

    fun login(user: String, pass: String): JSONObject {
        // 先打开登录页拿 JSESSIONID，和官方页面流程一致。
        request("GET", "$BASE/wx/wechat/login.jsp", null)
        val body = request(
            "POST", "$BASE/wx/api/loginController/login",
            mapOf("userName" to user, "userPwd" to pass)
        )
        val json = parseJson(body, "登录")
        val ret = json.optString("ret")
        val msg = json.optString("msg")
        if (ret != "1" || !msg.equals("success", ignoreCase = true)) {
            throw SourceException("水电登录失败：${msg.ifBlank { "ret=$ret" }}（账号或密码不对，或密码不符合大小写+数字+符号规则）")
        }
        val id = json.optJSONObject("data")?.optString("id").orEmpty()
        if (id.isBlank()) throw SourceException("水电登录成功但没拿到 openid，响应结构可能变了")
        openId = id
        userName = user
        return JSONObject().put("openId", id).put("userName", user)
    }

    /** 返回房间数组（已规整字段名），无绑定房间时抛 NoRooms。 */
    fun fetchRooms(): JSONArray {
        val oid = openId ?: throw SourceException("尚未登录智慧水电")
        // 按官方页面流程走：登录后先进 index.jsp 绑定会话，再进余额页，最后调接口
        runCatching { request("GET", "$BASE/wx/wechat/index.jsp?openid=$oid&operatorId=weixin", null) }
        runCatching { request("GET", "$BASE/wx/wechat/houseMeterSurplus.jsp?openid=$oid&metersort=3", null) }
        // 官方余额页 houseMeterSurplus.jsp 实测：searchBindHouseListForMoney，只传 wxId
        val attempts = listOf(
            "ForMoney/wxId" to ("$BASE/wx/app/api/user/searchBindHouseListForMoney" to mapOf("wxId" to oid)),
            "List/wxId" to ("$BASE/wx/app/api/user/searchBindHouseList" to mapOf("wxId" to oid)),
            "ForMoney/openid" to ("$BASE/wx/app/api/user/searchBindHouseListForMoney" to mapOf("openid" to oid))
        )
        var json: JSONObject? = null
        val diag = StringBuilder()
        for ((label, req) in attempts) {
            val body = request("POST", req.first, req.second)
            val parsed = runCatching { JSONObject(body) }.getOrNull()
            val ret = parsed?.optString("ret").orEmpty()
            diag.append("$label ret=$ret msg=${parsed?.optString("msg").orEmpty()}; ")
            if (parsed != null && (ret == "1" || ret.isBlank())) { json = parsed; break }
        }
        if (json == null) {
            throw SourceException("查余额失败（诊断：$diag）。若账号还没在官方智慧水电绑定宿舍房间，会查不到；绑过的话把这行发我")
        }
        val data = json.opt("data")
        val arr: JSONArray = when (data) {
            is JSONArray -> data
            is JSONObject -> data.optJSONArray("list")
                ?: data.optJSONArray("records")
                ?: JSONArray().put(data)
            else -> JSONArray()
        }
        if (arr.length() == 0) {
            throw SourceException("账号未绑定微信房间：先在官方智慧水电页面绑定宿舍房间，再回来刷新")
        }
        val rooms = JSONArray()
        for (i in 0 until arr.length()) {
            val r = arr.optJSONObject(i) ?: continue
            // 表计余额在 meter 数组里（电表/水表各一条），汇总展示并保留明细
            val meters = JSONArray()
            var meterTotal = 0.0
            var hasMeter = false
            val seenMeters = mutableSetOf<String>()
            val meterArr = r.optJSONArray("meter")
            if (meterArr != null) {
                for (j in 0 until meterArr.length()) {
                    val m = meterArr.optJSONObject(j) ?: continue
                    // v2 口径：同 meter_no+类型重复上报只保留一条，避免汇总翻倍
                    val meterKey = m.optString("meter_no") + "|" + m.optString("meter_type")
                    if (m.optString("meter_no").isNotBlank() && !seenMeters.add(meterKey)) continue
                    val bal = m.optString("meter_balance")
                    bal.toDoubleOrNull()?.let { meterTotal += it; hasMeter = true }
                    meters.put(
                        JSONObject()
                            .put("meterNo", m.optString("meter_no"))
                            .put("meterType", m.optString("meter_type"))
                            .put("meterBalance", bal)
                            .put("payType", m.optString("pay_type"))
                    )
                }
            }
            rooms.put(
                JSONObject()
                    .put("houseNo", r.optString("house_no"))
                    .put("houseAddr", r.optString("house_addr"))
                    .put("meterBalance", if (hasMeter) String.format(java.util.Locale.US, "%.2f", meterTotal) else r.optString("meter_balance"))
                    .put("walletBalance", r.optString("wallet_balance"))
                    .put("payType", r.optString("pay_type"))
                    .put("payCustomerFlag", r.optString("pay_customer_flag"))
                    .put("meters", meters)
            )
        }
        if (rooms.length() == 0) throw SourceException("余额接口返回了无法解析的房间数据")
        return rooms
    }

    private fun parseJson(body: String, what: String): JSONObject {
        return try {
            JSONObject(body)
        } catch (e: Exception) {
            throw SourceException("智慧水电${what}响应不是 JSON（前 80 字：${body.take(80)}）")
        }
    }

    private fun request(method: String, url: String, form: Map<String, String>?): String {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 15_000
            conn.readTimeout = 15_000
            conn.instanceFollowRedirects = false
            conn.setRequestProperty("User-Agent", UA)
            conn.setRequestProperty("Referer", "$BASE/wx/wechat/login.jsp")
            conn.setRequestProperty("X-Requested-With", "XMLHttpRequest")
            val cookieHeader = synchronized(cookies) {
                cookies.entries.joinToString("; ") { "${it.key}=${it.value}" }
            }
            if (cookieHeader.isNotEmpty()) conn.setRequestProperty("Cookie", cookieHeader)
            if (form != null) {
                val payload = form.entries.joinToString("&") { (k, v) ->
                    "${URLEncoder.encode(k, "UTF-8")}=${URLEncoder.encode(v, "UTF-8")}"
                }
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8")
                conn.outputStream.use { it.write(payload.toByteArray(Charsets.UTF_8)) }
            }
            val code = conn.responseCode
            synchronized(cookies) {
                conn.headerFields["Set-Cookie"]?.forEach { raw ->
                    val pair = raw.substringBefore(';')
                    val eq = pair.indexOf('=')
                    if (eq > 0) cookies[pair.substring(0, eq).trim()] = pair.substring(eq + 1).trim()
                }
            }
            val stream = if (code in 200..399) conn.inputStream else conn.errorStream
            val text = stream?.let {
                BufferedReader(InputStreamReader(it, Charsets.UTF_8)).use { r -> r.readText() }
            } ?: ""
            if (code !in 200..399) {
                throw SourceException("智慧水电请求失败 HTTP $code")
            }
            return text
        } catch (e: SourceException) {
            throw e
        } catch (e: Exception) {
            throw SourceException("智慧水电网络错误：${e.message ?: e.javaClass.simpleName}")
        } finally {
            conn.disconnect()
        }
    }

    companion object {
        const val BASE = "http://hnydsd.189jxt.com:8089"
        private const val UA =
            "Mozilla/5.0 (Linux; Android 16; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36"
    }
}

class SourceException(message: String) : Exception(message)
