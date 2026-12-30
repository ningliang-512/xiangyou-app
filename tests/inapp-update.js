// 应用内更新静态核对：node tests/inapp-update.js
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
const rd = p => fs.readFileSync(path.join(root, p), 'utf8');
const upd = rd('app/src/main/java/com/ning/xiangyou/UpdateClient.kt');
const prov = rd('app/src/main/java/com/ning/xiangyou/UpdateFileProvider.kt');
const bridge = rd('app/src/main/java/com/ning/xiangyou/Bridge.kt');
const manifest = rd('app/src/main/AndroidManifest.xml');
const gradle = rd('app/build.gradle.kts');
const html = rd('app/src/main/assets/index.html');
const vjson = JSON.parse(rd('version-v2.json'));
let pass = 0, fail = 0;
const eq = (l, g, w) => { if (g === w) pass++; else { fail++; console.log('FAIL', l, g, w); } };

eq('version-v2.json字段', !!(vjson.versionName && vjson.versionCode > 0 && vjson.apkUrl), true);
eq('apkUrl为github release', vjson.apkUrl.startsWith('https://github.com/ningliang-512/xiangyou-app/releases/'), true);
eq('更新源隔离读v2', (upd.match(/version-v2\.json/g)||[]).length>=3 && !upd.includes('/version.json\"'), true);
eq('三源顺序', upd.indexOf('raw.githubusercontent') < upd.indexOf('cdn.jsdelivr') &&
  upd.indexOf('cdn.jsdelivr') < upd.indexOf('cdn.statically'), true);
eq('apk域名白名单', upd.includes('"github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"'), true);
eq('sha256必填校验', upd.includes('Regex("[0-9a-f]{64}")') && upd.includes('sha != info.sha256'), true);
eq('校验失败删文件', upd.includes('tmp.delete(); throw SourceException("APK 校验失败'), true);
eq('重定向逐跳复核', upd.includes('require(isAllowedApk(next))'), true);
eq('大小上限', upd.includes('MAX_APK'), true);
eq('进度回调', upd.includes('progress(pct)'), true);
eq('provider只暴露更新apk', prov.includes('xiangyou-\\\\d+\\\\.apk') && prov.includes('cacheDir, "updates"'), true);
eq('manifest安装权限', manifest.includes('REQUEST_INSTALL_PACKAGES'), true);
eq('manifest provider不导出', manifest.includes('UpdateFileProvider') && manifest.includes('android:exported="false" android:grantUriPermissions="true"'), true);
eq('bridge检查更新', bridge.includes('fun checkUpdate') && bridge.includes('info.versionCode > currentVersionCode()'), true);
eq('bridge下载安装', bridge.includes('fun downloadUpdate') && bridge.includes('ACTION_MANAGE_UNKNOWN_APP_SOURCES') &&
  bridge.includes('application/vnd.android.package-archive'), true);
eq('进度推JS', bridge.includes('__onUpdateProgress'), true);
eq('设置检查更新入口', html.includes('id="btn-check-update"'), true);
eq('更新Modal', html.includes('id="update-mask"') && html.includes('id="update-progress"'), true);
eq('启动检查', html.includes('checkForUpdate(false)'), true);
eq('版本0.18.1', gradle.includes('versionName = "0.21.18"') && gradle.includes('versionCode = 89'), true);
eq('更新日志0.15.1', html.includes("v:'0.15.1'"), true);
eq('检查即时反馈', html.includes("sub.textContent = '检查中…'") && html.includes("showToast('正在检查更新…')") && html.includes('updateCheckBusy'), true);
eq('检查按钮禁用转圈', html.includes("btn.disabled = true; btn.classList.add('loading')") && html.includes("btn.setAttribute('aria-busy', 'true')"), true);
eq('检查超时恢复', html.includes("reject(new Error('timeout')), 15000") && html.includes("sub.textContent = '检查失败，点按重试'"), true);

// 0.19.0 国内镜像兜底
eq('镜像前缀实测两家', upd.includes('"https://gh-proxy.com/", "https://ghfile.geekertao.top/"'), true);
eq('镜像域名白名单', upd.includes('MIRROR_HOSTS = setOf("gh-proxy.com", "ghfile.geekertao.top")') &&
  upd.includes('u.host in APK_HOSTS || u.host in MIRROR_HOSTS'), true);
eq('候选顺序主源>声明镜像>内置前缀', upd.includes('(listOf(apkUrl) + apkMirrors + MIRROR_PREFIXES.map { it + apkUrl }).distinct()'), true);
eq('apkMirrors解析过滤非法', upd.includes('optJSONArray("apkMirrors")') && upd.includes('if (isAllowedApk(m)'), true);
eq('逐候选重试全失败才抛', upd.includes('for (candidate in info.downloadCandidates())') &&
  upd.includes('throw last ?: SourceException("apk download failed")'), true);
eq('每候选同一sha校验', (upd.match(/sha != info\.sha256/g) || []).length >= 1 &&
  upd.indexOf('private fun tryDownload') < upd.lastIndexOf('sha != info.sha256'), true);
eq('version-v2.json带镜像', Array.isArray(vjson.apkMirrors) && vjson.apkMirrors.length === 2 &&
  vjson.apkMirrors[0] === 'https://gh-proxy.com/' + vjson.apkUrl &&
  vjson.apkMirrors[1] === 'https://ghfile.geekertao.top/' + vjson.apkUrl, true);
eq('凭证守卫', gradle.includes('allowEmptyXgSecret') && gradle.includes('assembleProduction') &&
  gradle.includes('xg.client.basic'), true);
eq('更新日志0.19.0补两项', html.includes('修复操行分：正式包补齐接入凭证') &&
  html.includes('应用内更新加国内镜像兜底'), true);

console.log(`inapp-update: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
