// P0-3 测试基础：从 index.html 提取纯函数做断言，node tests/run-tests.js
const fs = require('fs');
const html = fs.readFileSync(__dirname + '/../app/src/main/assets/index.html', 'utf8');
function extract(name) {
  const i = html.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('missing ' + name);
  let depth = 0, j = html.indexOf('{', i);
  for (let k = j; k < html.length; k++) {
    if (html[k] === '{') depth++;
    if (html[k] === '}' && --depth === 0) return html.slice(i, k + 1);
  }
  throw new Error('unbalanced ' + name);
}
eval(extract('parseWeeks'));
eval(extract('parseExamDate'));
let pass = 0, fail = 0;
function eq(label, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++; else { fail++; console.log('FAIL', label, 'got', g, 'want', w); }
}
// 课表周次解析（真实规格样本）
eq('单周', parseWeeks('教师 11-13(单)周 教室'), [11, 13]);
eq('单周号', parseWeeks('12周'), [12]);
eq('逗号段', parseWeeks('8,15-16周'), [8, 15, 16]);
eq('逗号段2', parseWeeks('9,17-19周'), [9, 17, 18, 19]);
eq('双周', parseWeeks('2-10(双)周'), [2, 4, 6, 8, 10]);
eq('无周次', parseWeeks('本部 课程名 教师 教室'), null);
eq('空串', parseWeeks(''), null);
// 考试日期解析
eq('标准日期', parseExamDate('2027-01-15')?.getTime(), new Date(2027, 0, 15).getTime());
eq('斜杠日期', parseExamDate('2027/1/5')?.getDate(), 5);
eq('中文日期', parseExamDate('2027年1月15日')?.getDate(), 15);
eq('非法日期', parseExamDate('2027-02-30'), null);
eq('空日期', parseExamDate(''), null);
eq('无日期文本', parseExamDate('待定'), null);
// --- 追加：连上合并 / 水电合计 / 空数据防护 ---
eval(extract('mergeSections'));
const c1 = { name: '高数', detail: ['本部', '张老师 1-16周'], section: 1 };
const c2 = { name: '高数', detail: ['本部', '张老师 1-16周'], section: 2 };
const c3 = { name: '英语', detail: ['本部', '李老师 1-16周'], section: 3 };
eq('连上合并', mergeSections([c1, c2, c3]).map(x => [x.name, x.section, x.endSection]),
   [['高数', 1, 2], ['英语', 3, 3]]);
eq('空课表', mergeSections([]), []);
const totalOf = rooms => rooms.reduce((s, r) =>
  s + (parseFloat(r.meterBalance) || 0) + (parseFloat(r.walletBalance) || 0), 0);
eq('水电合计', totalOf([{ meterBalance: '10.5', walletBalance: '54.16' }]), 64.66);
eq('水电null防护', totalOf([{ meterBalance: null, walletBalance: 'null' }]), 0);
eq('水电空数组', totalOf([]), 0);
// --- 追加：N3 账号归属门控 ---
eval(extract('jwCacheVisible'));
eq('N3同账号可见', jwCacheVisible({ owner: '2026001' }, '2026001'), true);
eq('N3换号不可见', jwCacheVisible({ owner: '2026001' }, '2026002'), false);
eq('N3旧缓存迁移可见', jwCacheVisible({ data: [] }, '2026001'), true);
eq('N3无当前账号隐藏带owner缓存', jwCacheVisible({ owner: '2026001' }, ''), false);
eq('N3空缓存', jwCacheVisible(null, '2026001'), false);
eval(extract('jwRequestStale'));
eq('N3同账号同序号有效', jwRequestStale(3, 3, '2026001', '2026001'), false);
eq('N3换号后旧请求失效', jwRequestStale(3, 3, '2026001', '2026002'), true);
eq('N3序号递增后旧请求失效', jwRequestStale(3, 4, '2026001', '2026001'), true);
eq('N3换号且序号递增失效', jwRequestStale(3, 4, '2026001', '2026002'), true);
eval(extract('jwCanRefresh'));
eq('N3正常状态可刷新', jwCanRefresh(false), true);
eq('N3退出门控禁止刷新', jwCanRefresh(true), false);
// --- 追加：跨重启退出意图状态转换 ---
eval(extract('jwLogoutPending'));
eval(extract('jwGateAfter'));
eq('N3无意图重启不门控', jwLogoutPending(null, false), false);
eq('N3仅JS意图重启门控', jwLogoutPending({ at: 1 }, false), true);
eq('N3仅原生标记重启门控', jwLogoutPending(null, true), true);
eq('N3退出开始关门控', jwGateAfter('logout-start', false), true);
eq('N3退出成功仍关门控', jwGateAfter('logout-success', true), true);
eq('N3退出失败仍关门控', jwGateAfter('logout-failure', true), true);
eq('N3带意图重启关门控', jwGateAfter('restart-pending', false), true);
eq('N3干净重启开门控', jwGateAfter('restart-clean', false), false);
eq('N3登录成功解除门控', jwGateAfter('login-success', true), false);
eq('N3登录失败保持门控', jwGateAfter('login-failure', true), true);
eq('N3登录失败不误关正常门控', jwGateAfter('login-failure', false), false);
// 完整链：退出失败 -> 重启(带意图) -> 登录失败 -> 登录成功
let gate = jwGateAfter('logout-start', false);
gate = jwGateAfter('logout-failure', gate);
gate = jwGateAfter('restart-pending', false);
gate = jwGateAfter('login-failure', gate);
eq('N3退出失败链重启后仍门控', gate, true);
gate = jwGateAfter('login-success', gate);
eq('N3退出失败链登录成功解除', gate, false);
console.log(`tests2: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
