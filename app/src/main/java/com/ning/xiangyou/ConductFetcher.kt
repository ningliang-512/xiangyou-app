package com.ning.xiangyou

import android.annotation.SuppressLint
import android.app.Activity
import android.webkit.WebView
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebViewClient
import android.widget.FrameLayout
import org.json.JSONObject
import android.os.Handler
import android.os.Looper
import java.util.concurrent.atomic.AtomicBoolean

/** 一网通办 SSO + 学工系统隐藏 WebView 取数（P0-5 从 MainActivity 拆出，桥协议不变）。 */
class ConductFetcher(
    private val activity: Activity,
    private val container: FrameLayout,
    private val store: CryptoStore,
    private val reply: (String, JSONObject) -> Unit
) {
/**
 * 操行分取数（DeepSeek 边界审查落地）：
 * 隐藏 WebView（无 JS 桥、关 file/content）先在一网通办页面上下文换 token，
 * 再跳学工系统页面上下文调 dycxRecord（$_ts 反爬逼的，纯 HTTP 会 412）。
 * token 权威副本存 Keystore，localStorage 用完即清；密码不进日志/回调。
 */
@SuppressLint("SetJavaScriptEnabled")
fun fetch(cbId: String, user: String, pass: String, remember: Boolean,
    pageUrl: String = "https://xg.eduzhyx.cn/wise/pages/xsgl/dycx/studycxdetailpage",
    apiPath: String = "/api/flySource-xsgl/dycxRecord/queryDataPage",
    domKeywords: List<String> = listOf("操行", "德育", "总分"),
    waitedMs: Long = 0) {
    if (!remember) { store.clear("ywtb_user"); store.clear("ywtb_pass"); store.clear("ywtb_refresh") }
    val xgBasic = XgSecret.basic()
    if (xgBasic.isBlank()) {
        reply(cbId, JSONObject().put("ok", false)
            .put("error", "本地未配置 OAuth 客户端凭证（secrets.properties），无法接入操行分"))
        return
    }
    // 请求限频（2026-12-28）：同一时刻只跑一个 SSO 取数，相邻两次启动至少间隔
    // MIN_INTERVAL_MS；撞上的请求排队等（上限 MAX_WAIT_MS），不报错、不丢，
    // 正常单次查询零影响，防连点/并发把凭证打成滥用流量。
    val now = System.currentTimeMillis()
    // 闸门判定+占位原子化（JS 桥在 binder 线程并发进来）
    val waitMs = synchronized(GATE_LOCK) {
        val busy = IN_FLIGHT.get() && now - STARTED_AT < STALE_MS
        val sinceLast = now - LAST_START_AT
        when {
            busy -> 800L
            sinceLast < MIN_INTERVAL_MS -> MIN_INTERVAL_MS - sinceLast
            else -> {
                IN_FLIGHT.set(true)
                STARTED_AT = now
                LAST_START_AT = now
                0L
            }
        }
    }
    if (waitMs > 0) {
        if (waitedMs + waitMs > MAX_WAIT_MS) {
            reply(cbId, JSONObject().put("ok", false)
                .put("error", "操行分查询太频繁，请稍候再试"))
            return
        }
        Handler(Looper.getMainLooper()).postDelayed({
            fetch(cbId, user, pass, remember, pageUrl, apiPath, domKeywords, waitedMs + waitMs)
        }, waitMs)
        return
    }
    activity.runOnUiThread {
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
        var stage = 0  // 0=打开先清残留 token，1=一网通办换 token，2/3=学工取数
        var preClearIndex = 0
        fun finish(result: JSONObject) {
            if (done) return
            done = true
            // 清 token：evaluateJavascript 异步，必须等 removeItem 回调
            // 再 destroy+回结果；回调不来则超时兜底。当前页源之外的
            // 残留由下次取数打开先清（stage 0 逐源清）覆盖。
            var destroyed = false
            fun destroyOnce() {
                if (destroyed) return
                destroyed = true
                IN_FLIGHT.set(false)
                wv.stopLoading()
                (wv.parent as? FrameLayout)?.removeView(wv)
                wv.removeAllViews()
                wv.destroy()
                reply(cbId, result)
            }
            wv.postDelayed({ destroyOnce() }, OriginBrowser.CLEAR_TIMEOUT_MS)
            try {
                wv.evaluateJavascript(OriginBrowser.CLEAR_JS) { destroyOnce() }
            } catch (_: Exception) {
                destroyOnce()
            }
        }
        fun fail(msg: String) = finish(JSONObject().put("ok", false).put("error", msg))
        fun pollResult(tries: Int = 0, onValue: (String) -> Unit) {
            if (done) return
            wv.evaluateJavascript("window.__conductResult||''") { value ->
                val text = try {
                    JSONObject("{\"v\":$value}").optString("v")
                } catch (e: Exception) { "" }
                when {
                    text.length > HttpLimits.LXT_MAX_BYTES ->
                        fail("学工系统响应过大，已取消取数，请稍后重试")
                    text.isNotBlank() -> onValue(text)
                    tries >= 25 -> fail("操行分取数超时（阶段$stage），一网通办/学工系统可能改版")
                    else -> wv.postDelayed({ pollResult(tries + 1, onValue) }, 800)
                }
            }
        }
        fun loadPreClearOrLogin() {
            if (done) return
            val idx = preClearIndex
            if (idx in OriginBrowser.TOKEN_ORIGINS.indices) {
                wv.loadDataWithBaseURL(
                    OriginBrowser.TOKEN_ORIGINS[idx] + "/",
                    "<html><body></body></html>", "text/html", "utf-8", null)
                // onPageFinished 不来时超时兜底推进
                wv.postDelayed({
                    if (!done && stage == 0 && preClearIndex == idx) {
                        preClearIndex = idx + 1
                        loadPreClearOrLogin()
                    }
                }, OriginBrowser.CLEAR_TIMEOUT_MS * 3)
            } else {
                stage = 1
                wv.loadUrl(
                    "http://ywtb.hnxyjf.com/#/login?redirectUrl=" +
                        "%2Fuis_student_h5%2Fplatform%2Fpage%2Fmobile%2Fehall%3FhideFooter%3Dfalse"
                )
            }
        }
        wv.webViewClient = object : WebViewClient() {
            // 锁域（0.21.6 审计 P1-1）：导航只许一网通办/学工两域精确匹配，
            // 中间人 302 到含子串的攻击页也进不来，密码/凭证/token 不外泄
            override fun shouldOverrideUrlLoading(
                view: WebView, request: WebResourceRequest
            ): Boolean = !conductHostAllowed(request.url)
            override fun onPageFinished(view: WebView, url: String) {
                if (done) return
                if (stage == 0) {
                    // 打开先清：逐源空白页 removeItem，回调/超时后推进，
                    // 三源清完才加载真实登录页换 token
                    val idx = preClearIndex
                    if (idx !in OriginBrowser.TOKEN_ORIGINS.indices) return
                    if (!url.startsWith(OriginBrowser.TOKEN_ORIGINS[idx])) return
                    var advanced = false
                    fun advance() {
                        if (advanced || done) return
                        advanced = true
                        preClearIndex = idx + 1
                        loadPreClearOrLogin()
                    }
                    view.postDelayed({ advance() }, OriginBrowser.CLEAR_TIMEOUT_MS)
                    view.evaluateJavascript(OriginBrowser.CLEAR_JS) { advance() }
                    return
                }
                if (stage == 1 && Uri.parse(url).host == "ywtb.hnxyjf.com") {
                    stage = 2
                    val js = """
                    window.__conductResult='';
                    fetch('/uis/oauth2/token',{method:'POST',
                      headers:{'Content-Type':'application/x-www-form-urlencoded',
                        'Authorization':'Basic '+${JSONObject.quote(xgBasic)}},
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
                            store.put("ywtb_user", user)
                            store.put("ywtb_pass", pass)
                            store.clear("ywtb_refresh")  // refresh_token 从未使用，不再保存
                        } else {
                            // 不记住：清掉此前已存凭证，冷启动不恢复旧账号（0.21.7）
                            store.clear("ywtb_user"); store.clear("ywtb_pass"); store.clear("ywtb_refresh")
                        }
                        stage = 3
                        wv.loadUrl(pageUrl)
                        // 等 $_ts 挑战跑完再注入取数
                        wv.postDelayed({
                            if (done) return@postDelayed
                            // 注入 access_token 前校验当前页确为学工域（0.21.6）
                            if (Uri.parse(wv.url ?: "").host != "xg.eduzhyx.cn") {
                                fail("学工系统页面域名异常，已取消取数"); return@postDelayed
                            }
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
                                                text.length > HttpLimits.LXT_MAX_BYTES ->
                                                    fail("学工系统页面过大，已取消取数，请稍后重试")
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
        loadPreClearOrLogin()
        wv.postDelayed({ if (!done) fail("操行分取数超时（阶段$stage）") }, 60_000)
    }
}


    companion object {
        /** 隐藏 WebView 导航白名单：精确 host + scheme（一网通办上游明文 http，学工只 https）。 */
        fun conductHostAllowed(u: Uri): Boolean = when (u.host?.lowercase()) {
            "ywtb.hnxyjf.com" -> u.scheme == "http" || u.scheme == "https"
            "xg.eduzhyx.cn" -> u.scheme == "https"
            else -> false
        }
        private val IN_FLIGHT = AtomicBoolean(false)
        private val GATE_LOCK = Any()
        @Volatile private var STARTED_AT = 0L
        @Volatile private var LAST_START_AT = 0L
        private const val MIN_INTERVAL_MS = 3_000L
        private const val MAX_WAIT_MS = 75_000L
        private const val STALE_MS = 90_000L
    }
}
