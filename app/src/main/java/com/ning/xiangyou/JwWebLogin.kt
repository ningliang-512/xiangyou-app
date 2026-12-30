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
        if (CryptoStore.persistenceUnconfirmed || store.hasPending()) {
            reply(cbId, JSONObject().put("ok", false).put("error", "旧凭证清理未确认，请先退出后重试"))
            return@runOnUiThread
        }
        close()  // 若上一个网页登录未结束，先取消并释放其门控
        // 认证互斥：原生登录/退出进行中不打开网页登录，覆盖到成功/失败/取消为止
        if (!store.tryBeginJwAuth()) {
            reply(cbId, JSONObject().put("ok", false).put("error", "教务登录或退出进行中，请稍后再试"))
            return@runOnUiThread
        }
        gateHeld = true
        loginCbId = cbId
        clearJwCookies()  // 打开前清残留 cookie，防直跳旧会话
        try {
        val wv = WebView(activity)
        loginWebView = wv  // 创建后立即登记，初始化抛错时 close() 能销毁它
        wv.settings.javaScriptEnabled = true
        wv.settings.domStorageEnabled = true
        wv.settings.allowFileAccess = false
        wv.settings.allowContentAccess = false
        CookieManager.getInstance().setAcceptCookie(true)
        wv.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView, request: WebResourceRequest
            ): Boolean {
                val u = request.url; val h = u.host?.lowercase() ?: return true
                // 0.21.12：网页登录只许教务本域主页面导航，不再放行整个 *.chaoxing.com
                return !(u.scheme == "https" && h == "hnydzyjsxy.jw.chaoxing.com")
            }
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
                if (android.net.Uri.parse(url).host == "hnydzyjsxy.jw.chaoxing.com" && url.contains("/admin/login")) {
                    // 预填学号，密码让用户自己输
                    view.evaluateJavascript(
                        "var u=document.getElementById('username');" +
                            "if(u&&!u.value)u.value=${JSONObject.quote(user)};", null
                    )
                } else if (android.net.Uri.parse(url).host == "hnydzyjsxy.jw.chaoxing.com" && url.contains("/admin")) {
                    val cookieStr = CookieManager.getInstance()
                        .getCookie(ChaoxingClient.BASE) ?: ""
                    val map = cookieStr.split(";").mapNotNull {
                        val p = it.trim().split("=", limit = 2)
                        if (p.size == 2) p[0] to p[1] else null
                    }.toMap()
                    if (map.isNotEmpty()) {
                        val json = JSONObject()
                        map.forEach { (k, v) -> json.put(k, v) }
                        // 身份未核验降级 + 事务接受：guard 内 bump+owner=null+FIFO 落盘
                        val cb = loginCbId
                        val cookieJson = json.toString()
                        val done = java.util.concurrent.atomic.AtomicBoolean(false)
                        fun replyOnce(json: JSONObject) {
                            if (done.compareAndSet(false, true) && cb != null) {
                                try { reply(cb, json) } catch (_: Exception) {}
                            }
                        }
                        try {
                        gateHeld = false  // 门控转交 FIFO 任务，落盘后释放
                        close()
                        clearJwCookies()
                        store.jwAcceptTx { tx ->
                          try {
                            // 先条件落盘、后发布内存会话；被取代/失败不碰共享客户端，
                            // 不靠无条件 restore 补救（A5 阶段3 §三）
                            // remember（0.21.14 审查 P1）：勾选记住时持久化 Cookie +
                            // jw_remember，冷启动可恢复会话；身份仍为 web-unverified
                            // （网页里实际登录的账号未经核验，不得冒充预填学号设可信
                            // owner），密码不落盘（网页输入不经原生层）。
                            // 不记住：只保留内存会话，Cookie/密码/记住标志一律清。
                            when (store.persistJwLogin(
                                tx, "web-unverified", null,
                                if (remember) cookieJson else null, remember
                            )) {
                                TxCommitResult.COMMITTED -> {
                                    // 未核验会话不设可信 owner：普通写回/自动重登/KbSync 均无授权
                                    val published = CryptoStore.jwSession.runIfCurrent(tx.gen) {
                                        chaoxing.restore(user, cookieJson)
                                    }
                                    if (published) replyOnce(JSONObject().put("ok", true)
                                        .put("unverified", true).put("remembered", remember))
                                    else replyOnce(JSONObject().put("ok", false).put("error", "登录已被新事务取代"))
                                }
                                TxCommitResult.SUPERSEDED ->
                                    replyOnce(JSONObject().put("ok", false).put("error", "登录已被新事务取代"))
                                TxCommitResult.FAILED ->
                                    replyOnce(JSONObject().put("ok", false).put("error", "登录状态保存失败，请重试"))
                            }
                          } catch (e: Exception) {
                            CryptoStore.jwSession.markPersistenceUnconfirmed()
                            replyOnce(JSONObject().put("ok", false).put("error", "网页登录处理失败，请重试"))
                          } finally {
                            store.endJwAuth()
                          }
                        }
                        } catch (e: Exception) {
                            CryptoStore.jwSession.markPersistenceUnconfirmed()
                            store.endJwAuth()
                            replyOnce(JSONObject().put("ok", false).put("error", "网页登录启动失败，请重试"))
                        }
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
        it.stopLoading()
        (it.parent as? FrameLayout)?.removeView(it)
        it.removeAllViews()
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
