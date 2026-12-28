// 深色配色统一静态核对：node tests/dark-palette.js
const fs = require('fs');
const html = fs.readFileSync(__dirname + '/../app/src/main/assets/index.html', 'utf8');
let pass = 0, fail = 0;
const eq = (n, a, b) => { if (a === b) pass++; else { fail++; console.log('FAIL', n, a, b); } };
// 深色变量齐全
for (const v of ['--primary-fill:#3B62B8','--input-bg:#141E31','--tabbar-bg:rgba(27,38,61,.94)',
  '--bar:#4A6396','--dot-off:#46536E','--panel:#2A3B63','--mask:rgba(4,8,18,.62)','color-scheme:dark'])
  eq('dark var ' + v, html.includes(v), true);
// 硬编码浅色不再出现在组件规则（变量定义行除外）
const css = html.split('</style>')[0];
const rules = css.split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
for (const bad of ['#F4F8FE','rgba(255,255,255,.94)','#B9CFF2','#C3CFE4','background:var(--ink)','background:#fff'])
  eq('no hardcoded ' + bad, rules.includes(bad), false);
// 填充面走 primary-fill
for (const sel of ['.btn-primary, button.primary { background:var(--primary-fill)',
  'input[type=checkbox]:checked { background:var(--primary-fill)',
  '.tabbar {', 'background:var(--tabbar-bg)', 'background:var(--panel); color:var(--on-panel)'])
  eq('uses var ' + sel.slice(0, 32), html.includes(sel), true);
console.log(`dark-palette: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
