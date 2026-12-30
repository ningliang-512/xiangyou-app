// 设置五项（0.18.1）：node tests/settings-five.js
// 1 启动页 2 字体大小 3 周末无课隐藏 4 后台刷新频率 5 震动反馈
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'app/src/main/assets/index.html'), 'utf8');
const gradle = fs.readFileSync(path.join(root, 'app/build.gradle.kts'), 'utf8');
const manifest = fs.readFileSync(path.join(root, 'app/src/main/AndroidManifest.xml'), 'utf8');
const kbSync = fs.readFileSync(path.join(root,
  'app/src/main/java/com/ning/xiangyou/KbSync.kt'), 'utf8');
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
['startPageOf','fontScaleOf','visibleKbDays','bgSyncHoursOf','hapticMs']
  .forEach(n => { (0, eval)(extract(n)); });

// 1) 启动页：只认 course，其余回仪表盘
eq('启动课表', startPageOf('course'), 'course');
eq('启动仪表盘', startPageOf('home'), 'home');
eq('非法回仪表盘', startPageOf('settings'), 'home');
eq('空回仪表盘', startPageOf(undefined), 'home');
eq('启动页入口', html.includes('id="set-start-page"'), true);
eq('启动生效接线', html.includes("startPageOf(settings.startPage) === 'course') showPage('course')"), true);

// 2) 字体大小四档缩放
eq('小', fontScaleOf('small'), 0.9);
eq('标准', fontScaleOf('standard'), 1);
eq('大', fontScaleOf('large'), 1.12);
eq('特大', fontScaleOf('xlarge'), 1.25);
eq('非法回标准', fontScaleOf('huge'), 1);
eq('字体入口', html.includes('id="set-font-size"'), true);
eq('字体立即生效', html.includes('document.body.style.zoom = String(fontScaleOf(settings.fontSize))'), true);
eq('启动应用字体', html.includes('applyFontSize();'), true);

// 3) 周末显隐：无课隐藏、有课显示、关开关恒显
eq('周末无课隐藏', visibleKbDays(true, {1:2,2:2,3:2,4:2,5:2,6:0,7:0}), [1,2,3,4,5]);
eq('周六有课显示', visibleKbDays(true, {6:2,7:0}), [1,2,3,4,5,6]);
eq('周日有课显示', visibleKbDays(true, {6:0,7:1}), [1,2,3,4,5,7]);
eq('周末都有课', visibleKbDays(true, {6:1,7:1}), [1,2,3,4,5,6,7]);
eq('关开关恒显', visibleKbDays(false, {6:0,7:0}), [1,2,3,4,5,6,7]);
eq('空计数不崩', visibleKbDays(true, null), [1,2,3,4,5]);
eq('周末开关入口', html.includes('id="set-hide-weekend"'), true);
eq('课表接线', html.includes('visibleKbDays(settings.hideWeekendEmpty !== false, dayCounts)'), true);

// 4) 后台刷新频率：只认 1/3/6/12/24
eq('1小时', bgSyncHoursOf(1), 1);
eq('3小时', bgSyncHoursOf('3'), 3);
eq('6小时', bgSyncHoursOf(6), 6);
eq('12小时', bgSyncHoursOf(12), 12);
eq('24小时', bgSyncHoursOf(24), 24);
eq('非法回3', bgSyncHoursOf(2), 3);
eq('空回3', bgSyncHoursOf(undefined), 3);
eq('频率入口', html.includes('id="set-bg-hours"'), true);
eq('改频率重排', html.includes('renderBgHoursHint(); pushBgSync();'), true);
eq('原生读频率', kbSync.includes('optInt("bgSyncHours", 3)'), true);
eq('原生间隔生效', kbSync.includes('AlarmManager.INTERVAL_HOUR * hours'), true);
eq('原生白名单', kbSync.includes('intArrayOf(1, 3, 6, 12, 24)'), true);

// 5) 震动反馈：关=0，长按30，点按8
eq('关不震', hapticMs(false, 'long'), 0);
eq('关点按不震', hapticMs(false, 'tap'), 0);
eq('长按30', hapticMs(true, 'long'), 30);
eq('点按8', hapticMs(true, 'tap'), 8);
eq('震动入口', html.includes('id="set-vibrate"'), true);
eq('长按走开关', html.includes("haptic('long');"), true);
eq('底栏走开关', html.includes("haptic('tap'); showPage(btn.dataset.page)"), true);
eq('VIBRATE权限', manifest.includes('android.permission.VIBRATE'), true);

// 版本与日志
eq('版本0.18.1', gradle.includes('versionName = "0.21.15"') && gradle.includes('versionCode = 86'), true);
eq('更新日志0.18.1', html.includes("v:'0.18.1'"), true);
eq('默认启动仪表盘', html.includes("startPage: 'home'"), true);
eq('默认周末隐藏开', html.includes('hideWeekendEmpty: true'), true);

console.log(`settings-five: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
