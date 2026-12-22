package com.ning.xiangyou

import android.annotation.SuppressLint
import android.app.Activity
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * 混合壳：界面是 assets/index.html（JS），原生层只做三件事——
 * 网络请求、Keystore 加密存凭证、（后续）操行分的隐藏 WebView SSO。
 * 账号密码只在手机本机流转，不出设备。
 */
class MainActivity : Activity() {

    private lateinit var webView: WebView
    private lateinit var store: CryptoStore
    private val shuidian = ShuidianClient()
    private val io = Executors.newSingleThreadExecutor()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = CryptoStore(this)
        shuidian.restore(
            store.get(KEY_SD_OPENID),
            store.get(KEY_SD_USER),
            store.get(KEY_SD_COOKIES)
        )

        webView = WebView(this)
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.webViewClient = WebViewClient()
        webView.addJavascriptInterface(Bridge(), "Native")
        setContentView(webView)
        webView.loadUrl("file:///android_asset/index.html")
    }

    override fun onDestroy() {
        io.shutdownNow()
        super.onDestroy()
    }

    private fun reply(cbId: String, json: JSONObject) {
        runOnUiThread {
            webView.evaluateJavascript(
                "window.__nativeCb(${JSONObject.quote(cbId)}, $json)", null
            )
        }
    }

    private fun runAsync(cbId: String, block: () -> JSONObject) {
        io.execute {
            val out = try {
                block().put("ok", true)
            } catch (e: Exception) {
                JSONObject().put("ok", false)
                    .put("error", e.message ?: e.javaClass.simpleName)
            }
            reply(cbId, out)
        }
    }

    inner class Bridge {

        /** 当前登录状态（不含任何密码）。 */
        @JavascriptInterface
        fun getState(cbId: String) {
            reply(
                cbId, JSONObject()
                    .put("ok", true)
                    .put("shuidianLoggedIn", store.get(KEY_SD_OPENID) != null)
                    .put("shuidianUser", store.get(KEY_SD_USER) ?: "")
                    .put("version", "0.1.0")
            )
        }

        @JavascriptInterface
        fun shuidianLogin(cbId: String, user: String, pass: String, remember: Boolean) {
            runAsync(cbId) {
                shuidian.login(user.trim(), pass)
                if (remember) {
                    store.put(KEY_SD_USER, user.trim())
                    store.put(KEY_SD_PASS, pass)
                    store.put(KEY_SD_OPENID, shuidian.openId)
                    store.put(KEY_SD_COOKIES, shuidian.cookieJson())
                } else {
                    store.clear(KEY_SD_PASS)
                    store.clear(KEY_SD_OPENID)
                    store.clear(KEY_SD_COOKIES)
                }
                JSONObject().put("rooms", shuidian.fetchRooms())
            }
        }

        /** 用已保存会话刷新余额；会话失效时用保存的账号密码自动重登一次。 */
        @JavascriptInterface
        fun shuidianBalance(cbId: String) {
            runAsync(cbId) {
                try {
                    JSONObject().put("rooms", shuidian.fetchRooms())
                } catch (e: Exception) {
                    val user = store.get(KEY_SD_USER)
                    val pass = store.get(KEY_SD_PASS)
                    if (user.isNullOrBlank() || pass.isNullOrBlank()) throw e
                    shuidian.login(user, pass)
                    store.put(KEY_SD_OPENID, shuidian.openId)
                    store.put(KEY_SD_COOKIES, shuidian.cookieJson())
                    JSONObject().put("rooms", shuidian.fetchRooms())
                }
            }
        }

        @JavascriptInterface
        fun shuidianLogout(cbId: String) {
            store.clear(KEY_SD_USER)
            store.clear(KEY_SD_PASS)
            store.clear(KEY_SD_OPENID)
            store.clear(KEY_SD_COOKIES)
            shuidian.restore(null, null, null)
            reply(cbId, JSONObject().put("ok", true))
        }
    }

    companion object {
        private const val KEY_SD_USER = "shuidian_user"
        private const val KEY_SD_PASS = "shuidian_pass"
        private const val KEY_SD_OPENID = "shuidian_openid"
        private const val KEY_SD_COOKIES = "shuidian_cookies"
    }
}
