package com.ning.xiangyou

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.Color
import android.net.http.SslError
import android.view.Gravity
import android.webkit.CookieManager
import android.webkit.SslErrorHandler
import android.webkit.WebResourceRequest
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

/**
 * 一键跳转原系统：独立全屏 WebView 浮层，与现有查询/登录完全隔离。
 * - 地址与导航域名写死原生白名单，JS 只能传目标枚举（jw/sd/ywtb），传不了 URL；
 * - 不挂任何 JS 桥（无 Native 接口），原系统页面拿不到 App 能力；
 * - 登录态只读复用：打开前把原生客户端内存 Cookie 快照注入 CookieManager，
 *   关闭时清掉该域 Cookie、绝不回写原生客户端/加密存储——
 *   在原系统里退出/换号/改密都不影响 App 内会话与账号隔离；
 * - 一网通办不注入 token（避免把凭证塞进页面），打开登录页由用户自行登录，
 *   关闭时清 localStorage 里的 token 残留，不污染操行分隐藏取数。
 */
class OriginBrowser(
    private val activity: Activity,
    private val container: FrameLayout,
    private val chaoxing: ChaoxingClient,
    private val shuidian: ShuidianClient
) {
    private var root: LinearLayout? = null
    private var webView: WebView? = null
    private var current: Target? = null
    val isOpen: Boolean get() = webView != null

    enum class Target(val title: String, val url: String, val hosts: Set<String>) {
        JW("新教务系统", ChaoxingClient.BASE + "/admin",
            setOf("hnydzyjsxy.jw.chaoxing.com")),
        SD("智慧水电", ShuidianClient.BASE + "/",
            setOf("hnydsd.189jxt.com")),
        YWTB("一网通办",
            "http://ywtb.hnxyjf.com/#/login?redirectUrl=" +
                "%2Fuis_student_h5%2Fplatform%2Fpage%2Fmobile%2Fehall%3FhideFooter%3Dfalse",
            setOf("ywtb.hnxyjf.com", "xg.eduzhyx.cn"))
    }

    companion object {
        fun targetOf(name: String): Target? = when (name) {
            "jw" -> Target.JW; "sd" -> Target.SD; "ywtb" -> Target.YWTB; else -> null
        }
        /** 导航白名单：全部精确域名（0.21.12 教务不再放行整个 *.chaoxing.com）。 */
        fun hostAllowed(t: Target, host: String?): Boolean {
            val h = host?.lowercase() ?: return false
            return h in t.hosts
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun open(t: Target) {
        activity.runOnUiThread {
            close()
            current = t
            val dark = (activity.resources.configuration.uiMode and
                android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
                android.content.res.Configuration.UI_MODE_NIGHT_YES
            val bg = if (dark) Color.BLACK else Color.WHITE
            val fg = if (dark) Color.WHITE else Color.BLACK

            val bar = LinearLayout(activity).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setBackgroundColor(bg)
                setPadding(24, 16, 24, 16)
            }
            val closeBtn = Button(activity).apply {
                text = "‹ 返回"
                setTextColor(fg); setBackgroundColor(bg)
                setOnClickListener { close() }
            }
            val title = TextView(activity).apply {
                text = t.title + "（原系统）"
                setTextColor(fg); textSize = 16f
                layoutParams = LinearLayout.LayoutParams(0,
                    LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            }
            bar.addView(closeBtn); bar.addView(title)

            val wv = WebView(activity)
            webView = wv
            wv.settings.javaScriptEnabled = true
            wv.settings.domStorageEnabled = true
            wv.settings.allowFileAccess = false
            wv.settings.allowContentAccess = false
            // 不 addJavascriptInterface：原系统页面与 App 桥完全隔离
            CookieManager.getInstance().setAcceptCookie(true)
            injectSessionCookies(t)
            wv.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView, request: WebResourceRequest
                ): Boolean {
                    val u = request.url
                    // 防降级（0.21.6 审计 P1-3）：教务/学工只 https；
                    // 水电/一网通办上游明文 http 仅限其精确域
                    val schemeOk = when (u.host?.lowercase()) {
                        "hnydsd.189jxt.com", "ywtb.hnxyjf.com" ->
                            u.scheme == "http" || u.scheme == "https"
                        else -> u.scheme == "https"
                    }
                    return !(schemeOk && hostAllowed(t, u.host))
                }
                override fun onReceivedSslError(
                    view: WebView, handler: SslErrorHandler, error: SslError
                ) { handler.cancel() }  // 绝不绕过证书校验
            }
            val layout = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                setBackgroundColor(bg)
                addView(bar)
                addView(wv, LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
            }
            root = layout
            container.addView(layout, FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT))
            wv.loadUrl(t.url)
        }
    }

    /** 只读注入内存会话快照；无会话则原系统自己走登录页。 */
    private fun injectSessionCookies(t: Target) {
        val cm = CookieManager.getInstance()
        when (t) {
            Target.JW -> chaoxing.snapshotCookies().forEach { (k, v) ->
                cm.setCookie(ChaoxingClient.BASE, "$k=$v; Path=/; Secure")
            }
            Target.SD -> shuidian.snapshotCookies().forEach { (k, v) ->
                cm.setCookie(ShuidianClient.BASE, "$k=$v; Path=/")
            }
            Target.YWTB -> Unit  // 不注入 token，用户在原系统自行登录
        }
        cm.flush()
    }

    /** 返回键：先在原系统内后退，无历史则关闭浮层。true=已消费。 */
    fun handleBack(): Boolean {
        val wv = webView ?: return false
        if (wv.canGoBack()) { wv.goBack(); return true }
        close(); return true
    }

    fun close() {
        val t = current
        webView?.let { wv ->
            if (t == Target.YWTB) {
                // 清一网通办 token 残留（0.21.14：WebStorage 按源同步删，
                // 异步 evaluateJavascript 在 destroy 前不保证跑完）
                try {
                    val storage = WebStorage.getInstance()
                    storage.deleteOrigin("http://ywtb.hnxyjf.com")
                    storage.deleteOrigin("https://ywtb.hnxyjf.com")
                    storage.deleteOrigin("https://xg.eduzhyx.cn")
                } catch (_: Exception) {}
            }
            wv.stopLoading()
            wv.removeAllViews()
            wv.destroy()
        }
        root?.let { container.removeView(it) }
        webView = null; root = null
        // 关闭清该域 Cookie 还原打开前状态；绝不回写原生会话/存储
        if (t != null) clearDomainCookies(t)
        current = null
    }

    private fun clearDomainCookies(t: Target) {
        val cm = CookieManager.getInstance()
        val bases = when (t) {
            Target.JW -> listOf(ChaoxingClient.BASE)
            Target.SD -> listOf(ShuidianClient.BASE)
            Target.YWTB -> listOf("http://ywtb.hnxyjf.com", "https://xg.eduzhyx.cn")
        }
        bases.forEach { base ->
            val existing = cm.getCookie(base) ?: return@forEach
            existing.split(";").forEach { part ->
                val name = part.trim().substringBefore("=")
                if (name.isNotBlank()) cm.setCookie(base, "$name=; Max-Age=0; Path=/")
            }
        }
        cm.flush()
    }
}
