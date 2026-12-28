// 设置开关样式 + 清理确认 Modal：node tests/switch-confirm.js
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(
  path.join(__dirname, '..', 'app/src/main/assets/index.html'), 'utf8');
let pass = 0, fail = 0;
function ok(label, cond) {
  if (cond) pass++; else { fail++; console.log('FAIL', label); }
}
function eq(label, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++; else { fail++; console.log('FAIL', label, 'got', g, 'want', w); }
}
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

// --- 开关样式：关灰开蓝、圆钮滑动、统一全部 checkbox ---
ok('checkbox 去原生外观', /input\[type=checkbox\] \{ appearance:none/.test(html));
ok('关=灰色轨道', /input\[type=checkbox\] \{[^}]*background:var\(--switch-off\)/.test(html));
ok('灰色变量已定义', html.includes('--switch-off:#D6DBE4'));
ok('开=蓝色轨道', /input\[type=checkbox\]:checked \{ background:var\(--primary-fill\); \}/.test(html));
ok('圆钮存在', /input\[type=checkbox\]::after \{[^}]*border-radius:50%/.test(html));
ok('开时圆钮右移', /input\[type=checkbox\]:checked::after \{ transform:translateX\(20px\); \}/.test(html));
ok('无旧勾选框样式残留', !html.includes('accent-color'));
const checkboxCount = (html.match(/type="checkbox"/g) || []).length;
ok('设置开关齐全(>=10)', checkboxCount >= 10);

// --- 确认 Modal 结构与接线 ---
for (const id of ['confirm-mask', 'confirm-title', 'confirm-body', 'confirm-ok', 'confirm-cancel'])
  ok('存在 #' + id, html.includes('id="' + id + '"'));
ok('取消按钮文案不清理', html.includes('id="confirm-cancel">不清理</button>'));
ok('确认按钮文案清理', html.includes('id="confirm-ok">清理</button>'));
ok('清缓存按钮先弹确认', html.includes("$('btn-clear-cache').addEventListener('click', () => openClearConfirm('cache'))"));
ok('清历史按钮先弹确认', html.includes("$('btn-clear-history').addEventListener('click', () => openClearConfirm('history'))"));
ok('确认键接 confirmClear', html.includes("$('confirm-ok').addEventListener('click', confirmClear)"));
ok('取消键接 closeClearConfirm', html.includes("$('confirm-cancel').addEventListener('click', closeClearConfirm)"));
ok('返回键关确认=不清理', /confirm-mask[\s\S]{0,300}closeClearConfirm\(\); \/\/ 返回键=不清理/.test(html));
ok('点外面关确认带护栏', html.includes('清理确认 Modal：点外面=不清理'));

// --- 行为：打开不执行、取消不执行、确认只执行对应项一次 ---
function fakeEl(id) {
  const classes = new Set();
  return { id, style: {}, dataset: {}, textContent: '',
    classList: { add: c => classes.add(c), remove: c => classes.delete(c),
      contains: c => classes.has(c) } };
}
let els, cleared;
function reset() {
  els = { 'confirm-mask': fakeEl('confirm-mask'), 'confirm-title': fakeEl('confirm-title'),
    'confirm-body': fakeEl('confirm-body'), 'announce-mask': fakeEl('announce-mask') };
  els['confirm-mask'].style.display = 'none';
  els['announce-mask'].style.display = 'none';
  cleared = [];
}
const $ = id => els[id] || null;
const document = { body: fakeEl('body') };
function doClearCache() { cleared.push('cache'); }
function doClearHistory() { cleared.push('history'); }
let pendingClearAction = null;
eval(extract('clearConfirmText'));
eval(extract('openClearConfirm'));
eval(extract('closeClearConfirm'));
eval(extract('confirmClear'));

reset();
openClearConfirm('cache');
eq('打开缓存确认标题', els['confirm-title'].textContent, '清除数据缓存？');
eq('打开即显示 Modal', els['confirm-mask'].style.display, 'flex');
eq('打开未执行清理', cleared, []);
ok('打开锁后方滚动', document.body.classList.contains('announce-locked'));
closeClearConfirm(); // 不清理
eq('取消后 Modal 关闭', els['confirm-mask'].style.display, 'none');
eq('取消不执行', cleared, []);
confirmClear(); // 取消后再点确认不应误执行
eq('取消后确认不误执行', cleared, []);

reset();
openClearConfirm('history');
eq('打开历史确认标题', els['confirm-title'].textContent, '清除余额历史？');
confirmClear();
eq('确认只清历史一次', cleared, ['history']);
eq('确认后 Modal 关闭', els['confirm-mask'].style.display, 'none');
confirmClear();
eq('重复确认不重复执行', cleared, ['history']);

reset();
openClearConfirm('cache');
confirmClear();
eq('确认只清缓存', cleared, ['cache']);
ok('缓存文案说明不影响登录', clearConfirmText('cache').body.includes('登录状态不受影响'));
ok('历史文案说明不可恢复', clearConfirmText('history').body.includes('不可恢复'));

console.log(`switch-confirm: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
