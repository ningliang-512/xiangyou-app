package com.ning.xiangyou

import java.net.HttpURLConnection
import java.net.URL

/**
 * 仪表盘公告：启动时拉取仓库根 announcement.json 并原样交给 JS 解析展示。
 * 地址写死在原生层（白名单即构造）：JS 不能传入任意 URL，不绕过现有
 * 网络策略（network_security_config 仅两个业务域名放行明文，其余 HTTPS）。
 * 请求不带账号、设备标识或任何用户数据；失败由 JS 静默忽略，不弹框。
 */
object AnnouncementClient {
    /** 主源 + 公开 CDN 镜像备用源，顺序尝试；全部写死原生层，JS 传不了 URL。 */
    val SOURCES = listOf(
        "https://raw.githubusercontent.com/ningliang-512/xiangyou-app/main/announcement.json",
        "https://cdn.jsdelivr.net/gh/ningliang-512/xiangyou-app@main/announcement.json",
        "https://cdn.statically.io/gh/ningliang-512/xiangyou-app/main/announcement.json"
    )
    const val URL_TEXT =
        "https://raw.githubusercontent.com/ningliang-512/xiangyou-app/main/announcement.json"
    private val ALLOWED_HOSTS = setOf(
        "raw.githubusercontent.com", "cdn.jsdelivr.net", "cdn.statically.io"
    )
    private const val MAX_BYTES = 64 * 1024

    fun isAllowed(urlText: String): Boolean = try {
        val u = URL(urlText)
        u.protocol == "https" && u.host in ALLOWED_HOSTS && urlText in SOURCES
    } catch (_: Exception) { false }

    /** 返回公告 JSON 原文；主源失败切备用源，全失败抛最后一个异常，调用方静默处理。 */
    fun fetch(): String {
        var last: Exception? = null
        for (src in SOURCES) {
            try { return fetchOne(src) } catch (e: Exception) { last = e }
        }
        throw last ?: SourceException("announcement fetch failed")
    }

    private fun fetchOne(urlText: String): String {
        val url = URL(urlText)
        require(isAllowed(urlText)) { "announcement url not allowed" }
        val conn = url.openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "GET"
            conn.connectTimeout = 3500
            conn.readTimeout = 3500
            conn.instanceFollowRedirects = false
            conn.setRequestProperty("Accept", "application/json")
            conn.setRequestProperty("User-Agent", "XiangyouAssistant")
            val code = conn.responseCode
            if (code != 200) throw SourceException("announcement http $code")
            val bytes = conn.inputStream.use { input ->
                val buf = ByteArray(MAX_BYTES + 1)
                var n = 0
                while (n < buf.size) {
                    val r = input.read(buf, n, buf.size - n)
                    if (r < 0) break
                    n += r
                }
                buf.copyOf(n)
            }
            if (bytes.size > MAX_BYTES) throw SourceException("announcement too large")
            return String(bytes, Charsets.UTF_8)
        } finally {
            conn.disconnect()
        }
    }
}
