// 轻量验收合同校验：node tests/acceptance-check.js
// 校验 rules.yaml 结构（12-20 条、id 唯一、P0/P1、auto 引用测试存在）与脱敏模板红线。
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const yaml = fs.readFileSync(path.join(root, 'docs/acceptance/rules.yaml'), 'utf8');
const tpl = fs.readFileSync(path.join(root, 'docs/acceptance/evidence-template.md'), 'utf8');
let pass = 0, fail = 0;
const eq = (l, g, w) => { if (g === w) pass++; else { fail++; console.log('FAIL', l, 'got', g, 'want', w); } };

const rules = [];
let cur = null;
for (const line of yaml.split('\n')) {
  const m = line.match(/^\s*- id:\s*(\S+)/);
  if (m) { cur = { id: m[1] }; rules.push(cur); continue; }
  const kv = line.match(/^\s+(level|title|check|test|evidence):\s*(.+)$/);
  if (kv && cur) cur[kv[1]] = kv[2].trim();
}
eq('规则12-20条', rules.length >= 12 && rules.length <= 20, true);
eq('id唯一', new Set(rules.map(r => r.id)).size, rules.length);
eq('id格式ACC-NN', rules.every(r => /^ACC-\d{2}$/.test(r.id)), true);
eq('level仅P0/P1', rules.every(r => r.level === 'P0' || r.level === 'P1'), true);
eq('有P0', rules.some(r => r.level === 'P0'), true);
eq('有P1', rules.some(r => r.level === 'P1'), true);
eq('每条有title/evidence', rules.every(r => r.title && r.evidence), true);
eq('check仅auto/manual', rules.every(r => r.check === 'auto' || r.check === 'manual'), true);
const autos = rules.filter(r => r.check === 'auto');
eq('auto条目有test', autos.every(r => !!r.test), true);
eq('auto引用测试存在', autos.every(r => fs.existsSync(path.join(root, r.test))), true);
eq('退出条件存在', yaml.includes('exit_conditions:') && yaml.includes('P0 全部通过'), true);
eq('模板含脱敏红线', tpl.includes('脱敏红线') && tpl.includes('无密码'), true);
eq('模板覆盖全部id', rules.every(r => tpl.includes(r.id)), true);
eq('模板含退出判定', tpl.includes('退出判定') && tpl.includes('可发版'), true);

console.log(`acceptance-check: ${pass} pass, ${fail} fail, ${rules.length} rules (${rules.filter(r => r.level === 'P0').length} P0 / ${rules.filter(r => r.level === 'P1').length} P1, ${autos.length} auto)`);
process.exit(fail ? 1 : 0);
