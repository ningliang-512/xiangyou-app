// 0.16.1 一键跳转原系统隔离：node tests/origin-jump.js
const fs = require('fs');
const html = fs.readFileSync('app/src/main/assets/index.html', 'utf8');
const origin = fs.readFileSync('app/src/main/java/com/ning/xiangyou/OriginBrowser.kt', 'utf8');
const bridge = fs.readFileSync('app/src/main/java/com/ning/xiangyou/Bridge.kt', 'utf8');
const main = fs.readFileSync('app/src/main/java/com/ning/xiangyou/MainActivity.kt', 'utf8');
const gradle = fs.readFileSync('app/build.gradle.kts', 'utf8');
let pass = 0, fail = 0;
const eq = (n, a, b) => { if (a === b) pass++; else { fail++; console.log('FAIL', n, a, b); } };

// 入口：查询页 3 + 设置账号行 3
eq('origin按钮7个', (html.match(/data-origin="(jw|sd|ywtb)"/g) || []).length, 7);
eq('内页原系统按钮', (html.match(/class="origin-btn"/g) || []).length, 3);
eq('查询页无原系统按钮', html.slice(html.indexOf('id="page-campus"'), html.indexOf('id="page-course"')).includes('data-origin'), false);
eq('设置原系统按钮', (html.match(/class="acct-origin-btn"/g) || []).length, 3);
eq('JS只传枚举', html.includes("callNative('openOrigin', el.dataset.origin)"), true);
eq('JS不传URL', /openOrigin'[^)]*https?:/.test(html), false);

// 原生白名单写死
eq('教务地址写死', origin.includes('ChaoxingClient.BASE + "/admin"'), true);
eq('水电地址写死', origin.includes('ShuidianClient.BASE'), true);
eq('一网通办地址写死', origin.includes('ywtb.hnxyjf.com'), true);
eq('未知目标拒绝', bridge.includes('OriginBrowser.targetOf(target)') && bridge.includes('未知目标'), true);
eq('导航白名单', origin.includes('hostAllowed(t, u.host)'), true);
eq('SSL不绕过', origin.includes('handler.cancel()'), true);

// 隔离：无JS桥、不回写、关闭清理、网页登录冲突拦截
eq('无JS桥', /\.addJavascriptInterface\(/.test(origin), false);
eq('不回写存储', /store\.put|persistJw|restore\(/.test(origin), false);
eq('只读注入快照', origin.includes('snapshotCookies()'), true);
eq('一网通办不注入token', origin.includes('Target.YWTB -> Unit'), true);
eq('关闭清域Cookie', origin.includes('clearDomainCookies(t)'), true);
// token 清理真验：removeItem 回调后才 destroy + 超时兜底 + 打开先清
const closeBody = origin.slice(origin.indexOf('fun close()'), origin.indexOf('private fun destroyWebView'));
eq('清token用removeItem', origin.includes("localStorage.removeItem('uisAccessToken')"), true);
eq('不用deleteOrigin整源删', origin.includes('deleteOrigin') || origin.includes('deleteAllData'), false);
eq('关闭等回调才销毁', closeBody.includes('evaluateJavascript(CLEAR_JS) { destroyOnce() }'), true);
eq('关闭超时兜底销毁', closeBody.indexOf('postDelayed({ destroyOnce() }, CLEAR_TIMEOUT_MS)')
  > -1 && closeBody.indexOf('postDelayed({ destroyOnce() }, CLEAR_TIMEOUT_MS)')
  < closeBody.indexOf('evaluateJavascript(CLEAR_JS)'), true);
eq('关闭不直接destroy', /wv\.destroy\(\)/.test(closeBody), false);
eq('销毁只在destroyWebView', (origin.match(/\.destroy\(\)/g) || []).length, 1);
const preClear = origin.slice(origin.indexOf('private fun loadPreClearOrTarget'),
  origin.indexOf('private fun injectSessionCookies'));
eq('打开先清三源', ['http://ywtb.hnxyjf.com', 'https://ywtb.hnxyjf.com', 'https://xg.eduzhyx.cn']
  .every(o => origin.includes('"' + o + '"')), true);
eq('预清空白页同源', preClear.includes('loadDataWithBaseURL(')
  && preClear.includes('TOKEN_ORIGINS[idx]'), true);
eq('清完才加载真实页', preClear.indexOf('loadDataWithBaseURL(') > -1
  && preClear.indexOf('loadDataWithBaseURL(') < preClear.indexOf('wv.loadUrl(t.url)'), true);
eq('预清回调推进', origin.includes('view.evaluateJavascript(CLEAR_JS) { advance() }'), true);
eq('预清超时兜底', origin.includes('CLEAR_TIMEOUT_MS * 3'), true);
eq('一网通办打开走预清', origin.includes('preClearIndex = 0')
  && origin.includes('loadPreClearOrTarget(wv, t, gen)'), true);
eq('网页登录中拦截', bridge.includes('jwWebLogin().isOpen'), true);
eq('返回键先浮层', main.indexOf('originBrowser.handleBack()') < main.indexOf('jwWebLogin.isOpen'), true);
eq('关文件访问', origin.includes('allowFileAccess = false'), true);

eq('版本0.18.1', gradle.includes('"0.21.18"') && gradle.includes('versionCode = 89'), true);
eq('更新日志0.16.1', html.includes("v:'0.16.1'"), true);
console.log(`origin-jump: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
