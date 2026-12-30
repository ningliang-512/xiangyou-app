const fs=require('fs');const html=fs.readFileSync('app/src/main/assets/index.html','utf8');const gradle=fs.readFileSync('app/build.gradle.kts','utf8');
let pass=0,fail=0;const eq=(n,a,b)=>{a===b?pass++:(fail++,console.log('FAIL',n,a,b))};
eq('版本',gradle.includes('versionName = "0.21.18"')&&gradle.includes('versionCode = 89'),true);
eq('日志',html.includes("v:'0.20.5'")&&html.includes('卫生检查页简略'),true);
eq('汇总',html.includes('hygiene-score')&&html.includes('优秀 ${excellent}'),true);
eq('最近8',html.includes('rows.slice(0,8)')&&html.includes('展开全部'),true);
eq('一行一条',html.includes('hygiene-row'),true);
eq('节次未动',html.includes('08:30'),true);
console.log(`hygiene-simplify ${pass} pass ${fail} fail`);process.exit(fail?1:0);
