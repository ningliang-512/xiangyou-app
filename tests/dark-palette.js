// 全局黑白配色静态核对：node tests/dark-palette.js
const fs=require('fs');const html=fs.readFileSync(__dirname+'/../app/src/main/assets/index.html','utf8');
const manifest=fs.readFileSync(__dirname+'/../app/src/main/AndroidManifest.xml','utf8');
const bridge=fs.readFileSync(__dirname+'/../app/src/main/java/com/ning/xiangyou/Bridge.kt','utf8');
const main=fs.readFileSync(__dirname+'/../app/src/main/java/com/ning/xiangyou/MainActivity.kt','utf8');
let pass=0,fail=0;const eq=(n,a,b)=>{if(a===b)pass++;else{fail++;console.log('FAIL',n,a,b);}};
const hexes=[...new Set(html.match(/#[0-9A-Fa-f]{6}/g)||[])];
for(const h of hexes){const r=h.slice(1,3),g=h.slice(3,5),b=h.slice(5,7);eq('grayscale '+h,r===g&&g===b,true);}
for(const v of ['--bg:#FFFFFF','--ink:#000000','--primary-fill:#000000','--bg:#000000','--ink:#FFFFFF','--primary-fill:#FFFFFF','color-scheme:dark','background:var(--bg); border:1px solid var(--ink)'])
  eq('var '+v,html.includes(v),true);
eq('acct no fill',/\.acct-row\.ok, \.acct-row\.bad, \.acct-row\.unknown \{ background:var\(--bg\); \}/.test(html),true);
eq('daynight theme',manifest.includes('@style/AppTheme'),true); // 0.20.4 启动底色随系统，parent 仍 Material.NoActionBar
eq('uiMode config',manifest.includes('uiMode'),true);
eq('native systemDark',bridge.includes('"systemDark"'),true);
eq('config push',main.includes('onConfigurationChanged')&&main.includes('__onSystemTheme'),true);
eq('js native priority',html.includes('nativeSystemDark'),true);
console.log(`dark-palette(bw): ${pass} pass, ${fail} fail`);process.exit(fail?1:0);
