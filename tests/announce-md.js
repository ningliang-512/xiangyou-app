// 公告 Markdown 渲染（0.21.5）：node tests/announce-md.js
const fs=require('fs'),path=require('path');const root=path.join(__dirname,'..');
const html=fs.readFileSync(path.join(root,'app/src/main/assets/index.html'),'utf8');
const gradle=fs.readFileSync(path.join(root,'app/build.gradle.kts'),'utf8');
const main=fs.readFileSync(path.join(root,'app/src/main/java/com/ning/xiangyou/MainActivity.kt'),'utf8');
function extract(n){const i=html.indexOf('function '+n+'(');if(i<0)throw new Error('missing '+n);
 let d=0;const j=html.indexOf('{',i);for(let k=j;k<html.length;k++){if(html[k]==='{')d++;if(html[k]==='}'&&--d===0)return html.slice(i,k+1);}throw new Error('unbalanced');}
let pass=0,fail=0;const eq=(l,g,w)=>{if(JSON.stringify(g)===JSON.stringify(w))pass++;else{fail++;console.log('FAIL',l,'got',JSON.stringify(g),'want',JSON.stringify(w));}};
eval(extract('announceMdHtml'));eval(extract('announcementHtml'));
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const md=b=>announceMdHtml(b,esc);
eq('版本',gradle.includes('versionName = "0.21.13"')&&gradle.includes('versionCode = 84'),true);
eq('日志',html.includes("v:'0.21.5'")&&html.includes('公告正文排版'),true);
eq('粗体',md('**重要**提示'),'<p><strong>重要</strong>提示</p>');
eq('星号不裸露',md('**a** 和 **b**').includes('**'),false);
eq('标题',md('### 怎么安装？'),'<h4>怎么安装？</h4>');
eq('无序列表',md('- 甲\n- 乙'),'<ul><li>甲</li><li>乙</li></ul>');
eq('有序列表',md('1. 先卸载\n2. 再安装'),'<ol><li>先卸载</li><li>再安装</li></ol>');
eq('列表后段落',md('- 甲\n\n正文'),'<ul><li>甲</li></ul><p>正文</p>');
eq('裸链接可点',md('下载 https://github.com/ningliang-512/xiangyou-app/releases/tag/v0.20.0'),
 '<p>下载 <a href="https://github.com/ningliang-512/xiangyou-app/releases/tag/v0.20.0">https://github.com/ningliang-512/xiangyou-app/releases/tag/v0.20.0</a></p>');
eq('md链接',md('[下载](https://example.com/a)'),'<p><a href="https://example.com/a">下载</a></p>');
eq('链接内粗体不破',md('**看** https://example.com').includes('<strong>看</strong>'),true);
eq('XSS脚本转义',md('<script>alert(1)</script>').includes('<script>'),false);
eq('XSS粗体内',md('**<img src=x onerror=alert(1)>**').includes('<img'),false);
eq('javascript链接不生成',md('[点](javascript:alert(1))').includes('<a '),false);
eq('http链接不生成',md('http://example.com').includes('<a '),false);
eq('引号注入',md('https://example.com/"onclick="x').includes('onclick="x"'),false);
eq('分隔线',md('甲\n\n---\n\n乙'),'<p>甲</p><hr><p>乙</p>');
eq('单换行br',md('甲\n乙'),'<p>甲<br>乙</p>');
eq('卡片用渲染',announcementHtml({title:'t',body:'**粗**',date:''},esc,false).includes('<strong>粗</strong>'),true);
eq('标题仍转义',announcementHtml({title:'<b>x</b>',body:'',date:''},esc,false).includes('<b>x</b>'),false);
eq('原生https外跳',main.includes('ACTION_VIEW')&&main.includes('startsWith("https://")'),true);
console.log(`announce-md ${pass}/${pass+fail}`);process.exit(fail?1:0);
