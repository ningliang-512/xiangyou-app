// 回归：2026-12-28 真机两 bug
// 1) 大退后数据/登录态全没 -> 业务缓存写入必须同步落盘（commit），不能 apply 异步
// 2) 阈值10、余额30仍报偏低 -> 低余额只按总余额判，不按分表判
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'app/src/main/assets/index.html'), 'utf8');
const crypto = fs.readFileSync(path.join(root, 'app/src/main/java/com/ning/xiangyou/CryptoStore.kt'), 'utf8');
let pass = 0, fail = 0;
function ok(label, cond) { if (cond) pass++; else { fail++; console.log('FAIL', label); } }

// 1) put/clear 同步落盘：s2ApplyObserved 内必须是 commit，不得残留 ed.apply()
const seg = crypto.slice(crypto.indexOf('private fun s2ApplyObserved'),
  crypto.indexOf('private fun s2SideOfKey'));
ok('put/clear 走 commit 同步落盘', seg.includes('ed.commit()'));
ok('put/clear 无 apply 异步写', !seg.includes('ed.apply()'));

// 2) 低余额口径：仪表盘/详情/通知都只比总余额与 settings.lowThreshold
ok('仪表盘 waterLow 只看总余额',
  html.includes('waterLow = total < settings.lowThreshold;'));
ok('仪表盘不再按分表判偏低', !html.includes('labels.some(k => sums[k] < settings.lowThreshold)'));
ok('双卡不再按分表判偏低', !html.includes('sums[k] < settings.lowThreshold'));
ok('详情页不再按分表判偏低', !html.includes('v < low') && !html.includes('w < low'));
ok('详情页 totalLow 按总余额', html.includes('const totalLow = total < low;'));
ok('通知按总余额', html.includes('settings.notifyLow && total < settings.lowThreshold'));

// 逻辑模拟：总30（电28+水2）、阈值10 -> 不偏低；总8 -> 偏低
const isLow = (total, threshold) => total < threshold;
ok('总30阈值10不偏低', isLow(30, 10) === false);
ok('总8阈值10偏低', isLow(8, 10) === true);

console.log(`cache-lowbalance: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
