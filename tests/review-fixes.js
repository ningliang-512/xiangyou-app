// 审查3/4静态核对：node tests/review-fixes.js
const fs=require('fs');const rd=p=>fs.readFileSync(p,'utf8');
const lx=rd('app/src/main/java/com/ning/xiangyou/LextongClient.kt');
const up=rd('app/src/main/java/com/ning/xiangyou/UpdateClient.kt');
const gradle=rd('app/build.gradle.kts');const html=rd('app/src/main/assets/index.html');
let pass=0,fail=0;const eq=(l,g,w)=>{if(g===w)pass++;else{fail++;console.log('FAIL',l,g,w);}};
eq('乐校通官方域白名单',lx.includes('host.endsWith(".lxt6.cn")')&&lx.includes('u.protocol != "https"'),true);
eq('登录响应任意主机忽略',lx.includes('bizHost = allowedBizHost(url) ?: DEFAULT_BIZ_HOST'),true);
eq('恢复域名复核',lx.includes('bizHost = allowedBizHost(savedHost) ?: DEFAULT_BIZ_HOST'),true);
eq('请求前复核',lx.includes('allowedBizHost(url, requireOrigin = false)'),true);
eq('相对重定向解析',up.includes('URL(URL(current), location)')&&up.includes('resolveRedirect(url, loc)'),true);
eq('重定向解析后白名单',up.includes('require(isAllowedApk(next))'),true);
eq('版本',gradle.includes('versionName = "0.20.5"')&&gradle.includes('versionCode = 68'),true);
eq('更新日志',html.includes("v:'0.20.4'")&&html.includes('乐校通业务域名'),true);
console.log(`review-fixes: ${pass} pass, ${fail} fail`);process.exit(fail?1:0);
