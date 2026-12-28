// 凭证混淆拆分+限频+数据去哪了（2026-12-28）：node tests/security-obfuscation.js
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'app/src/main/assets/index.html'), 'utf8');
const gradle = fs.readFileSync(path.join(root, 'app/build.gradle.kts'), 'utf8');
const fetcher = fs.readFileSync(path.join(root, 'app/src/main/java/com/ning/xiangyou/ConductFetcher.kt'), 'utf8');
const xg = fs.readFileSync(path.join(root, 'app/src/main/java/com/ning/xiangyou/XgSecret.kt'), 'utf8');
let pass = 0, fail = 0;
const eq = (l, g, w) => { if (JSON.stringify(g) === JSON.stringify(w)) pass++;
  else { fail++; console.log('FAIL', l, JSON.stringify(g), 'want', JSON.stringify(w)); } };

// 明文凭证字段已移除，四段混淆字段在位
eq('无明文字段', gradle.includes('XG_CLIENT_BASIC') || fetcher.includes('XG_CLIENT_BASIC'), false);
for (const f of ['XG_A', 'XG_B', 'XG_C', 'XG_D'])
  eq('字段' + f, gradle.includes('"' + f + '"') && xg.includes('BuildConfig.' + f), true);
eq('运行时重组', fetcher.includes('XgSecret.basic()'), true);

// gradle 与 Kotlin 掩码一致
const maskOf = src => (src.match(/0x[0-9A-Fa-f]+/g) || []).slice(0, 8).join(',');
eq('掩码一致', maskOf(gradle), maskOf(xg));

// 算法往返（假凭证复刻构建期编码+运行时解码）
const MASK = [0x3F, 0xA7, 0x19, 0xC4, 0x5E, 0x82, 0xD1, 0x6B];
function encode(raw) {
  const chunk = Math.ceil(raw.length / 4); const parts = [];
  for (let idx = 0; idx < 4; idx++) {
    const start = idx * chunk;
    if (start >= raw.length) { parts.push(''); continue; }
    const seg = raw.substring(start, Math.min(start + chunk, raw.length));
    const bytes = Buffer.from([...seg].reverse().join(''), 'utf8');
    for (let i = 0; i < bytes.length; i++) bytes[i] ^= MASK[(start + i) % MASK.length];
    parts.push(bytes.toString('base64'));
  }
  return parts;
}
function decode(parts) {
  let out = '', offset = 0;
  for (const part of parts) {
    if (!part) continue;
    const bytes = Buffer.from(part, 'base64');
    for (let i = 0; i < bytes.length; i++) bytes[i] ^= MASK[(offset + i) % MASK.length];
    const seg = [...bytes.toString('utf8')].reverse().join('');
    out += seg; offset += seg.length;
  }
  return out;
}
for (const fake of ['dGVzdDp0ZXN0LXNlY3JldA==', 'a', 'abcd', 'x'.repeat(37), 'Y2xpZW50OnNlY3JldC12YWx1ZS0xMjM0NTY3ODkw'])
  eq('往返' + fake.length, decode(encode(fake)), fake);
eq('编码不含明文', encode('dGVzdDp0ZXN0LXNlY3JldA==').join('').includes('dGVzdDp0'), false);

// 限频：互斥+最小间隔+排队不丢+上限报错+finish 释放
eq('互斥', fetcher.includes('AtomicBoolean') && fetcher.includes('IN_FLIGHT.set(true)'), true);
eq('最小间隔', fetcher.includes('MIN_INTERVAL_MS = 3_000L'), true);
eq('排队重试', fetcher.includes('postDelayed') && fetcher.includes('waitedMs + waitMs'), true);
eq('上限报错', fetcher.includes('查询太频繁'), true);
eq('finish释放', fetcher.includes('IN_FLIGHT.set(false)'), true);

// 数据去哪了页 + 信任句补 HTTP
eq('安全页', html.includes('id="page-safety"') && html.includes('数据去哪了'), true);
eq('安全页入口', html.includes('data-goto="safety"'), true);
eq('安全页路由', html.includes("safety:'settings'"), true);
for (const d of ['hnydzyjsxy.jw.chaoxing.com', 'hnydsd.189jxt.com', 'ywtb.hnxyjf.com', 'xg.eduzhyx.cn', 'lxt6.cn'])
  eq('域名' + d, html.includes(d), true);
eq('水电HTTP警告', html.includes('水电系统是明文 HTTP，传输不加密'), true);
eq('一网通办HTTP警告', html.includes('一网通办是明文 HTTP，传输不加密'), true);
eq('教务HTTPS', html.includes('HTTPS 加密传输'), true);
eq('无开发者服务器', html.includes('没有开发者服务器'), true);

console.log(`security-obfuscation: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
