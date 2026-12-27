// stage-1 items 6-13 纯函数测试：node tests/stage1-6-13.js
const fs = require('fs');
const html = fs.readFileSync(__dirname + '/../app/src/main/assets/index.html', 'utf8');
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
let pass = 0, fail = 0;
function eq(label, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++; else { fail++; console.log('FAIL', label, 'got', g, 'want', w); }
}
eval(extract('foregroundRefreshPlan'));
eval(extract('classifySdError'));
eval(extract('mergePendingNotify'));
eval(extract('calendarSegments'));
eval(extract('calendarWeeksValid'));
eval(extract('waterRoomTotal'));

// 6 A6 前台刷新
const T = 10000000000;
eq('A6 双过期', foregroundRefreshPlan(T, 0, true, T - 31 * 60000, T - 31 * 60000), ['kb', 'water']);
eq('A6 未过期', foregroundRefreshPlan(T, 0, true, T - 10 * 60000, T - 10 * 60000), []);
eq('A6 节流内', foregroundRefreshPlan(T, T - 30000, true, T - 3600000, T - 3600000), []);
eq('A6 自动刷新关', foregroundRefreshPlan(T, 0, false, T - 3600000, T - 3600000), []);
eq('A6 无缓存不刷', foregroundRefreshPlan(T, 0, true, 0, 0), []);
eq('A6 仅水电过期', foregroundRefreshPlan(T, 0, true, T - 60000, T - 3600000), ['water']);

// 7 A4 水电错误分类
eq('A4 auth', classifySdError('水电登录失败：密码错误').kind, 'auth');
eq('A4 auth通知', classifySdError('尚未登录智慧水电').notifyLogin, true);
eq('A4 network不通知登录', classifySdError('智慧水电网络错误：timeout').notifyLogin, false);
eq('A4 network可重试', classifySdError('智慧水电网络错误：x').retryable, true);
eq('A4 http', classifySdError('智慧水电请求失败 HTTP 502').kind, 'http');
eq('A4 parse', classifySdError('智慧水电登录响应不是 JSON（前 80 字：x）').kind, 'parse');
eq('A4 no-room', classifySdError('账号未绑定微信房间：先绑定').kind, 'no-room');
eq('A4 session-changed', classifySdError('水电会话已变更，请重试').kind, 'session-changed');
eq('A4 unknown', classifySdError('???').kind, 'unknown');

// 8 A10 待通知队列
eq('A10 同id只留最新', mergePendingNotify([{ id: 1, title: '旧' }], { id: 1, title: '新' }),
  [{ id: 1, title: '新' }]);
eq('A10 不同id保留', mergePendingNotify([{ id: 1 }], { id: 2 }).length, 2);
eq('A10 非数组队列', mergePendingNotify(null, { id: 3 }), [{ id: 3 }]);
eq('A10 上限20', mergePendingNotify(
  Array.from({ length: 25 }, (_, i) => ({ id: i })), { id: 99 }).length, 20);

// 11 A9 校历分段
const wk = (week, monday) => ({ week, monday });
// 2026-09-07 是周一
const cont2 = [wk(1, '2026-09-07'), wk(2, '2026-09-14'), wk(3, '2026-09-21'), wk(4, '2026-09-28'),
  wk(5, '2026-10-05'), wk(6, '2026-10-12'), wk(7, '2026-10-19'), wk(8, '2026-10-26')];
eq('A9 连续一段', calendarSegments(cont2).map(g => [g.startWeek, g.endWeek]), [[1, 8]]);
eq('A9 断周两段', calendarSegments(cont2.concat([wk(10, '2026-11-09'), wk(11, '2026-11-16')]))
  .map(g => [g.startWeek, g.endWeek]), [[1, 8], [10, 11]]);
eq('A9 有效校历', calendarWeeksValid(cont2), true);
eq('A9 非周一拒绝', calendarWeeksValid(cont2.map((w, i) => i === 0 ? wk(1, '2026-09-08') : w)), false);
eq('A9 间距不对拒绝', calendarWeeksValid(cont2.map((w, i) => i === 7 ? wk(8, '2026-11-02') : w)), false);
eq('A9 重复周拒绝', calendarWeeksValid(cont2.concat([wk(8, '2026-10-26')])), false);
eq('A9 太少拒绝', calendarWeeksValid(cont2.slice(0, 5)), false);

// 12 v2 水电口径
eq('v2 分表明细为准', waterRoomTotal({ meterBalance: '999', walletBalance: '10',
  meters: [{ meterNo: 'E1', meterType: '1', meterBalance: '30' },
           { meterNo: 'W1', meterType: '3', meterBalance: '20' }] }), 60);
eq('v2 重复表去重', waterRoomTotal({ walletBalance: '0',
  meters: [{ meterNo: 'E1', meterType: '1', meterBalance: '30' },
           { meterNo: 'E1', meterType: '1', meterBalance: '30' }] }), 30);
eq('v2 无明细用汇总', waterRoomTotal({ meterBalance: '10.5', walletBalance: '54.16' }), 64.66);
eq('v2 null防护', waterRoomTotal({ meterBalance: null, walletBalance: 'null' }), 0);
eq('v2 无表号不去重', waterRoomTotal({ walletBalance: '0',
  meters: [{ meterBalance: '5' }, { meterBalance: '5' }] }), 10);

console.log(`stage1-6-13: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
