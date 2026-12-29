// 自定义下拉（0.18.3）：node tests/custom-picker.js
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'app/src/main/assets/index.html'), 'utf8');
const gradle = fs.readFileSync(path.join(root, 'app/build.gradle.kts'), 'utf8');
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
(0, eval)(extract('pickerOptionsOf'));

// 选项投影：值/文案/选中态
eq('选项投影', pickerOptionsOf(
  [{ value: 'system', textContent: '跟随系统' }, { value: 'light', textContent: '浅色' },
   { value: 'dark', textContent: '深色' }], 'light'),
  [{ value: 'system', label: '跟随系统', selected: false },
   { value: 'light', label: '浅色', selected: true },
   { value: 'dark', label: '深色', selected: false }]);
eq('数字值选中', pickerOptionsOf([{ value: '3', textContent: '每 3 小时' }], 3),
  [{ value: '3', label: '每 3 小时', selected: true }]);
eq('空选项不崩', pickerOptionsOf(null, 'x'), []);

// 全部 select 统一自定义：5 个都带 picker-native + 标题，无内联大方框样式
const ids = ['set-dark-mode', 'set-start-page', 'set-font-size',
  'set-announce-popup', 'set-bg-hours'];
ids.forEach(id => eq(id + ' 自定义', html.includes(
  'id="' + id + '" class="picker-native" data-picker-title='), true));
eq('select 总数', (html.match(/<select /g) || []).length, 6);
eq('无内联 select 样式', html.includes('min-height:44px">\n          <option'), false);
eq('原生 select 隐藏', html.includes('select.picker-native { display:none !important; }'), true);

// 按钮小巧黑白描边 + Modal 自绘黑白单选
eq('按钮描边胶囊', html.includes('.picker-btn { flex:none; min-width:104px; max-width:48%; min-height:40px;'), true);
eq('按钮黑白描边', html.includes('border:1px solid var(--ink); border-radius:999px;'), true);
eq('Modal 黑白', html.includes('.picker-modal { background:var(--surface); color:var(--ink);'), true);
eq('Modal 描边', html.includes('border:1px solid var(--ink); border-radius:28px; padding:18px;'), true);
eq('单选圆点', html.includes('.picker-option.selected .picker-radio { background:var(--ink); }'), true);
eq('Modal 标记', html.includes('id="picker-mask"') && html.includes('id="picker-options"')
  && html.includes('id="picker-cancel"'), true);

// 接线：初始化、同步、选中派发 change、点外/返回关闭
eq('初始化调用', html.includes('initCustomSelects();'), true);
eq('bindSettings 同步', html.includes('syncCustomSelects();\n    renderBgHoursHint();'), true);
eq('选中派发 change', html.includes("select.dispatchEvent(new Event('change', { bubbles: true }))"), true);
eq('点外关闭', html.includes("!clickInside(t, '.picker-modal')"), true);
eq('返回键关闭', html.includes('closePicker(); return true;'), true);
eq('打开护栏', html.includes('mask.dataset.openedAt = String(Date.now());'), true);

// 版本与日志
eq('版本0.18.3', gradle.includes('versionName = "0.21.10"')
  && gradle.includes('versionCode = 81'), true);
eq('更新日志0.18.3', html.includes("v:'0.18.3'"), true);

console.log(`custom-picker: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
