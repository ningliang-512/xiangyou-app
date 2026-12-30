// 0.21.14 审查并入：网页登录 remember 持久化 / WebStorage 同步清 / WebView 释放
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
// P2 WebStorage 按源同步清，不再靠异步 removeItem
eq('操行分deleteOrigin学工', conduct.includes('deleteOrigin("https://xg.eduzhyx.cn")'), true);
eq('操行分deleteOrigin一网通办', conduct.includes('deleteOrigin("http://ywtb.hnxyjf.com")'), true);
eq('操行分无异步removeItem', conduct.includes("localStorage.removeItem"), false);
eq('原系统deleteOrigin', origin.includes('deleteOrigin("https://xg.eduzhyx.cn")'), true);
eq('原系统无异步removeItem', origin.includes("localStorage.removeItem"), false);
eq('不误删主界面存储', conduct.includes('deleteAllData') || origin.includes('deleteAllData'), false);
// P2 MainActivity 销毁释放 WebView
const destroy = main.slice(main.indexOf('override fun onDestroy'));
eq('销毁先置destroyed', destroy.indexOf('destroyed = true') < destroy.indexOf('webView.destroy()'), true);
eq('主WebView停载', destroy.includes('webView.stopLoading()'), true);
eq('主WebView摘桥', destroy.includes('removeJavascriptInterface("Native")'), true);
eq('主WebView移出父容器', destroy.includes('removeView(webView)'), true);
eq('主WebView销毁', destroy.includes('webView.removeAllViews()') && destroy.includes('webView.destroy()'), true);
eq('浮层先关', destroy.includes('jwWebLogin.close()') && destroy.includes('originBrowser.close()'), true);
eq('版本', gradle.includes('versionName = "0.21.14"') && gradle.includes('versionCode = 85'), true);
console.log(`review-02114-web ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
