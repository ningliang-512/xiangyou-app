package com.ning.xiangyou

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.view.Gravity
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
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
    private lateinit var rootLayout: FrameLayout
    private lateinit var jwWebLogin: JwWebLogin
    private lateinit var originBrowser: OriginBrowser
    private lateinit var store: CryptoStore
    private val shuidian = ShuidianClient()
    private val chaoxing = ChaoxingClient()
    private val lextong = LextongClient()
    private val io get() = CryptoStore.io  // 进程级 FIFO，不随 Activity 销毁
    @Volatile private var destroyed = false
    private var authObserver: ((AuthState) -> Unit)? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var splashView: View? = null
    private var splashShownAt = 0L
    private var splashHidden = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = CryptoStore(this)
        // S2 rev2 第 5 项：启动时，在恢复判断之前，分别记录会话标志和独立记录状态（只读）。
        S2Diag.recordStartup("MainActivity.onCreate")
        // 水电冷启动恢复门控（A5 阶段3 §三 + 2026-12-28 大退丢失修复）：
        // 无 pending/未确认→正常恢复；pending 来源为登录中断且已存凭证完整→
        // 恢复已存会话（新登录未 commit，盘上仍是上一已确认状态）；
        // 退出/未知来源 pending、未确认残留、解密失败→不恢复，fail-closed，
        // 前端据 sdBlockedReason 明示原因并给一键恢复。
        fun sdRestoreAllowed(): Boolean {
            val origin = store.sdPendingOrigin()
            return when {
                origin == "none" -> !CryptoStore.sdPersistenceUnconfirmed
                origin == "login" -> store.sdHasStoredCredentials()
                else -> false
            }
        }
        if (sdRestoreAllowed()) {
            val sdUser = store.getResult(KEY_SD_USER)
            val sdOpenid = store.getResult(KEY_SD_OPENID)
            val sdCookies = store.getResult(KEY_SD_COOKIES)
            val decryptError = listOf(sdUser, sdOpenid, sdCookies)
                .any { it.status == CryptoStore.ReadStatus.ERROR }
            // S2 rev2 第 9 项：水电读取竞态门控点，位于第一次检查通过之后、凭证读完之后、第二次检查之前。仅隔离测试变体。
            S2VariantHooks.gate("read_sd", "sd", "启动检查")
            // 读完凭证后再查一次门控，避免读取期间刚写下的 pending/未确认被漏掉。
            if (!decryptError && sdRestoreAllowed()) {
                shuidian.restore(sdOpenid.value, sdUser.value, sdCookies.value)
                if (sdOpenid.value != null) CryptoStore.sdInitFromDisk(sdUser.value)
            }
        }
        // 退出意图未完成（上次退出失败/进程被杀）：不恢复旧会话，标记保留到新登录成功
        try {
            val userRead = store.getResult(KEY_JW_USER)
            val cookieRead = store.getResult(KEY_JW_COOKIES)
            val comboOk = userRead.status == CryptoStore.ReadStatus.FOUND &&
                cookieRead.status == CryptoStore.ReadStatus.FOUND &&
                !userRead.value.isNullOrBlank() && !cookieRead.value.isNullOrBlank()
            // S2 rev2 第 9 项：教务读取竞态门控点，位于读完用户和 Cookie 之后、coldRestoreAllowed 与随后的 stillConfirmed 检查之前。仅隔离测试变体。
            S2VariantHooks.gate("read_jw", "jw", "启动检查")
            val restoreOk = comboOk && coldRestoreAllowed(
                pendingPresent = store.hasPending(),
                persistenceUnconfirmed = CryptoStore.persistenceUnconfirmed,
                remember = store.jwRemember(),
                user = userRead.value,
                cookies = cookieRead.value
            )
            val stillConfirmed = !store.hasPending() && !CryptoStore.persistenceUnconfirmed
            if (!restoreOk || !stillConfirmed) {
                CryptoStore.jwRollbackOwner()
                chaoxing.restore(null, null)
            } else if (userRead.value == "web-unverified") {
                // 网页登录记住会话（0.21.14）：恢复 Cookie 会话供刷新，
                // 但身份未经核验，不设可信 owner——普通写回/自动重登/
                // KbSync 仍无授权，与登录当次的降级口径一致。
                CryptoStore.jwRollbackOwner()
                if (!chaoxing.restore(userRead.value, cookieRead.value)) {
                    chaoxing.restore(null, null)
                }
            } else {
                CryptoStore.jwInitFromDisk(userRead.value)
                if (!chaoxing.restore(userRead.value, cookieRead.value)) {
                    CryptoStore.jwRollbackOwner(); chaoxing.restore(null, null)
                }
            }
        } catch (_: Exception) {
            CryptoStore.jwRollbackOwner()
            chaoxing.restore(null, null)
        }
        lextong.restore(store.get("lxt_token"), store.get("lxt_host"), store.get("lxt_student"))
        NotifyHelper.createChannel(this)

        // 首帧底色按已存深色设置定（ning 2026-12-28 修冷启动深色闪烁）：
        // 窗口/WebView/根布局在页面绘制前即正确深浅，不先深后浅（或反之）。
        val startDark = try {
            val mode = JSONObject(store.get("settings") ?: "{}").optString("darkMode", "system")
            val sysDark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
                Configuration.UI_MODE_NIGHT_YES
            mode == "dark" || (mode != "light" && sysDark)
        } catch (_: Exception) { false }
        val startBg = if (startDark) 0xFF0B1526.toInt() else Color.WHITE
        window.setBackgroundDrawable(ColorDrawable(startBg))
        webView = WebView(this)
        webView.setBackgroundColor(startBg)
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        // 主界面只加载本地页面：关文件/内容访问与跨源，导航锁死 android_asset，
        // Native 桥只暴露给本地可信页面（DeepSeek 审查 P0-2）
        webView.settings.allowFileAccess = false
        webView.settings.allowFileAccessFromFileURLs = false
        @Suppress("DEPRECATION")
        webView.settings.allowUniversalAccessFromFileURLs = false
        webView.settings.allowContentAccess = false
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView, request: android.webkit.WebResourceRequest
            ): Boolean {
                val url = request.url.toString()
                if (url.startsWith("file:///android_asset/")) return false
                // 公告等正文里的 https 链接交系统浏览器；其余 scheme 一律拦截
                if (url.startsWith("https://")) {
                    try {
                        startActivity(android.content.Intent(
                            android.content.Intent.ACTION_VIEW, request.url))
                    } catch (e: Exception) { }
                }
                return true
            }

            override fun onPageFinished(view: WebView, url: String) {
                hideSplash()
            }
        }
        webView.addJavascriptInterface(Bridge(this, { webView.parent as FrameLayout }, store, shuidian, chaoxing, lextong, { jwWebLogin }, { originBrowser }, { id, json -> reply(id, json) }, { id, block -> runAsync(id, block) }, { js -> if (!destroyed) webView.evaluateJavascript(js, null) }), "Native")
        val root = FrameLayout(this).apply { setBackgroundColor(startBg); addView(webView) }
        rootLayout = root
        // 状态栏 inset（ning 2026-12-29 截图：内容滚到状态栏下、白字叠白底）：
        // targetSdk 35 强制 edge-to-edge，根布局按系统栏留白，内容不再钻状态栏/导航栏下
        root.setOnApplyWindowInsetsListener { v, insets ->
            val bars = insets.getInsets(WindowInsets.Type.systemBars())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
        setContentView(root)
        applySystemBars(startDark)
        showSplash(root, startDark, startBg)
        jwWebLogin = JwWebLogin(this, webView.parent as FrameLayout, chaoxing, store) { id, json -> reply(id, json) }
        originBrowser = OriginBrowser(this, webView.parent as FrameLayout, chaoxing, shuidian)
        // F7: 读状态->注册观察->再读比较版本防漏
        val seenVersion = java.util.concurrent.atomic.AtomicLong(CryptoStore.jwState().version)
        fun deliver(st: AuthState) {
            val ownerJson = if (st.owner == null) "null" else org.json.JSONObject.quote(st.owner)
            runOnUiThread {
                // UI 交付前再校验版本，旧版本不覆盖新版本
                if (!destroyed && st.version == seenVersion.get()) webView.evaluateJavascript(
                    "window.__onAuthState&&window.__onAuthState(${st.gen},$ownerJson,${st.version})", null)
            }
        }
        authObserver = { st ->
            var cur = seenVersion.get()
            while (!destroyed && st.version > cur) {
                if (seenVersion.compareAndSet(cur, st.version)) { deliver(st); break }
                cur = seenVersion.get()
            }
        }
        CryptoStore.addObserver(authObserver!!)
        val reread = CryptoStore.jwState()
        if (reread.version != seenVersion.get()) {
            seenVersion.set(reread.version); deliver(reread)  // 补交付防漏
        }
        webView.loadUrl("file:///android_asset/index.html")
        registerNetworkCallback()
    }

    /**
     * 开屏丝滑入场（ning 2026-12-28）：新主题底色与首帧同色，图标+应用名淡入微缩放，
     * 页面加载完后整层淡出露出主页，消除系统闪屏→主页的割裂跳变。
     * 最短展示 250ms 防一闪而过，2.5s 超时兜底防卡屏；系统关动画时直接移除。
     */
    private fun showSplash(root: FrameLayout, dark: Boolean, bg: Int) {
        val fg = if (dark) 0xFFEDF2FB.toInt() else 0xFF12233F.toInt()
        val density = resources.displayMetrics.density
        fun dp(v: Int) = (v * density).toInt()
        val icon = ImageView(this).apply {
            setImageResource(R.drawable.ic_launcher_foreground)
            // 与系统闪屏同形：前景色圆底 + 背景色横线，衔接不跳形
            setColorFilter(bg)
            background = android.graphics.drawable.GradientDrawable().apply {
                shape = android.graphics.drawable.GradientDrawable.OVAL
                setColor(fg)
            }
            layoutParams = LinearLayout.LayoutParams(dp(120), dp(120))
        }
        val label = TextView(this).apply {
            text = getString(R.string.app_name)
            setTextColor(fg)
            textSize = 20f
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(4) }
        }
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            addView(icon); addView(label)
            alpha = 0f; scaleX = 0.92f; scaleY = 0.92f
        }
        val splash = FrameLayout(this).apply {
            setBackgroundColor(bg)
            isClickable = true
            addView(column, FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER
            ))
        }
        splashView = splash
        splashShownAt = SystemClock.uptimeMillis()
        root.addView(splash, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ))
        if (animatorScale() == 0f) {
            column.alpha = 1f; column.scaleX = 1f; column.scaleY = 1f
        } else {
            column.animate().alpha(1f).scaleX(1f).scaleY(1f)
                .setDuration(380).setInterpolator(android.view.animation.DecelerateInterpolator())
                .start()
        }
        Handler(Looper.getMainLooper()).postDelayed({ hideSplash() }, 2500)
    }

    private fun animatorScale(): Float = try {
        Settings.Global.getFloat(contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f)
    } catch (_: Exception) { 1f }

    private fun hideSplash() {
        if (splashHidden) return
        val splash = splashView ?: return
        val elapsed = SystemClock.uptimeMillis() - splashShownAt
        if (elapsed < 250) {
            Handler(Looper.getMainLooper()).postDelayed({ hideSplash() }, 250 - elapsed)
            return
        }
        splashHidden = true
        if (animatorScale() == 0f || destroyed) {
            (splash.parent as? FrameLayout)?.removeView(splash)
            splashView = null
            return
        }
        splash.animate().alpha(0f).setDuration(320)
            .setInterpolator(android.view.animation.DecelerateInterpolator())
            .withEndAction {
                (splash.parent as? FrameLayout)?.removeView(splash)
                splashView = null
            }.start()
    }

    /** A6：WebView visibilitychange 在切应用回前台时不保证触发，原生 resume 补一刀（JS 侧节流）。 */
    private fun pushSystemTheme() {
        if (!::webView.isInitialized || destroyed) return
        val dark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        webView.evaluateJavascript("window.__onSystemTheme && window.__onSystemTheme($dark)", null)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        pushSystemTheme()
    }

    /**
     * 状态栏/导航栏底色与图标随主题：浅色白底深图标，深色深海军蓝底浅图标。JS 切主题经 Bridge 调用。
     * 根布局按系统栏留白，留白区露出的就是根布局/窗口底色——必须与状态栏同色同步更新，
     * 否则应用内切深色后顶部留白仍是启动时的白底、配浅色图标成白带白字（审计 P0）。
     */
    fun applySystemBars(dark: Boolean) {
        val bg = if (dark) 0xFF0B1526.toInt() else Color.WHITE
        window.setBackgroundDrawable(ColorDrawable(bg))
        window.decorView.setBackgroundColor(bg)
        if (::rootLayout.isInitialized) rootLayout.setBackgroundColor(bg)
        if (::webView.isInitialized) webView.setBackgroundColor(bg)
        @Suppress("DEPRECATION")
        window.statusBarColor = bg
        @Suppress("DEPRECATION")
        window.navigationBarColor = bg
        val ctrl = window.insetsController ?: return
        val mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
            WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
        ctrl.setSystemBarsAppearance(if (dark) 0 else mask, mask)
    }

    override fun onResume() {
        super.onResume()
        pushSystemTheme()
        if (::webView.isInitialized) {
            webView.evaluateJavascript(
                "window.__foregroundResume && window.__foregroundResume()", null
            )
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (::originBrowser.isInitialized && originBrowser.isOpen) {
            originBrowser.handleBack()
            return
        }
        if (jwWebLogin.isOpen) {
            val cb = jwWebLogin.cancelCbId()
            jwWebLogin.close()
            if (cb != null) reply(
                cb, JSONObject().put("ok", false).put("error", "已取消网页登录")
            )
            return
        }
        // 二级页返回上一级由 JS 路由栈决定（__handleBack 返回 true 表示已消费）；
        // 一级页（仪表盘/查询/设置）或 JS 未就绪时才退出。恢复/U 面板打开时
        // JS 消费返回键但不导航、不退出，用户必须在面板内做选择。
        if (!::webView.isInitialized || destroyed) {
            @Suppress("DEPRECATION") super.onBackPressed()
            return
        }
        webView.evaluateJavascript(
            "window.__handleBack ? window.__handleBack() : false"
        ) { result ->
            if (!destroyed && result != "true") {
                @Suppress("DEPRECATION") super.onBackPressed()
            }
        }
    }

    override fun onDestroy() {
        destroyed = true
        networkCallback?.let {
            (getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager)
                .unregisterNetworkCallback(it)
        }
        networkCallback = null
        authObserver?.let { CryptoStore.removeObserver(it) }
        authObserver = null
        splashView?.animate()?.cancel()
        splashView = null
        // WebView 释放（0.21.14 审查 P2）：浮层页先关，主 WebView 停载、
        // 摘桥、移出父容器后 destroy，防跨生命周期泄漏与销毁后回调。
        if (::jwWebLogin.isInitialized) jwWebLogin.close()
        if (::originBrowser.isInitialized) originBrowser.close()
        if (::webView.isInitialized) {
            webView.stopLoading()
            webView.removeJavascriptInterface("Native")
            (webView.parent as? FrameLayout)?.removeView(webView)
            webView.removeAllViews()
            webView.destroy()
        }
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
        if (destroyed) return
        runOnUiThread {
            if (destroyed) return@runOnUiThread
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
                val (kind, text) = ErrorClassifier.classify(e)
                JSONObject().put("ok", false).put("errorKind", kind).put("error", text)
            }
            reply(cbId, out)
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
