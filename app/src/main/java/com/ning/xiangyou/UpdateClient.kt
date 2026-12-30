package com.ning.xiangyou

import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * 应用内更新：拉取仓库根 version-v2.json（主源+CDN 备用源，同公告通道）。
 * 0.20.0 换正式签名：旧版读 version.json 冻结在 0.19.1，避免旧用户应用内更新下载后因签名不同装不上；
 * 新版改读 version-v2.json，旧用户靠公告引导卸载重装；
 * 比对 versionCode；下载 APK 到 cacheDir 并校验 SHA-256 后交系统安装器。
 * 地址写死原生层，JS 不能传 URL；APK 下载域名白名单复核，请求不带标识。
 */
object UpdateClient {
    val SOURCES = listOf(
        "https://raw.githubusercontent.com/ningliang-512/xiangyou-app/main/version-v2.json",
        "https://cdn.jsdelivr.net/gh/ningliang-512/xiangyou-app@main/version-v2.json",
        "https://cdn.statically.io/gh/ningliang-512/xiangyou-app/main/version-v2.json"
    )
    private val JSON_HOSTS = setOf("raw.githubusercontent.com", "cdn.jsdelivr.net", "cdn.statically.io")
    // GitHub Release 资产下载会 302 到 objects/release-assets 域名
    private val APK_HOSTS = setOf(
        "github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"
    )
    // 国内 GitHub 加速镜像（2026-12-28 实测可达：Range 请求 206）：主源下载失败时按序兜底。
    // 镜像只做传输，SHA-256 校验不变，镜像给错文件照样被拒。
    val MIRROR_PREFIXES = listOf("https://gh-proxy.com/", "https://ghfile.geekertao.top/")
    private val MIRROR_HOSTS = setOf("gh-proxy.com", "ghfile.geekertao.top")
    private const val MAX_JSON = 64 * 1024
    private const val MAX_APK = 100L * 1024 * 1024

    data class Info(
        val versionName: String, val versionCode: Int,
        val apkUrl: String, val sha256: String, val notes: String,
        val apkMirrors: List<String> = emptyList()
    ) {
        /** 下载候选顺序：主源 → version-v2.json 声明的镜像 → 内置镜像前缀拼主源。去重保序。 */
        fun downloadCandidates(): List<String> =
            (listOf(apkUrl) + apkMirrors + MIRROR_PREFIXES.map { it + apkUrl }).distinct()
    }

    fun isAllowedJson(urlText: String): Boolean = try {
        val u = URL(urlText)
        u.protocol == "https" && u.host in JSON_HOSTS && urlText in SOURCES
    } catch (_: Exception) { false }

    fun isAllowedApk(urlText: String): Boolean = try {
        val u = URL(urlText)
        u.protocol == "https" && (u.host in APK_HOSTS || u.host in MIRROR_HOSTS)
    } catch (_: Exception) { false }

    /** 相对/协议相对 Location 按当前 URL 解析；解析失败返回 null，调用方再做白名单复核。 */
    internal fun resolveRedirect(current: String, location: String): String? = try {
        URL(URL(current), location).toString()
    } catch (_: Exception) { null }

    fun parse(json: String): Info {
        val o = JSONObject(json)
        // apkMirrors 可选（旧版不认此字段、直接忽略）：只收白名单内的，非法条目丢弃不拖垮整份解析
        val mirrors = mutableListOf<String>()
        o.optJSONArray("apkMirrors")?.let { arr ->
            for (i in 0 until arr.length()) {
                val m = arr.optString(i)
                if (isAllowedApk(m) && m !in mirrors) mirrors.add(m)
            }
        }
        val info = Info(
            o.optString("versionName"), o.optInt("versionCode", -1),
            o.optString("apkUrl"), o.optString("sha256").lowercase(), o.optString("notes"),
            mirrors
        )
        require(info.versionCode > 0 && info.versionName.isNotBlank()) { "version.json 字段缺失" }
        require(isAllowedApk(info.apkUrl)) { "apkUrl 域名不在白名单" }
        require(info.sha256.matches(Regex("[0-9a-f]{64}"))) { "sha256 缺失或格式不对" }
        return info
    }

    /** 开发者模式更新源：0=三源比版本（默认），1/2/3=只用 SOURCES 对应单源。 */
    @Volatile var sourceMode: Int = 0

    /** 三源并行拉取取 versionCode 最大者：CDN 缓存旧版不再遮住主源新版；全失败才抛错。 */
    fun fetchInfo(): Info {
        val sources = if (sourceMode in 1..SOURCES.size) listOf(SOURCES[sourceMode - 1]) else SOURCES
        val results = java.util.Collections.synchronizedList(mutableListOf<Info>())
        val errors = java.util.Collections.synchronizedList(mutableListOf<Exception>())
        val threads = sources.map { src ->
            Thread {
                try { results.add(parse(fetchText(src))) }
                catch (e: Exception) { errors.add(e) }
            }.apply { isDaemon = true; start() }
        }
        threads.forEach { it.join(4500) }
        return results.maxByOrNull { it.versionCode }
            ?: throw (errors.firstOrNull() ?: SourceException("update check failed"))
    }

    private fun fetchText(urlText: String): String {
        require(isAllowedJson(urlText)) { "update url not allowed" }
        val conn = URL(urlText).openConnection() as HttpURLConnection
        try {
            conn.connectTimeout = 3500; conn.readTimeout = 3500
            conn.instanceFollowRedirects = false
            conn.setRequestProperty("Accept", "application/json")
            conn.setRequestProperty("User-Agent", "XiangyouAssistant")
            if (conn.responseCode != 200) throw SourceException("version http ${conn.responseCode}")
            if (conn.contentLengthLong > MAX_JSON) throw SourceException("version.json too large")
            // 流式限长：最多读 MAX_JSON+1 字节，超限立即断开，不全量进内存
            val out = java.io.ByteArrayOutputStream()
            conn.inputStream.use { input ->
                val buf = ByteArray(8192)
                while (true) {
                    val r = input.read(buf); if (r < 0) break
                    if (out.size() + r > MAX_JSON) throw SourceException("version.json too large")
                    out.write(buf, 0, r)
                }
            }
            return String(out.toByteArray(), Charsets.UTF_8)
        } finally { conn.disconnect() }
    }

    /**
     * 下载并校验；progress 回调 0..100。主源失败（连不上/HTTP 错/校验不过）依次换镜像重试，
     * 每个候选都过同一 SHA-256 校验，校验不过删文件换下一个，绝不交安装器。全失败才抛错。
     */
    /** 已下载且 SHA-256 校验通过的缓存包；授权安装权限后可直接复用，免重新下载。 */
    fun verifiedCache(info: Info, destDir: File): File? {
        val dest = File(destDir, "xiangyou-${info.versionCode}.apk")
        if (!dest.isFile || dest.length() == 0L || dest.length() > MAX_APK) return null
        val md = MessageDigest.getInstance("SHA-256")
        dest.inputStream().use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) { val r = input.read(buf); if (r < 0) break; md.update(buf, 0, r) }
        }
        val sha = md.digest().joinToString("") { "%02x".format(it) }
        if (sha != info.sha256) { dest.delete(); return null }
        return dest
    }

    fun download(info: Info, destDir: File, progress: (Int) -> Unit): File {
        require(isAllowedApk(info.apkUrl)) { "apkUrl 域名不在白名单" }
        destDir.mkdirs()
        verifiedCache(info, destDir)?.let { progress(100); return it }
        var last: Exception? = null
        for (candidate in info.downloadCandidates()) {
            try {
                progress(0)
                return tryDownload(info, candidate, destDir, progress)
            } catch (e: Exception) { last = e }
        }
        throw last ?: SourceException("apk download failed")
    }

    private fun tryDownload(info: Info, startUrl: String, destDir: File, progress: (Int) -> Unit): File {
        val dest = File(destDir, "xiangyou-${info.versionCode}.apk")
        val tmp = File(destDir, "xiangyou-${info.versionCode}.apk.part")
        var url = startUrl
        var hops = 0
        while (true) {
            val conn = URL(url).openConnection() as HttpURLConnection
            conn.connectTimeout = 8000; conn.readTimeout = 15000
            conn.instanceFollowRedirects = false
            conn.setRequestProperty("User-Agent", "XiangyouAssistant")
            val code = conn.responseCode
            if (code in 301..308) {
                val loc = conn.getHeaderField("Location") ?: throw SourceException("重定向无 Location")
                conn.disconnect()
                // 相对/协议相对 Location 先按当前 URL 解析，再逐跳复核白名单
                val next = resolveRedirect(url, loc)
                    ?: throw SourceException("重定向地址无效")
                require(isAllowedApk(next)) { "重定向域名不在白名单" }
                if (++hops > 5) throw SourceException("重定向过多")
                url = next; continue
            }
            if (code != 200) { conn.disconnect(); throw SourceException("apk http $code") }
            val total = conn.contentLengthLong
            if (total > MAX_APK) { conn.disconnect(); throw SourceException("apk 过大") }
            val md = MessageDigest.getInstance("SHA-256")
            var done = 0L; var lastPct = -1
            try {
                conn.inputStream.use { input ->
                    tmp.outputStream().use { out ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val r = input.read(buf); if (r < 0) break
                            done += r
                            if (done > MAX_APK) throw SourceException("apk 过大")
                            md.update(buf, 0, r); out.write(buf, 0, r)
                            if (total > 0) {
                                val pct = (done * 100 / total).toInt()
                                if (pct != lastPct) { lastPct = pct; progress(pct) }
                            }
                        }
                    }
                }
            } finally { conn.disconnect() }
            val sha = md.digest().joinToString("") { "%02x".format(it) }
            if (sha != info.sha256) { tmp.delete(); throw SourceException("APK 校验失败，已删除") }
            if (dest.exists()) dest.delete()
            if (!tmp.renameTo(dest)) { tmp.delete(); throw SourceException("保存 APK 失败") }
            progress(100)
            return dest
        }
    }
}
