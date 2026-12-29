package com.ning.xiangyou

import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.KeyFactory
import java.security.spec.X509EncodedKeySpec
import java.util.Base64
import javax.crypto.Cipher

/**
 * 超星新教务系统客户端（hnydzyjsxy.jw.chaoxing.com，2026-12-22 学校启用）。
 * 登录流程来自登录页 JS 核对：
 *  - GET /admin/login 拿会话 Cookie + RSA 公钥（页面内嵌，每次现取防轮换）
 *  - POST /admin/login {username=学号, password=RSA(PKCS1)密文Base64, rememberMe}
 *  - 滑块验证码只在登录失败后（jcaptchaError=1）才弹；出现即停，不自动重试
 * 数据页（iframe 内层地址，2026-12-22 浏览器核查）：
 *  - 课表 /admin//xsd/pkgl/xskb/queryKbForXsd
 *  - 考试 /admin/xsd/kcapcx
 *  - 成绩 /admin//xsd/xsdcjcx/qbcjcx
 *  - 校历 /admin//xsd/jcsj/xlgl/queryXlForXsd
 * 页面为服务端渲染 HTML，原生层只取回原文，解析在 JS 侧做（DOMParser）。
 */
class ChaoxingClient {

    val cookies = linkedMapOf<String, String>()
    var userName: String? = null
        private set

    fun restore(userName: String?, cookieJson: String?): Boolean { synchronized(cookies) {
        this.userName = userName
        cookies.clear()
        if (!cookieJson.isNullOrBlank()) {
            try {
                val obj = JSONObject(cookieJson)
                obj.keys().forEach { k -> cookies[k] = obj.optString(k) }
            } catch (_: Exception) {
                return false
            }
        }
        return userName == null || cookies.isNotEmpty()
    } }

    fun cookieJson(): String = synchronized(cookies) {
        val obj = JSONObject()
        cookies.forEach { (k, v) -> obj.put(k, v) }
        obj.toString()
    }

    fun snapshotCookies(): Map<String, String> = synchronized(cookies) { LinkedHashMap(cookies) }

    /** 登录。成功返回；失败抛 SourceException（验证码/密码错误分开报）。 */
    fun login(user: String, pass: String) {
        val loginPage = request("GET", "$BASE/admin/login", null).body
        val pubKey = Regex("""publicKey\s*=\s*"([A-Za-z0-9+/=]+)"""")
            .find(loginPage)?.groupValues?.get(1)
            ?: throw SourceException("教务登录页结构变了：没找到 RSA 公钥")
        val cipherText = rsaEncrypt(pubKey, pass)
        val resp = request(
            "POST", "$BASE/admin/login",
            mapOf(
                "username" to user,
                "password" to cipherText,
                "vcode" to "",
                "jcaptchaCode" to "",
                "rememberMe" to "1"
            )
        )
        val loc = resp.location ?: ""
        when {
            // 注意：登录页 JS 里本身就含 jcaptchaError 字样，只能认跳转参数
            loc.contains("jcaptchaError=1") ->
                throw SourceException("教务登录需要滑块验证码：点下面「网页登录」在 App 内过滑块（不要反复点登录，错满10次冻结15分钟）")
            loc.contains("/admin/login") || isLoginPage(resp.body) -> {
                val alert = Regex("""layer\.alert\("([^"]{2,60})"""")
                    .find(resp.body)?.groupValues?.get(1)
                throw SourceException(
                    "教务登录失败" + (alert?.let { "：$it" }
                        ?: "：学号或密码不对（密码是你在新系统改过的那个）") +
                        "（HTTP ${resp.code}${if (loc.isNotBlank()) " → " + loc.substringBefore('?') else ""}）"
                )
            }
            resp.code in 300..399 || resp.body.contains("超星综合教学管理系统") -> {
                userName = user
            }
            else -> throw SourceException("教务登录响应异常 HTTP ${resp.code}，稍后再试")
        }
    }

    /**
     * 取数据页 HTML。path 必须是本站相对路径（防 SSRF 式误用）。
     * 返回 JSONObject{html, loginPage}；loginPage=true 表示会话失效（JS 侧决定是否重登）。
     */
    fun fetch(path: String, form: Map<String, String>?): JSONObject {
        require(jwPathAllowed(path)) { "教务取数路径不合法" }
        val resp = request(if (form == null) "GET" else "POST", BASE + path, form)
        val loginPage = isLoginPage(resp.body) ||
            (resp.location?.contains("/admin/login") == true)
        return JSONObject()
            .put("html", if (loginPage) "" else resp.body)
            .put("loginPage", loginPage)
            .put("code", resp.code)
    }

    private fun isLoginPage(html: String): Boolean =
        html.contains("id=\"loginform\"") || html.contains("action=\"/admin/login\"")

    private fun rsaEncrypt(pubKeyB64: String, plain: String): String {
        val keySpec = X509EncodedKeySpec(Base64.getDecoder().decode(pubKeyB64))
        val pub = KeyFactory.getInstance("RSA").generatePublic(keySpec)
        val cipher = Cipher.getInstance("RSA/ECB/PKCS1Padding")
        cipher.init(Cipher.ENCRYPT_MODE, pub)
        return Base64.getEncoder().encodeToString(cipher.doFinal(plain.toByteArray(Charsets.UTF_8)))
    }

    private data class Resp(val code: Int, val body: String, val location: String?)

    private fun request(method: String, url: String, form: Map<String, String>?): Resp {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 15_000
            conn.readTimeout = 20_000
            conn.instanceFollowRedirects = false
            conn.setRequestProperty("User-Agent", UA)
            conn.setRequestProperty("Referer", "$BASE/admin/login")
            val cookieHeader = synchronized(cookies) { cookies.entries.joinToString("; ") { "${it.key}=${it.value}" } }
            if (cookieHeader.isNotEmpty()) conn.setRequestProperty("Cookie", cookieHeader)
            if (form != null) {
                val payload = form.entries.joinToString("&") { (k, v) ->
                    "${URLEncoder.encode(k, "UTF-8")}=${URLEncoder.encode(v, "UTF-8")}"
                }
                conn.doOutput = true
                conn.setRequestProperty(
                    "Content-Type", "application/x-www-form-urlencoded; charset=UTF-8"
                )
                conn.outputStream.use { it.write(payload.toByteArray(Charsets.UTF_8)) }
            }
            val code = conn.responseCode
            synchronized(cookies) { conn.headerFields["Set-Cookie"]?.forEach { raw ->
                val pair = raw.substringBefore(';')
                val eq = pair.indexOf('=')
                if (eq > 0) cookies[pair.substring(0, eq).trim()] = pair.substring(eq + 1).trim()
            } }
            val stream = if (code in 200..399) conn.inputStream else conn.errorStream
            val text = stream?.let {
                BufferedReader(InputStreamReader(it, Charsets.UTF_8)).use { r -> r.readText() }
            } ?: ""
            return Resp(code, text, conn.getHeaderField("Location"))
        } catch (e: SourceException) {
            throw e
        } catch (e: Exception) {
            throw SourceException("教务系统网络错误：${e.message ?: e.javaClass.simpleName}")
        } finally {
            conn.disconnect()
        }
    }

    companion object {
        const val BASE = "https://hnydzyjsxy.jw.chaoxing.com"
        /** jwFetch 端点白名单（0.21.6 审计 P1-2）：只许课表/考试/成绩三页，查询串任意，禁 ../ 越界。 */
        private val JW_PATHS = setOf(
            "/admin//xsd/pkgl/xskb/queryKbForXsd",
            "/admin/xsd/kcapcx",
            "/admin//xsd/xsdcjcx/qbcjcx"
        )
        fun jwPathAllowed(path: String): Boolean =
            path.substringBefore('?') in JW_PATHS && !path.contains("..") &&
                !path.contains("\\") && !path.contains("#")
        private const val UA =
            "Mozilla/5.0 (Linux; Android 16; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36"
    }
}
