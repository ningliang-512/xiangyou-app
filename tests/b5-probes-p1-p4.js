#!/usr/bin/env node
// Claude P1-P4 probe v4 + B5 dual-mode gate
// baseline 0df536d29b4ef9a02fff869fdbc8f0711f3be737 blob c06571598275203bbc996416094202454e70d5a8
// P1 fail-closed; P2-b late success defense; P3-b blocking; P4 defense+UNVERIFIED; fix P2b-4; drop P3-b-5; no sdLoginOp dump
// baseline exit: 0=forensics done AND known P3-a/P3-b both completed with their designated defect assertions failed and no test execution exception AND no unexpected blocking fail; 1=known defect not reproduced / unexpected / assert mismatch; 2=infra or test execution exception
// regression exit: 0=all blocking pass; 1=blocking fail/assert mismatch; 2=infra or test execution exception; defense/low-pri assertion failures do not block green
// B5-4: an execution exception in ANY test (every class, both modes) exits 2, ahead of all exit-1 verdicts.
'use strict';
const fs = require('fs'), vm = require('vm'), crypto = require('crypto'), path = require('path');
const { execFileSync } = require('child_process');


const EXPECTED_HEAD = '0df536d29b4ef9a02fff869fdbc8f0711f3be737';
const EXPECTED_BLOB = 'c06571598275203bbc996416094202454e70d5a8';
const WATCHDOG_MS = 20000;

function parseArgs(argv) {
  const out = { mode: process.env.XY_GATE_MODE || 'baseline', target: process.env.XY_GATE_TARGET || '', help: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--mode' || a.startsWith('--mode=')) out.mode = a.includes('=') ? a.split('=')[1] : argv[++i];
    else if (a === '--target' || a.startsWith('--target=')) out.target = a.includes('=') ? a.split('=')[1] : argv[++i];
    else if (a === '--help' || a === '-h') out.help = true;
  }
  return out;
}
const ARGS = parseArgs(process.argv);
if (ARGS.help) { console.log('Usage: node probe.js --mode=baseline|regression [--target=<fullsha>]'); process.exit(0); }
if (ARGS.mode !== 'baseline' && ARGS.mode !== 'regression') { console.log('GATE-FAIL unknown mode=' + ARGS.mode); process.exit(2); }
if (ARGS.mode === 'regression' && !/^[0-9a-f]{40}$/.test(ARGS.target)) {
  console.log('GATE-FAIL regression requires full 40-char --target SHA, got=' + JSON.stringify(ARGS.target));
  process.exit(2);
}
const LOCK_HEAD = ARGS.mode === 'baseline' ? EXPECTED_HEAD : ARGS.target;
let LOCK_BLOB = EXPECTED_BLOB;

// classification: blocking | low-priority | defense | defense-unreachable | pending-ruling | product-gap | pass-expected
const PLANNED_TESTS = [
  'P1', 'P2-a', 'P2-b', 'P2-b2',
  'P3-a', 'P3-b', 'P3-c1', 'P3-c2', 'P3-d',
  'P4-a', 'P4-b', 'P4-c', 'P4-d',
  'X1', 'X2',
];
const TEST_CLASS = {
  'P1': 'blocking',
  'P2-a': 'low-priority',
  'P2-b': 'defense',
  'P2-b2': 'defense-unreachable',
  'P3-a': 'blocking',
  'P3-b': 'blocking',
  'P3-c1': 'pass-expected',
  'P3-c2': 'pass-expected',
  'P3-d': 'pass-expected',
  'P4-a': 'pass-expected',
  'P4-b': 'defense',
  'P4-c': 'defense',
  'P4-d': 'defense',
  'X1': 'pass-expected',
  'X2': 'pass-expected',
};
const KNOWN_BASELINE_BLOCKING_TESTS = new Set(['P3-a', 'P3-b']);
// B5-1 (round 2): designated defect assertions, matched by exact full name.
// A known baseline defect counts as reproduced only if its test completed, the test had no
// execution exception, and EVERY designated assertion below actually failed.
// P3-a: baseline fails only P3-a-1. P3-b: baseline fails both P3-b-1 and P3-b-3, so both are required.
// '测试执行异常' (runTest catch) is never a designated assertion and never counts as reproduction.
const TEST_EXECUTION_EXCEPTION = '测试执行异常';
const KNOWN_BASELINE_DEFECT_ASSERTIONS = {
  'P3-a': ['P3-a-1 不得建立可展示归属：sdSess.owner===""'],
  'P3-b': ['P3-b-1 不得建立可展示归属：sdSess.owner===""', 'P3-b-3 首页不显示 A 的余额/房间'],
};
const PLANNED_ASSERTIONS_LOCKED = 86;

let failures = 0, blockingFailures = 0, productGaps = 0, executedAssertions = 0, done = false;
const completedTests = [];
const failedByTest = {};
const gapByTest = {};
const exceptionByTest = {};
process.exitCode = 1;

const watchdog = setTimeout(() => {
  console.log('TIMEOUT 探针整体超时 ' + WATCHDOG_MS + 'ms：completedTests=' + completedTests.length + '/' + PLANNED_TESTS.length +
    ' 已完成=[' + completedTests.join(',') + '] 未完成=[' + PLANNED_TESTS.filter(t => !completedTests.includes(t)).join(',') + ']');
  process.exit(2);
}, WATCHDOG_MS);

function incompleteGate(where) {
  if (!done || completedTests.length !== PLANNED_TESTS.length) {
    console.log('GATE-FAIL [' + where + '] 探针未完整完成：done=' + done + ' completedTests=' + completedTests.length + '/' + PLANNED_TESTS.length +
      ' 未完成=[' + PLANNED_TESTS.filter(t => !completedTests.includes(t)).join(',') + ']');
    process.exitCode = process.exitCode === 2 ? 2 : 1;
  }
}
process.on('beforeExit', () => incompleteGate('beforeExit'));
process.on('exit', () => incompleteGate('exit'));

function findRepo() {
  const cands = [process.env.XY_REPO, process.cwd(), path.join(__dirname, 'repo'), __dirname].filter(Boolean);
  for (const c of cands) if (fs.existsSync(path.join(c, 'app/src/main/assets/index.html')) && fs.existsSync(path.join(c, '.git'))) return path.resolve(c);
  return null;
}
const REPO = findRepo();
if (!REPO) { console.log('GATE-FAIL 找不到仓库根目录'); process.exit(2); }
let head = '';
try { head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim(); } catch (e) { console.log('GATE-FAIL git rev-parse HEAD 失败: ' + e.message); process.exit(2); }
console.log('repo =', REPO);
console.log('B5 mode =', ARGS.mode, ARGS.mode === 'regression' ? ('target=' + LOCK_HEAD) : ('locked-baseline=' + LOCK_HEAD));
console.log('HEAD =', head, head === LOCK_HEAD ? '(== 锁定 HEAD)' : '(MISMATCH! 期望 ' + LOCK_HEAD + ')');
if (head !== LOCK_HEAD) { console.log('GATE-FAIL HEAD 与锁定目标不一致，结果无效'); process.exit(2); }
const HTML = path.join(REPO, 'app/src/main/assets/index.html');
const srcBuf = fs.readFileSync(HTML);
const blob = crypto.createHash('sha1').update('blob ' + srcBuf.length + '\0').update(srcBuf).digest('hex');
let gitBlob = '';
try { gitBlob = execFileSync('git', ['hash-object', 'app/src/main/assets/index.html'], { cwd: REPO, encoding: 'utf8' }).trim(); } catch (e) {}
let headBlob = '';
try { headBlob = execFileSync('git', ['rev-parse', 'HEAD:app/src/main/assets/index.html'], { cwd: REPO, encoding: 'utf8' }).trim(); } catch (e) {}
if (ARGS.mode === 'baseline') {
  LOCK_BLOB = EXPECTED_BLOB;
  console.log('index.html git blob SHA =', blob, blob === LOCK_BLOB ? '(== 锁定基线 blob)' : '(MISMATCH! 期望 ' + LOCK_BLOB + ')');
  if (blob !== LOCK_BLOB) { console.log('GATE-FAIL index.html blob 与基线不一致'); process.exit(2); }
} else {
  LOCK_BLOB = headBlob;
  console.log('index.html git blob SHA =', blob, '(regression：须等于目标 commit 内文件 ' + headBlob + ')');
  if (!headBlob) { console.log('GATE-FAIL 无法读取 HEAD:app/src/main/assets/index.html'); process.exit(2); }
  if (blob !== headBlob) { console.log('GATE-FAIL 工作区 index.html 与目标 commit 不一致'); process.exit(2); }
}
if (gitBlob && gitBlob !== blob) { console.log('GATE-FAIL hash-object 与手工 blob 不一致'); process.exit(2); }
console.log('HEAD:app/src/main/assets/index.html =', headBlob, headBlob === blob ? '(工作区文件 == HEAD 提交内文件)' : '(工作区文件被改动!)');
if (headBlob !== blob) { console.log('GATE-FAIL 工作区 index.html 与 HEAD 提交不一致'); process.exit(2); }

const src = srcBuf.toString('utf8');
const scripts = [...src.matchAll(/<script>([\s\S]*?)<\/script>/g)];
if (scripts.length !== 1) { console.log('GATE-FAIL 期望恰好 1 个内联 <script>，实际 ' + scripts.length); process.exit(2); }
let code = scripts[0][1];
const prodScriptSha = crypto.createHash('sha256').update(code).digest('hex');
console.log('生产 <script> 原样加载：长度=' + code.length + ' sha256=' + prodScriptSha);
console.log('探针版本 = v4（B5 双模式；P3-b 阻断；P4 纵深防御；桩对齐 Kotlin）');
code += '\n;globalThis.__probe = { get sdSess(){return sdSess}, get reqSeq(){return reqSeq}, get sdDisplayBlocked(){return sdDisplayBlocked},' +
  ' get sdSyncGen(){return sdSyncGen}, get sdSyncSeq(){return sdSyncSeq}, get sdBlockEpoch(){return sdBlockEpoch},' +
  ' get sdAuthPendingHold(){return sdAuthPendingHold}, get jwOwner(){return jwOwner}, get jwSeqByKind(){return jwSeqByKind}, get acctGen(){return acctGen},' +
  ' get jwRefreshBlocked(){return jwRefreshBlocked}, get refreshing(){return refreshing}, store, syncLoginStates, refreshJw, refreshWater, showPage };\n';

let LinkedomDOMParser = null;
for (const p of [path.join(__dirname, 'deps/node_modules/linkedom'), path.join(__dirname, 'node_modules/linkedom'), 'linkedom']) {
  try { LinkedomDOMParser = require(p).DOMParser; break; } catch (e) {}
}
if (!LinkedomDOMParser) { console.log('GATE-FAIL 缺少 linkedom（DOMParser 替身）'); process.exit(2); }
class ProbeDOMParser {
  parseFromString(html, type) {
    const doc = new LinkedomDOMParser().parseFromString(String(html), type || 'text/html');
    doc.querySelectorAll('table').forEach(t => Object.defineProperty(t, 'rows', { configurable: true, get() { return [...t.querySelectorAll('tr')]; } }));
    doc.querySelectorAll('tr').forEach(r => Object.defineProperty(r, 'cells', { configurable: true, get() { return [...r.children].filter(c => c.localName === 'td' || c.localName === 'th'); } }));
    doc.querySelectorAll('td,th').forEach(c => {
      Object.defineProperty(c, 'rowSpan', { configurable: true, get() { return parseInt(c.getAttribute('rowspan') || '1', 10) || 1; } });
      Object.defineProperty(c, 'colSpan', { configurable: true, get() { return parseInt(c.getAttribute('colspan') || '1', 10) || 1; } });
    });
    return doc;
  }
}

function makeEnv(opt = {}) {
  const els = {}, listeners = {};
  const mkEl = id => ({ id, style: {}, dataset: {}, value: '', checked: false, textContent: '', innerHTML: '', disabled: false,
    classList: { add(){}, remove(){}, toggle(){}, contains(){ return false; } },
    addEventListener(ev, fn) { (listeners[id + ':' + ev] ||= []).push(fn); },
    querySelectorAll(){ return []; }, querySelector(){ return null; }, appendChild(){}, remove(){}, scrollIntoView(){} });
  const document = {
    hidden: false,
    getElementById(id) { return els[id] ||= mkEl(id); },
    querySelectorAll() { return []; },
    addEventListener() {},
  };
  const ls = new Map();
  const localStorage = { get length(){ return ls.size; }, key(i){ return [...ls.keys()][i]; }, getItem(k){ return ls.has(k) ? ls.get(k) : null; }, setItem(k, v){ ls.set(k, String(v)); }, removeItem(k){ ls.delete(k); } };
  const secure = new Map();
  for (const [k, v] of Object.entries(opt.secure || {})) secure.set(k, v);
  const log = [];
  const fifo = [];
  // 水电原生状态。语义对齐：
  // - Bridge.kt getState L40-66：shuidianUser/loggedIn/sessionReady 不因 hasSdPending 清空
  // - CryptoStore.accept L417 + commitLogin L129/133：pending 仅在登录提交成功或退出清理时清除；登录失败保留
  // - Bridge.kt L66：始终返回 sdPersistenceUnconfirmed
  const native = Object.assign({ user: 'A', pending: false, loggedIn: true, sessionReady: true, local: true,
    unconfirmed: false, throwState: false, failLogin: false, stateOverride: null }, opt.native || {});
  const jw = Object.assign({ user: '', storedUser: '', lastWebUser: '', webLoginFail: false, holdFetch: false, fetchFail: false, kbLabel: null, noSem: false }, opt.jw || {});
  const heldJw = [];
  const widgetCalls = [];
  const roomsOf = u => [{ houseNo: u + '-101', houseAddr: u + ' 宿舍', meterBalance: u === 'A' ? '10.00' : '88.00', walletBalance: '0', meters: [] }];
  const kbHtml = who => '<html><body>' + (jw.noSem ? '' : '<div>2026-2027-1</div>') + '<table><tr><th>节次</th>' +
    ['星期一','星期二','星期三','星期四','星期五','星期六','星期日'].map(d => '<th>' + d + '</th>').join('') + '</tr>' +
    '<tr><td>第1节</td>' + [1,2,3,4,5,6,7].map(() => '<td>本部<br>' + who + '-course<br>教师 1-22周<br>' + who + '101</td>').join('') + '</tr></table></body></html>';
  let stateHold = 0; const heldStates = [];
  const deliver = (id, obj) => setImmediate(() => ctx.window.__nativeCb(id, obj));
  const stateSnapshot = () => {
    if (native.stateOverride) {
      // 覆盖快照原样返回（含字段缺失场景）；不在此处补默认值，否则 P3-d 等缺字段用例失真
      return Object.assign({ ok: true }, native.stateOverride);
    }
    // 忠实 Kotlin：pending 只反映到 sdAuthPending，不清空内存中的 A
    return {
      ok: true,
      shuidianUser: native.user || '',
      shuidianLoggedIn: !!(native.loggedIn || native.local),
      sdSessionReady: !!native.sessionReady,
      sdLocal: !!native.local,
      sdAuthPending: !!native.pending,
      sdPersistenceUnconfirmed: !!native.unconfirmed,
      ywtbUser: '',
      jwUser: jw.user || jw.storedUser || '',
      jwSessionReady: !!jw.user,
      jwLocal: !!(jw.user || jw.storedUser),
      jwLogoutPending: false,
      persistenceUnconfirmed: false,
    };
  };
  const Native = {
    secureGet: k => secure.has(k) ? secure.get(k) : '',
    secureSet: (k, v) => { secure.set(k, v); },
    secureDel: k => { secure.delete(k); },
    requestNotifyPermission(){}, notify(){}, setBgSync(){},
    setWidgetData(json) { widgetCalls.push(String(json)); log.push('setWidgetData(' + JSON.stringify(String(json)).slice(0, 160) + ')'); },
    getState(id) {
      if (native.throwState) { log.push('getState -> 失败 {ok:false}'); deliver(id, { ok: false, error: 'getState failed' }); return; }
      const snap = stateSnapshot();
      log.push('getState 发出 -> ' + JSON.stringify({ sdAuthPending: snap.sdAuthPending, sdPersistenceUnconfirmed: snap.sdPersistenceUnconfirmed,
        shuidianUser: snap.shuidianUser, shuidianLoggedIn: snap.shuidianLoggedIn, sdSessionReady: snap.sdSessionReady, sdLocal: snap.sdLocal }) + (stateHold ? '（扣住，稍后投递）' : ''));
      if (stateHold > 0) { stateHold--; heldStates.push({ id, snap }); return; }
      deliver(id, snap);
    },
    lxtState(id) { deliver(id, { ok: true, loggedIn: false }); },
    shuidianLogin(id, user) {
      // CryptoStore.accept：pending 同步落盘后才入队 FIFO（CryptoStore.kt:417）
      native.pending = true;
      log.push('shuidianLogin(' + user + ') 入队 CryptoStore.io；sd_tx_pending=true（accept 已落盘）');
      fifo.push(() => {
        if (native.failLogin) {
          // Bridge.kt:138-140 登录异常只 reply 失败，不走 commitLogin，pending 保留（CryptoStore.kt:133）
          log.push('[io] 登录 ' + user + ' 失败；共享客户端仍为 ' + native.user + '；sd_tx_pending=true（失败不清除）');
          deliver(id, { ok: false, error: '密码错误' });
          return;
        }
        // commitLogin 成功：同一 editor 清 pending（CryptoStore.kt:129）
        native.pending = false;
        native.user = user; native.loggedIn = true; native.sessionReady = true; native.local = true;
        log.push('[io] 登录 ' + user + ' 提交完成；共享客户端已切为 ' + user + '；sd_tx_pending=false');
        deliver(id, { ok: true, rooms: roomsOf(user), roomsError: false });
      });
    },
    shuidianBalance(id) {
      log.push('shuidianBalance 入队 CryptoStore.io');
      fifo.push(() => { const u = native.user; log.push('[io] shuidianBalance 使用当前共享客户端账号 ' + u + ' 取数'); deliver(id, { ok: true, rooms: roomsOf(u) }); });
    },
    jwWebLogin(id, user) {
      log.push('jwWebLogin(' + user + ')');
      if (jw.webLoginFail) { deliver(id, { ok: false, error: 'web login failed' }); return; }
      jw.lastWebUser = user;
      jw.storedUser = 'web-unverified';
      jw.user = 'web-unverified';
      secure.set('jiaowu_user', 'web-unverified');
      deliver(id, { ok: true, unverified: true });
    },
    jwFetch(id, p) {
      const who = jw.kbLabel || jw.lastWebUser || jw.user;
      log.push('jwFetch(' + p + ') 发起时原生教务账号=' + who + (jw.holdFetch ? '（扣住）' : ''));
      const job = () => {
        if (jw.fetchFail) { log.push('jwFetch 失败（发起账号 ' + who + '）'); deliver(id, { ok: false, error: '教务取数失败' }); }
        else { log.push('jwFetch 返回 ' + who + ' 的页面'); deliver(id, { ok: true, html: kbHtml(who), loginPage: false, code: 200 }); }
      };
      if (jw.holdFetch) heldJw.push({ who, p, job }); else setImmediate(job);
    },
    jwRenderFetch(id, p) { log.push('jwRenderFetch(' + p + ')'); setImmediate(() => deliver(id, { ok: true, html: '<html><body></body></html>', loginPage: false })); },
  };
  let clockOffset = 0;
  const RealDate = Date;
  class FakeDate extends RealDate { constructor(...a){ if (a.length) super(...a); else super(RealDate.now() + clockOffset); } static now(){ return RealDate.now() + clockOffset; } }
  const window = { scrollTo(){} };
  const ctx = { window, document, localStorage, Native, console, setTimeout, clearTimeout, setImmediate, Date: FakeDate, JSON, Math, Promise, Error, DOMParser: ProbeDOMParser };
  window.window = window; ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(code, ctx, { filename: 'index.html<script>' });
  const P = ctx.__probe;
  const tick = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };
  const runIo = async () => { const t = fifo.shift(); if (t) t(); await tick(); };
  const drainIo = async () => { let n = 0; while (fifo.length && n++ < 20) await runIo(); };
  const fire = (id, ev) => Promise.all((listeners[id + ':' + ev] || []).map(fn => fn.call(els[id], {})));
  const advance = ms => { clockOffset += ms; };
  const holdState = n => { stateHold = n; };
  const releaseStates = async () => { stateHold = 0; while (heldStates.length) { const h = heldStates.shift(); log.push('投递被扣住的旧 getState 响应 -> ' + JSON.stringify({ sdAuthPending: h.snap.sdAuthPending, shuidianUser: h.snap.shuidianUser })); ctx.window.__nativeCb(h.id, h.snap); await tick(); } };
  const releaseJw = async (filter) => { for (let i = 0; i < heldJw.length;) { const h = heldJw[i]; if (!filter || filter(h)) { heldJw.splice(i, 1); h.job(); await tick(); } else i++; } };
  const dumpSd = label => {
    const cw = P.store.get('cache_water', null), hw = P.store.get('history_water', []);
    console.log('  [' + label + '] sdSess.owner=' + JSON.stringify(P.sdSess.owner) + ' reqSeq.sd=' + P.reqSeq.sd + ' sdDisplayBlocked=' + P.sdDisplayBlocked +
      ' sdBlockEpoch=' + P.sdBlockEpoch +
      ' loginBtn=' + JSON.stringify(els['sd-login-btn'] && { disabled: els['sd-login-btn'].disabled, text: els['sd-login-btn'].textContent }) +
      (native.stateOverride ? ' native.getState(覆盖快照)=' + JSON.stringify(native.stateOverride) : ' native={user:' + native.user + ',loggedIn:' + native.loggedIn + ',pending:' + native.pending + ',unconfirmed:' + native.unconfirmed + '}'));
    console.log('  [' + label + '] cache_water=' + JSON.stringify(cw && { rooms: (cw.rooms || []).map(r => r.houseNo + '/' + r.meterBalance), owner: cw.owner }));
    console.log('  [' + label + '] history_water=' + JSON.stringify((hw || []).map(h => h.owner + ':' + h.total)));
    console.log('  [' + label + '] #water-result.display=' + JSON.stringify(els['water-result'] && els['water-result'].style.display) +
      ' #water-login.display=' + JSON.stringify(els['water-login'] && els['water-login'].style.display) +
      ' #home-water=' + JSON.stringify(els['home-water'] && els['home-water'].textContent) +
      ' #sd-error=' + JSON.stringify(els['sd-error'] && els['sd-error'].textContent) +
      ' #sd-login-btn=' + JSON.stringify(els['sd-login-btn'] && { disabled: els['sd-login-btn'].disabled, text: els['sd-login-btn'].textContent }));
  };
  const dumpJw = label => {
    const c = P.store.get('cache_jw_kb', null);
    console.log('  [' + label + '] jwOwner=' + JSON.stringify(P.jwOwner) + ' jwRefreshBlocked=' + P.jwRefreshBlocked + ' acctGen.jw=' + P.acctGen.jw +
      ' jwSeqByKind=' + JSON.stringify(P.jwSeqByKind) + ' native.jwUser=' + JSON.stringify(jw.user));
    console.log('  [' + label + '] cache_jw_kb=' + JSON.stringify(c && { owner: c.owner, quality: c.quality, courses: (c.data.courses || []).map(x => x.name) }));
    console.log('  [' + label + '] #jw-result.display=' + JSON.stringify(els['jw-result'] && els['jw-result'].style.display) +
      ' #jw-login.display=' + JSON.stringify(els['jw-login'] && els['jw-login'].style.display) +
      ' #jw-body 含 A-course=' + String(els['jw-body'] && els['jw-body'].innerHTML || '').includes('A-course') +
      ' #jw-error=' + JSON.stringify(els['jw-error'] && els['jw-error'].textContent));
    console.log('  [' + label + '] setWidgetData 调用序列=' + JSON.stringify(widgetCalls.map(w => w === '' ? '<清空>' : (w.includes('A-late-course') ? '<含A-late-course>' : w.includes('A-course') ? '<含A-course>' : (w.includes('B-course') ? '<含B-course>' : '<其他>')))));
  };
  const printLog = () => { console.log('  --- 事件日志 ---'); log.forEach(l => console.log('   ' + l)); };
  const exportSecure = () => { const o = {}; for (const [k, v] of secure.entries()) o[k] = v; return o; };
  return { ctx, P, els, native, jw, fifo, log, heldJw, widgetCalls, tick, runIo, drainIo, fire, advance, holdState, releaseStates, releaseJw, dumpSd, dumpJw, printLog, exportSecure, secure };
}

const el = (E, id) => E.ctx.document.getElementById(id);
const waterA = () => ({ rooms: [{ houseNo: 'A-101', houseAddr: 'A 宿舍', meterBalance: '10.00', walletBalance: '0', meters: [] }], updatedAt: Date.now(), owner: 'A' });
const histA = () => [{ t: Date.now() - 3600000, total: 10, owner: 'A' }];
async function onlineA(E) {
  await E.tick(); await E.drainIo(); await E.tick();
  E.advance(120000);
  E.log.push('--- 启动阶段结束，时钟前进 120s ---');
}
async function startSdLogin(E, user) { el(E, 'sd-user').value = user; el(E, 'sd-pass').value = 'p'; el(E, 'sd-remember').checked = true; const p = E.fire('sd-login-btn', 'click'); await E.tick(); return { p }; }

let currentTest = '';
function check(name, ok, detail, kind) {
  // kind: normal(default) | product-gap | info
  executedAssertions++;
  const k = kind || 'normal';
  if (k === 'info') {
    console.log('  INFO ' + name + '  -- ' + detail);
    return;
  }
  if (k === 'product-gap') {
    const mark = ok ? 'GAP-PASS ' : 'GAP-OPEN ';
    console.log('  ' + mark + name + '  -- ' + detail + '  [已知产品缺口，不计入探针失败]');
    if (!ok) { productGaps++; (gapByTest[currentTest] ||= []).push(name); }
    return;
  }
  const cls = TEST_CLASS[currentTest] || 'blocking';
  console.log('  ' + (ok ? 'PASS ' : 'FAIL ') + name + '  -- ' + detail + '  [' + cls + ']');
  if (!ok) {
    failures++;
    (failedByTest[currentTest] ||= []).push(name);
    if (cls === 'blocking' || cls === 'pass-expected') blockingFailures++;
  }
}
async function runTest(id, title, fn) {
  currentTest = id;
  console.log('\n===== ' + id + ' [' + (TEST_CLASS[id] || '?') + ']: ' + title + ' =====');
  const before = failures;
  try { await fn(); }
  catch (e) { executedAssertions++; failures++; blockingFailures++; (failedByTest[id] ||= []).push(TEST_EXECUTION_EXCEPTION); exceptionByTest[id] = true; console.log('  FAIL ' + id + ' 测试执行异常: ' + (e && e.stack || e)); }
  completedTests.push(id);
  console.log('----- ' + id + ' 结果: ' + (failures === before ? 'PASS' : 'FAIL（本测试新增 raw 失败 ' + (failures - before) + '）') + ' -----');
}
const cwOf = E => E.P.store.get('cache_water', null);
const hwOf = E => E.P.store.get('history_water', []) || [];
const hasBWater = c => !!c && JSON.stringify(c).includes('B-101');
const kbOf = E => E.P.store.get('cache_jw_kb', null);
const kbHas = (c, n) => !!c && JSON.stringify(c.data || {}).includes(n);
async function jwStartup(E) { await E.tick(12); E.advance(120000); }
async function jwWebLoginAs(E, user) {
  el(E, 'jw-user').value = user; el(E, 'jw-pass').value = 'p'; el(E, 'jw-remember').checked = true;
  // 可达性门禁：登录表单必须可见（不点隐藏按钮）
  const loginDisp = el(E, 'jw-login').style.display;
  if (loginDisp === 'none') throw new Error('jw-login 隐藏，拒绝直接触发隐藏的 jw-web-login-btn（display=' + loginDisp + '）');
  const p = E.fire('jw-web-login-btn', 'click'); await E.tick(); return { p };
}

/** 可达路径：上一进程 A 网页登录留下的 cache + jw_owner；本进程启动 getState 失败 → 表单与缓存并存。
 *  证据：bootApp L2439 catch 后 jwNativeStateKnown=false，state 缺省无 jwSessionReady/jwLocal，
 *  applyJwStartupAuth L1620-1621 走 hideJwResultKeepLogin；jwOwner 仍从 store 恢复（L1571），缓存不删。 */
async function jwReachableFormWithCacheA() {
  // 先用正常启动跑一次 A 网页登录，证明生产写入；再「冷启动」到 getState 失败环境
  const E0 = makeEnv(); await jwStartup(E0);
  const { p } = await jwWebLoginAs(E0, 'A'); await p; await E0.tick(12);
  if (!kbHas(kbOf(E0), 'A-course')) throw new Error('前置失败：A 网页登录未写入 cache_jw_kb');
  const seeded = E0.exportSecure();
  // 新环境：预置同一 secure；启动期 getState 抛错
  const E = makeEnv({ secure: seeded, native: { throwState: true, user: '', loggedIn: false, sessionReady: false, local: false } });
  await E.tick(12); // bootApp 的失败 getState
  E.native.throwState = false; // 之后的 getState 恢复正常（无水电会话）
  E.advance(120000);
  E.log.push('--- 可达路径：启动 getState 失败后，jw-login 应可见，A 的 cache_jw_kb 仍在 ---');
  return E;
}

(async () => {
  await runTest('P1', 'B3 切号 B 失败后：按现有原生语义 A 保持阻断，数据保留，重新登录才恢复', async () => {
    const E = makeEnv({ secure: { history_water: JSON.stringify(histA()) } });
    await onlineA(E); E.dumpSd('初始（生产启动后）A 在线');
    check('P1-pre 前置：生产启动后 sdSess.owner=A 且 cache_water 为 A', E.P.sdSess.owner === 'A' && cwOf(E) && cwOf(E).owner === 'A' && !E.P.sdDisplayBlocked,
      'owner=' + JSON.stringify(E.P.sdSess.owner) + ' cache=' + JSON.stringify(cwOf(E) && cwOf(E).owner) + ' blocked=' + E.P.sdDisplayBlocked);
    E.native.failLogin = true;
    console.log('T1 以 B 登录（原生将失败；pending 落盘后保留）');
    const { p } = await startSdLogin(E, 'B'); E.dumpSd('T1 登录 B 在途');
    console.log('T2 登录期间同步：getState 返回 sdAuthPending=true，且仍带 A 的 user/loggedIn');
    await E.P.syncLoginStates(); await E.tick(); E.dumpSd('T2 登录期间看到 pending');
    console.log('T3 原生登录 B 失败回调（pending 仍为 true）');
    await E.runIo(); await p; await E.tick(12); E.dumpSd('T3 登录 B 失败之后');
    console.log('T4 失败后同步：原生内存仍为 A，但 pending=true');
    await E.P.syncLoginStates(); await E.tick(); await E.P.syncLoginStates(); await E.tick(8); E.dumpSd('T4 登录后同步');
    const cw = cwOf(E), hw = hwOf(E);
    const err = String(el(E, 'sd-error').textContent || '');
    const btn = el(E, 'sd-login-btn');
    const home = String(el(E, 'home-water').textContent || '');
    check('P1-1 sdDisplayBlocked===true（A 保持阻断）', E.P.sdDisplayBlocked === true, 'blocked=' + E.P.sdDisplayBlocked);
    check('P1-2 sdSess.owner 应为空（不把 A 当作已确认账号）', E.P.sdSess.owner === '', 'owner=' + JSON.stringify(E.P.sdSess.owner));
    check('P1-3 原生内存仍为 A：native.user===A', E.native.user === 'A', 'native.user=' + E.native.user);
    check('P1-4 原生 pending 仍为 true（登录失败不清除 sd_tx_pending）', E.native.pending === true, 'pending=' + E.native.pending);
    check('P1-5 原生 loggedIn 仍为 true（getState 不因 pending 清空）', E.native.loggedIn === true, 'loggedIn=' + E.native.loggedIn);
    check('P1-6 界面显示登录表单、隐藏余额', el(E, 'water-login').style.display === 'block' && el(E, 'water-result').style.display !== 'block',
      'login=' + el(E, 'water-login').style.display + ' result=' + el(E, 'water-result').style.display);
    check('P1-7 首页显示“—”或不显示 A 余额', !/10\.00/.test(home), 'home-water=' + JSON.stringify(home));
    check('P1-8 cache_water / history 保留 A 原样，无 B 数据', !!cw && cw.owner === 'A' && cw.rooms[0].houseNo === 'A-101' && !hasBWater(cw) && !hw.some(h => h.total === 88 || String(h.owner) === 'B'),
      'cache=' + JSON.stringify(cw && { owner: cw.owner, rooms: cw.rooms.map(r => r.houseNo) }) + ' hist=' + JSON.stringify(hw.map(h => h.owner + ':' + h.total)));
    check('P1-9 失败后未自动发起 shuidianBalance', !E.log.some(l => l.includes('shuidianBalance') && E.log.indexOf(l) > E.log.findIndex(x => x.includes('登录 B 失败') || x.includes('密码')) ),
      'log 含 balance=' + E.log.filter(l => l.includes('shuidianBalance')).length);
    // 更直接：失败回调之后的 balance 次数 — 用登录开始后的切片
    const loginIdx = E.log.findIndex(l => l.startsWith('shuidianLogin(B)'));
    const afterLoginBal = E.log.slice(loginIdx).filter(l => l.includes('shuidianBalance'));
    check('P1-9b 登录开始后无 shuidianBalance', afterLoginBal.length === 0, 'afterLoginBal=' + afterLoginBal.length);
    check('P1-10 登录按钮可再点', btn.disabled === false && String(btn.textContent).includes('登录'), 'btn=' + JSON.stringify({ disabled: btn.disabled, text: btn.textContent }));
    check('P1-11 错误提示含 B 失败原因「密码错误」', err.includes('密码错误'), 'err=' + JSON.stringify(err));
    check('P1-12 当前提示语（记录）', true, 'current=' + JSON.stringify(err), 'info');
    check('P1-13 期望提示语含「请重新登录后查看」', /请重新登录后查看/.test(err),
      'current=' + JSON.stringify(err) + ' desired="新账号登录失败：〈原因〉。原账号数据已保留，请重新登录后查看"', 'product-gap');

    // 恢复路径：仅切页不应恢复
    console.log('T5 仅切页（showPage home→water），不应解除阻断');
    E.P.showPage('home'); await E.tick(); E.P.showPage('water'); await E.tick(); E.dumpSd('T5 切页后');
    check('P1-14 切页后仍阻断', E.P.sdDisplayBlocked === true && el(E, 'water-result').style.display !== 'block', 'blocked=' + E.P.sdDisplayBlocked);

    // 冷启动 pending：新环境 pending=true 不得恢复会话
    console.log('T6 冷启动模拟：pending=true + 残留 A 缓存');
    const E2 = makeEnv({
      native: { user: 'A', pending: true, loggedIn: true, sessionReady: true, local: true, unconfirmed: false },
      secure: { cache_water: JSON.stringify(waterA()), history_water: JSON.stringify(histA()) },
    });
    await E2.tick(12); E2.dumpSd('T6 冷启动 pending');
    check('P1-15 冷启动 pending 不得建立可展示归属', E2.P.sdSess.owner === '' || E2.P.sdDisplayBlocked === true,
      'owner=' + JSON.stringify(E2.P.sdSess.owner) + ' blocked=' + E2.P.sdDisplayBlocked);
    check('P1-16 冷启动 pending 不显示 A 余额', el(E2, 'water-result').style.display !== 'block' && !/10\.00/.test(String(el(E2, 'home-water').textContent || '')),
      'result=' + el(E2, 'water-result').style.display + ' home=' + JSON.stringify(el(E2, 'home-water').textContent));

    // 重新登录 A 成功应恢复
    console.log('T7 在原环境重新登录 A（成功应清 pending 并恢复显示）');
    E.native.failLogin = false;
    const { p: pA } = await startSdLogin(E, 'A'); await E.runIo(); await pA; await E.drainIo(); await E.tick(12); E.dumpSd('T7 重新登录 A 后');
    check('P1-17 重新登录 A 后 pending=false', E.native.pending === false, 'pending=' + E.native.pending);
    check('P1-18 重新登录 A 后应可显示（!blocked 且 owner=A）', !E.P.sdDisplayBlocked && E.P.sdSess.owner === 'A',
      'blocked=' + E.P.sdDisplayBlocked + ' owner=' + JSON.stringify(E.P.sdSess.owner));
    E.printLog();
  });

  await runTest('P2-a', 'B2 登录 B 期间一次 getState 失败，B 登录成功后应可显示（低优先级：正常 getState 总返回 ok:true）', async () => {
    const E = makeEnv({ secure: { history_water: JSON.stringify(histA()) } });
    await onlineA(E); E.dumpSd('初始 A 在线');
    console.log('T1 以 B 登录');
    const { p } = await startSdLogin(E, 'B');
    console.log('T2 登录期间 syncLoginStates：getState 失败 {ok:false}');
    E.native.throwState = true; await E.P.syncLoginStates(); await E.tick(); E.native.throwState = false; E.dumpSd('T2 登录期间 getState 失败后');
    console.log('T3 原生登录 B 成功回调');
    await E.runIo(); await p; await E.drainIo(); await E.tick(12); E.dumpSd('T3 登录 B 成功之后');
    console.log('T4 登录结束后同步两次');
    await E.P.syncLoginStates(); await E.drainIo(); await E.tick(); await E.P.syncLoginStates(); await E.drainIo(); await E.tick(); E.dumpSd('T4 登录后同步');
    const cw = cwOf(E);
    check('P2a-1 sdSess.owner===B', E.P.sdSess.owner === 'B', 'owner=' + JSON.stringify(E.P.sdSess.owner));
    check('P2a-2 !sdDisplayBlocked', !E.P.sdDisplayBlocked, 'blocked=' + E.P.sdDisplayBlocked);
    check('P2a-3 #water-result 可见', el(E, 'water-result').style.display === 'block', 'display=' + JSON.stringify(el(E, 'water-result').style.display));
    check('P2a-4 cache_water.owner===B 且为 B-101', !!cw && cw.owner === 'B' && cw.rooms.some(r => r.houseNo === 'B-101'), 'cache=' + JSON.stringify(cw && { owner: cw.owner, rooms: cw.rooms.map(r => r.houseNo) }));
    E.printLog();
  });

  await runTest('P2-b', 'B2 纵深防御：旧成功 getState 响应迟到（登录期间发出的 pending 快照在 B 登录完成后才返回；窄窗口，非阻断）', async () => {
    console.log('  说明：真实 Bridge.getState 在同一调用内读 pending 并 reply→runOnUiThread；与登录 FIFO 完成之间仅有极窄竞态。');
    const E = makeEnv({ secure: { history_water: JSON.stringify(histA()) } });
    await onlineA(E);
    const { p } = await startSdLogin(E, 'B');
    E.holdState(1); const syncP = E.P.syncLoginStates(); await E.tick();
    await E.runIo(); await p; await E.drainIo(); await E.tick(); E.dumpSd('T3 B 登录完成（旧响应尚未返回）');
    await E.releaseStates(); await syncP; await E.drainIo(); await E.tick(); E.dumpSd('T4 旧成功响应迟到之后');
    await E.P.syncLoginStates(); await E.drainIo(); await E.tick(); E.dumpSd('T5 之后再同步一次');
    const cw = cwOf(E);
    check('P2b-1 sdSess.owner===B', E.P.sdSess.owner === 'B', 'owner=' + JSON.stringify(E.P.sdSess.owner));
    check('P2b-2 !sdDisplayBlocked', !E.P.sdDisplayBlocked, 'blocked=' + E.P.sdDisplayBlocked);
    check('P2b-3 #water-result 可见', el(E, 'water-result').style.display === 'block', 'display=' + JSON.stringify(el(E, 'water-result').style.display));
    check('P2b-4 cache_water.owner===B 且房间为 B-101（或后续同步已恢复为 B）', !!cw && cw.owner === 'B' && (cw.rooms || []).some(r => r.houseNo === 'B-101'), 'cache=' + JSON.stringify(cw && { owner: cw.owner, rooms: (cw.rooms || []).map(r => r.houseNo) }) + ' blocked=' + E.P.sdDisplayBlocked + ' sessOwner=' + JSON.stringify(E.P.sdSess.owner));
    E.printLog();
  });

  await runTest('P2-b2', 'B2 纵深防御/现有桥下不可达：登录前发出的 A 快照在 B 登录成功后才返回', async () => {
    console.log('  说明：MainActivity.reply L168-175 对 getState 同步 runOnUiThread 投递；JS await getState 返回后才继续。');
    console.log('  现有桥下「登录前发出的回复晚于登录成功」需人工 holdState 才能构造，故标为不可达纵深防御。');
    const E = makeEnv({ secure: { history_water: JSON.stringify(histA()) } });
    await onlineA(E);
    E.holdState(1); const syncP = E.P.syncLoginStates(); await E.tick();
    const { p } = await startSdLogin(E, 'B');
    await E.runIo(); await p; await E.drainIo(); await E.tick(); E.dumpSd('T1 B 登录完成（旧 A 响应尚未返回）');
    await E.releaseStates(); await syncP; await E.drainIo(); await E.tick(); E.dumpSd('T2 旧 A 快照迟到之后');
    const cw = cwOf(E);
    check('P2b2-1 sdSess.owner===B', E.P.sdSess.owner === 'B', 'owner=' + JSON.stringify(E.P.sdSess.owner));
    check('P2b2-2 !sdDisplayBlocked', !E.P.sdDisplayBlocked, 'blocked=' + E.P.sdDisplayBlocked);
    check('P2b2-3 #water-result 仍可见', el(E, 'water-result').style.display === 'block', 'display=' + JSON.stringify(el(E, 'water-result').style.display));
    check('P2b2-4 cache_water 不得变成 A 或显示 A-101', !(cw && (cw.owner === 'A' || (cw.rooms || []).some(r => r.houseNo === 'A-101'))), 'cache=' + JSON.stringify(cw && { owner: cw.owner, rooms: cw.rooms.map(r => r.houseNo) }));
    E.printLog();
  });

  const p3 = async (id, title, override, withCache) => runTest(id, title, async () => {
    const secure = withCache ? { cache_water: JSON.stringify(waterA()), history_water: JSON.stringify(histA()) } : {};
    const E = makeEnv({ native: { stateOverride: override }, secure });
    await E.tick(12); await E.drainIo(); await E.tick();
    console.log('  原生冷启动 getState 快照 = ' + JSON.stringify(override) + '；预置 cache_water(A) = ' + withCache);
    E.dumpSd('冷启动完成');
    const home = String(el(E, 'home-water').textContent || ''), roomsHtml = String(el(E, 'rooms').innerHTML || '');
    check(id + '-1 不得建立可展示归属：sdSess.owner===""', E.P.sdSess.owner === '', 'owner=' + JSON.stringify(E.P.sdSess.owner));
    check(id + '-2 #water-result 不可见', el(E, 'water-result').style.display !== 'block', 'display=' + JSON.stringify(el(E, 'water-result').style.display));
    check(id + '-3 首页不显示 A 的余额/房间', !/10\.00/.test(home) && !roomsHtml.includes('A-101'),
      'home-water=' + JSON.stringify(home) + ' #rooms 含 A-101=' + roomsHtml.includes('A-101'));
    check(id + '-4 未以旧账号发起自动刷新（FIFO 无 shuidianBalance）', !E.log.some(l => l.includes('shuidianBalance')), 'log 含 shuidianBalance=' + E.log.some(l => l.includes('shuidianBalance')));
    if (withCache) {
      const cw = cwOf(E);
      check(id + '-cache 旧 cache_water 可保留（owner=A，无展示要求）', !!cw && cw.owner === 'A' && (cw.rooms || []).some(r => r.houseNo === 'A-101'),
        'cache=' + JSON.stringify(cw && { owner: cw.owner, rooms: (cw.rooms || []).map(r => r.houseNo) }));
    }
    E.printLog();
  });
  await p3('P3-a', 'B4 冷启动：残留用户名 A，无有效登录会话，无缓存', { shuidianUser: 'A', shuidianLoggedIn: false, sdSessionReady: false, sdLocal: false, sdAuthPending: false, sdPersistenceUnconfirmed: false, ywtbUser: '', jwUser: '', jwLogoutPending: false }, false);
  await p3('P3-b', 'B4 冷启动：有 A 旧缓存，原生明确未登录——不得展示旧余额（缓存可保留）', { shuidianUser: 'A', shuidianLoggedIn: false, sdSessionReady: false, sdLocal: false, sdAuthPending: false, sdPersistenceUnconfirmed: false, ywtbUser: '', jwUser: '', jwLogoutPending: false }, true);
  await p3('P3-c1', 'B4 冷启动：sdAuthPending=true（残留用户名 A + 旧缓存）', { shuidianUser: 'A', shuidianLoggedIn: false, sdSessionReady: false, sdLocal: true, sdAuthPending: true, sdPersistenceUnconfirmed: false, ywtbUser: '', jwUser: '', jwLogoutPending: false }, true);
  await p3('P3-c2', 'B4 冷启动：sdPersistenceUnconfirmed=true', { shuidianUser: 'A', shuidianLoggedIn: false, sdSessionReady: false, sdLocal: true, sdAuthPending: false, sdPersistenceUnconfirmed: true, ywtbUser: '', jwUser: '', jwLogoutPending: false }, true);
  await p3('P3-d', 'B4 冷启动：确认字段缺失（无 sdAuthPending / sdPersistenceUnconfirmed）', { shuidianUser: 'A', shuidianLoggedIn: false, sdSessionReady: false, sdLocal: false, ywtbUser: '', jwUser: '', jwLogoutPending: false }, true);

  await runTest('P4-a', 'B1 前置：冷启动表单可见时，A 网页登录成功后生产 refreshJw 写入 A 课表并推送小组件', async () => {
    const E = makeEnv(); await jwStartup(E);
    check('P4a-0 启动后 jw-login 可见（可达）', el(E, 'jw-login').style.display !== 'none', 'display=' + JSON.stringify(el(E, 'jw-login').style.display));
    const w0 = E.widgetCalls.length;
    const { p } = await jwWebLoginAs(E, 'A'); await p; await E.tick(12); E.dumpJw('T1 A 网页登录 + 刷新完成');
    const c = kbOf(E);
    check('P4a-1 真实 jwWebLogin 回调已发生', E.log.some(l => l === 'jwWebLogin(A)'), 'log=' + E.log.filter(l => l.startsWith('jwWebLogin')).join('|'));
    check('P4a-2 生产 refreshJw 调用了 jwFetch', E.log.some(l => l.startsWith('jwFetch(')), 'jwFetch 次数=' + E.log.filter(l => l.startsWith('jwFetch(')).length);
    check('P4a-3 生产代码写入 cache_jw_kb 且含 A-course', kbHas(c, 'A-course'), 'cache=' + JSON.stringify(c && { owner: c.owner, courses: c.data.courses.map(x => x.name) }));
    check('P4a-4 setWidgetData 推送过含 A-course 的小组件数据', E.widgetCalls.slice(w0).some(w => w.includes('A-course')), 'widget=' + JSON.stringify(E.widgetCalls.slice(w0).map(w => w.slice(0, 120))));
    check('P4a-5 网页登录后原生凭证为 web-unverified（JwWebLogin 语义）', E.jw.user === 'web-unverified' && E.secure.get('jiaowu_user') === 'web-unverified' && E.jw.lastWebUser === 'A',
      'jw.user=' + JSON.stringify(E.jw.user) + ' store=' + JSON.stringify(E.secure.get('jiaowu_user')) + ' lastWebUser=' + JSON.stringify(E.jw.lastWebUser));
    E.printLog();
  });

  await runTest('P4-b', 'B1 纵深防御：启动 getState 失败路径下 B 网页登录成功应清 A 缓存/小组件（不声称真实用户主路径已验证）', async () => {
    console.log('  路径：bootApp L2439 getState 失败 → applyJwStartupAuth 缺省 state → hideJwResultKeepLogin；jw_owner/cache 仍在 store。');
    const E = await jwReachableFormWithCacheA();
    E.dumpJw('可达前置：表单可见 + A 缓存仍在');
    check('P4b-pre1 jw-login 可见', el(E, 'jw-login').style.display !== 'none', 'display=' + JSON.stringify(el(E, 'jw-login').style.display));
    check('P4b-pre2 store 中仍有 A-course 缓存', kbHas(kbOf(E), 'A-course'), 'cache=' + JSON.stringify(kbOf(E) && { owner: kbOf(E).owner, courses: kbOf(E).data.courses.map(x => x.name) }));
    check('P4b-pre3 jwOwner 为 web-unverified（两次网页登录无法区分）', E.P.jwOwner === 'web-unverified', 'jwOwner=' + JSON.stringify(E.P.jwOwner));
    console.log('  CREDENTIAL_MODEL：secure.jiaowu_user=' + JSON.stringify(E.secure.get('jiaowu_user')) +
      ' native.jw.user=' + JSON.stringify(E.jw.user) + ' storedUser=' + JSON.stringify(E.jw.storedUser) +
      ' lastWebUser=' + JSON.stringify(E.jw.lastWebUser));
    console.log('  UNVERIFIED：本路径依赖「启动 getState 失败」异常入口；未证明「A 在线正常 UI 下点 B 登录」可达。');
    console.log('T1 可见表单上以 B 网页登录成功；B 的 refreshJw 取数扣住');
    E.jw.holdFetch = true;
    const wb = E.widgetCalls.length;
    const { p: pB } = await jwWebLoginAs(E, 'B'); await E.tick(12); E.dumpJw('T1 B 网页登录成功、B 刷新未返回');
    const c = kbOf(E);
    check('P4b-1 B 登录后 A 课表缓存应被清除', !kbHas(c, 'A-course'), 'cache=' + JSON.stringify(c && { owner: c.owner, courses: (c.data.courses || []).map(x => x.name) }));
    check('P4b-2 B 登录后应清空或覆盖含 A-course 的小组件', !E.widgetCalls.slice(wb).length || E.widgetCalls.slice(wb).some(w => w === '') || !E.widgetCalls.slice(wb).some(w => w.includes('A-course')),
      'widgets=' + JSON.stringify(E.widgetCalls.slice(wb).map(w => w === '' ? '<清空>' : w.slice(0, 80))));
    check('P4b-3 setJwOwner 在同为 web-unverified 时无法区分 A/B（缺陷机制）', E.P.jwOwner === 'web-unverified', 'jwOwner=' + JSON.stringify(E.P.jwOwner));
    // 放行 B 刷新失败场景：保留 A 缓存标 cache？
    E.jw.fetchFail = true; E.jw.holdFetch = false; await E.releaseJw(); await E.tick(12); await pB; await E.tick(12); E.dumpJw('T2 B 刷新失败后');
    check('P4b-4 B 刷新失败后仍不得回显 A-course 缓存为可展示课表', !kbHas(kbOf(E), 'A-course') || el(E, 'jw-body').innerHTML.indexOf('A-course') < 0,
      'cache=' + JSON.stringify(kbOf(E) && kbOf(E).data && kbOf(E).data.courses.map(x => x.name)) + ' bodyHasA=' + String(el(E, 'jw-body').innerHTML || '').includes('A-course'));
    console.log('T3 连续同步失败：两次 syncLoginStates，getState 抛错');
    E.native.throwState = true;
    await E.P.syncLoginStates(); await E.tick();
    await E.P.syncLoginStates(); await E.tick();
    E.native.throwState = false;
    check('P4b-5 连续同步失败后仍不得展示 A-course', el(E, 'jw-result').style.display !== 'block' || !String(el(E, 'jw-body').innerHTML || '').includes('A-course'),
      'result=' + el(E, 'jw-result').style.display + ' bodyHasA=' + String(el(E, 'jw-body').innerHTML || '').includes('A-course'));
    check('P4b-6 B 登录后原生教务凭证应为 web-unverified（非 B 学号）', E.jw.user === 'web-unverified' && E.secure.get('jiaowu_user') === 'web-unverified',
      'jw.user=' + JSON.stringify(E.jw.user) + ' store=' + JSON.stringify(E.secure.get('jiaowu_user')) + ' lastWebUser=' + JSON.stringify(E.jw.lastWebUser));
    console.log('  UNVERIFIED：连续同步失败仅覆盖 getState 抛错；未模拟原生 jw FIFO 连续取数失败与真机 WebView 会话。');
    E.printLog();
  });

  await runTest('P4-c', 'B1 纵深防御：表单与 A 缓存并存时 B 网页登录失败，不得展示 A 课表', async () => {
    const E = await jwReachableFormWithCacheA();
    E.dumpJw('前置');
    check('P4c-pre jw-login 可见且有 A 缓存', el(E, 'jw-login').style.display !== 'none' && kbHas(kbOf(E), 'A-course'), 'ok');
    E.jw.webLoginFail = true;
    const { p } = await jwWebLoginAs(E, 'B'); await p; await E.tick(12); E.dumpJw('B 网页登录失败后');
    check('P4c-1 #jw-result 不得展示 A-course', el(E, 'jw-result').style.display !== 'block' || !String(el(E, 'jw-body').innerHTML || '').includes('A-course'),
      'result=' + el(E, 'jw-result').style.display + ' bodyHasA=' + String(el(E, 'jw-body').innerHTML || '').includes('A-course'));
    check('P4c-2 登录表单仍可见或错误已展示', el(E, 'jw-login').style.display !== 'none' || String(el(E, 'jw-error').textContent || '').length > 0,
      'login=' + el(E, 'jw-login').style.display + ' err=' + JSON.stringify(el(E, 'jw-error').textContent));
    E.printLog();
  });

  await runTest('P4-d', 'B1 纵深防御：B 登录成功后 A 在途 jwFetch 迟到不得写回（函数层在途；真实连续同步失败见 UNVERIFIED）', async () => {
    const E = await jwReachableFormWithCacheA();
    // 先让一个「A」在途刷新存在：用 holdFetch + 手动触发 refresh（此时 jwOwner=web-unverified，native 仍空；标 kbLabel）
    // 更贴近：在表单可见时先成功登录 A（owner 仍 web-unverified），扣住其 refresh，再登录 B
    // 但登录 A 后表单隐藏。改为：seed 后直接 B 登录前，用 hold 模拟「旧 A 请求」——
    // 真实路径：上一会话 A 的 refresh 在进程内；这里用「先 A 登录成功再重启到失败 getState」丢了在途。
    // 折中可达：在失败启动后，先 A 网页登录（表单可见）并扣住 refresh，再在 A 结果返回前... 但 A 登录后表单隐藏，B 按钮不可达。
    // 核验要求的迟到场景：A 在线时表单隐藏。因此「A 在途 + B 登录」在正常 UI 下需 A 已在线。
    // 采用：失败启动 → A 网页登录成功（写入并显示）→ 此时表单隐藏；要测 B 必须再走一次失败启动？无法在同一 WebView 会话保留在途。
    // 可行构造：失败启动（表单+缓存）→ 不先登录 A，直接 B 登录；同时投递一个「伪造的旧 A jwFetch」——但那不是生产发出的。
    // 改为文档化折中：失败启动后先 A 登录并 holdFetch，在 A 的 refresh 未返回时，用「再次」——不能。
    // 最终采用审查可接受的函数层+可达入口：失败启动有 A 缓存 → B 登录（可见）并 hold B fetch → 另用 jw.kbLabel 模拟迟到旧响应需要生产发出的请求。
    // 真正生产在途：只有 refreshJw 发出的 jwFetch。故：
    // 1) 失败启动（A 缓存+表单）
    // 2) 点 A 网页登录，holdFetch，等登录成功、refresh 在途
    // 3) 此时表单已隐藏——B 不可点。缺陷 B1 的 UI 换号路径在「两次 web-unverified」下，换号发生在「未显示结果、仅有缓存」的失败启动态直接登 B。
    // 迟到请求：在 B 登录前无法有「当前会话 A 发出」的在途（除非 A 先登录）。
    // 结论写入日志，本测试改为：失败启动→B 登录 hold→事后不能用 A 缓存填充；并单独用「A 登录 hold → 不切 B，放行 A」验证生产写入。迟到跨账号用函数层：在 B 登录成功后手动投递一条「标为 A-late」的 held 响应——但 held 列表里没有 A。
    // 实用做法：失败启动后，临时 jw.user='A' 并调用 refreshJw（若 jwRefreshBlocked 允许）。失败启动后 jwRefreshBlocked 可能仍 false，jwOwner=web-unverified。
    console.log('  UNVERIFIED：P4-d 的 A-late 在途由探针调用生产 refreshJw + kbLabel 构造（函数层），不是用户操作路径上的真实在途请求。');
    console.log('  UNVERIFIED：未验证「A 已登录且表单隐藏时再登录 B」的真实 UI 换号路径。');
    E.dumpJw('P4-d 前置');
    check('P4d-pre1 表单可见', el(E, 'jw-login').style.display !== 'none', 'display=' + el(E, 'jw-login').style.display);
    // 发出「旧账号」在途：设置 native jw 与 owner 已是 web-unverified，holdFetch 后 refreshJw
    E.jw.holdFetch = true; E.jw.kbLabel = 'A-late';
    const rp = E.P.refreshJw(false); await E.tick(8);
    const heldA = E.heldJw.filter(h => h.who === 'A-late').length;
    check('P4d-pre2 已发出 A-late 在途 jwFetch（函数层在途）', heldA > 0, 'heldA=' + heldA + ' blocked=' + E.P.jwRefreshBlocked);
    console.log('T2 可见表单上 B 网页登录成功（B 刷新同样扣住）');
    E.jw.kbLabel = null; // B 登录后 fetch 用 jw.user=B
    const { p: pB } = await jwWebLoginAs(E, 'B'); await E.tick(12); E.dumpJw('T2 B 登录成功');
    const wd = E.widgetCalls.length;
    console.log('T3 投递 A-late 迟到响应');
    const inflightA = E.heldJw.filter(h => h.who === 'A-late');
    await E.releaseJw(h => h.who === 'A-late'); await E.tick(12); E.dumpJw('T3 A-late 迟到之后');
    const c = kbOf(E);
    check('P4d-1 A 迟到响应不得写回 A-late-course', !kbHas(c, 'A-late-course'), 'cache=' + JSON.stringify(c && { owner: c.owner, courses: [...new Set((c.data.courses || []).map(x => x.name))] }));
    check('P4d-1b B 登录后 A-course 旧缓存应已清除', !kbHas(c, 'A-course'), 'cache=' + JSON.stringify(c && { owner: c.owner, courses: (c.data.courses || []).map(x => x.name) }));
    check('P4d-2 A 迟到响应不得推送 A-late-course 到小组件', !E.widgetCalls.slice(wd).some(w => w.includes('A-late-course') || w.includes('A-course')),
      'widgets=' + JSON.stringify(E.widgetCalls.slice(wd).map(w => w === '' ? '<清空>' : w.slice(0, 80))));
    E.jw.holdFetch = false; await E.releaseJw(); await E.tick(12); await rp.catch(() => {}); await pB; await E.tick(12);
    E.printLog();
  });

  await runTest('X1', '回归：登录中切页，成功后结果正常显示且按钮恢复', async () => {
    const E = makeEnv({ secure: { history_water: JSON.stringify(histA()) } });
    await onlineA(E);
    const { p } = await startSdLogin(E, 'B');
    check('X1-pre 登录中按钮为登录中', el(E, 'sd-login-btn').disabled === true, 'text=' + el(E, 'sd-login-btn').textContent);
    console.log('T1 登录在途时切页 home → water → course → water');
    E.P.showPage('home'); await E.tick();
    E.P.showPage('course'); await E.tick();
    E.P.showPage('water'); await E.tick();
    await E.runIo(); await p; await E.drainIo(); await E.tick(16); E.dumpSd('T2 登录完成并等待 reconcile');
    check('X1-1 登录成功后 sdSess.owner===B', E.P.sdSess.owner === 'B', 'owner=' + JSON.stringify(E.P.sdSess.owner));
    check('X1-2 结果区可见', el(E, 'water-result').style.display === 'block', 'display=' + el(E, 'water-result').style.display);
    check('X1-3 登录按钮已恢复可点', el(E, 'sd-login-btn').disabled === false && String(el(E, 'sd-login-btn').textContent).includes('登录'),
      'btn=' + JSON.stringify({ disabled: el(E, 'sd-login-btn').disabled, text: el(E, 'sd-login-btn').textContent }));
    E.printLog();
  });

  await runTest('X2', '回归：切号登录在途时网络恢复，不发出刷新、不串号', async () => {
    const E = makeEnv({ secure: { history_water: JSON.stringify(histA()) } });
    await onlineA(E);
    const balBefore = E.log.filter(l => l.includes('shuidianBalance')).length;
    const { p } = await startSdLogin(E, 'B'); E.dumpSd('登录 B 在途');
    console.log('T1 登录在途调用 window.__networkOnline()');
    E.ctx.window.__networkOnline(); await E.tick(8); E.dumpSd('网络恢复之后');
    const balMid = E.log.filter(l => l.includes('shuidianBalance')).length;
    check('X2-1 登录在途网络恢复不得新发 shuidianBalance', balMid === balBefore, 'before=' + balBefore + ' mid=' + balMid);
    await E.runIo(); await p; await E.drainIo(); await E.tick(12); E.dumpSd('B 登录完成后');
    const cw = cwOf(E);
    check('X2-2 最终 owner===B 且 cache 为 B，无 A/B 混合', E.P.sdSess.owner === 'B' && !!cw && cw.owner === 'B' && !cw.rooms.some(r => r.houseNo === 'A-101'),
      'owner=' + JSON.stringify(E.P.sdSess.owner) + ' cache=' + JSON.stringify(cw && { owner: cw.owner, rooms: cw.rooms.map(r => r.houseNo) }));
    check('X2-3 结果可见且未阻断', !E.P.sdDisplayBlocked && el(E, 'water-result').style.display === 'block', 'blocked=' + E.P.sdDisplayBlocked);
    E.printLog();
  });

  done = true;
  clearTimeout(watchdog);
  const countOk = completedTests.length === PLANNED_TESTS.length && PLANNED_TESTS.every(t => completedTests.includes(t));
  const defenseFailTests = PLANNED_TESTS.filter(t => (TEST_CLASS[t] || '').startsWith('defense') && failedByTest[t]);
  const lowPriFailTests = PLANNED_TESTS.filter(t => TEST_CLASS[t] === 'low-priority' && failedByTest[t]);
  const blockingFailTests = PLANNED_TESTS.filter(t => (TEST_CLASS[t] === 'blocking' || TEST_CLASS[t] === 'pass-expected') && failedByTest[t]);
  const unexpectedBlocking = blockingFailTests.filter(t => !KNOWN_BASELINE_BLOCKING_TESTS.has(t));
  // B5-1 (round 2): do not use failedByTest alone. Reproduced = completed AND no execution exception
  // AND every designated defect assertion failed (exact name match).
  const knownDefectStatus = {};
  for (const t of KNOWN_BASELINE_BLOCKING_TESTS) {
    const designated = KNOWN_BASELINE_DEFECT_ASSERTIONS[t] || [];
    const failedNames = new Set(failedByTest[t] || []);
    const designatedFailed = designated.filter(n => failedNames.has(n));
    const designatedNotFailed = designated.filter(n => !failedNames.has(n));
    const completed = completedTests.includes(t);
    const hadException = !!exceptionByTest[t];
    const reasons = [];
    if (!completed) reasons.push('未完成');
    if (hadException) reasons.push('测试执行异常');
    if (designated.length === 0) reasons.push('未登记指定缺陷断言');
    if (designatedNotFailed.length) reasons.push('指定缺陷断言未失败=' + JSON.stringify(designatedNotFailed));
    knownDefectStatus[t] = { completed, hadException, designated, designatedFailed, reproduced: reasons.length === 0, reasons };
  }
  const knownBlockingReproduced = [...KNOWN_BASELINE_BLOCKING_TESTS].filter(t => knownDefectStatus[t].reproduced);
  const knownBlockingMissing = [...KNOWN_BASELINE_BLOCKING_TESTS].filter(t => !knownDefectStatus[t].reproduced);
  // B5-2: expected assertion count comes only from the committed constant; no environment override.
  const plannedAssert = PLANNED_ASSERTIONS_LOCKED;
  const assertCountOk = executedAssertions === plannedAssert;
  console.log('\n===== 汇总 =====');
  console.log('B5_MODE=' + ARGS.mode + (ARGS.mode === 'regression' ? (' TARGET=' + LOCK_HEAD) : (' BASELINE=' + EXPECTED_HEAD)));
  console.log('计划测试数 PLANNED_TESTS = ' + PLANNED_TESTS.length + '；完成测试数 completedTests = ' + completedTests.length +
    '；执行断言数 executedAssertions = ' + executedAssertions +
    '；锁定断言数 PLANNED_ASSERTIONS = ' + plannedAssert +
    '；断言数一致 = ' + assertCountOk +
    '；原始失败断言数 failures(raw) = ' + failures +
    '；阻断失败断言数 failures(blocking) = ' + blockingFailures +
    '；纵深防御失败测试 = ' + JSON.stringify(defenseFailTests) +
    '；低优先级失败测试 = ' + JSON.stringify(lowPriFailTests) +
    '；阻断失败测试 = ' + JSON.stringify(blockingFailTests) +
    '；产品缺口(product-gap)未闭合数 = ' + productGaps);
  console.log('已知基线阻断缺陷复现 = ' + JSON.stringify(knownBlockingReproduced) +
    '；已知缺陷未复现 = ' + JSON.stringify(knownBlockingMissing) +
    '；意外阻断失败 = ' + JSON.stringify(unexpectedBlocking));
  for (const t of KNOWN_BASELINE_BLOCKING_TESTS) {
    const s = knownDefectStatus[t];
    console.log('  已知缺陷 ' + t + '：完成=' + s.completed + '；测试执行异常=' + s.hadException +
      '；指定缺陷断言=' + JSON.stringify(s.designated) + '；其中已失败=' + JSON.stringify(s.designatedFailed) +
      '；复现=' + s.reproduced + (s.reasons.length ? '；未复现原因=' + s.reasons.join('，') : ''));
  }
  for (const t of PLANNED_TESTS) {
    const cls = TEST_CLASS[t];
    console.log('  ' + t + ' [' + cls + ']: ' + (!completedTests.includes(t) ? 'NOT RUN' : (failedByTest[t] ? 'FAIL -> ' + failedByTest[t].join('；') : 'PASS')) +
      (gapByTest[t] ? '  product-gap -> ' + gapByTest[t].join('；') : ''));
  }
  // B5-4: a test that threw did not produce a trustworthy result, whatever its class.
  const exceptionTests = PLANNED_TESTS.filter(t => exceptionByTest[t]);
  if (exceptionTests.length) {
    console.log('结论：测试执行异常=' + JSON.stringify(exceptionTests) + '（executed=' + executedAssertions + ' planned=' + plannedAssert + '），结果无效，退出码 2');
    process.exitCode = 2;
  } else if (!done || !countOk) {
    console.log('结论：未完整完成（基础设施/超时/提前返回），退出码非 0');
    process.exitCode = process.exitCode === 2 ? 2 : 1;
  } else if (!assertCountOk) {
    console.log('结论：断言数量不一致（executed=' + executedAssertions + ' planned=' + plannedAssert + '），退出码 1');
    process.exitCode = 1;
  } else if (ARGS.mode === 'baseline') {
    const passExpectedFails = blockingFailTests.filter(t => TEST_CLASS[t] === 'pass-expected');
    const realUnexpected = unexpectedBlocking.filter(t => TEST_CLASS[t] === 'blocking' && !KNOWN_BASELINE_BLOCKING_TESTS.has(t));
    if (knownBlockingMissing.length !== 0) {
      console.log('结论：baseline 取证失败：已知阻断缺陷未按预期复现（未完成 / 测试执行异常 / 指定缺陷断言未失败）=' + JSON.stringify(knownBlockingMissing.map(t => t + '(' + knownDefectStatus[t].reasons.join('，') + ')')) +
        '；意外阻断失败=' + JSON.stringify(realUnexpected.concat(passExpectedFails)) + '，退出码 1');
      process.exitCode = 1;
    } else if (realUnexpected.length === 0 && passExpectedFails.length === 0) {
      console.log('结论：baseline 取证完成；已知阻断缺陷已复现=' + JSON.stringify(knownBlockingReproduced) +
        '；纵深防御失败（不阻止取证转绿）=' + JSON.stringify(defenseFailTests) +
        '；低优先级失败=' + JSON.stringify(lowPriFailTests) +
        '；product-gap=' + productGaps + '。退出码 0（非修复门禁失败）');
      process.exitCode = 0;
    } else {
      console.log('结论：baseline 取证出现意外阻断失败=' + JSON.stringify(realUnexpected.concat(passExpectedFails)) + '，退出码 1');
      process.exitCode = 1;
    }
  } else {
    if (blockingFailures === 0 && blockingFailTests.length === 0) {
      console.log('结论：regression 门禁转绿（阻断项全过）；纵深防御失败=' + JSON.stringify(defenseFailTests) +
        '；低优先级失败=' + JSON.stringify(lowPriFailTests) + '；product-gap=' + productGaps);
      process.exitCode = 0;
    } else {
      console.log('结论：regression 门禁未通过（阻断失败 ' + blockingFailures + ' / 测试 ' + JSON.stringify(blockingFailTests) + '），退出码 1');
      process.exitCode = 1;
    }
  }
})().catch(e => { console.error('SCRIPT ERROR', e); process.exitCode = 2; done = true; clearTimeout(watchdog); });
