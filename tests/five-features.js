// 0.16.0 五项：node tests/five-features.js
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'app/src/main/assets/index.html'), 'utf8');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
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
['examCountdownModel','trendModel','buildClassWindows','exportGridModel']
  .forEach(n => { (0, eval)(extract(n)); });

// 1 考试倒计时卡
eq('今天', examCountdownModel({ row: {}, days: 0 }),
  { big: '今天', unit: '', label: '下一场考试 · 就是今天', urgent: true });
eq('明天', examCountdownModel({ row: {}, days: 1 }).label, '下一场考试 · 明天');
eq('3天urgent', examCountdownModel({ row: {}, days: 3 }).urgent, true);
eq('10天不urgent', examCountdownModel({ row: {}, days: 10 }),
  { big: '10', unit: '天后', label: '下一场考试', urgent: false });
eq('无考试null', examCountdownModel(null), null);
eq('hero样式', html.includes('class="exam-hero'), true);
eq('hero反色', html.includes('.exam-hero {') && html.includes('background:var(--panel)'), true);

// 2 成绩后台检测
const kb = read('app/src/main/java/com/ning/xiangyou/KbSync.kt');
eq('runGradesOnce', kb.includes('fun runGradesOnce'), true);
eq('成绩路径', kb.includes('/admin//xsd/xsdcjcx/qbcjcx'), true);
eq('首次不弹', kb.includes('prev != null && prev != fp'), true);
eq('受开关控制', kb.includes('settingOn(store, "notifyGrade")'), true);
eq('receiver调用', kb.includes('KbSync.runGradesOnce'), true);
eq('hint后台文案', html.includes('后台约每 3 小时查一次，出新成绩弹通知'), true);

// 3 导出课表图
const cells = exportGridModel([
  { day: 1, section: 1, name: '数学', detail: ['张三', '教学楼101'], weeks: [1, 2] },
  { day: 1, section: 2, name: '数学', detail: ['张三', '教学楼101'], weeks: [1, 2] },
  { day: 3, section: 5, name: '英语', detail: ['李四', '教学楼202'], weeks: [2] },
  { day: 5, section: 7, name: '体育', detail: [], weeks: [1] }
], 1);
eq('导出合并连堂+周过滤', cells.map(c => [c.day, c.section, c.endSection, c.name]),
  [[1, 1, 2, '数学'], [5, 7, 7, '体育']]);
eq('导出按钮', html.includes('id="jw-export-img"'), true);
const bridge = read('app/src/main/java/com/ning/xiangyou/Bridge.kt');
eq('存相册', bridge.includes('MediaStore.Images.Media'), true);
eq('分享面板', bridge.includes('Intent.ACTION_SEND'), true);

// 4 水电趋势
const t0 = new Date(2026, 11, 25, 10).getTime();
const hist = [
  { t: t0, total: 50 }, { t: t0 + 3600000, total: 48 },
  { t: t0 + 86400000, total: 45 }, { t: t0 + 90000000, total: 65 },
  { t: t0 + 172800000, total: 63.5 }
];
const tm = trendModel(hist);
eq('趋势每日消耗', tm.days.map(d => d.usage), [2, 3, 1.5]);
eq('趋势总用量', tm.totalUsage, 6.5);
eq('趋势日均', tm.avg, 2.17);
eq('趋势折线点', tm.points.length, 5);
eq('趋势minmax', [tm.min, tm.max, tm.last], [45, 65, 63.5]);
eq('趋势空', trendModel([]).days, []);
eq('趋势SVG', html.includes('trend-svg'), true);

// 5 上课勿扰
const monday = new Date(2026, 11, 28); monday.setHours(0, 0, 0, 0); // 周一
const windows = buildClassWindows([
  { day: 1, section: 1, name: '数学', weeks: [17] },
  { day: 1, section: 2, name: '数学', weeks: [17] },
  { day: 1, section: 5, name: '英语', weeks: [17] }
], { now: monday.getTime(), sectionTimes: ['08:30','09:25','10:25','11:20','14:00'],
     anchorMonday: monday.getTime(), anchorWeek: 17 });
eq('勿扰窗口合并连堂', windows.length, 2);
eq('勿扰首窗起止', [new Date(windows[0].start).getHours() + ':' + new Date(windows[0].start).getMinutes(),
  new Date(windows[0].end).getHours() + ':' + new Date(windows[0].end).getMinutes()],
  ['8:30', '10:10']);
eq('勿扰无节次时间为空', buildClassWindows([{ day: 1, section: 1, weeks: [17] }],
  { now: monday.getTime(), sectionTimes: [], anchorMonday: monday.getTime(), anchorWeek: 17 }), []);
eq('勿扰开关', html.includes('id="set-class-dnd"'), true);
eq('勿扰默认关', html.includes('classDnd: false'), true);
const dnd = read('app/src/main/java/com/ning/xiangyou/ClassDnd.kt');
eq('勿扰优先模式', dnd.includes('INTERRUPTION_FILTER_PRIORITY'), true);
eq('勿扰只恢复自己的', dnd.includes('KEY_PREV_FILTER'), true);
const manifest = read('app/src/main/AndroidManifest.xml');
eq('勿扰权限声明', manifest.includes('ACCESS_NOTIFICATION_POLICY'), true);
eq('勿扰receiver', manifest.includes('.ClassDndReceiver'), true);
eq('权限页勿扰行', html.includes("title: '勿扰权限'"), true);

// 版本
const gradle = read('app/build.gradle.kts');
eq('版本0.18.1', gradle.includes('"0.21.15"') && gradle.includes('versionCode = 86'), true);
eq('更新日志0.16.0', html.includes("v:'0.16.0'"), true);

console.log(`five-features: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
