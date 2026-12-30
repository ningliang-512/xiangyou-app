const fs=require('fs');const html=fs.readFileSync('app/src/main/assets/index.html','utf8');const gradle=fs.readFileSync('app/build.gradle.kts','utf8');const bridge=fs.readFileSync('app/src/main/java/com/ning/xiangyou/Bridge.kt','utf8');
let n=0,f=0;const eq=(name,a,b)=>{n++;if(a!==b){f++;console.log('FAIL',name,a,b)}};
eq('版本',gradle.includes('versionName = "0.21.18"')&&gradle.includes('versionCode = 89'),true);
eq('日志',html.includes("v:'0.21.5'"),true);
eq('卫生缓存渲染',html.includes('function renderHygieneCache')&&html.includes('renderHygieneCache();'),true);
eq('操行原始分解析',html.includes('德育操行分')&&html.includes('conductScore = m[1]'),true);
const raw='信安262\n100\n德育操行分\n0\n奖励得分';const m=raw.match(/(\d+(?:\.\d+)?)\s*\n\s*德育操行分/);eq('截图样本100',m&&m[1],'100');
eq('原生存密兜底',bridge.includes('ywtb_pass'),true);
console.log(`hygiene-conduct-fix ${n-f}/${n}`);process.exit(f?1:0);
