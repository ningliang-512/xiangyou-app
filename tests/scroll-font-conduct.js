const fs=require('fs');const html=fs.readFileSync('app/src/main/assets/index.html','utf8');
let pass=0,fail=0;const eq=(n,a,b)=>{a===b?pass++:(fail++,console.log('FAIL',n,a,b))};
eq('滚动保存',html.includes('pageScroll[currentPage] = window.scrollY'),true);
eq('返回恢复',html.includes('(opts && opts.fromBack) ? (pageScroll[name] || 0) : 0'),true);
eq('字体六档',['system','hei','song','kai','fangsong','yuan'].every(v=>html.includes(`value="${v}"`)),true);
eq('字体应用',html.includes('applyFontFamily')&&html.includes('KaiTi')&&html.includes('FangSong'),true);
eq('操行缓存保留',html.includes('cc.owner !== user'),true);
eq('同步渲染缓存',html.includes('renderConduct(cc2.records, true)'),true);
console.log(`scroll-font-conduct ${pass} pass ${fail} fail`);process.exit(fail?1:0);
