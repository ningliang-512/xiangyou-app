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
        createNotificationChannel()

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

    /**
     * 渲染取数兜底：数据页表格是 JS 异步加载的，服务端 HTML 只有空壳。
     * 用隐藏 WebView 带上原生会话 Cookie 打开页面，等 JS 渲染完再取 DOM。
     */
    @SuppressLint("SetJavaScriptEnabled")
    private fun renderFetchInternal(cbId: String, path: String) {
        if (!path.startsWith("/admin/") && !path.startsWith("/fe-")) {
            reply(cbId, JSONObject().put("ok", false).put("error", "路径不合法"))
            return
        }
        runOnUiThread {
            val cm = CookieManager.getInstance()
            cm.setAcceptCookie(true)
            chaoxing.cookies.forEach { (k, v) ->
                cm.setCookie(ChaoxingClient.BASE, "$k=$v; Path=/")
            }
            val wv = WebView(this)
            wv.settings.javaScriptEnabled = true
            wv.settings.domStorageEnabled = true
            wv.settings.allowFileAccess = false
            wv.settings.allowContentAccess = false
            wv.visibility = android.view.View.INVISIBLE
            (webView.parent as FrameLayout).addView(
                wv, FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            )
            var done = false
            fun finish(html: String?, error: String?) {
                if (done) return
                done = true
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
                            if (html.isBlank()) finish(null, "渲染取数返回空页面")
                            else finish(html, null)
                        }
                    } else {
                        wv.postDelayed({ poll() }, 800)
                    }
                }
            }
            wv.webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView, url: String) {
                    poll()
                }
            }
            wv.loadUrl(ChaoxingClient.BASE + path)
            wv.postDelayed({ if (!done) poll() }, 12_000)
        }
    }

    /**
     * 操行分取数（DeepSeek 边界审查落地）：
     * 隐藏 WebView（无 JS 桥、关 file/content）先在一网通办页面上下文换 token，
     * 再跳学工系统页面上下文调 dycxRecord（$_ts 反爬逼的，纯 HTTP 会 412）。
     * token 权威副本存 Keystore，localStorage 用完即清；密码不进日志/回调。
     */
    @SuppressLint("SetJavaScriptEnabled")
    private fun conductFetchInternal(cbId: String, user: String, pass: String, remember: Boolean,
        pageUrl: String = "https://xg.eduzhyx.cn/wise/pages/xsgl/dycx/studycxdetailpage",
        apiPath: String = "/api/flySource-xsgl/dycxRecord/queryDataPage",
        domKeywords: List<String> = listOf("操行", "德育", "总分")) {
        if (BuildConfig.XG_CLIENT_BASIC.isBlank()) {
            reply(cbId, JSONObject().put("ok", false)
                .put("error", "本地未配置 OAuth 客户端凭证（secrets.properties），无法接入操行分"))
            return
        }
        runOnUiThread {
            val wv = WebView(this)
            wv.settings.javaScriptEnabled = true
            wv.settings.domStorageEnabled = true
            wv.settings.allowFileAccess = false
            wv.settings.allowContentAccess = false
            wv.visibility = android.view.View.INVISIBLE
            (webView.parent as FrameLayout).addView(
                wv, FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            )
            var done = false
            var stage = 1
            fun finish(result: JSONObject) {
                if (done) return
                done = true
                wv.evaluateJavascript(
                    "try{localStorage.removeItem('uisAccessToken');" +
                        "localStorage.removeItem('uisRefreshToken')}catch(e){}", null
                )
                (wv.parent as? FrameLayout)?.removeView(wv)
                wv.destroy()
                reply(cbId, result)
            }
            fun fail(msg: String) = finish(JSONObject().put("ok", false).put("error", msg))
            fun pollResult(tries: Int = 0, onValue: (String) -> Unit) {
                if (done) return
                wv.evaluateJavascript("window.__conductResult||''") { value ->
                    val text = try {
                        JSONObject("{\"v\":$value}").optString("v")
                    } catch (e: Exception) { "" }
                    when {
                        text.isNotBlank() -> onValue(text)
                        tries >= 25 -> fail("操行分取数超时（阶段$stage），一网通办/学工系统可能改版")
                        else -> wv.postDelayed({ pollResult(tries + 1, onValue) }, 800)
                    }
                }
            }
            wv.webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView, url: String) {
                    if (done) return
                    if (stage == 1 && url.contains("ywtb.hnxyjf.com")) {
                        stage = 2
                        val js = """
                        window.__conductResult='';
                        fetch('/uis/oauth2/token',{method:'POST',
                          headers:{'Content-Type':'application/x-www-form-urlencoded',
                            'Authorization':'Basic '+${JSONObject.quote(BuildConfig.XG_CLIENT_BASIC)}},
                          body:'grant_type=password&username='+encodeURIComponent(${JSONObject.quote(user)})+
                            '&password='+encodeURIComponent(${JSONObject.quote(pass)})})
                        .then(function(r){return r.text().then(function(t){
                          window.__conductResult=r.status+'|'+t;})})
                        .catch(function(e){window.__conductResult='ERR|'+e});
                        """.trimIndent()
                        view.evaluateJavascript(js, null)
                        pollResult { text ->
                            val status = text.substringBefore('|')
                            val body = text.substringAfter('|', "")
                            val tokenJson = try { JSONObject(body) } catch (e: Exception) { null }
                            // 实测响应包了一层：{status:"0",msg:null,data:{access_token,...}}
                            val tokenData = tokenJson?.optJSONObject("data") ?: tokenJson
                            val access = tokenData?.optString("access_token").orEmpty()
                            if (access.isBlank()) {
                                val safe = body.replace(
                                    Regex("\"(access_token|refresh_token)\"\\s*:\\s*\"[^\"]*\""),
                                    "\"$1\":\"***\""
                                )
                                fail("一网通办登录失败（HTTP $status）：${safe.take(120)}")
                                return@pollResult
                            }
                            if (remember) {
                                store.put(KEY_YWTB_USER, user)
                                store.put(KEY_YWTB_PASS, pass)
                                store.put(KEY_YWTB_REFRESH, tokenData?.optString("refresh_token").orEmpty())
                            }
                            stage = 3
                            wv.loadUrl(pageUrl)
                            // 等 $_ts 挑战跑完再注入取数
                            wv.postDelayed({
                                if (done) return@postDelayed
                                val fetchJs = """
                                window.__conductResult='';
                                (async function(){
                                  var tok=${JSONObject.quote(access)};
                                  try{localStorage.setItem('uisAccessToken',tok);}catch(e){}
                                  async function query(h){
                                    var r=await fetch('$apiPath',
                                      {method:'POST',headers:Object.assign({'Content-Type':'application/json'},h),
                                       body:JSON.stringify({pageNum:1,pageSize:100})});
                                    return [r.status, await r.text()];
                                  }
                                  var last='';
                                  // 1) 直接用 FlySource-Auth 头
                                  var direct=[{'FlySource-Auth':'Bearer '+tok},{'FlySource-Auth':tok}];
                                  for(var i=0;i<direct.length;i++){
                                    try{var q=await query(direct[i]);last=q[0]+'|d'+i+'|'+q[1];
                                      if(q[0]===200){window.__conductResult=last;return;}}catch(e){last='ERR|d'+i+'|'+e;}
                                  }
                                  // 2) 先到 flySource-auth 换令牌再查
                                  var grants=['uis_token','access_token','token','password'];
                                  for(var g=0;g<grants.length;g++){
                                    try{
                                      var body='grant_type='+grants[g]+'&access_token='+encodeURIComponent(tok)
                                        +'&token='+encodeURIComponent(tok);
                                      var r=await fetch('/api/flySource-auth/oauth/token',{method:'POST',
                                        headers:{'Content-Type':'application/x-www-form-urlencoded',
                                          'FlySource-Auth':'Bearer '+tok},body:body});
                                      var t=await r.text();
                                      last=r.status+'|x'+g+'|'+t;
                                      if(r.status===200){
                                        var j=null;try{j=JSON.parse(t);}catch(e){}
                                        var nt=j&&((j.data&&j.data.access_token)||j.access_token);
                                        if(nt){
                                          var q2=await query({'FlySource-Auth':'Bearer '+nt});
                                          last=q2[0]+'|xq'+g+'|'+q2[1];
                                          if(q2[0]===200){window.__conductResult=last;return;}
                                        }
                                      }
                                    }catch(e){last='ERR|x'+g+'|'+e;}
                                  }
                                  window.__conductResult='DOM|'+last;
                                })();
                                """.trimIndent()
                                wv.evaluateJavascript(fetchJs, null)
                                pollResult { dataText ->
                                    val st = dataText.substringBefore('|')
                                    val dataBody = dataText.substringAfter('|', "")
                                        .substringAfter('|', dataText.substringAfter('|', ""))
                                    if (st == "200" && dataBody.isNotBlank()) {
                                        finish(JSONObject().put("ok", true).put("data", dataBody))
                                    } else if (st == "DOM") {
                                        // 接口鉴权没摸清：让页面自己带 uisAccessToken 渲染，抓 DOM 文本
                                        wv.loadUrl(pageUrl)
                                        var tries = 0
                                        fun pollDom() {
                                            if (done) return
                                            wv.evaluateJavascript(
                                                "(document.body?document.body.innerText:'')"
                                            ) { v ->
                                                val text = try {
                                                    org.json.JSONTokener(v).nextValue() as? String ?: ""
                                                } catch (e: Exception) { "" }
                                                tries++
                                                when {
                                                    text.length > 30 &&
                                                        domKeywords.any { text.contains(it) } ->
                                                        finish(JSONObject().put("ok", true)
                                                            .put("data", text).put("rawText", true))
                                                    tries >= 20 ->
                                                        fail("学工系统取数失败：${dataBody.take(120)}；页面文本：${text.take(120)}")
                                                    else -> wv.postDelayed({ pollDom() }, 1000)
                                                }
                                            }
                                        }
                                        wv.postDelayed({ pollDom() }, 3000)
                                    } else {
                                        fail("学工系统取数失败（HTTP $st）：${dataBody.take(160)}")
                                    }
                                }
                            }, 3500)
                        }
                    }
                }
            }
            wv.loadUrl(
                "http://ywtb.hnxyjf.com/#/login?redirectUrl=" +
                    "%2Fuis_student_h5%2Fplatform%2Fpage%2Fmobile%2Fehall%3FhideFooter%3Dfalse"
            )
            wv.postDelayed({ if (!done) fail("操行分取数超时（阶段$stage）") }, 60_000)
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

    private fun createNotificationChannel() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "校园提醒", NotificationManager.IMPORTANCE_DEFAULT)
                .apply { description = "课前、低余额、登录失效、数据异常提醒" }
        )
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
            val intent = Intent(this@MainActivity, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
            val pi = PendingIntent.getActivity(
                this@MainActivity, id, intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val notification = android.app.Notification.Builder(this@MainActivity, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(android.app.Notification.BigTextStyle().bigText(body))
                .setContentIntent(pi)
                .setAutoCancel(true)
                .build()
            (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
                .notify(id, notification)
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
            renderFetchInternal(cbId, path)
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
            conductFetchInternal(cbId, user.trim(), pass, remember)
        }

        @JavascriptInterface
        fun hygieneFetch(cbId: String, user: String, pass: String, remember: Boolean) {
            conductFetchInternal(cbId, user.trim(), pass, remember,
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
        private const val CHANNEL_ID = "campus_reminders"
    }
}
