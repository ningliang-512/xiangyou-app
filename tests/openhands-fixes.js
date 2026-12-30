// 0.21.9 OpenHands 三条：水电 cookies 锁 / 提醒去循环写盘 / RenderFetcher 超时+路径
const fs=require('fs');let pass=0,fail=0;
const eq=(n,a,b)=>{if(a===b)pass++;else{fail++;console.log('FAIL',n,a,b)}};
const rd=f=>fs.readFileSync(f,'utf8');
const base='app/src/main/java/com/ning/xiangyou/';
const sd=rd(base+'ShuidianClient.kt'), rs=rd(base+'ReminderScheduler.kt'),
      rf=rd(base+'RenderFetcher.kt'), ob=rd(base+'OriginBrowser.kt'),
      g=rd('app/build.gradle.kts'), html=rd('app/src/main/assets/index.html');
// 1 锁：restore/cookieJson/request 读/Set-Cookie 写全 synchronized(cookies)
eq('restore锁',/fun restore[\s\S]*?synchronized\(cookies\) \{[\s\S]*?cookies\.clear\(\)/.test(sd),true);
eq('cookieJson锁',sd.includes('fun cookieJson(): String = synchronized(cookies)'),true);
eq('snapshot',sd.includes('fun snapshotCookies()'),true);
eq('请求头快照锁',/val cookieHeader = synchronized\(cookies\)/.test(sd),true);
eq('Set-Cookie写锁',/synchronized\(cookies\) \{\s*conn\.headerFields\["Set-Cookie"\]/.test(sd),true);
eq('原系统用快照',ob.includes('shuidian.snapshotCookies().forEach'),true);
eq('原系统无裸遍历',ob.includes('shuidian.cookies.forEach'),false);
// 2 提醒：循环内无 store.put，只剩循环后一次
eq('put只一次',(rs.match(/store\.put\(KEY/g)||[]).length,1);
eq('put在循环后',rs.indexOf('store.put(KEY')>rs.indexOf('count++'),true);
// 3 RenderFetcher：路径禁 ../ \ #，20s 绝对超时，finish 摘回调，教务 cookie 快照
eq('路径禁..',rf.includes('path.contains("..")'),true);
eq('路径禁反斜杠',rf.includes('path.contains("\\\\")'),true);
eq('路径禁#',rf.includes('path.contains("#")'),true);
eq('绝对超时20s',rf.includes('wv.postDelayed(timeout, 20_000)'),true);
eq('超时回JS',rf.includes('finish(null, "渲染取数超时，请重试")'),true);
eq('finish摘超时',rf.includes('timeout?.let { wv.removeCallbacks(it) }'),true);
eq('教务cookie快照',rf.includes('chaoxing.snapshotCookies().forEach'),true);
// 版本+日志
eq('版本',g.includes('versionName = "0.21.15"')&&g.includes('versionCode = 86'),true);
eq('日志',html.includes("v:'0.21.9'"),true);
console.log(`openhands-fixes: ${pass} pass, ${fail} fail`);
process.exit(fail?1:0);
