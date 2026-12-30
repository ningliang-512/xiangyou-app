// 课表导出单日/一周双模式：node tests/export-day-week.js
const fs=require('fs');const html=fs.readFileSync(__dirname+'/../app/src/main/assets/index.html','utf8');
function extract(name){const i=html.indexOf('function '+name+'(');if(i<0)throw new Error('missing '+name);
  let d=0,j=html.indexOf('{',i);for(let k=j;k<html.length;k++){if(html[k]==='{')d++;
  if(html[k]==='}'&&--d===0)return html.slice(i,k+1);}throw new Error('unbalanced '+name);}
eval(extract('exportGridModel'));eval(extract('exportDayModel'));eval(extract('exportClock'));
let pass=0,fail=0;const eq=(n,a,b)=>{const x=JSON.stringify(a),y=JSON.stringify(b);
  if(x===y)pass++;else{fail++;console.log('FAIL',n,x,y);}};
const courses=[
 {name:'计算机网络技术',day:5,section:1,detail:['张老师','教学楼405']},
 {name:'计算机网络技术',day:5,section:2,detail:['张老师','教学楼405']},
 {name:'思想道德与法治',day:5,section:3,detail:['李老师','教学楼406']},
 {name:'思想道德与法治',day:5,section:4,detail:['李老师','教学楼406']},
 {name:'网络空间安全导论',day:5,section:5,detail:['王老师','教学楼611']},
 {name:'网络空间安全导论',day:5,section:8,detail:['王老师','教学楼611']},
 {name:'高等数学',day:1,section:1,detail:['赵老师','教学楼301']},
 {name:'大学英语',day:3,section:5,detail:['刘老师','教学楼202']}];
const week=exportGridModel(courses,17,()=>true);
const day=exportDayModel(courses,17,5,()=>true);
eq('一周含全部天',[...new Set(week.map(c=>c.day))].sort(),[1,3,5]);
eq('单日只含周五',day.every(c=>c.day===5),true);
eq('单日三门合并',day.map(c=>[c.name,c.section,c.endSection]),
 [['计算机网络技术',1,2],['思想道德与法治',3,4],['网络空间安全导论',5,5],['网络空间安全导论',8,8]]);
eq('单日不串周一',day.some(c=>c.name==='高等数学'),false);
eq('空日为空',exportDayModel(courses,17,7,()=>true),[]);
const times=['08:30','09:25','10:25','11:20','14:00','14:55','15:50','16:45'];
eq('午休开始=4节结束',exportClock(times,4,45),'12:05');
eq('午休结束=5节开始',exportClock(times,5,0),'14:00');
eq('没填表不编时间',exportClock([],1,0),'');
eq('单日按钮',html.includes('id="jw-export-day">导出单日课表图'),true);
eq('一周按钮',html.includes('id="jw-export-img">导出本周课表图'),true);
eq('单日入口',html.includes("exportTimetable('day')"),true);
eq('一周入口',html.includes("exportTimetable('week')"),true);
eq('午休胶囊',html.includes("' 午休'")&&html.includes('#F59E0B'),true);
eq('底部来源',html.includes('自动生成于教务课表 · 如有变动以教务系统为准'),true);
console.log(`export-day-week: ${pass} pass, ${fail} fail`);process.exit(fail?1:0);
