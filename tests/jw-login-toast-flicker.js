const fs=require('fs');const html=fs.readFileSync('app/src/main/assets/index.html','utf8');
let n=0,f=0;const eq=(name,a,b)=>{n++;if(a!==b){f++;console.log('FAIL',name,a,b)}};
eq('主题去重',html.includes('if (dark === lastAppliedDark) return;'),true);
eq('登录失败toast两处',(html.match(/教务登录未成功，请查看下方提示；仍不行请点下方『退出并清理旧凭证』后再登录/g)||[]).length,2);
eq('同步失败toast',html.includes('教务同步未成功，请查看下方提示；仍不行请退出并清理凭证后重新登录'),true);
eq('toast长显',html.includes("typeof ms === 'number'"),true);
eq('版本',html.includes("v:'0.21.5'"),true);
console.log(`jw-login-toast-flicker ${n-f}/${n}`);process.exit(f?1:0);
