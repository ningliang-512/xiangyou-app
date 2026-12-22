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

    fun restore(savedToken: String?, savedHost: String?) {
        token = savedToken
        if (!savedHost.isNullOrBlank()) bizHost = savedHost
    }

    fun tokenValue(): String? = token
    fun hostValue(): String = bizHost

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
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.requestMethod = method
        conn.connectTimeout = 12000
        conn.readTimeout = 12000
        conn.setRequestProperty("Content-Type", "application/json")
        conn.setRequestProperty("X-Sid", "2021011300001")
        conn.setRequestProperty("X-Sign", md5("1FF75E512" + signPayload))
        conn.setRequestProperty("X-B3-TraceId", randHex())
        conn.setRequestProperty("X-B3-SpanId", randHex())
        conn.setRequestProperty("X-Product-Ver", "3.11.3#?release")
        conn.setRequestProperty("X-Mobile-Info", "android#?OPPO#?Android")
        conn.setRequestProperty("X-Ghost", ghost())
        token?.let {
            conn.setRequestProperty("x-token", it)
            conn.setRequestProperty("Cookie", "tokenInfo=$it")
        }
        if (jsonBody != null) {
            conn.doOutput = true
            conn.outputStream.use { it.write(jsonBody.toByteArray(Charsets.UTF_8)) }
        }
        val code = conn.responseCode
        val stream = if (code in 200..299) conn.inputStream else conn.errorStream
        val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
        val cookies = conn.headerFields.entries
            .filter { it.key?.equals("Set-Cookie", ignoreCase = true) == true }
            .flatMap { it.value }
        conn.disconnect()
        return Resp(code, body, cookies)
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
        val url = json.optJSONObject("Data")?.optString("url").orEmpty()
        if (url.startsWith("https://")) bizHost = url.trimEnd('/')
    }

    /** 只读探查：用户信息 + 优惠券金额，返回脱敏结构供余额字段定位。 */
    fun probe(): JSONObject {
        val out = JSONObject()
        // 先取 schoolId，coupon 等接口需要它作参数
        var schoolId: String? = null
        try {
            val r = request("GET", bizHost + "/user/binding/getSchoolInfo", "", null)
            val list = JSONObject(r.body).optJSONObject("Data")?.optJSONArray("schoolList")
            if (list != null && list.length() > 0) schoolId = list.optString(0)
        } catch (e: Exception) { }
        val paths = mutableListOf(
            "userInfo" to "/user/basic/getUserInfo",
            "schoolInfo" to "/user/binding/getSchoolInfo"
        )
        var investorId: String? = null
        if (schoolId != null) {
            try {
                val r = request("GET", bizHost + "/operation/getInvestorInfoByShoolidV2?schoolId=$schoolId",
                    "schoolId=$schoolId", null)
                val arr = org.json.JSONArray(
                    JSONObject(r.body).opt("Data")?.toString() ?: "[]")
                investorId = arr.optJSONObject(0)?.optJSONObject("investorInfo")
                    ?.optString("investorId")
            } catch (e: Exception) { }
            paths += "walletPost" to "POST:/paymentV1/getUserWallet:{}"
            paths += "walletPostSchool" to
                "POST:/paymentV1/getUserWallet:{\"schoolId\":$schoolId}"
            if (!investorId.isNullOrBlank()) {
                paths += "walletPostInvestor" to
                    "POST:/paymentV1/getUserWallet:{\"investorId\":\"$investorId\"}"
            }
        }
        for ((name, path) in paths) {
            try {
                val resp = if (path.startsWith("POST:")) {
                    val rest = path.removePrefix("POST:")
                    val body = rest.substringAfter(":")
                    request("POST", bizHost + rest.substringBefore(":"), body, body)
                } else {
                    val q = path.substringAfter("?", "")
                    request("GET", bizHost + path, q, null)
                }
                val json = try { JSONObject(resp.body) } catch (e: Exception) { null }
                out.put(name, JSONObject()
                    .put("http", resp.code)
                    .put("code", json?.optInt("Code", -999) ?: -999)
                    .put("message", json?.optString("Message")?.take(60) ?: "")
                    .put("data", json?.opt("Data")?.toString()?.take(1500) ?: resp.body.take(300)))
            } catch (e: Exception) {
                out.put(name, JSONObject().put("error", e.message?.take(80) ?: "网络错误"))
            }
        }
        return out
    }

    fun logout() { token = null }
}
