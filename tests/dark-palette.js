// 主题配色静态核对（0.21.17 参考图同款）：node tests/dark-palette.js
const fs=require('fs');const html=fs.readFileSync(__dirname+'/../app/src/main/assets/index.html','utf8');
const manifest=fs.readFileSync(__dirname+'/../app/src/main/AndroidManifest.xml','utf8');
const bridge=fs.readFileSync(__dirname+'/../app/src/main/java/com/ning/xiangyou/Bridge.kt','utf8');
const main=fs.readFileSync(__dirname+'/../app/src/main/java/com/ning/xiangyou/MainActivity.kt','utf8');
let pass=0,fail=0;const eq=(n,a,b)=>{if(a===b)pass++;else{fail++;console.log('FAIL',n,a,b);}};
for(const v of ['--bg:#FFFFFF','--ink:#12233F','--primary-fill:#245BFF','--bg:#0B1526','--ink:#EDF2FB','color-scheme:dark','border-left:6px solid var(--blue)'])
  eq('var '+v,html.includes(v),true);
eq('acct ok teal',html.includes('.acct-row.ok { background:var(--card-2); border-left-color:var(--teal); }'),true);
eq('daynight theme',manifest.includes('@style/AppTheme'),true); // 0.20.4 启动底色随系统，parent 仍 Material.NoActionBar
eq('uiMode config',manifest.includes('uiMode'),true);
eq('native systemDark',bridge.includes('"systemDark"'),true);
eq('config push',main.includes('onConfigurationChanged')&&main.includes('__onSystemTheme'),true);
eq('js native priority',html.includes('nativeSystemDark'),true);
console.log(`dark-palette(theme): ${pass} pass, ${fail} fail`);process.exit(fail?1:0);
