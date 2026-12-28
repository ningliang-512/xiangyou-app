// 权限管理纯函数测试：node tests/permission-state.js
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'app/src/main/assets/index.html'), 'utf8');
const manifest = fs.readFileSync(path.join(root, 'app/src/main/AndroidManifest.xml'), 'utf8');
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
eval(extract('permNotifyAction'));
eval(extract('permViewModel'));

// --- 开提醒动作分流 ---
eq('已授权不打扰', permNotifyAction('granted'), 'none');
eq('旧系统免授权', permNotifyAction('not_required'), 'none');
eq('首次开启弹原生', permNotifyAction('can_request'), 'request');
eq('已拒绝给引导', permNotifyAction('denied_settings'), 'guide_settings');
eq('未知状态引导兜底', permNotifyAction(undefined), 'guide_settings');

// --- 权限页行模型 ---
const granted = permViewModel({ notifyStatus: 'granted', batteryStatus: 'exempt' });
eq('行数', granted.length, 6);
eq('行序', granted.map(r => r.key), ['notify', 'battery', 'autostart', 'boot', 'dndpolicy', 'network']);
eq('通知已开启有去设置', [granted[0].state, granted[0].btn, granted[0].action], ['已开启', '去设置', 'guide_settings']);
eq('电池已豁免有去设置', [granted[1].state, granted[1].btn, granted[1].action], ['已豁免', '去设置', 'battery_settings']);
eq('开机有去设置', [granted[3].state, granted[3].btn, granted[3].action], ['已声明 · 无需授权', '去设置', 'app_details']);
eq('勿扰有去设置', [granted[4].state, granted[4].btn, granted[4].action], ['未授权', '去设置', 'dnd_policy']);
eq('网络有去设置', [granted[5].state, granted[5].btn, granted[5].action], ['已声明 · 无需授权', '去设置', 'app_details']);
eq('每行都有按钮', granted.every(r=>r.btn&&r.action!=='none'), true);
eq('自启动跳应用详情', granted[2].action, 'app_details');
eq('自启动含ColorOS路径', granted[2].hint.includes('耗电管理'), true);

const denied = permViewModel({ notifyStatus: 'denied_settings', batteryStatus: 'restricted' });
eq('通知已拒绝跳设置', [denied[0].state, denied[0].btn, denied[0].action, denied[0].ok],
  ['已拒绝', '去设置', 'guide_settings', false]);
eq('电池未豁免去设置', [denied[1].state, denied[1].btn, denied[1].action],
  ['未豁免', '去设置', 'battery_settings']);

const fresh = permViewModel({ notifyStatus: 'can_request', batteryStatus: 'restricted' });
eq('未开启弹原生', [fresh[0].state, fresh[0].btn, fresh[0].action], ['未开启', '去开启', 'request']);
eq('空状态不崩', permViewModel(null).length, 6);

// --- 页面与路由接线 ---
eq('权限页存在', html.includes('id="page-set-perm"'), true);
eq('功能入口', html.includes('data-goto="set-perm"'), true);
eq('返回逐级父级', (html.match(/'set-perm':'settings'/g) || []).length, 2);
eq('Bridge查询接线', html.includes("callNative('getPermissionState')"), true);
eq('电池跳转接线', html.includes('Native.openBatterySettings()'), true);
eq('应用详情接线', html.includes('Native.openAppDetailsSettings()'), true);

// --- Manifest 权限清单（0.15 更新 + 0.16 勿扰 + 0.18 震动反馈） ---
const perms = [...manifest.matchAll(/uses-permission android:name="([^"]+)"/g)].map(m => m[1]).sort();
eq('权限清单不变', perms, [
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.ACCESS_NOTIFICATION_POLICY',
  'android.permission.INTERNET',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.REQUEST_INSTALL_PACKAGES',
  'android.permission.VIBRATE'
]);
eq('无精确闹钟', manifest.includes('EXACT_ALARM'), false);

console.log(`permission-state: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
