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
const names=['devTapNext','devPinHash','devPinValid','devCacheKeys','maskDiagText'];
const src=names.map(n=>{const i=html.indexOf('function '+n);let d=0,j=html.indexOf('{',i);for(let k=j;k<html.length;k++){if(html[k]==='{')d++;if(html[k]==='}'&&--d===0)return html.slice(i,k+1)}throw n}).join('\n');
const groups=html.slice(html.indexOf('const DEV_CACHE_GROUPS'),html.indexOf('function devCacheKeys'));
eval(groups+'\n'+src);
// 连点计数
eq('首点计1',devTapNext(0,0,1000),1);
eq('连点累加',devTapNext(3,1000,1800),4);
eq('间隔超1.5s重置',devTapNext(6,1000,2600),1);
eq('恰好1.5s不重置',devTapNext(6,1000,2500),7);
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
eq('未知组为空',devCacheKeys('nope').length,0);
eq('不清凭证键',allKeys.some(k=>/pass|user|cookie|token|openid|settings|memo/.test(k)),false);
// 脱敏
eq('学号打码',maskDiagText('user 2026001234 ok'),'user *** ok');
eq('手机号打码',maskDiagText('13812345678'),'***');
eq('token打码',maskDiagText('token=abc123xyz'),'token=***');
eq('短数字保留',maskDiagText('版本 0.21.13 第3节'),'版本 0.21.13 第3节');
// wiring
eq('版本',gradle.includes('versionName = "0.21.13"')&&gradle.includes('versionCode = 84'),true);
eq('更新日志条目',html.includes("v:'0.21.13'"),true);
eq('入口默认隐藏',html.includes('id="btn-dev-entry" style="display:none"'),true);
eq('版本号连点接线',html.includes("closest('#about')")&&html.includes('onDevVersionTap'),true);
eq('PIN弹窗',html.includes('id="dev-pin-mask"')&&html.includes('id="dev-pin-input"'),true);
eq('首次设PIN',html.includes("openDevPin('set')")&&html.includes("store.set('dev_pin', devPinHash(pin))"),true);
eq('后续验证PIN',html.includes("openDevPin('verify')")&&html.includes("devPinHash(pin) !== store.get('dev_pin'"),true);
eq('开发者页',html.includes('id="page-dev"')&&html.includes("dev:'set-about'"),true);
eq('更新源下拉',html.includes('id="dev-update-source"')&&html.includes("callNative('devSetUpdateSource', mode)"),true);
eq('日志接线',html.includes("callNative('devLogTail')"),true);
eq('导出接线',html.includes("callNative('devCopyText', text)")&&html.includes('maskDiagText('),true);
eq('关闭清PIN',html.includes("store.del('dev_pin')"),true);
// native
eq('原生日志尾读',bridge.includes('fun devLogTail')&&bridge.includes('S2Diag.CURRENT_NAME'),true);
eq('原生脱敏',bridge.includes('fun maskDevText'),true);
eq('原生切源持久化',bridge.includes('fun devSetUpdateSource')&&bridge.includes('dev_update_source'),true);
eq('检查更新应用源模式',bridge.includes('UpdateClient.sourceMode = store.get("dev_update_source")'),true);
eq('UpdateClient单源模式',update.includes('var sourceMode')&&update.includes('listOf(SOURCES[sourceMode - 1])'),true);
console.log(`dev-mode-02113 ${pass}/${pass+fail}`);
process.exit(fail?1:0);
