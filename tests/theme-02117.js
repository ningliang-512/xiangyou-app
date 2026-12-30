// 0.21.17 参考图主题静态核对：node tests/theme-02117.js
const fs=require('fs');const R=__dirname+'/..';
const html=fs.readFileSync(R+'/app/src/main/assets/index.html','utf8');
const main=fs.readFileSync(R+'/app/src/main/java/com/ning/xiangyou/MainActivity.kt','utf8');
const widget=fs.readFileSync(R+'/app/src/main/java/com/ning/xiangyou/TodayWidget.kt','utf8');
const night=fs.readFileSync(R+'/app/src/main/res/values-night/themes.xml','utf8');
const gradle=fs.readFileSync(R+'/app/build.gradle.kts','utf8');
let pass=0,fail=0;const eq=(n,a,b)=>{if(a===b)pass++;else{fail++;console.log('FAIL',n,a,b);}};
// 浅色参考图色板
for(const v of ['--bg:#FFFFFF','--ink:#12233F','--muted:#667085','--blue:#245BFF','--teal:#07947F',
  '--purple:#7C3AED','--orange:#F59E0B','--card-1:#E8F0FE','--card-2:#E2F2EE','--card-3:#F0EAFB',
  '--card-4:#FFF3E0','--green:#12805C','--pink:#C2255C','--yellow:#A16207','--red:#D92D20','--card-5:#E3F4E5','--card-6:#FDE8F1','--card-7:#FEF6D8','--card-8:#FEF3F2','--primary-fill:#245BFF','--danger:#D92D20','--ok:#07947F'])
  eq('light '+v,html.includes(v),true);
// 深色深海军蓝 + 同系亮强调
for(const v of ['--bg:#0B1526','--surface:#14213A','--ink:#EDF2FB','--blue:#7AA2FF','--teal:#34C7AE',
  '--purple:#B79CFF','--orange:#FBBF24','color-scheme:dark'])
  eq('dark '+v,html.includes(v),true);
// 课程卡四色左条 + 按名稳定分配
for(const c of ['c1','c2','c3','c4','c5','c6','c7','c8'])
  eq('tl '+c,new RegExp('\\.tl-card\\.'+c+' \\{ background:var\\(--card-'+c[1]+'\\); border-left:6px solid').test(html),true);
eq('stable color',html.includes("reduce((a, ch) => a + ch.codePointAt(0), 0) % 8) + 1"),true);
// 查询入口语义分色 + 乐校通最下（nth-child 6）
eq('campus rows',html.includes('#page-campus .index-row:nth-child(6) { background:var(--card-5); border-left:6px solid var(--green); }'),true);
eq('conduct pink',html.includes('#page-campus .index-row:nth-child(3) { background:var(--card-6); border-left:6px solid var(--pink); }'),true);
eq('cainiao orange',html.includes('#page-campus .index-row:nth-child(5) { background:var(--card-4); border-left:6px solid var(--orange); }'),true);
// 状态色可辨识：账号 ok 青/bad 红/unknown 橙
eq('acct ok',html.includes('.acct-row.ok { background:var(--card-2); border-left-color:var(--teal); }'),true);
eq('acct bad',html.includes('.acct-row.bad { background:var(--error-bg); border-left-color:var(--danger); }'),true);
// 原生同步：状态栏/启动/Widget 深海军蓝
eq('native bg',main.includes('0xFF0B1526')&&!main.includes('Color.BLACK'),true);
eq('widget bg',widget.includes('0xFF0B1526')&&widget.includes('0xFF12233F'),true);
eq('night theme',night.includes('#0B1526'),true);
// 版本与日志
eq('version',gradle.includes('versionCode = 88')&&gradle.includes('versionName = "0.21.17"'),true);
eq('changelog',html.includes("v:'0.21.17'"),true);
// 旧纯黑白主色不再残留（导出图/内联底色已换）
eq('no pure black',html.includes('#000000'),false);
console.log(`theme-02117: ${pass} pass, ${fail} fail`);process.exit(fail?1:0);
