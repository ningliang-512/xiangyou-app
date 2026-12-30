// 0.21.18 课程卡片紧凑化 + CI 陈旧测试清理：node tests/compact-course-02118.js
const fs=require('fs'),path=require('path');
const root=path.join(__dirname,'..');
const html=fs.readFileSync(path.join(root,'app/src/main/assets/index.html'),'utf8');
const gradle=fs.readFileSync(path.join(root,'app/build.gradle.kts'),'utf8');
const readme=fs.readFileSync(path.join(root,'README.md'),'utf8');
const versioning=fs.readFileSync(path.join(root,'docs/VERSIONING.md'),'utf8');
const announce=fs.readFileSync(path.join(root,'tests/announce-sheet.js'),'utf8');
let pass=0,fail=0;const eq=(n,a,b)=>{if(a===b)pass++;else{fail++;console.log('FAIL',n,a,b);}};
// App 内时间线课程卡
eq('时间线行距',html.includes('.tl-row { display:flex; gap:8px; align-items:stretch; margin:7px 0; }'),true);
eq('时间线卡内边距',html.includes('border-radius:18px; padding:10px 13px;'),true);
eq('时间线标题字号',html.includes('.tl-name { font-size:17px;'),true);
eq('时间线图标',html.includes('.tl-icon { flex:none; width:36px; height:36px;'),true);
eq('时间小卡',html.includes('.tl-time { flex:none; width:50px;'),true);
// 全部课表/搜索课程卡
eq('课程卡内边距',html.includes('padding:11px 14px; margin:7px 0;'),true);
eq('课程卡标题字号',html.includes('.course .name { font-size:17px;'),true);
eq('长名防溢出',html.includes('.tl-name { font-size:17px; font-weight:800; line-height:1.3; overflow-wrap:anywhere; }')
  &&html.includes('.course .name { font-size:17px; font-weight:800; line-height:1.3; overflow-wrap:anywhere; }'),true);
eq('点击区保留',html.includes('button.tl-card { border:0; font:inherit; color:inherit; cursor:pointer; min-height:44px; }')
  &&html.includes('cursor:pointer; min-height:44px;'),true);
// 导出图紧凑尺寸
eq('单日卡高',html.includes('cardH = 176, gap = 20, headH = 264'),true);
eq('单日标题字号',html.includes("g.font = '800 44px sans-serif';"),true);
eq('单日午休紧凑',html.includes('hasLunch ? 88 : 0'),true);
eq('一周时间轴尺寸',html.includes('W = 2400, M = 90, labelW = 250, headH = 340, rowH = 236'),true);
eq('一周时间轴刻度',html.includes('axis0 = 480, axis1 = 1320'),true);
eq('一周午休带',html.includes("g.fillStyle = '#FFF6E5'"),true);
// 版本与日志
eq('版本',gradle.includes('versionName = "0.21.18"')&&gradle.includes('versionCode = 89'),true);
eq('应用内日志',html.includes("v:'0.21.18'")&&html.includes('课程卡片更紧凑'),true);
eq('README同步',readme.includes('0.21.18 / versionCode 89'),true);
eq('VERSIONING同步',versioning.includes('0.21.18 / versionCode 89'),true);
// CI：陈旧重复测试已移除，抽屉断言与真实动画一致
eq('陈旧dev测试移除',fs.existsSync(path.join(root,'tests/dev-mode-02113.js')),false);
eq('抽屉真实缓动',announce.includes('sheet-in .44s var(--ease-out)')
  &&html.includes('animation:sheet-in .44s var(--ease-out)'),true);
console.log(`compact-course-02118: ${pass} pass, ${fail} fail`);
process.exit(fail?1:0);
