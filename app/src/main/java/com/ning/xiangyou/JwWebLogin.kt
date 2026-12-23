package com.ning.xiangyou

import android.annotation.SuppressLint
import android.app.Activity
import android.net.http.SslError
import android.webkit.SslErrorHandler
import android.webkit.CookieManager
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import org.json.JSONObject

/** 教务网页登录兜底（P0-5 从 MainActivity 拆出，桥协议不变）。 */
class JwWebLogin(
    private val activity: Activity,
    private val container: FrameLayout,
    private val chaoxing: ChaoxingClient,
    private val store: CryptoStore,
    private val reply: (String, JSONObject) -> Unit
) {
    private var loginWebView: WebView? = null
    private var loginCbId: String? = null
    private var gateHeld = false  // 本实例是否持有教务认证互斥门控
    val isOpen: Boolean get() = loginWebView != null
    fun cancelCbId(): String? = loginCbId

/**
 * 网页登录兜底：滑块验证码只能在真实页面里过。
 * 在 App 内打开教务登录页，用户自己输密码过滑块；跳进 /admin 后
 * 把 Cookie 交给原生客户端，后续取数走原生请求。密码不经原生层。
 */
@SuppressLint("SetJavaScriptEnabled")
fun open(cbId: String, user: String, pass: String, remember: Boolean) {
    activity.runOnUiThread {
        close()  // 若上一个网页登录未结束，先取消并释放其门控
        // 认证互斥：原生登录/退出进行中不打开网页登录，覆盖到成功/失败/取消为止
        if (!store.tryBeginJwAuth()) {
            reply(cbId, JSONObject().put("ok", false).put("error", "教务登录或退出进行中，请稍后再试"))
            return@runOnUiThread
        }
        gateHeld = true
        loginCbId = cbId
        try {
        val wv = WebView(activity)
        loginWebView = wv  // 创建后立即登记，初始化抛错时 close() 能销毁它
        wv.settings.javaScriptEnabled = true
        wv.settings.domStorageEnabled = true
        wv.settings.allowFileAccess = false
        wv.settings.allowContentAccess = false
        CookieManager.getInstance().setAcceptCookie(true)
        wv.webViewClient = object : WebViewClient() {
            // 主页面加载失败：关闭页面、释放门控、回调失败；子资源失败不误判整页
            override fun onReceivedError(
                view: WebView, request: WebResourceRequest, error: WebResourceError
            ) {
                if (request.isForMainFrame) {
                    failCurrent(view, "网页登录加载失败：${error.description}")
                }
            }

            // SSL 错误：绝不绕过证书校验，一律取消该请求；教务域主页面失败则收尾释放门控，
            // 其他域子资源证书错误只取消该资源，不误判整页登录失败
            override fun onReceivedSslError(
                view: WebView, handler: SslErrorHandler, error: SslError
            ) {
                handler.cancel()
                if (error.url.startsWith(ChaoxingClient.BASE)) {
                    failCurrent(view, "网页登录证书校验失败，已取消")
                }
            }

            override fun onReceivedHttpError(
                view: WebView, request: WebResourceRequest,
                errorResponse: WebResourceResponse
            ) {
                if (request.isForMainFrame && errorResponse.statusCode >= 400) {
                    failCurrent(view, "网页登录服务器异常 HTTP ${errorResponse.statusCode}")
                }
            }

            override fun onPageFinished(view: WebView, url: String) {
                if (view !== loginWebView) return  // 已关闭页面的迟到回调不影响后续登录
                if (url.contains("/admin/login")) {
                    // 预填学号，密码让用户自己输
                    view.evaluateJavascript(
                        "var u=document.getElementById('username');" +
                            "if(u&&!u.value)u.value=${JSONObject.quote(user)};", null
                    )
                } else if (url.contains("/admin")) {
                    val cookieStr = CookieManager.getInstance()
                        .getCookie(ChaoxingClient.BASE) ?: ""
                    val map = cookieStr.split(";").mapNotNull {
                        val p = it.trim().split("=", limit = 2)
                        if (p.size == 2) p[0] to p[1] else null
                    }.toMap()
                    if (map.isNotEmpty()) {
                        val json = JSONObject()
                        map.forEach { (k, v) -> json.put(k, v) }
                        chaoxing.restore(user, json.toString())
                        // 与原生登录同顺序：先同步持久化新凭证/清除旧残留，退出标记最后清除。
                        // remember 但密码为空时同步清除旧密码，不让上次残留继续存在。
                        val persisted = if (remember) {
                            store.persistJwLogin(
                                user, pass.ifBlank { null }, json.toString()
                            )
                        } else {
                            store.persistJwLogin(user, null, null)
                        }
                        if (!persisted) {
                            chaoxing.restore(null, null)
                            val cbFail = loginCbId
                            close()
                            if (cbFail != null) reply(
                                cbFail,
                                JSONObject().put("ok", false)
                                    .put("error", "登录状态保存失败，请重试")
                            )
                            return
                        }
                        val cb = loginCbId
                        close()
                        if (!remember) clearJwCookies()
                        if (cb != null) reply(cb, JSONObject().put("ok", true))
                    }
                }
            }
        }
        container.addView(
            wv, FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        wv.loadUrl(ChaoxingClient.BASE + "/admin/login")
        } catch (e: Exception) {
            // 打开过程抛错同样收尾：释放门控并回调失败，不卡住后续登录/退出
            val cbFail = loginCbId
            close()
            if (cbFail != null) reply(
                cbFail,
                JSONObject().put("ok", false)
                    .put("error", "网页登录打开失败：${e.message ?: e.javaClass.simpleName}")
            )
        }
    }
}

/** 当前登录页面失败收尾：校验实例防迟到回调，关闭释放门控后回调失败。 */
private fun failCurrent(view: WebView, message: String) {
    if (view !== loginWebView) return
    val cb = loginCbId
    close()
    if (cb != null) reply(cb, JSONObject().put("ok", false).put("error", message))
}

fun close() {
    loginWebView?.let {
        (it.parent as? FrameLayout)?.removeView(it)
        it.destroy()
    }
    loginWebView = null
    loginCbId = null
    // 只释放自己持有的门控，不误放原生登录/退出正在持有的
    if (gateHeld) {
        gateHeld = false
        store.endJwAuth()
    }
}


    /** 与 Bridge.clearJwCookies 同口径：仅清教务域，best-effort，禁止 removeAllCookies。 */
    private fun clearJwCookies() {
        val cm = CookieManager.getInstance()
        val existing = cm.getCookie(ChaoxingClient.BASE) ?: return
        existing.split(";").forEach { part ->
            val name = part.trim().substringBefore("=")
            if (name.isNotBlank())
                cm.setCookie(ChaoxingClient.BASE, "$name=; Max-Age=0; Path=/")
        }
        cm.flush()
    }
}
