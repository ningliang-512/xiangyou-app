// 通知版 0.21.8：通道关闭检测/考试防挤/退出清提醒勿扰/小组件过期
const fs=require('fs');let pass=0,fail=0;
const eq=(n,a,b)=>{if(a===b)pass++;else{fail++;console.log('FAIL',n,a,b)}};
const rd=f=>fs.readFileSync(f,'utf8');
const html=rd('app/src/main/assets/index.html');
function extract(name){const i=html.indexOf('function '+name+'(');let d=0,j=html.indexOf('{',i);
 for(let k=j;k<html.length;k++){if(html[k]==='{')d++;if(html[k]==='}'&&--d===0)return html.slice(i,k+1);}}
eval(extract('permNotifyAction'));eval(extract('permViewModel'));
eq('通道关不算none',permNotifyAction('granted',false),'guide_settings');
eq('通道开none',permNotifyAction('granted',true),'none');
eq('未知通道不误报',permNotifyAction('granted',undefined),'none');
const row=permViewModel({notifyStatus:'granted',notifyChannelEnabled:false})[0];
eq('通道关状态文案',row.state,'通道已关闭');eq('通道关ok假',row.ok,false);
eq('通道开状态',permViewModel({notifyStatus:'granted',notifyChannelEnabled:true})[0].state,'已开启');
// 考试防挤：80 节课 + 1 场考试，考试两条必须在 64 内
eval(extract('parseExamDate'));eval(extract('buildReminders'));
const now=new Date();now.setHours(0,0,0,0);
const courses=[];for(let d=1;d<=7;d++)for(let sec=1;sec<=12;sec++)
  courses.push({day:d,section:sec,name:'课'+d+'-'+sec,detail:[],weeks:null});
const examDate=new Date(now.getTime()+10*86400000);
const exams=[{'课程':'期末考','日期':examDate.getFullYear()+'-'+(examDate.getMonth()+1)+'-'+examDate.getDate(),'考场':'401'}];
const list=buildReminders(courses,exams,{now:now.getTime(),
  sectionTimes:Array(12).fill('08:30'),courseLead:15,notifyCourse:true,notifyExamSoon:true,
  anchorMonday:now.getTime(),anchorWeek:1});
eq('上限64',list.length,64);
eq('考试前晚在',list.some(r=>r.title.includes('明天考试')),true);
eq('考试当天在',list.some(r=>r.title.includes('今天考试')),true);
eq('按时间排序',list.every((r,i)=>i===0||list[i-1].at<=r.at),true);
// 退出清提醒/勿扰/收件箱
eq('clearJwReminders清闹钟',html.includes("Native.scheduleReminders('[]')"),true);
eq('clearJwReminders清勿扰',html.includes("Native.setClassDnd('[]', false)"),true);
eq('clearJwSessionData调用',/function clearJwSessionData\(\) \{[^}]*clearJwReminders\(\);/.test(html),true);
eq('收件箱清教务类',html.includes("['教务','考试','课表','成绩'].includes"),true);
// 小组件过期：单日 writer 已删、无课表清投影、原生认日期
eq('pushWidget单日已删',html.includes('function pushWidget()'),false);
eq('无kb清投影',html.includes("if (!kb) { Native.setWidgetData(''); return; }"),true);
eq('投影带date',html.includes('date: todayKey'),true);
eq('清缓存清小组件',html.includes("clearWidgetData(); renderHome(); pushReminders();"),true);
const tw=rd('app/src/main/java/com/ning/xiangyou/TodayWidget.kt');
eq('原生单日认日期',tw.includes('json.optString("date") == todayKey'),true);
const nh=rd('app/src/main/java/com/ning/xiangyou/NotifyHelper.kt');
eq('通道importance检测',nh.includes('IMPORTANCE_NONE')&&nh.includes('areNotificationsEnabled'),true);
const br=rd('app/src/main/java/com/ning/xiangyou/Bridge.kt');
eq('权限状态回传通道',br.includes('notifyChannelEnabled'),true);
const g=rd('app/build.gradle.kts');
eq('版本',g.includes('versionName = "0.21.12"')&&g.includes('versionCode = 83'),true);
eq('日志',html.includes("v:'0.21.8'"),true);
console.log(`notify-reliability ${pass}/${pass+fail}`);process.exit(fail?1:0);
