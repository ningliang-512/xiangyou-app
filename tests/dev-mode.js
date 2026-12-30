// 0.21.13: 开发者模式（连点解锁/PIN/日志/分源清缓存/切更新源/导出脱敏）
const fs=require('fs'),path=require('path');
const root=path.join(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const html=read('app/src/main/assets/index.html');
const bridge=read('app/src/main/java/com/ning/xiangyou/Bridge.kt');
const update=read('app/src/main/java/com/ning/xiangyou/UpdateClient.kt');
const gradle=read('app/build.gradle.kts');
let pass=0,fail=0;const eq=(n,a,b)=>{if(a===b){pass++}else{fail++;console.log('FAIL',n,a,b)}};
// pure functions
const names=['devTapNext','devPinHash','devPinValid','devCacheKeys','maskDiagText','devReqText'];
const src=names.map(n=>{const i=html.indexOf('function '+n);let d=0,j=html.indexOf('{',i);for(let k=j;k<html.length;k++){if(html[k]==='{')d++;if(html[k]==='}'&&--d===0)return html.slice(i,k+1)}throw n}).join('\n');
const groups=html.slice(html.indexOf('const DEV_CACHE_GROUPS'),html.indexOf('function devCacheKeys'));
eval(groups+'\n'+src);
// 连点计数
eq('首点计1',devTapNext(0,0,1000).count,1);
eq('窗口内累加',devTapNext(3,1000,3800).count,4);
eq('超3秒窗口重置',devTapNext(6,1000,4001).count,1);
eq('恰好3秒不重置',devTapNext(6,1000,4000).count,7);
eq('重置开新窗口',devTapNext(6,1000,5000).start,5000);
// PIN
eq('PIN哈希稳定',devPinHash('123456'),devPinHash('123456'));
eq('PIN不同哈希不同',devPinHash('123456')!==devPinHash('123457'),true);
eq('PIN不存明文',devPinHash('123456').includes('123456'),false);
eq('PIN 4位可',devPinValid('1234'),true);
eq('PIN 3位不可',devPinValid('123'),false);
eq('PIN 13位不可',devPinValid('1234567890123'),false);
eq('PIN字母不可',devPinValid('12ab'),false);
// 分源清缓存：只含缓存/状态键，不含凭证
const allKeys=['jw','water','conduct','lxt','announce'].flatMap(devCacheKeys);
eq('教务组含课表缓存',devCacheKeys('jw').includes('cache_jw_kb'),true);
eq('水电组含余额缓存',devCacheKeys('water').includes('cache_water'),true);
eq('水电组不清余额历史',devCacheKeys('water').includes('history_water'),false);
eq('未知组为空',devCacheKeys('nope').length,0);
eq('不清凭证键',allKeys.some(k=>/pass|user|cookie|token|openid|settings|memo/.test(k)),false);
// 脱敏
eq('学号打码',maskDiagText('user 2026001234 ok'),'user *** ok');
eq('手机号打码',maskDiagText('13812345678'),'***');
eq('token打码',maskDiagText('token=abc123xyz'),'token=***');
eq('短数字保留',maskDiagText('版本 0.21.13 第3节'),'版本 0.21.13 第3节');
// wiring
eq('版本',gradle.includes('versionName = "0.21.16"')&&gradle.includes('versionCode = 87'),true);
eq('更新日志条目',html.includes('const CHANGELOG'),true);
eq('入口默认隐藏',html.includes('id="btn-dev-entry" style="display:none"'),true);
eq('版本号连点接线',html.includes("closest('#about')")&&html.includes('onDevVersionTap'),true);
eq('PIN弹窗',html.includes('id="dev-pin-mask"')&&html.includes('id="dev-pin-input"'),true);
eq('首次设PIN',html.includes("openDevPin('set')")&&html.includes("store.set('dev_pin', devPinHash(pin))")&&html.includes('settings.devMode = true'),true);
eq('后续验证PIN',html.includes("openDevPin('verify')")&&html.includes("devPinHash(pin) !== store.get('dev_pin'"),true);
eq('开发者页',html.includes('id="page-dev"')&&html.includes("dev:'set-about'"),true);
eq('更新源下拉',html.includes('id="dev-update-source"')&&html.includes("callNative('devSetUpdateSource', mode)"),true);
eq('日志接线',html.includes("callNative('devLogTail')"),true);
eq('导出接线',html.includes("callNative('devCopyText', text)")&&html.includes('maskDiagText('),true);
eq('关闭清PIN',html.includes("store.del('dev_pin')"),true);
// 扩围
eq('五组',html.includes('一、状态与环境')&&html.includes('二、请求与解析')&&html.includes('三、缓存与同步')&&html.includes('四、模拟与通知')&&html.includes('五、危险区'),true);
eq('请求环30内存',html.includes('devReqRing.length > 30')&&html.includes('devReqRecord(method'),true);
eq('请求记录脱敏',devReqText([{method:'jwLogin',ms:12,ok:false,err:'user 2026001234 fail',at:0}]).includes('***'),true);
eq('请求记录空',devReqText([]).includes('暂无'),true);
eq('解析现场',html.includes('id="btn-dev-parse"')&&html.includes('onDevParse'),true);
eq('立即同步',html.includes('id="btn-dev-sync"')&&html.includes('refreshAll()'),true);
eq('测试通知',html.includes('id="btn-dev-notify"')&&html.includes('Native.notify(2998'),true);
eq('模拟横幅常驻',html.includes('id="dev-sim-banner"')&&html.includes('refreshSimBanner'),true);
eq('模拟只改显示',html.includes('function devNow()')&&html.includes('devSimOffset = 0'),true);
eq('环境信息',html.includes("callNative('devEnv')")&&html.includes('小组件更新于'),true);
eq('危险二次确认',html.includes('devConfirm(')&&html.includes('devDangerAction'),true);
eq('devMode存settings',html.includes('devMode: false')&&html.includes('!!settings.devMode'),true);
// native
eq('原生日志尾读',bridge.includes('fun devLogTail')&&bridge.includes('S2Diag.CURRENT_NAME'),true);
eq('原生脱敏',bridge.includes('fun maskDevText'),true);
eq('桥接查解锁',bridge.includes('fun devGate')&&bridge.includes('optBoolean("devMode"'),true);
eq('原生环境状态',bridge.includes('fun devEnv')&&bridge.includes('widgetUpdatedAt'),true);
eq('原生切源持久化',bridge.includes('fun devSetUpdateSource')&&bridge.includes('dev_update_source'),true);
eq('检查更新应用源模式',bridge.includes('UpdateClient.sourceMode = store.get("dev_update_source")'),true);
eq('UpdateClient单源模式',update.includes('var sourceMode')&&update.includes('listOf(SOURCES[sourceMode - 1])'),true);
eq('devConfirm记openedAt',/function devConfirm[\s\S]{0,400}mask\.dataset\.openedAt/.test(html),true);
eq('取消清devDangerAction',/function closeClearConfirm\(\) \{[\s\S]{0,200}devDangerAction = null/.test(html),true);
eq('关开发者恢复三源',html.includes("callNative('devSetUpdateSource', 0)"),true);
eq('请求仅开时记',html.includes('if (!settings.devMode) return; // 仅开发者模式开启时记'),true);
eq('确认不被confirmClear清掉',/function confirmClear\(\) \{\s*if \(devDangerAction\) return;/.test(html),true);
eq('document捕获后关弹窗执行',html.includes('const a = devDangerAction; devDangerAction = null;\n      closeClearConfirm();'),true);
console.log(`dev-mode ${pass}/${pass+fail}`);
process.exit(fail?1:0);
