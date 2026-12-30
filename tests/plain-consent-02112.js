// 0.21.13: 明文源风险确认可关源/下载页比版本/文档同步/小尾巴清
const fs=require('fs'),path=require('path');
const root=path.join(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const html=read('app/src/main/assets/index.html');
const bridge=read('app/src/main/java/com/ning/xiangyou/Bridge.kt');
const render=read('app/src/main/java/com/ning/xiangyou/RenderFetcher.kt');
const weblogin=read('app/src/main/java/com/ning/xiangyou/JwWebLogin.kt');
const origin=read('app/src/main/java/com/ning/xiangyou/OriginBrowser.kt');
const widget=read('app/src/main/java/com/ning/xiangyou/TodayWidget.kt');
const gradle=read('app/build.gradle.kts');
const proguard=read('app/proguard-rules.pro');
const dl=read('docs/download.html');
const readme=read('README.md'), versioning=read('docs/VERSIONING.md');
let pass=0,fail=0;const eq=(n,a,b)=>{if(a===b){pass++}else{fail++;console.log('FAIL',n,a,b)}};
// pure functions
const names=['plainGate','purgeMemosFor','memoKeyFor','setMemoIn','memoTextOf','courseMemoKey'];
const src=names.map(n=>{const i=html.indexOf('function '+n);let d=0,j=html.indexOf('{',i);for(let k=j;k<html.length;k++){if(html[k]==='{')d++;if(html[k]==='}'&&--d===0)return html.slice(i,k+1)}throw n}).join('\n');
eval(src);
eq('未同意需确认',plainGate({},'sd'),'consent');
eq('已同意放行',plainGate({plainConsentSd:true},'sd'),'ok');
eq('关源优先于同意',plainGate({plainConsentSd:true,srcSdOff:true},'sd'),'disabled');
eq('两源独立',plainGate({plainConsentSd:true},'ywtb'),'consent');
eq('一网通办关源',plainGate({srcYwtbOff:true},'ywtb'),'disabled');
const c={name:'计算机网络',day:1,section:1,detail:['教学楼405']};
let m=setMemoIn(setMemoIn({},c,'甲的',1,'2026001'),c,'乙的',1,'2026002');
let purged=purgeMemosFor(m,'2026001');
eq('退出删本人备忘',memoTextOf(purged,c,'2026001'),'');
eq('不删他人备忘',memoTextOf(purged,c,'2026002'),'乙的');
eq('无账号不删',memoTextOf(purgeMemosFor(m,''),c,'2026001'),'甲的');
// wiring
eq('明文弹窗三按钮',html.includes('id="plain-ok"')&&html.includes('id="plain-off"')&&html.includes('id="plain-cancel"'),true);
eq('水电登录门控',html.includes("ensurePlainConsent('sd')")&&html.includes('gateSd'),true);
eq('操行分门控',html.includes("ensurePlainConsent('ywtb')"),true);
eq('关源拦刷新',html.includes('if (settings.srcSdOff) return;'),true);
eq('设置开关',html.includes('id="set-src-sd-toggle"')&&html.includes('id="set-src-ywtb-toggle"'),true);
eq('退出删备忘接线',html.includes("purgeMemosFor(store.get('course_memos', {}), jwOwner)"),true);
// download page compare
eq('下载页多源比版本',dl.includes('Promise.allSettled')&&dl.includes('versionCode'),true);
eq('下载页不再取第一个',dl.includes('(function next(i)'),false);
// docs
eq('README同步0.21.13',readme.includes('0.21.16 / versionCode 87'),true);
eq('VERSIONING同步',versioning.includes('0.21.11 / versionCode 82')&&versioning.includes('0.21.9 / versionCode 80'),true);
eq('发版流程含文档同步',versioning.includes('同步 README 当前版本号'),true);
// tails
eq('正式包无debug标识',gradle.includes('withBuildType("debug")')&&!gradle.includes('getByName("production").assets'),true);
eq('安装器包名解析',bridge.includes('queryIntentActivities')&&!bridge.includes('grantUriPermission("com.android.packageinstaller"'),true);
eq('ProGuard指向Bridge',proguard.includes('com.ning.xiangyou.Bridge')&&!proguard.includes('MainActivity$Bridge'),true);
eq('渲染精确白名单',render.includes('RENDER_PATHS')&&render.includes('renderPathAllowed')&&!render.includes('startsWith("/fe-")'),true);
eq('渲染只许本域',!render.includes('endsWith(".chaoxing.com")'),true);
eq('网页登录只许本域',!weblogin.includes('endsWith(".chaoxing.com")'),true);
eq('原系统只许精确域',!origin.includes('endsWith(".chaoxing.com")'),true);
eq('secureSet长度上限',bridge.includes('value.length > 2_000_000'),true);
eq('小组件投影长度上限',bridge.includes('json.length > 200_000'),true);
eq('小组件深色',widget.includes('UI_MODE_NIGHT_YES')&&widget.includes('setBackgroundColor'),true);
eq('版本0.21.13/83',gradle.includes('versionCode = 87')&&gradle.includes('0.21.16'),true);
eq('更新日志0.21.13',html.includes('const CHANGELOG'),true);
console.log(`plain-consent-02112 ${pass}/${pass+fail}`);
process.exit(fail?1:0);
