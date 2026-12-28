// 水电启动竞态回归（2026-12-28）：node tests/sd-boot-race.js
// registerDefaultNetworkCallback 立即回调落在 bootApp getState 窗口时，
// refreshWater 推进 reqSeq.sd 使 applySdStartup 判 stale，凭证被藏起装未登录。
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'app/src/main/assets/index.html'), 'utf8');
let pass = 0, fail = 0;
const eq = (l, g, w) => { if (JSON.stringify(g) === JSON.stringify(w)) pass++;
  else { fail++; console.log('FAIL', l, JSON.stringify(g), 'want', JSON.stringify(w)); } };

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

// 静态：门控声明在 onNetworkOnline 之前，置真在 applySdStartup 之后
const declAt = html.indexOf('let bootSdApplied = false');
const onlineAt = html.indexOf('function onNetworkOnline(');
const applyAt = html.indexOf('const sdStartupApplied = applySdStartup(');
const setAt = html.indexOf('bootSdApplied = true');
eq('bootSdApplied 声明存在', declAt >= 0, true);
eq('声明在 onNetworkOnline 之前', declAt < onlineAt, true);
eq('置真在 applySdStartup 之后', setAt > applyAt && applyAt >= 0, true);
eq('onNetworkOnline 含启动门控',
  extract('onNetworkOnline').includes('!bootSdApplied || !settings.autoRefresh'), true);
// 诊断记录字段齐全（只记布尔/原因）
for (const f of ['getStateOk', 'sdBootStale', 'sdStartupApplied', 'sdHasUser', 'sdBlockedReason'])
  eq('诊断记录含 ' + f, html.includes(f + ':'), true);

// 行为：启动中收到网络回调不刷新；启动应用后恢复刷新；关自动刷新仍不刷
const src = extract('onNetworkOnline');
const run = new Function(`
  let bootSdApplied = false;
  const settings = { autoRefresh: true };
  let water = 0, jw = 0;
  function refreshWater() { water++; }
  function refreshJw() { jw++; }
  function jwCache() { return null; }
  const store = { get: () => null };
  ${src}
  onNetworkOnline();
  const duringBoot = water;
  bootSdApplied = true;
  onNetworkOnline();
  const afterBoot = water;
  settings.autoRefresh = false;
  onNetworkOnline();
  return { duringBoot, afterBoot, afterOff: water };
`);
const r = run();
eq('启动中网络回调不刷水电', r.duringBoot, 0);
eq('启动应用后网络回调刷水电', r.afterBoot, 1);
eq('关自动刷新不刷', r.afterOff, 1);

console.log(`sd-boot-race: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
