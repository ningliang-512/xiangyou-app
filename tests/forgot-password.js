// 教务忘记密码（0.20.0）：node tests/forgot-password.js
const fs=require('fs');let pass=0,fail=0;
const eq=(n,a,b)=>{if(a===b){pass++}else{fail++;console.log('FAIL',n,a,b)}};
const html=fs.readFileSync('app/src/main/assets/index.html','utf8');
const gradle=fs.readFileSync('app/build.gradle.kts','utf8');
eq('忘记密码按钮',html.includes('id="jw-forgot-btn"')&&html.includes('忘记密码（去教务原系统找回）'),true);
eq('走原系统隔离跳转',/id="jw-forgot-btn" data-origin="jw"/.test(html),true);
eq('改完重登提示',html.includes('改完密码回这里重新登录'),true);
eq('版本0.20.0',gradle.includes('versionName = "0.21.18"')&&gradle.includes('versionCode = 89'),true);
eq('更新日志',html.includes("v:'0.20.0'")&&html.includes('教务登录加忘记密码'),true);
console.log(`forgot-password: ${pass} pass, ${fail} fail`);process.exit(fail?1:0);
