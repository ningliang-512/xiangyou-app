// UX 五项（0.18.1）：node tests/ux-five.js
// 1 刷新全部+上次同步 2 今日倒计时 3 搜课程/教室 4 长按备忘 5 公告弹窗频率
const fs = require('fs'); const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'app/src/main/assets/index.html'), 'utf8');
const gradle = fs.readFileSync(path.join(__dirname, '..', 'app/build.gradle.kts'), 'utf8');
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
['refreshAllPlan','latestSyncAt','syncAgeLabel','courseTimeState','searchCourses',
 'courseMemoKey','memoKeyFor','memoTextOf','setMemoIn','announceShouldPopup']
  .forEach(n => { (0, eval)(extract(n)); });

// 1) 刷新全部计划：只刷已登录/可刷源
eq('全登录全刷', refreshAllPlan({ jw:true, water:true, conduct:true, lxt:true }),
  ['jw','water','conduct','lxt']);
eq('只教务水电', refreshAllPlan({ jw:true, water:true, conduct:false, lxt:false }),
  ['jw','water']);
eq('都没登录不刷', refreshAllPlan({}), []);
eq('空输入不崩', refreshAllPlan(null), []);
// 上次同步：取最近一次，忽略空/非法
eq('最近同步', latestSyncAt([100, 300, 200]), 300);
eq('忽略空值', latestSyncAt([0, null, undefined, 'x', 50]), 50);
eq('从未同步', latestSyncAt([]), 0);
const NOW = 1000000000000;
eq('刚刚同步', syncAgeLabel(NOW - 30000, NOW), '刚刚同步');
eq('分钟前', syncAgeLabel(NOW - 32 * 60000, NOW), '32分钟前同步');
eq('小时前', syncAgeLabel(NOW - 3 * 3600000, NOW), '3小时前同步');
eq('天前', syncAgeLabel(NOW - 2 * 86400000, NOW), '2天前同步');
eq('尚未同步文案', syncAgeLabel(0, NOW), '尚未同步');
eq('仪表盘刷新全部按钮', html.includes('id="home-refresh-kb">刷新全部'), true);
eq('上次同步显示位', html.includes('id="home-last-sync"'), true);

// 2) 倒计时：节次 08:30,09:25,10:25,11:20
const TIMES = '08:30,09:25,10:25,11:20,14:00';
const c12 = { name:'计算机网络技术', day:1, section:1, endSection:2, detail:['张老师','实验楼407'] };
eq('还有25分钟', courseTimeState(c12, TIMES, 8 * 60 + 5).label, '还有25分钟');
eq('还有1小时', courseTimeState(c12, TIMES, 7 * 60 + 30).label, '还有1小时');
eq('还有1小时5分钟', courseTimeState(c12, TIMES, 7 * 60 + 25).label, '还有1小时5分钟');
eq('刚上课进行中', courseTimeState(c12, TIMES, 8 * 60 + 30).kind, 'now');
eq('第二节进行中', courseTimeState(c12, TIMES, 9 * 60 + 40).label, '进行中');
eq('下课后已结束', courseTimeState(c12, TIMES, 10 * 60 + 25).label, '已结束');
eq('无节次时间不编', courseTimeState(c12, '', 500).label, '');
eq('节次超出不编', courseTimeState({ section:9, endSection:10 }, TIMES, 500).kind, 'unknown');
eq('末节无下一节靠时长', courseTimeState({ section:5, endSection:5 }, TIMES, 14 * 60 + 20).kind, 'now');
eq('末节过时长已结束', courseTimeState({ section:5, endSection:5 }, TIMES, 15 * 60).kind, 'past');
eq('仪表盘卡带倒计时', html.includes("{ src: 'home', countdown: true }"), true);
eq('每分钟走字', html.includes("currentPage === 'home') renderHome()"), true);

// 3) 搜索：课程名/教室/老师，连上合并，排序，空查询
const KB = [
  { name:'计算机网络技术', day:5, section:1, detail:['张老师 1-16周','实验楼407'] },
  { name:'计算机网络技术', day:5, section:2, detail:['张老师 1-16周','实验楼407'] },
  { name:'大学英语', day:1, section:3, detail:['李老师 1-16周','教学楼405'] },
  { name:'高等数学', day:1, section:1, detail:['王老师 1-16周','教学楼407'] },
];
eq('按课程名搜合并连上', searchCourses(KB, '计算机网络').map(x => [x.day, x.section, x.endSection]),
  [[5, 1, 2]]);
eq('按教室搜', searchCourses(KB, '407').map(x => x.name), ['高等数学', '计算机网络技术']);
eq('按老师搜', searchCourses(KB, '李老师').map(x => x.name), ['大学英语']);
eq('无结果', searchCourses(KB, '不存在的课'), []);
eq('空查询不列全部', searchCourses(KB, '  '), []);
eq('空课表不崩', searchCourses(null, '407'), []);
eq('结果上限', searchCourses(KB, '老师', 2).length, 2);
eq('查询页搜索框', html.includes('id="course-search"'), true);
eq('搜索结果点进详情', html.includes('showCourseDetail(window._searchMerged'), true);

// 4) 备忘：定位键、存/读/删、截断、不改原对象
const key = courseMemoKey(c12);
eq('备忘键含定位', key.includes('计算机网络技术|1|1|'), true);
let memos = setMemoIn({}, c12, '  带实验报告  ', 123);
eq('备忘保存去空白', memoTextOf(memos, c12), '带实验报告');
eq('备忘时间戳', memos[key].at, 123);
eq('无备忘为空串', memoTextOf({}, c12), '');
eq('清空即删除', memoTextOf(setMemoIn(memos, c12, '   ', 124), c12), '');
eq('不改原对象', memoTextOf(memos, c12), '带实验报告');
eq('备忘截断500', memoTextOf(setMemoIn({}, c12, 'x'.repeat(600), 1), c12).length, 500);
eq('不同节次不串', memoTextOf(memos, { ...c12, section: 3 }), '');
eq('本地store存备忘', html.includes("store.set('course_memos'"), true);
eq('卡上备忘标记', html.includes('<span class="badge ok">备忘</span>'), true);
eq('长按打开备忘', html.includes('openMemoEditor(x)') && html.includes('550'), true);
eq('详情可编辑备忘', html.includes('id="detail-memo-save"'), true);

// 5) 公告弹窗频率：默认每次 / 仅新公告 / 关闭
eq('默认每次弹', announceShouldPopup('always', 'sig1', 'sig1', ''), true);
eq('未知模式按每次', announceShouldPopup(undefined, 'sig1', 'sig1', ''), true);
eq('本次已弹不重弹', announceShouldPopup('always', 'sig1', '', 'sig1'), false);
eq('仅新公告-新内容弹', announceShouldPopup('new', 'sig2', 'sig1', ''), true);
eq('仅新公告-旧内容不弹', announceShouldPopup('new', 'sig1', 'sig1', ''), false);
eq('仅新公告-首次弹', announceShouldPopup('new', 'sig1', '', ''), true);
eq('关闭弹窗不弹', announceShouldPopup('off', 'sig2', 'sig1', ''), false);
eq('无公告不弹', announceShouldPopup('always', '', '', ''), false);
eq('设置里可改频率', html.includes('id="set-announce-popup"') &&
  html.includes('value="new">仅新公告') && html.includes('value="off">关闭弹窗'), true);
eq('默认保持每次', html.includes("announcePopup: 'always'"), true);

// 版本与日志
eq('版本0.18.1', gradle.includes('versionName = "0.21.18"') && gradle.includes('versionCode = 89'), true);
eq('更新日志0.18.1', html.includes("v:'0.18.1'"), true);

console.log(`ux-five: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
