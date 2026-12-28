// 下拉刷新阈值+阻尼：node tests/pull-refresh.js
const fs = require('fs'); const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'app/src/main/assets/index.html'), 'utf8');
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
const eq = (l, g, w) => { if (g === w) pass++; else { fail++; console.log('FAIL', l, g, 'want', w); } };
['pullRefreshDecision', 'pullOffset'].forEach(n => { (0, eval)(extract(n)); });
eq('旧阈值70不再触发', pullRefreshDecision(70, 0, false), false);
eq('119不触发', pullRefreshDecision(119, 0, false), false);
eq('120触发', pullRefreshDecision(120, 0, false), true);
eq('已滚动不触发', pullRefreshDecision(200, 10, false), false);
eq('阻尼起点', pullOffset(0), 0);
eq('阻尼小于手指位移', pullOffset(120) < 120, true);
eq('阻尼递增', pullOffset(60) < pullOffset(120) && pullOffset(120) < pullOffset(240), true);
eq('阻尼边际递减', (pullOffset(240) - pullOffset(120)) < (pullOffset(120) - pullOffset(0)), true);
eq('阻尼封顶', pullOffset(2000) <= 88, true);
eq('指示器跟手阻尼', html.includes("pullOffset(dy) - 8"), true);
eq('横滑不误触', html.includes('dy <= Math.abs(dx)'), true);
eq('touchcancel复位', html.includes('touchcancel'), true);
console.log(`pull-refresh: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
