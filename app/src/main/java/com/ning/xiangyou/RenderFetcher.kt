package com.ning.xiangyou

import android.annotation.SuppressLint
import android.app.Activity
import android.webkit.CookieManager
import android.webkit.WebView
import android.webkit.WebResourceRequest
import android.webkit.WebViewClient
import android.widget.FrameLayout
import org.json.JSONObject

/** 隐藏 WebView 渲染取数（P0-5 从 MainActivity 拆出，桥协议不变）。 */
class RenderFetcher(
    private val activity: Activity,
    private val container: FrameLayout,
    private val chaoxing: ChaoxingClient,
    private val reply: (String, JSONObject) -> Unit
) {
/**
 * 渲染取数兜底：数据页表格是 JS 异步加载的，服务端 HTML 只有空壳。
 * 用隐藏 WebView 带上原生会话 Cookie 打开页面，等 JS 渲染完再取 DOM。
 */
@SuppressLint("SetJavaScriptEnabled")
fun fetch(cbId: String, path: String) {
    // 0.21.12：渲染路径精确白名单（课表/考试/成绩/校历/学业进程），不再放行任意 /admin/ 与 /fe-
    if (!renderPathAllowed(path)) {
        reply(cbId, JSONObject().put("ok", false).put("error", "路径不合法"))
        return
    }
    activity.runOnUiThread {
        val cm = CookieManager.getInstance()
        cm.setAcceptCookie(true)
        chaoxing.snapshotCookies().forEach { (k, v) ->
            cm.setCookie(ChaoxingClient.BASE, "$k=$v; Path=/")
        }
        val wv = WebView(activity)
        wv.settings.javaScriptEnabled = true
        wv.settings.domStorageEnabled = true
        wv.settings.allowFileAccess = false
        wv.settings.allowContentAccess = false
        wv.visibility = android.view.View.INVISIBLE
        container.addView(
            wv, FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        var done = false
        // 0.21.9：绝对超时兜底，渲染器不回调/Activity 退出时也销毁 WebView 并回 JS，
        // 不再挂着隐藏 WebView 且 callNative 永不 settle。
        var timeout: Runnable? = null
        fun finish(html: String?, error: String?) {
            if (done) return
            done = true
            timeout?.let { wv.removeCallbacks(it) }
            (wv.parent as? FrameLayout)?.removeView(wv)
            wv.destroy()
            if (html != null) {
                reply(
                    cbId, JSONObject().put("ok", true)
                        .put("html", html)
                        .put("loginPage", html.contains("id=\"loginform\""))
                )
            } else {
                reply(
                    cbId, JSONObject().put("ok", false)
                        .put("error", error ?: "渲染取数失败")
                )
            }
        }
        var polls = 0
        var lastLen = -1
        var stable = 0
        fun poll() {
            if (done) return
            wv.evaluateJavascript(
                "(function(){var t=document.querySelectorAll('table');" +
                    "var rows=0;t.forEach(function(x){rows+=x.rows.length});" +
                    "return rows+'|'+document.documentElement.outerHTML.length})()"
            ) { value ->
                val parts = (value ?: "").trim('"').split("|")
                val len = parts.getOrNull(1)?.toIntOrNull() ?: 0
                polls++
                // 等页面长度稳定（AJAX 填完）再取 DOM，最多约 12 秒
                if (len == lastLen && len > 0) stable++ else stable = 0
                lastLen = len
                if ((polls >= 4 && stable >= 2) || polls >= 15) {
                    wv.evaluateJavascript(
                        "document.documentElement.outerHTML"
                    ) { htmlJson ->
                        val html = try {
                            JSONObject("{\"h\":$htmlJson}").optString("h")
                        } catch (e: Exception) {
                            ""
                        }
                        if (html.length > HttpLimits.JW_HTML_MAX_BYTES)
                            finish(null, "教务页面过大，已取消读取，请稍后重试")
                        else if (html.isBlank()) finish(null, "渲染取数返回空页面")
                        else finish(html, null)
                    }
                } else {
                    wv.postDelayed({ poll() }, 800)
                }
            }
        }
        wv.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView, request: WebResourceRequest
            ): Boolean {
                val u = request.url; val h = u.host?.lowercase() ?: return true
                // 0.21.12：只许教务本域，不再放行整个 *.chaoxing.com
                return !(u.scheme == "https" && h == "hnydzyjsxy.jw.chaoxing.com")
            }
            override fun onPageFinished(view: WebView, url: String) {
                poll()
            }
        }
        wv.loadUrl(ChaoxingClient.BASE + path)
        wv.postDelayed({ if (!done) poll() }, 12_000)
        timeout = Runnable { finish(null, "渲染取数超时，请重试") }
        wv.postDelayed(timeout, 20_000)
    }
}


    companion object {
        private val RENDER_PATHS = setOf(
            "/admin//xsd/pkgl/xskb/queryKbForXsd",
            "/admin/xsd/kcapcx",
            "/admin//xsd/xsdcjcx/qbcjcx",
            "/admin//xsd/jcsj/xlgl/queryXlForXsd",
            "/fe-hnydzyjsxy/#/studentEnd/academicProgress"
        )
        fun renderPathAllowed(path: String): Boolean {
            if (path.contains("..") || path.contains("\\")) return false
            if (path in RENDER_PATHS) return true
            // 查询串任意，但路径本体必须在白名单内（学业进程的 # 路由已含在精确项里）
            return path.substringBefore('?') in RENDER_PATHS && !path.contains("#")
        }
    }
}
