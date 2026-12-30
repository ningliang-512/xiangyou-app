// 提醒中心+布局分级（0.21.0）
const fs=require('fs');const html=fs.readFileSync('app/src/main/assets/index.html','utf8');
const gradle=fs.readFileSync('app/build.gradle.kts','utf8');
let pass=0,fail=0;const eq=(n,a,b)=>{a===b?pass++:(fail++,console.log('FAIL',n,a,b))};
eq('版本',gradle.includes('versionName = "0.21.13"')&&gradle.includes('versionCode = 84'),true);
eq('日志',html.includes("v:'0.21.0'")&&html.includes('提醒中心'),true);
eq('仪表盘入口',html.includes('data-goto="inbox"')&&html.includes('id="inbox-badge"'),true);
eq('收件箱页',html.includes('id="page-inbox"')&&html.includes('id="inbox-list"')&&html.includes('id="inbox-read-all"'),true);
eq('路由',html.includes("inbox:'home'")&&html.includes("'set-appearance':'settings'"),true);
eq('先落箱',html.includes('recordInbox(kind, title, body)')&&html.includes("recordInbox(String(eventId)"),true);
eq('后台补发落箱',html.includes('recordInbox(x.kind'),true);
const set=html.slice(html.indexOf('id="page-settings"'),html.indexOf('id="page-set-appearance"'));
eq('设置外层无外观卡',set.includes('id="set-font-family"'),false);
eq('设置外观入口',set.includes('data-goto="set-appearance"'),true);
eq('设置提醒中心入口',set.includes('id="inbox-badge-set"'),true);
const app=html.slice(html.indexOf('id="page-set-appearance"'),html.indexOf('id="page-inbox"'));
eq('外观子页字体',app.includes('id="set-font-family"')&&app.includes('id="set-dark-mode"'),true);
// 纯函数抽测
const src=html.match(/function mergeInbox[\s\S]*?\n  \}/)[0];
const mergeInbox=eval('('+src.replace('function mergeInbox','function')+')');
const now=Date.now();
let l=mergeInbox([],{title:'a',body:'b',at:now},now);eq('入箱',l.length,1);
l=mergeInbox(l,{title:'a',body:'b',at:now+1000},now);eq('同条去重',l.length,1);
l=mergeInbox([{title:'old',body:'x',at:now-31*86400000}],{title:'n',body:'y',at:now},now);eq('过期清理',l.length,1);
console.log(`inbox-layout ${pass} pass ${fail} fail`);process.exit(fail?1:0);
