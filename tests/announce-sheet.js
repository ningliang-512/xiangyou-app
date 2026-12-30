// 公告底部抽屉（0.21.5）：node tests/announce-sheet.js
const fs=require('fs'),path=require('path');const root=path.join(__dirname,'..');
const html=fs.readFileSync(path.join(root,'app/src/main/assets/index.html'),'utf8');
let pass=0,fail=0;const eq=(l,g,w)=>{if(g===w)pass++;else{fail++;console.log('FAIL',l,'got',g,'want',w);}};
eq('抽屉结构',html.includes('class="announce-mask sheet-mask" id="announce-mask"')&&html.includes('id="announce-sheet"')&&html.includes('id="announce-handle"'),true);
eq('半屏高度',html.includes('height:62dvh'),true);
eq('全屏展开',html.includes('.announce-sheet.expanded { height:92dvh; }'),true);
eq('弹性入场',html.includes('@keyframes sheet-in')&&html.includes('sheet-in .44s var(--ease-out)'),true);
eq('上拉展开阈值',html.includes('dy < -56'),true);
eq('下拉关闭阈值',html.includes('dy > 96'),true);
eq('跟手位移',html.includes("sheet.style.transform = 'translateY(' + dy + 'px)'"),true);
eq('拖拽初始化',html.includes('initAnnounceSheetDrag();'),true);
eq('Markdown保留',html.includes('announceMdHtml'),true);
eq('日志',html.includes('公告改底部抽屉'),true);
console.log(`announce-sheet ${pass}/${pass+fail}`);process.exit(fail?1:0);
