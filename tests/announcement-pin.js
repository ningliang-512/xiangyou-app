// 公告置顶+往期（0.19.0）：node tests/announcement-pin.js
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'app/src/main/assets/index.html'), 'utf8');
const gradle = fs.readFileSync(path.join(root, 'app/build.gradle.kts'), 'utf8');
const ann = JSON.parse(fs.readFileSync(path.join(root, 'announcement.json'), 'utf8'));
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
eval(extract('announceSigOf'));
eval(extract('parseAnnouncements'));
eval(extract('announceMdHtml'));
eval(extract('announcementHtml'));
eval(extract('announceMonthOf')); eval(extract('announcementListHtml'));
eval(extract('announceShouldPopup'));
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const pin = { title:'湘邮助手使用说明', body:'说明正文', date:'2026-12-28', enabled:true };
const newer = { title:'新公告', body:'新内容', date:'2026-12-29', enabled:true };
const older = { title:'旧公告', body:'旧内容', date:'2026-12-27', enabled:true };

// 当前状态：只有置顶，最新=置顶本身，列表只出现一次
let d = parseAnnouncements({ ...pin, pinned: pin, items: [] });
eq('仅置顶最新=置顶', d.latest.title, '湘邮助手使用说明');
eq('仅置顶items空', d.items, []);
eq('仅置顶折叠一行', (announcementListHtml(d, esc).match(/announce-row"/g) || []).length, 1);
eq('置顶徽标', announcementListHtml(d, esc).includes('>置顶<'), true);

// 发新公告后：置顶在上，新公告其次，往期在下；弹窗最新=新公告
d = parseAnnouncements({ ...newer, pinned: pin, items: [newer, older] });
eq('最新是新公告', d.latest.title, '新公告');
eq('列表顺序置顶>新>旧',
  ['湘邮助手使用说明','新公告','旧公告'].map(t => announcementListHtml(d, esc).indexOf(t)),
  [...['湘邮助手使用说明','新公告','旧公告'].map(t => announcementListHtml(d, esc).indexOf(t))].sort((a,b)=>a-b));
eq('置顶不重复', (announcementListHtml(d, esc).match(/湘邮助手使用说明/g) || []).length, 1);

// items 乱序按日期新到旧；停用条目过滤
d = parseAnnouncements({ ...newer, pinned: pin,
  items: [older, { title:'停用', body:'x', date:'2026-12-30', enabled:false }, newer] });
eq('乱序重排+停用过滤', d.items.map(a => a.title), ['新公告','旧公告']);

// 只改顶层（旧发布方式）：顶层补到 items 最前成为最新，不漏弹
d = parseAnnouncements({ ...newer, pinned: pin, items: [older] });
eq('只改顶层最新=顶层', d.latest.title, '新公告');
eq('只改顶层次序', d.items.map(a => a.title), ['新公告','旧公告']);

// 旧版单条结构 / 旧缓存对象兼容
d = parseAnnouncements(pin);
eq('旧单条最新', d.latest.title, '湘邮助手使用说明');
eq('旧单条无置顶徽标', announcementListHtml(d, esc).includes('>置顶<'), false);
eq('坏JSON', parseAnnouncements('{oops'), null);
eq('全停用', parseAnnouncements({ ...pin, enabled:false }), null);

// 弹窗判定只认最新：置顶不变、新公告出现 => 仅新公告模式弹新公告；
// 最新没变（只有置顶/往期变化）不弹
const sigPin = announceSigOf(parseAnnouncement(pin));
const sigNew = announceSigOf(parseAnnouncement(newer));
eq('新公告触发仅新弹窗', announceShouldPopup('new', sigNew, sigPin, ''), true);
eq('最新未变不弹', announceShouldPopup('new', sigPin, sigPin, ''), false);
eq('弹窗渲染无置顶徽标', announcementHtml(parseAnnouncement(newer), esc).includes('>置顶<'), false);

// 仓库 announcement.json：顶层=最新兼容旧版，pinned=使用说明，items 数组
eq('json顶层兼容旧版=最新', parseAnnouncement(ann).title, ann.items[0].title);
eq('json置顶使用说明', ann.pinned.title, '📌 湘邮助手使用说明');
eq('json items数组', Array.isArray(ann.items), true);
eq('json解析最新=items首条', parseAnnouncements(ann).latest.title, ann.items[0].title);
eq('json最新非置顶', parseAnnouncements(ann).latest.title !== ann.pinned.title, true);

// 版本与日志
eq('版本0.19.0', gradle.includes('versionName = "0.21.14"') && gradle.includes('versionCode = 85'), true);
eq('更新日志0.19.0', html.includes("v:'0.19.0'"), true);
eq('弹窗只弹最新代码', html.includes('announcementHtml(latest, esc)'), true);

console.log(`announcement-pin: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
