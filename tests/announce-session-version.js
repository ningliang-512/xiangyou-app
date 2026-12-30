// 公告备用源 / 会话后台检测 / 版本号 静态核对：node tests/announce-session-version.js
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const ann = fs.readFileSync(path.join(root,
  'app/src/main/java/com/ning/xiangyou/AnnouncementClient.kt'), 'utf8');
const kb = fs.readFileSync(path.join(root,
  'app/src/main/java/com/ning/xiangyou/KbSync.kt'), 'utf8');
const gradle = fs.readFileSync(path.join(root, 'app/build.gradle.kts'), 'utf8');
const html = fs.readFileSync(path.join(root, 'app/src/main/assets/index.html'), 'utf8');
let pass = 0, fail = 0;
function eq(label, got, want) {
  if (got === want) pass++;
  else { fail++; console.log('FAIL', label, 'got', got, 'want', want); }
}

// 公告：主源在前，两个公开镜像备用，host 白名单复核，不带标识
const iRaw = ann.indexOf('raw.githubusercontent.com/ningliang-512');
const iJsd = ann.indexOf('cdn.jsdelivr.net/gh/ningliang-512');
const iSta = ann.indexOf('cdn.statically.io/gh/ningliang-512');
eq('公告主源存在', iRaw >= 0, true);
eq('公告备用源顺序', iRaw < iJsd && iJsd < iSta, true);
eq('公告host白名单', ann.includes('ALLOWED_HOSTS') &&
  ann.includes('"raw.githubusercontent.com", "cdn.jsdelivr.net", "cdn.statically.io"'), true);
eq('公告仅https白名单内地址', ann.includes('u.protocol == "https"') &&
  ann.includes('urlText in SOURCES'), true);
eq('公告不跟随重定向', ann.includes('instanceFollowRedirects = false'), true);
eq('公告不带账号设备标识', /Cookie|device|imei|android_id/i.test(ann), false);
eq('公告逐源尝试', ann.includes('for (src in SOURCES)'), true);

// 会话：水电后台检测+自动重登+掉线通知防重复，教务同冷却
eq('水电后台检测存在', kb.includes('fun runSdOnce'), true);
eq('水电自动重登快照隔离', kb.includes('val fresh = ShuidianClient()') &&
  kb.includes('enqueueSdIfCurrent'), true);
eq('无保存密码不检测', kb.includes('pass.isNullOrBlank()) return'), true);
eq('掉线通知12h冷却', kb.includes('SESSION_NOTIFY_COOLDOWN_MS = 12L'), true);
eq('恢复清冷却标记', kb.includes('clearSessionNotify("sd"') &&
  kb.includes('clearSessionNotify("jw"'), true);
eq('教务掉线走冷却通知', kb.includes('notifySessionExpired(context, "jw"'), true);
eq('水电掉线走冷却通知', kb.includes('notifySessionExpired(context, "sd", 2002'), true);
eq('接收器两源独立跑', kb.includes('KbSync.runSdOnce'), true);
eq('不新存明文密码', /put\("shuidian_pass"|put\("jiaowu_pass"/.test(kb), false);

// 版本：0.14.3 / code 50，更新日志条目同步
eq('versionName 0.21.6', gradle.includes('versionName = "0.21.14"'), true);
eq('versionCode 57', gradle.includes('versionCode = 85'), true);
eq('更新日志0.14.3条目', html.includes("v:'0.14.3'"), true);
eq('日志含备用源', html.includes('公告拉取加备用源'), true);
eq('日志含会话检测', html.includes('会话后台检测'), true);

console.log(`announce-session-version: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
