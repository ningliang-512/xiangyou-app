// UX 六项：node tests/ux-six.js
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
const eq = (l, g, w) => { if (JSON.stringify(g) === JSON.stringify(w)) pass++;
  else { fail++; console.log('FAIL', l, JSON.stringify(g), 'want', JSON.stringify(w)); } };
['darkModeOn','pullRefreshDecision','swipeWeekDelta','skeletonHtml','widgetProjection','courseDetailRows']
  .forEach(n => { (0, eval)(extract(n)); });
// 深色：跟随系统/手动
eq('系统深色', darkModeOn('system', true), true);
eq('系统浅色', darkModeOn('system', false), false);
eq('手动深色', darkModeOn('dark', false), true);
eq('手动浅色压系统', darkModeOn('light', true), false);
eq('深色CSS变量', html.includes('html[data-theme="dark"]'), true);
eq('设置深色开关', html.includes('id="set-dark-mode"'), true);
// 下拉刷新
eq('下拉达阈值', pullRefreshDecision(130, 0, false), true);
eq('下拉不足', pullRefreshDecision(40, 0, false), false);
eq('已滚动不触发', pullRefreshDecision(130, 100, false), false);
eq('忙碌不触发', pullRefreshDecision(130, 0, true), false);
// 滑切周
eq('左滑下周', swipeWeekDelta(-90, 10), 1);
eq('右滑上周', swipeWeekDelta(90, 10), -1);
eq('竖滑不切', swipeWeekDelta(-90, 90), 0);
eq('短滑不切', swipeWeekDelta(-30, 0), 0);
// 骨架屏
eq('骨架3行', (skeletonHtml(3).match(/class="skel"/g) || []).length, 3);
eq('骨架上限6', (skeletonHtml(99).match(/class="skel"/g) || []).length, 6);
// 小组件投影：今日课+水电
const proj = widgetProjection(
  [{ name:'计算机网络技术', section:1, endSection:2, detail:['张老师','实验楼407'] },
   { name:'大学英语', section:3, endSection:4, detail:['李老师','教学楼405'] }], 32.1, '12月28日');
eq('小组件标题', proj.title, '今日课程 · 12月28日');
eq('小组件课程行', proj.body.includes('第1-2节 计算机网络技术 · 实验楼407'), true);
eq('小组件水电', proj.footer, '水电余额 ¥32.10');
eq('没课文案', widgetProjection([], null, '').body, '今天没课');
eq('水电未登录', widgetProjection([], null, '').footer, '水电未登录');
eq('投影写入原生', html.includes('Native.setWidgetData(JSON.stringify(Object.assign({}, days[todayKey], { days, date: todayKey, updatedAt: Date.now() })))'), true);
// 课程详情字段
const rows = courseDetailRows({ name:'x', campus:'主校区', day:1, section:1, endSection:2,
  detail:['张老师 1-16周','实验楼407'], weeks:[1,2], sourcePosition:'A1' });
eq('详情教师', rows[3][1], '张老师 1-16周');
eq('详情教室', rows[4][1], '实验楼407');
eq('详情周次', rows[5][1], '第1周、第2周');
eq('详情缺字段不编', courseDetailRows({ section:1, endSection:1 })[4][1], '—');
eq('仪表盘卡可点详情', html.includes("querySelectorAll('#home-next-course .course-card')"), true);
console.log(`ux-six: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
