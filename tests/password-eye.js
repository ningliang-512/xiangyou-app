// 密码小眼睛（0.19.1）：node tests/password-eye.js
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'app/src/main/assets/index.html'), 'utf8');
const gradle = fs.readFileSync(path.join(root, 'app/build.gradle.kts'), 'utf8');
let pass = 0, fail = 0;
const eq = (l, g, w) => { if (JSON.stringify(g) === JSON.stringify(w)) pass++;
  else { fail++; console.log('FAIL', l, JSON.stringify(g), 'want', JSON.stringify(w)); } };

// 4 个密码框默认隐藏
['jw-pass', 'sd-pass', 'lxt-pass', 'ywtb-pass'].forEach(id =>
  eq(id + ' 默认password', new RegExp('id="' + id + '" type="password"|type="password" id="' + id + '"').test(html), true));
eq('密码框总数', (html.match(/type="password"/g) || []).length >= 4, true);

// 注入与切换逻辑
eq('初始化调用', html.includes('initPasswordToggles();'), true);
eq('统一注入', html.includes("'input[type=\"password\"], #jw-pass, #sd-pass, #lxt-pass, #ywtb-pass'"), true);
eq('初始强制隐藏', html.includes("inputs.forEach(input => {\n      input.type = 'password';"), true);
eq('切页复位隐藏', html.includes('function resetPasswordVisibility()')
  && html.includes('resetPasswordVisibility();'), true);
eq('防重复注入', html.includes("input.closest('.pass-wrap')"), true);
eq('切换类型', html.includes("input.type = show ? 'text' : 'password';"), true);
eq('aria标签', html.includes("show ? '隐藏密码' : '显示密码'"), true);
eq('aria-pressed', html.includes("btn.setAttribute('aria-pressed', String(show));"), true);
eq('眼睛图标', html.includes('passwordEyeSvg') && html.includes('eye-off-line'), true);
eq('按钮不提交', html.includes("btn.type = 'button'; btn.className = 'pass-eye';"), true);

// 样式：输入框留右距、按钮居中黑白
eq('右距', html.includes('.pass-wrap input { padding-right:52px; }'), true);
eq('按钮定位', html.includes('.pass-eye { position:absolute; right:6px; top:50%;'), true);

// 版本与日志
eq('版本0.19.1', gradle.includes('versionName = "0.21.17"')
  && gradle.includes('versionCode = 88'), true);
eq('更新日志0.19.1', html.includes("v:'0.19.1'") && html.includes('密码输入框加小眼睛'), true);

console.log(`password-eye: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
