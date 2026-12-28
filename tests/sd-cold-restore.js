// 水电大退丢失修复（2026-12-28）：node tests/sd-cold-restore.js
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'app/src/main/assets/index.html'), 'utf8');
const crypto = fs.readFileSync(path.join(root,
  'app/src/main/java/com/ning/xiangyou/CryptoStore.kt'), 'utf8');
const bridge = fs.readFileSync(path.join(root,
  'app/src/main/java/com/ning/xiangyou/Bridge.kt'), 'utf8');
const kbsync = fs.readFileSync(path.join(root,
  'app/src/main/java/com/ning/xiangyou/KbSync.kt'), 'utf8');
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
eval(extract('sdNativeAuthConfirmed'));

// 正常已确认
eq('无pending无未确认放行',
  sdNativeAuthConfirmed({ sdAuthPending: false, sdPersistenceUnconfirmed: false }), true);
// 登录中断 + 已存凭证完整 → 放行恢复
eq('登录中断有凭证放行',
  sdNativeAuthConfirmed({ sdAuthPending: true, sdPersistenceUnconfirmed: true,
    sdPendingOrigin: 'login', sdHasStoredCredentials: true }), true);
// 退出中断 → 不放行
eq('退出中断不放行',
  sdNativeAuthConfirmed({ sdAuthPending: true, sdPersistenceUnconfirmed: true,
    sdPendingOrigin: 'logout', sdHasStoredCredentials: true }), false);
// 未知来源（旧格式）→ 不放行
eq('未知来源不放行',
  sdNativeAuthConfirmed({ sdAuthPending: true, sdPersistenceUnconfirmed: true,
    sdPendingOrigin: 'unknown', sdHasStoredCredentials: true }), false);
// 登录中断但无已存凭证 → 不放行
eq('登录中断无凭证不放行',
  sdNativeAuthConfirmed({ sdAuthPending: true, sdPersistenceUnconfirmed: true,
    sdPendingOrigin: 'login', sdHasStoredCredentials: false }), false);
// 字段缺失 → fail-closed
eq('字段缺失不放行', sdNativeAuthConfirmed({ sdAuthPending: true }), false);
eq('空状态不放行', sdNativeAuthConfirmed(null), false);
// 仅未确认残留 → 不放行（走一键恢复）
eq('未确认残留不放行',
  sdNativeAuthConfirmed({ sdAuthPending: false, sdPersistenceUnconfirmed: true,
    sdPendingOrigin: 'none', sdHasStoredCredentials: true }), false);

// 横幅与恢复按钮存在且接线
eq('阻断横幅存在', html.includes('id="sd-blocked-banner"'), true);
eq('恢复按钮存在', html.includes('id="sd-recover-btn"'), true);
eq('恢复调用原生入口', html.includes("callNative('shuidianRecoverLogin')"), true);
eq('sync路径回填账号',
  html.includes("if (st.shuidianUser && !$('sd-user').value)"), true);

// 原生侧：写回成功清内存标志（根因修复）
eq('写回结算清标志', crypto.includes('settleMemoryAfterCommit("writeAuthIfNoPending")'), true);
eq('clearPersistenceUnconfirmed存在',
  crypto.includes('fun clearPersistenceUnconfirmed()'), true);
eq('sd pending来源前缀', crypto.includes('SD_PENDING_LOGIN_PREFIX = "LOGIN:"')
  && crypto.includes('SD_PENDING_LOGOUT_PREFIX = "LOGOUT:"'), true);
eq('阻断原因判定存在', crypto.includes('fun sdBlockedReason()'), true);
eq('Bridge暴露阻断字段', bridge.includes('"sdBlockedReason"')
  && bridge.includes('"sdHasStoredCredentials"')
  && bridge.includes('"sdPendingOrigin"'), true);
eq('Bridge恢复入口存在', bridge.includes('fun shuidianRecoverLogin'), true);
// KbSync 查 sd 侧而非教务侧
eq('KbSync查sd侧', kbsync.includes('store.hasSdPending() || CryptoStore.sdPersistenceUnconfirmed'), true);

// 横幅 DOM 桩：阻断原因显示/恢复按钮可见性
{
  const els = {
    'sd-blocked-banner': { style: {} },
    'sd-blocked-text': { textContent: '' },
    'sd-recover-btn': { style: {} }
  };
  global.$ = id => els[id];
  // SD_BLOCKED_TEXT 与 sdBlockedUi 一起提取
  const i = html.indexOf('const SD_BLOCKED_TEXT');
  const j = html.indexOf('function sdRefreshBlockedByLogin');
  eval(html.slice(i, j));
  sdBlockedUi({ sdBlockedReason: 'pending_logout', sdHasStoredCredentials: true,
    sdAuthPending: true, sdPendingOrigin: 'logout' });
  eq('退出中断横幅显示', els['sd-blocked-banner'].style.display, 'block');
  eq('退出中断恢复按钮显示', els['sd-recover-btn'].style.display, 'block');
  eq('横幅文案非空', els['sd-blocked-text'].textContent.length > 0, true);
  sdBlockedUi({ sdBlockedReason: 'decrypt_error', sdHasStoredCredentials: false });
  eq('解密失败横幅显示', els['sd-blocked-banner'].style.display, 'block');
  eq('解密失败无恢复按钮', els['sd-recover-btn'].style.display, 'none');
  sdBlockedUi({ sdBlockedReason: 'none', sdHasStoredCredentials: true });
  eq('无阻断横幅隐藏', els['sd-blocked-banner'].style.display, 'none');
  sdBlockedUi({ sdBlockedReason: 'pending_login', sdHasStoredCredentials: true,
    sdAuthPending: true, sdPendingOrigin: 'login' });
  eq('登录中断已放行不弹横幅', els['sd-blocked-banner'].style.display, 'none');
  sdBlockedUi(null);
  eq('空状态横幅隐藏', els['sd-blocked-banner'].style.display, 'none');
}

console.log(`sd-cold-restore: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
