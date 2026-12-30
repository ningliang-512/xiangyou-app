// 0.21.16: 菜鸟驿站入口 + 查询页顶部细条搜索
const fs=require('fs'),path=require('path');
const root=path.join(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const html=read('app/src/main/assets/index.html');
const bridge=read('app/src/main/java/com/ning/xiangyou/Bridge.kt');
const manifest=read('app/src/main/AndroidManifest.xml');
const gradle=read('app/build.gradle.kts');
let pass=0,fail=0;const eq=(n,a,b)=>{if(a===b){pass++}else{fail++;console.log('FAIL',n,a,b)}};
// 版本
eq('versionName',gradle.includes('versionName = "0.21.18"'),true);
eq('versionCode',gradle.includes('versionCode = 89'),true);
// 菜鸟入口在查询页
const campus=html.slice(html.indexOf('id="page-campus"'),html.indexOf('id="page-course"'));
eq('菜鸟行',campus.includes('id="btn-cainiao"'),true);
eq('菜鸟文案',campus.includes('菜鸟驿站'),true);
// 干净地址：无个人追踪参数
eq('小程序id',bridge.includes('x_miniapp_id=3000000091151181'),true);
eq('校园版路径',bridge.includes('m-end-school-tab'),true);
for(const p of ['ut_sk','sp_tk','suid=','un=']) eq('无追踪参数'+p,bridge.includes(p),false);
eq('taobao scheme',bridge.includes('taobao://$path'),true);
eq('指定淘宝包',bridge.includes('setPackage("com.taobao.taobao")'),true);
eq('https兜底',bridge.includes('https://$path'),true);
eq('queries声明',manifest.includes('<package android:name="com.taobao.taobao" />'),true);
// 搜索框：最上面细条，无大卡片
eq('无search-card',html.includes('search-card'),false);
eq('细条搜索',campus.includes('class="campus-search"'),true);
eq('搜索在标题前',campus.indexOf('id="course-search"')<campus.indexOf('<h1>查询</h1>'),true);
eq('结果容器保留',campus.includes('id="course-search-results"'),true);
eq('乐校通最下面',campus.indexOf('data-goto="lxt"')>campus.indexOf('id="btn-cainiao"'),true);
eq('行卡压缩',html.includes('#page-campus .index-row'),true);
eq('日志条目',html.includes("v:'0.21.16'"),true);
console.log(`cainiao-search-02116 ${pass}/${pass+fail}`);
process.exit(fail?1:0);
