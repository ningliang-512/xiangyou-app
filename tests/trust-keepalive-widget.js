// 信任句/保活引导/小组件过零点/QQ（0.18.3）：node tests/trust-keepalive-widget.js
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'app/src/main/assets/index.html'), 'utf8');
const gradle = fs.readFileSync(path.join(root, 'app/build.gradle.kts'), 'utf8');
const bridge = fs.readFileSync(path.join(root, 'app/src/main/java/com/ning/xiangyou/Bridge.kt'), 'utf8');
const widget = fs.readFileSync(path.join(root, 'app/src/main/java/com/ning/xiangyou/TodayWidget.kt'), 'utf8');
const kbsync = fs.readFileSync(path.join(root, 'app/src/main/java/com/ning/xiangyou/KbSync.kt'), 'utf8');
const manifest = fs.readFileSync(path.join(root, 'app/src/main/AndroidManifest.xml'), 'utf8');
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
// 信任句：四登录卡
eq('信任句数量', (html.match(/trust-line/g) || []).length >= 4, true);
eq('信任句文案', html.includes('密码只加密存在这台手机里，登录时只发给学校系统，不经过开发者服务器'), true);
eq('乐校通信任句', html.includes('乐校通密码不保存，只加密存会话'), true);
// 保活
eq('保活清单', html.includes('通知保活清单') && html.includes('国产系统会杀后台'), true);
eq('不承诺实时', html.includes('不承诺实时'), true);
eq('上次检查占位', html.includes('id="perm-last-check"'), true);
(0, eval)(extract('lastCheckLabel'));
eq('未跑过', lastCheckLabel(0).includes('还没跑过'), true);
const now = new Date(2026, 11, 28, 15, 0).getTime();
eq('今天分钟前', lastCheckLabel(new Date(2026, 11, 28, 14, 30).getTime(), now), '今天 14:30 · 30 分钟前');
eq('昨天', lastCheckLabel(new Date(2026, 11, 27, 9, 5).getTime(), now).startsWith('12月27日 09:05'), true);
eq('原生记录检查', kbsync.includes('KEY_LAST_CHECK') && kbsync.includes('markChecked'), true);
eq('原生暴露检查时间', bridge.includes('lastBgCheckAt'), true);
// 小组件 7 天
(0, eval)(extract('widgetProjection'));
global.mergeSections = l => l;
global.courseInWeek = (x, wk) => x.weeks.includes(wk);
(0, eval)(extract('widgetDaysProjection'));
const courses = [
  { day: 1, section: 1, endSection: 2, name: '周一课', detail: ['', 'A101'], weeks: [17, 18] },
  { day: 2, section: 3, endSection: 4, name: '周二课', detail: ['', 'B202'], weeks: [17] },
];
const days = widgetDaysProjection(courses, 32.1, new Date(2026, 11, 28), d => d.getDate() >= 28 ? 17 : 18);
eq('预存7天', Object.keys(days).length, 7);
eq('周一有课', days['2026-12-28'].body.includes('周一课'), true);
eq('跨年键', !!days['2027-01-01'], true);
eq('原生按日期取', widget.includes('optJSONObject(todayKey)'), true);
eq('过期不显旧课', widget.includes('打开湘邮助手刷新今日课程'), true);
eq('日期变更刷新', widget.includes('ACTION_DATE_CHANGED') && manifest.includes('DATE_CHANGED'), true);
eq('开机刷新小组件', kbsync.includes('TodayWidget.refreshAll'), true);
// QQ
eq('QQ展示', html.includes('作者 QQ：3405662508'), true);
eq('QQ常量', html.includes("AUTHOR_QQ = '3405662508'"), true);
eq('QQ复制按钮', html.includes('id="btn-feedback-qq"'), true);
eq('原生QQ写死', bridge.includes('authorQQ = "3405662508"'), true);
// 版本
eq('版本0.18.3', gradle.includes('versionName = "0.21.18"') && gradle.includes('versionCode = 89'), true);
eq('更新日志0.18.3', html.includes("v:'0.18.3'"), true);
console.log(`trust-keepalive-widget: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
