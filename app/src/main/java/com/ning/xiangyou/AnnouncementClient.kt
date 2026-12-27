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
    const val URL_TEXT =
        "https://raw.githubusercontent.com/ningliang-512/xiangyou-app/main/announcement.json"
    private const val ALLOWED_HOST = "raw.githubusercontent.com"
    private const val MAX_BYTES = 64 * 1024

    /** 返回公告 JSON 原文；非 200 / 超限 / 网络错误抛异常，调用方静默处理。 */
    fun fetch(): String {
        val url = URL(URL_TEXT)
        require(url.protocol == "https" && url.host == ALLOWED_HOST) { "announcement url not allowed" }
        val conn = url.openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "GET"
            conn.connectTimeout = 8000
            conn.readTimeout = 8000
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
