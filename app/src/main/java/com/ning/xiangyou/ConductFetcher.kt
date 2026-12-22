package com.ning.xiangyou

import android.annotation.SuppressLint
import android.app.Activity
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import org.json.JSONObject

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
    domKeywords: List<String> = listOf("操行", "德育", "总分")) {
    if (BuildConfig.XG_CLIENT_BASIC.isBlank()) {
        reply(cbId, JSONObject().put("ok", false)
            .put("error", "本地未配置 OAuth 客户端凭证（secrets.properties），无法接入操行分"))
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
                            store.put("ywtb_user", user)
                            store.put("ywtb_pass", pass)
                            store.put("ywtb_refresh", tokenData?.optString("refresh_token").orEmpty())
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

}
