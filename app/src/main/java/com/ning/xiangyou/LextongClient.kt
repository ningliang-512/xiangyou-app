package com.ning.xiangyou

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest
import kotlin.random.Random

/**
 * 乐校通个人余额（只读）。登录：手机号+密码+图片验证码（用户手填，不自动识别/重试）。
 * 只存 token，不存密码。不实现开阀/充值/消费。
 * 协议依据公开项目 dorm-hotwater 的协议说明（家族 A 签名），真机验证中。
 */
class LextongClient {
    private var token: String? = null
    private var bizHost: String = "https://v3-app.lxt6.cn"
    private var studentId: String? = null

    fun restore(savedToken: String?, savedHost: String?, savedStudentId: String? = null) {
        token = savedToken
        studentId = savedStudentId
        // 历史保存的业务域名同样复核，避免旧数据把 token 带到任意主机
        bizHost = allowedBizHost(savedHost) ?: DEFAULT_BIZ_HOST
    }

    fun tokenValue(): String? = token
    fun hostValue(): String = bizHost
    fun studentIdValue(): String? = studentId

    private fun md5(s: String): String =
        MessageDigest.getInstance("MD5").digest(s.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }

    private fun ghost(): String {
        val h = System.currentTimeMillis().toString(16).padStart(12, '0').uppercase()
        var sum = 0
        var xor = 0
        for (i in h.indices step 2) {
            val b = h.substring(i, i + 2).toInt(16)
            sum = (sum + b) % 256
            xor = xor xor b
        }
        return "%02X".format(sum) + h + "%02X".format(xor)
    }

    private fun randHex(): String =
        (1..16).map { "0123456789abcdef"[Random.nextInt(16)] }.joinToString("")

    private data class Resp(val code: Int, val body: String, val setCookies: List<String>)

    private fun request(method: String, url: String, signPayload: String, jsonBody: String?): Resp {
        var curMethod = method
        var curUrl = url
        var curBody = jsonBody
        var hops = 0
        val allCookies = mutableListOf<String>()
        while (true) {
            // 每跳发出带 token 的请求前复核目标，只允许乐校通官方域名；禁用自动重定向防令牌随跳转流出
            require(allowedBizHost(curUrl, requireOrigin = false) != null) { "乐校通请求域名不在白名单" }
            val conn = URL(curUrl).openConnection() as HttpURLConnection
            conn.instanceFollowRedirects = false
            conn.requestMethod = curMethod
            conn.connectTimeout = 12000
            conn.readTimeout = 12000
            conn.setRequestProperty("Content-Type", "application/json")
            conn.setRequestProperty("X-Sid", "2021011300001")
            conn.setRequestProperty("X-Sign", md5("1FF75E512" + signPayload))
            conn.setRequestProperty("X-B3-TraceId", randHex())
            conn.setRequestProperty("X-B3-SpanId", randHex())
            conn.setRequestProperty("X-Product-Ver", "3.8.0#?1.13.0")
            conn.setRequestProperty("X-Mobile-Info", "android#?OPPO Find X9 Pro#?Android 16")
            conn.setRequestProperty("X-clientType", "4")
            conn.setRequestProperty("X-Ghost", ghost())
            token?.let {
                conn.setRequestProperty("x-token", it)
                conn.setRequestProperty("Cookie", "tokenInfo=$it")
            }
            if (curBody != null) {
                conn.doOutput = true
                conn.outputStream.use { it.write(curBody.toByteArray(Charsets.UTF_8)) }
            }
            val code = conn.responseCode
            allCookies += conn.headerFields.entries
                .filter { it.key?.equals("Set-Cookie", ignoreCase = true) == true }
                .flatMap { it.value }
            if (code in 301..308) {
                val loc = conn.getHeaderField("Location")
                conn.disconnect()
                if (loc.isNullOrBlank()) throw SourceException("乐校通重定向无 Location")
                if (++hops > 5) throw SourceException("乐校通重定向过多")
                val next = try { URL(URL(curUrl), loc).toString() } catch (_: Exception) {
                    throw SourceException("乐校通重定向地址无效")
                }
                require(allowedBizHost(next, requireOrigin = false) != null) { "乐校通重定向域名不在白名单" }
                if (code == 303 || ((code == 301 || code == 302) && curMethod == "POST")) {
                    curMethod = "GET"; curBody = null
                }
                curUrl = next; continue
            }
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            conn.disconnect()
            return Resp(code, body, allCookies)
        }
    }

    private fun parse(resp: Resp, stage: String): JSONObject {
        val json = try { JSONObject(resp.body) } catch (e: Exception) {
            throw SourceException("乐校通$stage 响应无法解析（HTTP ${resp.code}）")
        }
        val code = json.optInt("Code", -999)
        if (code != 0) {
            val msg = json.optString("Message").take(80)
            throw SourceException("乐校通$stage 失败（Code=$code）：$msg")
        }
        return json
    }

    /** 取图片验证码，返回 data URI。 */
    fun captcha(mobile: String): String {
        val q = "account=${URLEncoder.encode(mobile, "UTF-8")}&topservice=true"
        val resp = request("GET", "https://topservice.lxt6.cn/user/authentication/getCode?$q", q, null)
        val json = parse(resp, "验证码")
        val data = json.optString("Data")
        if (!data.startsWith("data:image")) throw SourceException("乐校通验证码格式异常")
        return data
    }

    /** 登录一次（不重试）。成功保存 token 与业务域名。 */
    fun login(mobile: String, password: String, code: String) {
        // 键顺序与签名串严格一致
        val body = "{\"studentMobile\":${JSONObject.quote(mobile)}," +
            "\"loginPassword\":${JSONObject.quote(password)}," +
            "\"code\":${JSONObject.quote(code)},\"topservice\":true}"
        val resp = request("POST", "https://topservice.lxt6.cn/user/login/userLoginV2", body, body)
        val json = parse(resp, "登录")
        val cookie = resp.setCookies.firstOrNull { it.startsWith("tokenInfo=") }
            ?: throw SourceException("乐校通登录未返回会话票据")
        token = cookie.substringAfter("tokenInfo=").substringBefore(";").trim()
        // 小程序把登录响应 Data.studentId 存为 studentId，钱包接口用它（非 token 前缀）
        studentId = json.optJSONObject("Data")?.optString("studentId")?.takeIf { it.isNotBlank() }
        val url = json.optJSONObject("Data")?.optString("url").orEmpty()
        // 登录响应只能在官方域名内切换业务域名，任意主机一律忽略并回退默认域名
        bizHost = allowedBizHost(url) ?: DEFAULT_BIZ_HOST
    }

    /**
     * 只读查个人余额。先取 schoolId/investorId，再查钱包：
     * payment/student/getWalletInfoByInvestorid（GET），失败回退 paymentV1/getUserWallet（POST）。
     * 返回 {moneyCents, statusFlag, raw}，money 单位为分。
     */
    fun balance(): JSONObject {
        val schoolResp = request("GET", bizHost + "/user/binding/getSchoolInfo", "", null)
        val schoolJson = parse(schoolResp, "学校信息")
        val schoolId = schoolJson.optJSONObject("Data")?.optJSONArray("schoolList")
            ?.optString(0) ?: throw SourceException("乐校通未绑定学校")
        val invQ = "schoolId=$schoolId"
        val invResp = request("GET",
            bizHost + "/operation/getInvestorInfoByShoolidV2?$invQ", invQ, null)
        val invJson = parse(invResp, "运营商信息")
        val investorId = org.json.JSONArray(invJson.opt("Data")?.toString() ?: "[]")
            .optJSONObject(0)?.optJSONObject("investorInfo")?.optString("investorId")
            ?: throw SourceException("乐校通未找到运营商")
        // 主接口：小程序 o() 未传方法，GET 实测系统异常，改 POST 两种类型组合
        val mainBodies = listOf(
            "{\"schoolId\":$schoolId,\"investorId\":${JSONObject.quote(investorId)},\"walletType\":1}",
            "{\"schoolId\":${JSONObject.quote(schoolId)},\"investorId\":${JSONObject.quote(investorId)},\"walletType\":1}"
        )
        var mainDiag = ""
        for (body in mainBodies) {
            val resp = request("POST",
                bizHost + "/payment/student/getWalletInfoByInvestorid", body, body)
            val json = try { JSONObject(resp.body) } catch (e: Exception) { null }
            if (json != null && json.optInt("Code", -999) == 0 &&
                json.opt("Data") != null && json.opt("Data") != JSONObject.NULL) {
                return walletResult(json.opt("Data"))
            }
            mainDiag += "POST:" + (json?.optInt("Code", -999) ?: -999) + "/" +
                (if (json?.opt("Data") == JSONObject.NULL) "null" else "有值") + " "
        }
        // 回退接口：0.12.2 的混合类型组合（studentId/investorId 字符串、schoolId 数字）
        // 真机已确认不命中。0.12.3 一次刷新内把其余类型组合测完（只读），
        // 命中即返回，全不命中把每组合的 Code/Data 类型汇总报错，避免多轮截图往返。
        val studentId = studentId ?: token?.substringBefore("#")?.substringBefore("?").orEmpty()
        fun numOrNull(s: String): String? = if (s.isNotEmpty() && s.all { it.isDigit() }) s else null
        val variants = mutableListOf<Pair<String, String>>()
        // label 中 s/i/c = studentId/investorId/schoolId，S=字符串 N=数字
        numOrNull(investorId)?.let { invN ->
            numOrNull(schoolId)?.let { schN ->
                variants += "SNN" to "{\"studentId\":${JSONObject.quote(studentId)}," +
                    "\"investorId\":$invN,\"schoolId\":$schN,\"walletType\":1}"
            }
            variants += "SNS" to "{\"studentId\":${JSONObject.quote(studentId)}," +
                "\"investorId\":$invN,\"schoolId\":${JSONObject.quote(schoolId)},\"walletType\":1}"
        }
        variants += "SSS" to "{\"studentId\":${JSONObject.quote(studentId)}," +
            "\"investorId\":${JSONObject.quote(investorId)}," +
            "\"schoolId\":${JSONObject.quote(schoolId)},\"walletType\":1}"
        numOrNull(studentId)?.let { stuN ->
            numOrNull(investorId)?.let { invN ->
                numOrNull(schoolId)?.let { schN ->
                    variants += "NNN" to "{\"studentId\":$stuN,\"investorId\":$invN," +
                        "\"schoolId\":$schN,\"walletType\":1}"
                }
            }
        }
        val diag = mutableListOf<String>()
        for ((label, body) in variants) {
            val r = request("POST", bizHost + "/paymentV1/getUserWallet", body, body)
            val j = try { JSONObject(r.body) } catch (e: Exception) { null }
            val data = j?.opt("Data")
            diag += "$label:Code=${j?.optInt("Code", -999)}/Data=" +
                when {
                    data == null || data == JSONObject.NULL -> "null"
                    data is JSONObject -> "obj{${data.keys().asSequence().joinToString(",")}}"
                    data is org.json.JSONArray -> "arr[${data.length()}]"
                    else -> data.javaClass.simpleName
                }
            if (j != null && j.optInt("Code", -999) == 0 &&
                data != null && data != JSONObject.NULL) {
                return walletResult(data).put("via", label)
            }
        }
        // 附带探查 getUserInfo 的字段名（只报键名不报值），确认 studentId 的真实来源字段
        val uiResp = request("GET", bizHost + "/user/basic/getUserInfo", "", null)
        val uiJson = try { JSONObject(uiResp.body) } catch (e: Exception) { null }
        val uiData = uiJson?.optJSONObject("Data")
        diag += "userInfo:Code=${uiJson?.optInt("Code", -999)}/字段=" +
            (uiData?.keys()?.asSequence()?.joinToString(",") ?: "无")
        throw SourceException("乐校通余额未命中（主接口" + mainDiag + "；" + diag.joinToString("；") + "）")
    }

    private fun walletResult(data: Any?): JSONObject {
        val obj = when (data) {
            is JSONObject -> data
            is org.json.JSONArray -> data.optJSONObject(0)
            else -> null
        } ?: throw SourceException(
            "乐校通余额数据格式异常（" + (data?.javaClass?.simpleName ?: "null") +
            "）：" + data?.toString()?.take(200))
        // 字段可能嵌套一层
        val inner = listOf("walletInfo", "wallet", "data", "info")
            .firstNotNullOfOrNull { obj.optJSONObject(it) } ?: obj
        val money = when {
            inner.has("money") -> inner.optLong("money")
            inner.has("balance") -> inner.optLong("balance")
            inner.has("amount") -> inner.optLong("amount")
            inner.has("walletMoney") -> inner.optLong("walletMoney")
            else -> throw SourceException(
                "乐校通余额字段未找到：" + inner.keys().asSequence().joinToString(","))
        }
        return JSONObject()
            .put("moneyCents", money)
            .put("statusFlag", inner.optInt("statusFlag", -1))
    }

    fun logout() { token = null; studentId = null }

    companion object {
        private const val DEFAULT_BIZ_HOST = "https://v3-app.lxt6.cn"

        /**
         * 只接受 https://lxt6.cn 或其子域的来源，拒绝用户信息、非 443 端口和带路径的业务域名。
         * request() 传入完整接口 URL 时只校验来源，返回值仍规范化为来源。
         */
        internal fun allowedBizHost(raw: String?, requireOrigin: Boolean = true): String? {
            if (raw.isNullOrBlank()) return null
            val u = try { URL(raw.trim()) } catch (_: Exception) { return null }
            val host = u.host.lowercase()
            if (u.protocol != "https" || u.userInfo != null || (u.port != -1 && u.port != 443)) return null
            if (host != "lxt6.cn" && !host.endsWith(".lxt6.cn")) return null
            if (requireOrigin && u.path.isNotEmpty() && u.path != "/") return null
            if (requireOrigin && u.query != null) return null
            return "https://$host"
        }
    }
}
