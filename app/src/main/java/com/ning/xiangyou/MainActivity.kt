package com.ning.xiangyou

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Bundle
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * 混合壳：界面是 assets/index.html（JS），原生层只做四件事——
 * 网络请求、Keystore 加密存凭证、通知、网络恢复回调。
 * （后续操行分还要加隐藏 WebView SSO。）
 * 账号密码只在手机本机流转，不出设备，不进日志。
 */
class MainActivity : Activity() {

    private lateinit var webView: WebView
    private var loginWebView: WebView? = null
    private var loginCbId: String? = null
    private lateinit var store: CryptoStore
    private val shuidian = ShuidianClient()
    private val chaoxing = ChaoxingClient()
    private val lextong = LextongClient()
    private val io = Executors.newSingleThreadExecutor()
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = CryptoStore(this)
        shuidian.restore(
            store.get(KEY_SD_OPENID),
            store.get(KEY_SD_USER),
            store.get(KEY_SD_COOKIES)
        )
        chaoxing.restore(store.get(KEY_JW_USER), store.get(KEY_JW_COOKIES))
        lextong.restore(store.get("lxt_token"), store.get("lxt_host"), store.get("lxt_student"))
        NotifyHelper.createChannel(this)

        webView = WebView(this)
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        // 主界面只加载本地页面：关文件/内容访问与跨源，导航锁死 android_asset，
        // Native 桥只暴露给本地可信页面（DeepSeek 审查 P0-2）
        webView.settings.allowFileAccessFromFileURLs = false
        @Suppress("DEPRECATION")
        webView.settings.allowUniversalAccessFromFileURLs = false
        webView.settings.allowContentAccess = false
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView, request: android.webkit.WebResourceRequest
            ): Boolean = !request.url.toString().startsWith("file:///android_asset/")
        }
        webView.addJavascriptInterface(Bridge(), "Native")
        setContentView(FrameLayout(this).apply { addView(webView) })
        webView.loadUrl("file:///android_asset/index.html")
        registerNetworkCallback()
    }

    /**
     * 网页登录兜底：滑块验证码只能在真实页面里过。
     * 在 App 内打开教务登录页，用户自己输密码过滑块；跳进 /admin 后
     * 把 Cookie 交给原生客户端，后续取数走原生请求。密码不经原生层。
     */
    @SuppressLint("SetJavaScriptEnabled")
    private fun openJwWebLogin(cbId: String, user: String, pass: String, remember: Boolean) {
        runOnUiThread {
            closeJwWebLogin()
            loginCbId = cbId
            val wv = WebView(this)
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
                            if (remember) {
                                store.put(KEY_JW_USER, user)
                                if (pass.isNotBlank()) store.put(KEY_JW_PASS, pass)
                                store.put(KEY_JW_COOKIES, json.toString())
                            }
                            val cb = loginCbId
                            closeJwWebLogin()
                            if (cb != null) reply(cb, JSONObject().put("ok", true))
                        }
                    }
                }
            }
            loginWebView = wv
            (webView.parent as FrameLayout).addView(
                wv, FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            )
            wv.loadUrl(ChaoxingClient.BASE + "/admin/login")
        }
    }

    private fun closeJwWebLogin() {
        loginWebView?.let {
            (it.parent as? FrameLayout)?.removeView(it)
            it.destroy()
        }
        loginWebView = null
        loginCbId = null
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (loginWebView != null) {
            val cb = loginCbId
            closeJwWebLogin()
            if (cb != null) reply(
                cb, JSONObject().put("ok", false).put("error", "已取消网页登录")
            )
        } else {
            @Suppress("DEPRECATION") super.onBackPressed()
        }
    }

    override fun onDestroy() {
        networkCallback?.let {
            (getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager)
                .unregisterNetworkCallback(it)
        }
        io.shutdownNow()
        super.onDestroy()
    }

    /** 网络恢复时通知 JS 自动同步（节流在 JS 侧做）。 */
    private fun registerNetworkCallback() {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                runOnUiThread {
                    if (::webView.isInitialized) {
                        webView.evaluateJavascript(
                            "window.__networkOnline && window.__networkOnline()", null
                        )
                    }
                }
            }
        }
        networkCallback = cb
        cm.registerDefaultNetworkCallback(cb)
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
            val version = try {
                packageManager.getPackageInfo(packageName, 0).versionName
            } catch (e: Exception) {
                "?"
            }
            reply(
                cbId, JSONObject()
                    .put("ok", true)
                    .put("shuidianLoggedIn", store.get(KEY_SD_OPENID) != null)
                    .put("shuidianUser", store.get(KEY_SD_USER) ?: "")
                    .put("jwLoggedIn", store.get(KEY_JW_USER) != null)
                    .put("jwUser", store.get(KEY_JW_USER) ?: "")
                    .put("ywtbUser", store.get(KEY_YWTB_USER) ?: "")
                    .put(
                        "notifyGranted",
                        Build.VERSION.SDK_INT < 33 ||
                            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
                            PackageManager.PERMISSION_GRANTED
                    )
                    .put("version", version ?: "?")
            )
        }

        @JavascriptInterface
        fun requestNotifyPermission() {
            if (Build.VERSION.SDK_INT >= 33 &&
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
                PackageManager.PERMISSION_GRANTED
            ) {
                runOnUiThread {
                    requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1001)
                }
            }
        }

        /** 发一条系统通知。id 由 JS 侧按事件类型固定，天然防重复堆叠。 */
        @JavascriptInterface
        fun notify(id: Int, title: String, body: String) {
            if (Build.VERSION.SDK_INT >= 33 &&
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
                PackageManager.PERMISSION_GRANTED
            ) return
            NotifyHelper.notify(this@MainActivity, id, title, body)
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

        /** 教务登录（学号+新系统密码），记住时加密存本机。 */
        @JavascriptInterface
        fun jwLogin(cbId: String, user: String, pass: String, remember: Boolean) {
            runAsync(cbId) {
                chaoxing.login(user.trim(), pass)
                if (remember) {
                    store.put(KEY_JW_USER, user.trim())
                    store.put(KEY_JW_PASS, pass)
                    store.put(KEY_JW_COOKIES, chaoxing.cookieJson())
                } else {
                    store.clear(KEY_JW_PASS)
                    store.clear(KEY_JW_COOKIES)
                }
                JSONObject()
            }
        }

        /**
         * 取教务数据页 HTML。formJson 为空走 GET，否则 POST 表单。
         * 会话失效（返回登录页）时用保存的账号密码自动重登一次再取；
         * 重登触发验证码则直接报错，不无限重试。
         */
        @JavascriptInterface
        fun jwFetch(cbId: String, path: String, formJson: String) {
            runAsync(cbId) {
                val form = if (formJson.isBlank()) null else {
                    val obj = JSONObject(formJson)
                    obj.keys().asSequence().associateWith { obj.optString(it) }
                }
                var res = chaoxing.fetch(path, form)
                if (res.optBoolean("loginPage")) {
                    val user = store.get(KEY_JW_USER)
                    val pass = store.get(KEY_JW_PASS)
                    if (user.isNullOrBlank() || pass.isNullOrBlank()) {
                        throw SourceException("教务登录失效：去课表页重新登录")
                    }
                    chaoxing.login(user, pass)
                    store.put(KEY_JW_COOKIES, chaoxing.cookieJson())
                    res = chaoxing.fetch(path, form)
                    if (res.optBoolean("loginPage")) {
                        throw SourceException("教务登录失效：自动重登后仍被要求登录，可能需要验证码验证")
                    }
                }
                store.put(KEY_JW_COOKIES, chaoxing.cookieJson())
                res
            }
        }

        /** 隐藏 WebView 渲染取数（JS 异步表格兜底）。 */
        @JavascriptInterface
        fun jwRenderFetch(cbId: String, path: String) {
            RenderFetcher(this@MainActivity, webView.parent as FrameLayout, chaoxing) { id, json -> reply(id, json) }.fetch(cbId, path)
        }

        /** 打开 App 内网页登录（过滑块用），成功后回调。 */
        @JavascriptInterface
        fun jwWebLogin(cbId: String, user: String, pass: String, remember: Boolean) {
            openJwWebLogin(cbId, user.trim(), pass, remember)
        }

        /** 业务缓存加密存储（Keystore AES-GCM）：课表/考试/成绩/操行分/设置等。 */
        @JavascriptInterface
        fun secureGet(key: String): String = store.get("biz_$key") ?: ""

        @JavascriptInterface
        fun secureSet(key: String, value: String) { store.put("biz_$key", value) }

        @JavascriptInterface
        fun secureDel(key: String) { store.clear("biz_$key") }

        /** 小组件投影数据（JS 算好今日课程后写入，加密存储）。 */
        @JavascriptInterface
        fun setWidgetData(json: String) {
            store.put(TodayWidget.KEY_DATA, json)
            TodayWidget.refreshAll(this@MainActivity)
        }

        @JavascriptInterface
        fun lxtCaptcha(cbId: String, mobile: String) {
            runAsync(cbId) { JSONObject().put("ok", true).put("img", lextong.captcha(mobile.trim())) }
        }

        @JavascriptInterface
        fun lxtLogin(cbId: String, mobile: String, password: String, code: String) {
            runAsync(cbId) {
                lextong.login(mobile.trim(), password, code.trim())
                store.put("lxt_token", lextong.tokenValue())
                store.put("lxt_host", lextong.hostValue())
                store.put("lxt_student", lextong.studentIdValue())
                JSONObject().put("ok", true).put("host", lextong.hostValue())
            }
        }

        @JavascriptInterface
        fun lxtProbe(cbId: String) {
            runAsync(cbId) { JSONObject().put("ok", true).put("balance", lextong.balance()) }
        }

        @JavascriptInterface
        fun lxtLogout(cbId: String) {
            lextong.logout()
            store.clear("lxt_token"); store.clear("lxt_host"); store.clear("lxt_student")
            reply(cbId, JSONObject().put("ok", true))
        }

        @JavascriptInterface
        fun lxtState(cbId: String) {
            reply(cbId, JSONObject().put("ok", true)
                .put("loggedIn", lextong.tokenValue() != null))
        }

        /** 后台课表同步开关 + 学期（供后台任务带 xnxq 参数）。 */
        @JavascriptInterface
        fun setBgSync(enabled: Boolean, semester: String) {
            store.put(KbSync.KEY_ENABLED, if (enabled) "1" else "0")
            if (semester.isNotBlank()) store.put(KbSync.KEY_SEMESTER, semester)
            KbSync.schedule(this@MainActivity)
        }

        @JavascriptInterface
        fun jwLogout(cbId: String) {
            store.clear(KEY_JW_USER)
            store.clear(KEY_JW_PASS)
            store.clear(KEY_JW_COOKIES)
            chaoxing.restore(null, null)
            reply(cbId, JSONObject().put("ok", true))
        }

        /** 操行分：一网通办 SSO + 学工系统取数（隐藏 WebView）。 */
        @JavascriptInterface
        fun conductFetch(cbId: String, user: String, pass: String, remember: Boolean) {
            ConductFetcher(this@MainActivity, webView.parent as FrameLayout, store) { id, json -> reply(id, json) }.fetch(cbId, user.trim(), pass, remember)
        }

        @JavascriptInterface
        fun hygieneFetch(cbId: String, user: String, pass: String, remember: Boolean) {
            ConductFetcher(this@MainActivity, webView.parent as FrameLayout, store) { id, json -> reply(id, json) }.fetch(cbId, user.trim(), pass, remember,
                pageUrl = "https://xg.eduzhyx.cn/wise/pages/ssgl/ssbx/wsjcjg",
                apiPath = "/api/flySource-ssgl/wsjc/queryDataPage",
                domKeywords = listOf("卫生", "检查", "宿舍"))
        }

        @JavascriptInterface
        fun conductLogout(cbId: String) {
            store.clear(KEY_YWTB_USER)
            store.clear(KEY_YWTB_PASS)
            store.clear(KEY_YWTB_REFRESH)
            reply(cbId, JSONObject().put("ok", true))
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
        private const val KEY_JW_USER = "jiaowu_user"
        private const val KEY_JW_PASS = "jiaowu_pass"
        private const val KEY_JW_COOKIES = "jiaowu_cookies"
        private const val KEY_YWTB_USER = "ywtb_user"
        private const val KEY_YWTB_PASS = "ywtb_pass"
        private const val KEY_YWTB_REFRESH = "ywtb_refresh"
    }
}
