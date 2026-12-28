// 节次时间预填测试：node tests/section-times-prefill.js
const fs = require('fs'); const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'app/src/main/assets/index.html'), 'utf8');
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
  if (JSON.stringify(got) === JSON.stringify(want)) pass++;
  else { fail++; console.log('FAIL', label, 'got', JSON.stringify(got), 'want', JSON.stringify(want)); }
}
const m = html.match(/const DEFAULT_SECTION_TIMES = '([^']+)'/);
eq('默认作息存在', !!m, true);
const DEFAULT_SECTION_TIMES = m[1];
eq('12节时间', DEFAULT_SECTION_TIMES.split(',').length, 12);
eq('第1节08:30', DEFAULT_SECTION_TIMES.split(',')[0], '08:30');
eq('第12节21:15', DEFAULT_SECTION_TIMES.split(',')[11], '21:15');
eval(extract('prefillSectionTimes'));
eval(extract('parseExamDate'));
eval(extract('buildReminders'));
let s = { sectionTimes: '' };
eq('空且未手改预填', prefillSectionTimes(s), true);
eq('预填值', s.sectionTimes, DEFAULT_SECTION_TIMES);
s = { sectionTimes: '07:00,08:00' };
eq('手改过不覆盖', prefillSectionTimes(s), false);
eq('手改值保留', s.sectionTimes, '07:00,08:00');
s = { sectionTimes: '', sectionTimesTouched: true };
eq('手动清空不回填', prefillSectionTimes(s), false);
eq('清空保留', s.sectionTimes, '');
// 预填后课程提醒可排：第17周周一第1节 08:30，提前15分钟
const r = buildReminders(
  [{ name: '计算机网络技术', day: 1, section: 1, weeks: [17], detail: ['实验楼407'] }], [],
  { now: new Date(2026, 11, 28, 7, 0).getTime(),
    sectionTimes: DEFAULT_SECTION_TIMES.split(','),
    courseLead: 15, notifyCourse: true, notifyExamSoon: true,
    anchorMonday: new Date(2026, 11, 21).getTime(), anchorWeek: 16 });
eq('预填后提醒可排', r.length, 1);
eq('提醒时刻08:15', r[0] && r[0].at, new Date(2026, 11, 28, 8, 15).getTime());
console.log(`section-times-prefill: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
