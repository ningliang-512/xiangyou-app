// 公告页整合（0.21.5）：node tests/announce-list.js
const fs=require('fs'),path=require('path'),root=path.join(__dirname,'..');
const html=fs.readFileSync(path.join(root,'app/src/main/assets/index.html'),'utf8');
const gradle=fs.readFileSync(path.join(root,'app/build.gradle.kts'),'utf8');
function extract(n){const i=html.indexOf('function '+n+'(');let d=0;const j=html.indexOf('{',i);for(let k=j;k<html.length;k++){if(html[k]==='{')d++;if(html[k]==='}'&&--d===0)return html.slice(i,k+1);}throw Error(n);}
let pass=0,fail=0;const eq=(l,g,w)=>{if(JSON.stringify(g)===JSON.stringify(w))pass++;else{fail++;console.log('FAIL',l,g,w);}};
['parseAnnouncement','announceSigOf','parseAnnouncements','announceMdHtml','announcementHtml','announceMonthOf','announcementListHtml'].forEach(n=>(0,eval)(extract(n)));
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const d=parseAnnouncements({title:'最新',body:'最新正文',date:'2026-12-29',enabled:true,
 pinned:{title:'使用说明',body:'说明',date:'2026-12-28',enabled:true},
 items:[{title:'最新',body:'最新正文',date:'2026-12-29',enabled:true},
 {title:'旧一',body:'秘密内容',date:'2026-12-20',enabled:true},
 {title:'旧二',body:'x',date:'2026-11-05',enabled:true}]});
const out=announcementListHtml(d,esc);
eq('全部折叠无卡片',(out.match(/announce-card/g)||[]).length,0);
eq('置顶折叠行',out.includes('data-ann-pin="1"')&&out.includes('置顶')&&out.includes('使用说明'),true);
eq('最新正文折叠',out.includes('最新正文'),false);
eq('最新折叠行',out.includes('data-ann-idx="0"'),true);
eq('往期正文折叠',out.includes('秘密内容'),false);
eq('月份分组',out.includes('2026年12月')&&out.includes('2026年11月'),true);
eq('标题旁日期小字',out.includes('announce-row-date')&&out.includes('2026-12-20'),true);
eq('折叠行可点',out.includes('data-ann-idx="1"'),true);
eq('搜索命中正文',announcementListHtml(d,esc,'秘密').includes('旧一'),true);
eq('搜索无结果',announcementListHtml(d,esc,'不存在xyz').includes('没有找到'),true);
eq('搜索框',html.includes('id="announce-search"'),true);
eq('点开抽屉',html.includes("announceData.items")&&html.includes('openAnnounceModal()'),true);
eq('版本',gradle.includes('versionName = "0.21.17"')&&gradle.includes('versionCode = 88'),true);
eq('日志',html.includes("v:'0.21.5'")&&html.includes('公告页全部折叠'),true);
console.log(`announce-list ${pass}/${pass+fail}`);process.exit(fail?1:0);
