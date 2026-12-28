// 公告 + 返回键路由栈纯函数测试：node tests/announcement-back.js
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'app/src/main/assets/index.html'), 'utf8');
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
eval(extract('parseAnnouncement'));
eval(extract('announceMdHtml'));
eval(extract('announcementHtml'));
eval(extract('navPush'));
eval(extract('navBack'));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

// --- 公告解析 ---
eq('公告正常', parseAnnouncement('{"title":"标题","body":"内容","date":"2026-12-28","enabled":true}'),
  { title: '标题', body: '内容', date: '2026-12-28' });
eq('公告对象入参', parseAnnouncement({ title: 't', body: 'b' }), { title: 't', body: 'b', date: '' });
eq('公告停用', parseAnnouncement({ title: 't', body: 'b', enabled: false }), null);
eq('公告坏JSON', parseAnnouncement('{oops'), null);
eq('公告空串', parseAnnouncement(''), null);
eq('公告null', parseAnnouncement(null), null);
eq('公告数组', parseAnnouncement('[1,2]'), null);
eq('公告全空字段', parseAnnouncement({ title: '  ', body: '' }), null);
eq('公告非字符串字段', parseAnnouncement({ title: 1, body: { x: 1 } }), null);
eq('公告content别名', parseAnnouncement({ content: '正文' }), { title: '', body: '正文', date: '' });
eq('公告截长', parseAnnouncement({ title: 'x'.repeat(200), body: 'y'.repeat(5000) }).body.length, 4000);
eq('公告404正文', parseAnnouncement('404: Not Found'), null);

// --- 公告渲染（转义，远程内容不进 DOM 原样） ---
const h = announcementHtml({ title: '<script>alert(1)</script>', body: 'a & b', date: '2026-12-28' }, esc);
eq('公告渲染转义', h.includes('<script>'), false);
eq('公告渲染含转义标题', h.includes('&lt;script&gt;'), true);
eq('公告渲染含日期', h.includes('2026-12-28'), true);
eq('公告空渲染', announcementHtml(null, esc), '');

// --- 返回键路由栈 ---
const PRIMARY = ['home', 'campus', 'settings'];
const PARENT = { course: 'home', water: 'campus', conduct: 'campus', detail: 'course' };
// 查询 -> 水电 -> 返回 -> 查询 -> 返回退出
let stack = navPush([], 'campus', 'water', PRIMARY);
eq('进水电压栈', stack, ['campus']);
let r = navBack(stack, 'water', PRIMARY, PARENT);
eq('水电返回查询', [r.action, r.page, r.stack], ['page', 'campus', []]);
eq('查询返回退出', navBack([], 'campus', PRIMARY, PARENT).action, 'exit');
eq('仪表盘返回退出', navBack([], 'home', PRIMARY, PARENT).action, 'exit');
eq('设置返回退出', navBack([], 'settings', PRIMARY, PARENT).action, 'exit');
// 仪表盘 -> 课表 -> 课程详情 -> 逐级返回
stack = navPush([], 'home', 'course', PRIMARY);
stack = navPush(stack, 'course', 'detail', PRIMARY);
eq('详情栈', stack, ['home', 'course']);
r = navBack(stack, 'detail', PRIMARY, PARENT);
eq('详情返回课表', [r.page, r.stack], ['course', ['home']]);
r = navBack(r.stack, 'course', PRIMARY, PARENT);
eq('课表返回仪表盘', [r.page, r.stack], ['home', []]);
eq('仪表盘再返回退出', navBack(r.stack, 'home', PRIMARY, PARENT).action, 'exit');
// 设置 -> 操行 -> 返回设置（上一级不是固定父页）
stack = navPush([], 'settings', 'conduct', PRIMARY);
eq('设置进操行返回设置', navBack(stack, 'conduct', PRIMARY, PARENT).page, 'settings');
// 二级 -> 二级（操行 -> 课表学业进程）返回操行
stack = navPush(navPush([], 'campus', 'conduct', PRIMARY), 'conduct', 'course', PRIMARY);
eq('操行进课表返回操行', navBack(stack, 'course', PRIMARY, PARENT).page, 'conduct');
// 一级切换清栈；同页不压栈；二级页空栈走父页兜底
eq('切一级清栈', navPush(['campus'], 'water', 'settings', PRIMARY), []);
eq('同页不压栈', navPush(['campus'], 'water', 'water', PRIMARY), ['campus']);
eq('水电空栈兜底查询', navBack([], 'water', PRIMARY, PARENT).page, 'campus');
eq('详情空栈兜底课表', navBack([], 'detail', PRIMARY, PARENT).page, 'course');
eq('未知页空栈退出', navBack([], 'nope', PRIMARY, PARENT).action, 'exit');

// --- 静态约束：地址写死原生层、JS 不能传 URL、返回键接线 ---
const annKt = fs.readFileSync(path.join(root,
  'app/src/main/java/com/ning/xiangyou/AnnouncementClient.kt'), 'utf8');
eq('公告URL写死', annKt.includes(
  'https://raw.githubusercontent.com/ningliang-512/xiangyou-app/main/announcement.json'), true);
eq('公告仅HTTPS白名单域名', annKt.includes('u.host in ALLOWED_HOSTS'), true);
const bridgeKt = fs.readFileSync(path.join(root,
  'app/src/main/java/com/ning/xiangyou/Bridge.kt'), 'utf8');
eq('桥方法无URL参数', /fun fetchAnnouncement\(cbId: String\)/.test(bridgeKt), true);
const mainKt = fs.readFileSync(path.join(root,
  'app/src/main/java/com/ning/xiangyou/MainActivity.kt'), 'utf8');
eq('原生返回问JS路由栈', mainKt.includes('window.__handleBack'), true);
eq('公告占位在设置子页', html.includes('id="page-announce"') && html.includes('<div id="announcement"></div>'), true);
eq('仪表盘无公告占位', html.split('id="page-home"')[1].split('</section>')[0].includes('announcement'), false);
eq('公告弹窗存在', html.includes('id="announce-mask"') && html.includes('id="announce-close"'), true);
eq('设置分级子页', ['page-set-remind','page-set-sync'].every(id => html.includes('id="' + id + '"')), true);
eq('设置首页入口', html.includes('data-goto="set-remind"') && html.includes('data-goto="set-sync"') && html.includes('data-goto="announce"'), true);
const sample = JSON.parse(fs.readFileSync(path.join(root, 'announcement.json'), 'utf8'));
eq('仓库公告示例可解析', parseAnnouncement(sample) !== null, true);

console.log(`announcement-back: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
