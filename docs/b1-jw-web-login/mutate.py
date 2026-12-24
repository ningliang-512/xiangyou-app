# Drop one part of the B1 fix at a time; each mutant must make tests/b1-jw-web-login.js fail.
# Run from the repo root with NODE_PATH set to a linkedom install. Restores index.html afterwards.
import subprocess
p='app/src/main/assets/index.html'; good=open(p,encoding='utf8').read()
def swap(a,b):
    assert good.count(a)==1,a
    return good.replace(a,b)
call="      clearJwSessionData();\n      setJwOwner('web-unverified');"
native="      await callNative('jwWebLogin', user, $('jw-pass').value, $('jw-remember').checked);\n"
muts={
 'no-clear-call': swap(call,"      setJwOwner('web-unverified');"),
 'no-rerender': swap("      JW_RENDER[jwTab]();\n      renderHome();\n      store.del('jw_logout_pending');","      store.del('jw_logout_pending');"),
 'no-invalidate': swap("    invalidateJwRequests();  // 旧账号在途请求全部失效，防止旧数据写成新账号缓存\n    ['kb'","    ['kb'"),
 'no-widget-clear': swap("    store.del('jw_status'); store.del('status_jw');\n    clearWidgetData();\n  }\n  function setJwOwner","    store.del('jw_status'); store.del('status_jw');\n  }\n  function setJwOwner"),
 'clear-before-login-result': swap(native,"      clearJwSessionData();\n"+native),
}
try:
    for n,s in muts.items():
        open(p,'w',encoding='utf8').write(s)
        r=subprocess.run(['node','tests/b1-jw-web-login.js'],capture_output=True,text=True,timeout=60)
        print(n,'exit',r.returncode,r.stdout.strip().split('\n')[-1])
finally:
    open(p,'w',encoding='utf8').write(good)
