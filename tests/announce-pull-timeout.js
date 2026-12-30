// 0.21.10：公告抽屉下滑不触发下拉刷新 / 响应上限 / callNative 超时 / S2Diag 降频
// node tests/announce-pull-timeout.js
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'app/src/main/assets/index.html'), 'utf8');
const kt = n => fs.readFileSync(path.join(root, 'app/src/main/java/com/ning/xiangyou', n), 'utf8');
const gradle = fs.readFileSync(path.join(root, 'app/build.gradle.kts'), 'utf8');
let pass = 0, fail = 0;
const eq = (l, g, w) => { if (g === w) pass++; else { fail++; console.log('FAIL', l, 'got', g, 'want', w); } };
function extract(name) {
  const i = html.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('missing ' + name);
  let depth = 0; const j = html.indexOf('{', i);
  for (let k = j; k < html.length; k++) {
    if (html[k] === '{') depth++;
    if (html[k] === '}' && --depth === 0) return html.slice(i, k + 1);
  }
  throw new Error('unbalanced ' + name);
}
['gestureBlockedByOverlay', 'nativeTimeoutMs'].forEach(n => { (0, eval)(extract(n)); });
// NATIVE_TIMEOUT_MS 是 const 对象，extract 只取函数；单独求值对象字面量
const tm = html.match(/const NATIVE_TIMEOUT_MS = (\{[\s\S]*?\});/);
eq('超时表存在', !!tm, true);
(0, eval)('globalThis.NATIVE_TIMEOUT_MS = ' + tm[1] + ';');

eq('抽屉锁定挡手势', gestureBlockedByOverlay(true, false, false), true);
eq('手势在遮罩内挡', gestureBlockedByOverlay(false, true, false), true);
eq('任一弹窗可见挡', gestureBlockedByOverlay(false, false, true), true);
eq('无弹窗放行', gestureBlockedByOverlay(false, false, false), false);
eq('touchstart 查遮罩', html.includes('pulling = window.scrollY <= 0 && !overlayBlocksGesture(e.target)'), true);
eq('touchend 查遮罩', html.includes('if (!t || overlayBlocksGesture(e.target))'), true);
eq('遮罩选择器', html.includes("target.closest('.announce-mask')"), true);

eq('默认超时45s', nativeTimeoutMs('getState'), 45000);
eq('网页登录10min', nativeTimeoutMs('jwWebLogin'), 600000);
eq('下载更新5min', nativeTimeoutMs('downloadUpdate'), 300000);
eq('操行分90s', nativeTimeoutMs('conductFetch'), 90000);
eq('超时删pending', html.includes("delete pending[id];\n      done(reject, new Error('请求超时"), true);
eq('回调清timer', html.includes('if (p.timer) clearTimeout(p.timer)'), true);
eq('同步抛错清理', html.includes('catch (e) { delete pending[id]; clearTimeout(timer); done(reject, e, false); }'), true);

const limits = kt('HttpLimits.kt');
eq('上限工具', limits.includes('readTextCapped') && limits.includes('total > maxBytes'), true);
eq('教务上限4MiB', limits.includes('JW_HTML_MAX_BYTES = 4 * 1024 * 1024'), true);
eq('教务走上限', kt('ChaoxingClient.kt').includes('HttpLimits.readTextCapped(stream, HttpLimits.JW_HTML_MAX_BYTES'), true);
eq('水电走上限', kt('ShuidianClient.kt').includes('HttpLimits.readTextCapped(stream, HttpLimits.SD_MAX_BYTES'), true);
eq('乐校通走上限', kt('LextongClient.kt').includes('HttpLimits.readTextCapped(stream, HttpLimits.LXT_MAX_BYTES'), true);
eq('无裸readText', ['ChaoxingClient.kt', 'ShuidianClient.kt', 'LextongClient.kt']
  .every(n => !kt(n).includes('.readText()')), true);
eq('渲染页上限', kt('RenderFetcher.kt').includes('html.length > HttpLimits.JW_HTML_MAX_BYTES'), true);
eq('操行分上限', kt('ConductFetcher.kt').includes('text.length > HttpLimits.LXT_MAX_BYTES'), true);

const diag = kt('S2Diag.kt');
eq('生产降频开关', diag.includes('!BuildConfig.DEBUG && isRoutine(event, result)'), true);
eq('常规事件分类', diag.includes('event == "apply_before"') && diag.includes('event == "persistLock"'), true);
eq('失败不降频', diag.includes('(event == "apply_after" && result == "RETURNED")'), true);
eq('启动去重', diag.includes('startupRecorded.compareAndSet(false, true)'), true);
eq('暂停确认保留', diag.includes('pauseConfirmation') && diag.includes('appendSynced(text, allowRotation = false)'), true);

eq('版本', gradle.includes('versionName = "0.21.15"') && gradle.includes('versionCode = 86'), true);
eq('日志', html.includes("v:'0.21.10'") && html.includes('公告抽屉打开时下滑误触发下拉刷新'), true);
console.log(`announce-pull-timeout ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
