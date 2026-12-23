package com.ning.xiangyou

import android.annotation.SuppressLint
import android.app.Activity
import android.webkit.CookieManager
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
        close()
        loginCbId = cbId
        val wv = WebView(activity)
        wv.settings.javaScriptEnabled = true
        wv.settings.domStorageEnabled = true
        wv.settings.allowFileAccess = false
        wv.settings.allowContentAccess = false
        CookieManager.getInstance().setAcceptCookie(true)
        wv.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String) {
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
                        // 新登录成功才解除退出意图；清除落盘失败按登录失败处理，保持门控
                        if (!store.clearSync(CryptoStore.KEY_JW_LOGOUT_PENDING)) {
                            val cbFail = loginCbId
                            close()
                            if (cbFail != null) reply(
                                cbFail,
                                JSONObject().put("ok", false)
                                    .put("error", "登录状态保存失败，请重试")
                            )
                            return
                        }
                        if (remember) {
                            store.put("jiaowu_user", user)
                            if (pass.isNotBlank()) store.put("jiaowu_pass", pass)
                            store.put("jiaowu_cookies", json.toString())
                        }
                        val cb = loginCbId
                        close()
                        if (!remember) clearJwCookies()
                        if (cb != null) reply(cb, JSONObject().put("ok", true))
                    }
                }
            }
        }
        loginWebView = wv
        container.addView(
            wv, FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        wv.loadUrl(ChaoxingClient.BASE + "/admin/login")
    }
}

fun close() {
    loginWebView?.let {
        (it.parent as? FrameLayout)?.removeView(it)
        it.destroy()
    }
    loginWebView = null
    loginCbId = null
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
