// 0.21.16 审查并入：网页登录 remember 持久化 / WebStorage 同步清 / WebView 释放
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const jw = read('app/src/main/java/com/ning/xiangyou/JwWebLogin.kt');
const conduct = read('app/src/main/java/com/ning/xiangyou/ConductFetcher.kt');
const origin = read('app/src/main/java/com/ning/xiangyou/OriginBrowser.kt');
const main = read('app/src/main/java/com/ning/xiangyou/MainActivity.kt');
const kb = read('app/src/main/java/com/ning/xiangyou/KbSync.kt');
const gradle = read('app/build.gradle.kts');
let pass = 0, fail = 0;
const eq = (n, a, b) => { if (a === b) pass++; else { fail++; console.log('FAIL', n, a, b); } };
// P1 remember：勾选才存 Cookie，身份仍未核验，密码不落盘
eq('remember存Cookie', jw.includes('if (remember) cookieJson else null, remember'), true);
eq('身份仍web-unverified', jw.includes('tx, "web-unverified", null,'), true);
eq('不再无条件清', jw.includes('"web-unverified", null, null, false'), false);
eq('回 remembered', jw.includes('.put("remembered", remember)'), true);
// 冷启动恢复未核验会话但不设可信 owner；后台同步不进未核验
eq('冷启动未核验分支', main.includes('userRead.value == "web-unverified"'), true);
eq('KbSync跳过未核验', (kb.match(/user == "web-unverified"/g) || []).length, 2);
// P2 token 清理：removeItem 回调后 destroy + 超时兜底 + 打开先清
const finishBody = conduct.slice(conduct.indexOf('fun finish('),
  conduct.indexOf('fun fail('));
eq('操行分等回调才销毁', finishBody.includes(
  'evaluateJavascript(OriginBrowser.CLEAR_JS) { destroyOnce() }'), true);
eq('操行分超时兜底', finishBody.indexOf('postDelayed({ destroyOnce() }') > -1
  && finishBody.indexOf('postDelayed({ destroyOnce() }')
  < finishBody.indexOf('evaluateJavascript(OriginBrowser.CLEAR_JS)'), true);
eq('操行分销毁在destroyOnce内', finishBody.indexOf('fun destroyOnce()') > -1
  && finishBody.indexOf('fun destroyOnce()') < finishBody.indexOf('wv.destroy()'), true);
eq('操行分打开先清stage0', conduct.includes('var stage = 0')
  && conduct.includes('loadPreClearOrLogin()'), true);
const conductPre = conduct.slice(conduct.indexOf('fun loadPreClearOrLogin()'),
  conduct.indexOf('wv.webViewClient'));
eq('操行分清完才加载登录页', conductPre.indexOf('loadDataWithBaseURL(') > -1
  && conductPre.indexOf('loadDataWithBaseURL(') < conductPre.indexOf('wv.loadUrl('), true);
eq('原系统等回调才销毁', origin.includes('evaluateJavascript(CLEAR_JS) { destroyOnce() }'), true);
eq('不用deleteOrigin整源删', conduct.includes('deleteOrigin') || origin.includes('deleteOrigin')
  || conduct.includes('deleteAllData') || origin.includes('deleteAllData'), false);
// P2 MainActivity 销毁释放 WebView
const destroy = main.slice(main.indexOf('override fun onDestroy'));
eq('销毁先置destroyed', destroy.indexOf('destroyed = true') < destroy.indexOf('webView.destroy()'), true);
eq('主WebView停载', destroy.includes('webView.stopLoading()'), true);
eq('主WebView摘桥', destroy.includes('removeJavascriptInterface("Native")'), true);
eq('主WebView移出父容器', destroy.includes('removeView(webView)'), true);
eq('主WebView销毁', destroy.includes('webView.removeAllViews()') && destroy.includes('webView.destroy()'), true);
eq('浮层先关', destroy.includes('jwWebLogin.close()') && destroy.includes('originBrowser.close()'), true);
eq('版本', gradle.includes('versionName = "0.21.16"') && gradle.includes('versionCode = 87'), true);
console.log(`review-02114-web ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
