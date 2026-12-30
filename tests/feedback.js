// 意见反馈（0.18.1）：node tests/feedback.js
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'app/src/main/assets/index.html'), 'utf8');
const gradle = fs.readFileSync(path.join(root, 'app/build.gradle.kts'), 'utf8');
const bridge = fs.readFileSync(path.join(root,
  'app/src/main/java/com/ning/xiangyou/Bridge.kt'), 'utf8');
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
(0, eval)(extract('feedbackSubject'));
eq('主题带版本', feedbackSubject('0.18.1'), '湘邮助手意见反馈 v0.18.1');
eq('主题无版本兜底', feedbackSubject(''), '湘邮助手意见反馈 v?');
eq('邮箱常量', html.includes("FEEDBACK_EMAIL = 'serendipity07q@qq.com'"), true);
eq('关于入口', html.includes('data-goto="feedback"'), true);
eq('反馈页', html.includes('id="page-feedback"'), true);
eq('意见输入框', html.includes('id="feedback-text"'), true);
eq('发送按钮', html.includes('id="btn-feedback-send"'), true);
eq('复制邮箱按钮', html.includes('id="btn-feedback-copy"'), true);
eq('发送接线', html.includes("callNative('sendFeedback', text)"), true);
eq('空意见拦截', html.includes('先写点意见再发送'), true);
eq('无邮件App复制提示', html.includes('没有邮件 App，邮箱已复制'), true);
eq('原生邮箱写死', bridge.includes('feedbackEmail = "serendipity07q@qq.com"'), true);
eq('原生mailto意图', bridge.includes('Intent.ACTION_SENDTO'), true);
eq('原生主题带版本', bridge.includes('湘邮助手意见反馈 v$version'), true);
eq('原生复制兜底', bridge.includes('copyFeedbackEmailToClipboard'), true);
eq('版本0.18.1', gradle.includes('versionName = "0.21.12"') && gradle.includes('versionCode = 83'), true);
eq('更新日志0.18.1', html.includes("v:'0.18.1'"), true);
console.log(`feedback: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
