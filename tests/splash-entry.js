// 开屏丝滑入场（0.21.0）：node tests/splash-entry.js
const fs=require('fs');
const html=fs.readFileSync('app/src/main/assets/index.html','utf8');
const gradle=fs.readFileSync('app/build.gradle.kts','utf8');
const main=fs.readFileSync('app/src/main/java/com/ning/xiangyou/MainActivity.kt','utf8');
let pass=0,fail=0; const eq=(n,a,b)=>{a===b?pass++:(fail++,console.log('FAIL',n,a,b))};
eq('开屏层',main.includes('showSplash(root, startDark, startBg)'),true);
eq('底色同首帧',main.includes('setBackgroundColor(bg)'),true);
eq('图标淡入缩放',main.includes('alpha = 0f; scaleX = 0.92f')&&main.includes('.alpha(1f).scaleX(1f).scaleY(1f)'),true);
eq('应用名',main.includes('getString(R.string.app_name)'),true);
eq('加载完淡出',main.includes('onPageFinished')&&main.includes('splash.animate().alpha(0f)'),true);
eq('最短展示',main.includes('elapsed < 250'),true);
eq('超时兜底',main.includes('postDelayed({ hideSplash() }, 2500)'),true);
eq('关动画直达',main.includes('ANIMATOR_DURATION_SCALE'),true);
eq('淡出后移除',main.includes('removeView(splash)'),true);
eq('防重复隐藏',main.includes('if (splashHidden) return'),true);
eq('版本',gradle.includes('versionName = "0.21.11"')&&gradle.includes('versionCode = 82'),true);
eq('更新日志',html.includes("v:'0.21.0'")&&html.includes('开屏丝滑入场'),true);
console.log(`splash-entry ${pass} pass ${fail} fail`); process.exit(fail?1:0);
