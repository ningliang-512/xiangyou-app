// 弹窗点空白/非弹窗区域收起：node tests/popup-dismiss.js
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(
  path.join(__dirname, '..', 'app/src/main/assets/index.html'), 'utf8');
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

// --- 假 DOM ---
function fakeEl(id) {
  const classes = new Set();
  return { id, style: {}, dataset: {}, innerHTML: '',
    classList: { add: c => classes.add(c), remove: c => classes.delete(c),
      contains: c => classes.has(c) } };
}
let els, tips;
function reset() {
  els = { 'announce-mask': fakeEl('announce-mask'),
    'jw-recover-panel': fakeEl('jw-recover-panel'),
    'week-picker': fakeEl('week-picker'), 'toast': fakeEl('toast') };
  els['announce-mask'].style.display = 'none';
  els['jw-recover-panel'].style.display = 'none';
  tips = [fakeEl('perm-tip-notify'), fakeEl('perm-tip-battery')];
}
const $ = id => els[id] || null;
const document = { querySelectorAll: sel =>
  sel === '.perm-tip.open' ? tips.filter(t => t.classList.contains('open')) : [] };
function closeAnnounceModal() { els['announce-mask'].style.display = 'none'; }
// target.closest 按选择器命中表伪造
const target = hits => ({ closest: sel => hits[sel] || null });
const blank = target({});

eval(extract('clickInside'));
eval(extract('dismissPopupsOnOutsideClick'));

// 公告 Modal：点遮罩/内容都不关，只能点「知道了」
reset();
els['announce-mask'].style.display = 'flex';
els['jw-recover-panel'].style.display = 'block';
dismissPopupsOnOutsideClick({ target: target({ '.announce-modal': {} }) });
eq('公告点内容不关', els['announce-mask'].style.display, 'flex');
dismissPopupsOnOutsideClick({ target: els['announce-mask'] });
eq('公告点遮罩不关', els['announce-mask'].style.display, 'flex');
els['announce-mask'].style.display = 'none'; // 模拟点「知道了」
eq('公告遮罩点击不连带关U面板', els['jw-recover-panel'].style.display, 'block');

// U/恢复面板：点面板外收起视觉，点面板内不关
dismissPopupsOnOutsideClick({ target: target({ '#jw-recover-panel': {} }) });
eq('U面板点内容不关', els['jw-recover-panel'].style.display, 'block');
dismissPopupsOnOutsideClick({ target: blank });
eq('U面板点空白收起', els['jw-recover-panel'].style.display, 'none');

// 权限说明展开：点外全关；点说明内不关；点另一个 i 只关其它
reset();
tips.forEach(t => t.classList.add('open'));
dismissPopupsOnOutsideClick({ target: target({ '.perm-tip': tips[0] }) });
eq('说明点内容不关', tips.map(t => t.classList.contains('open')), [true, true]);
dismissPopupsOnOutsideClick({ target: target({
  '[data-perm-tip]': { dataset: { permTip: 'battery' } } }) });
eq('点另一个i关其它说明', tips.map(t => t.classList.contains('open')), [false, true]);
dismissPopupsOnOutsideClick({ target: blank });
eq('说明点空白关', tips.map(t => t.classList.contains('open')), [false, false]);

// 周选择：点标题/格子内不关，点外清空
reset();
els['week-picker'].innerHTML = '<div class="week-grid"></div>';
dismissPopupsOnOutsideClick({ target: target({ '#kb-week-title': {} }) });
eq('周选择点标题不关', els['week-picker'].innerHTML !== '', true);
dismissPopupsOnOutsideClick({ target: target({ '#week-picker': {} }) });
eq('周选择点格子不关', els['week-picker'].innerHTML !== '', true);
dismissPopupsOnOutsideClick({ target: blank });
eq('周选择点空白关', els['week-picker'].innerHTML, '');

// toast：刚弹出的护栏内不关，之后点空白关
reset();
els['toast'].classList.add('show');
els['toast'].dataset.shownAt = String(Date.now());
dismissPopupsOnOutsideClick({ target: blank });
eq('toast触发点击不自关', els['toast'].classList.contains('show'), true);
els['toast'].dataset.shownAt = String(Date.now() - 1000);
dismissPopupsOnOutsideClick({ target: blank });
eq('toast点空白关', els['toast'].classList.contains('show'), false);

// 静态接线：统一 document 点击处理已注册，showToast 记录弹出时刻
eq('统一收起已注册', html.includes(
  "document.addEventListener('click', dismissPopupsOnOutsideClick)"), true);
eq('toast记录弹出时刻', html.includes('el.dataset.shownAt'), true);

console.log(`popup-dismiss: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
