package com.ning.xiangyou

import java.io.ByteArrayOutputStream
import java.io.InputStream

/**
 * 网络响应大小上限（0.21.10 审查剩余）：学校系统/乐校通响应异常膨胀
 * （错误页、重定向到大文件、被劫持）时不再整包读进内存。
 * 超限抛 SourceException，文案中文，界面经错误分类显示。
 */
internal object HttpLimits {
    /** 教务 HTML 页（课表/考试/成绩）：正常远小于 1MiB，留足余量。 */
    const val JW_HTML_MAX_BYTES = 4 * 1024 * 1024
    /** 水电 JSON/JSP 页。 */
    const val SD_MAX_BYTES = 1024 * 1024
    /** 乐校通 JSON（含验证码 data URI）。 */
    const val LXT_MAX_BYTES = 1024 * 1024

    fun readTextCapped(stream: InputStream?, maxBytes: Int, label: String): String {
        if (stream == null) return ""
        stream.use { input ->
            val out = ByteArrayOutputStream(minOf(maxBytes, 64 * 1024))
            val buf = ByteArray(16 * 1024)
            var total = 0
            while (true) {
                val r = input.read(buf)
                if (r < 0) break
                total += r
                if (total > maxBytes) {
                    throw SourceException("${label}响应过大，已取消读取，请稍后重试")
                }
                out.write(buf, 0, r)
            }
            return String(out.toByteArray(), Charsets.UTF_8)
        }
    }
}
