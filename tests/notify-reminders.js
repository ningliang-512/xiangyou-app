// 课程/考试提醒纯函数测试：node tests/notify-reminders.js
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
eval(extract('parseExamDate'));
eval(extract('buildReminders'));
// 锚点：2026-12-21 周一 = 第16周；now = 2026-12-28 周一 07:00（第17周）
const anchorMonday = new Date(2026, 11, 21).getTime();
const now = new Date(2026, 11, 28, 7, 0).getTime();
const base = { now, sectionTimes: ['8:00','8:55','10:00'], courseLead: 15,
  notifyCourse: true, notifyExamSoon: true, anchorMonday, anchorWeek: 16 };
const courses = [
  { name: '计算机网络技术', day: 1, section: 1, weeks: [17], detail: ['实验楼407'] },
  { name: '上周的课', day: 1, section: 2, weeks: [16], detail: [] },
  { name: '无节次时间', day: 1, section: 9, weeks: [17], detail: [] },
];
let r = buildReminders(courses, [], base);
eq('课程提醒只排本周有时间的', r.length, 1);
eq('课程提醒提前15分钟', r[0].at, new Date(2026, 11, 28, 7, 45).getTime());
eq('课程提醒标题', r[0].title, '课程提醒：计算机网络技术');
eq('关课程开关不排', buildReminders(courses, [], { ...base, notifyCourse: false }).length, 0);
eq('无节次时间不排', buildReminders(courses, [], { ...base, sectionTimes: [] }).length, 0);
const exams = [{ '课程': 'Python安全开发', '日期': '2027-01-06', '场次': '第1场', '考场': '教学楼405' },
               { '课程': '日期坏', '日期': '待定' }];
r = buildReminders([], exams, base);
eq('考试两条提醒', r.length, 2);
eq('考试前一天20点', r[0].at, new Date(2027, 0, 5, 20, 0).getTime());
eq('考试当天7点半', r[1].at, new Date(2027, 0, 6, 7, 30).getTime());
eq('关考试开关不排', buildReminders([], exams, { ...base, notifyExamSoon: false }).length, 0);
eq('过去的不排', buildReminders([], exams, { ...base, now: new Date(2027, 0, 7).getTime() }).length, 0);
console.log(`notify-reminders: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
