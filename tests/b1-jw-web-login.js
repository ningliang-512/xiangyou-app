#!/usr/bin/env node
// B1: a successful JW web login is a new, unverified session; nothing from the previous one may survive.
// Runs the production <script> of index.html (plus a one-line test export), with a fake Native bridge. Needs linkedom.
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const { DOMParser } = require('linkedom');
const html = fs.readFileSync(path.join(__dirname, '../app/src/main/assets/index.html'), 'utf8');
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]).sort((a,b)=>b.length-a.length)[0]; // 最长脚本=主脚本（head 有首帧主题小脚本）

class Parser {
  parseFromString(s, type) {
    const doc = new DOMParser().parseFromString(String(s), type || 'text/html');
    const def = (el, k, get) => Object.defineProperty(el, k, { configurable: true, get });
    doc.querySelectorAll('table').forEach(t => def(t, 'rows', () => [...t.querySelectorAll('tr')]));
    doc.querySelectorAll('tr').forEach(r => def(r, 'cells', () => [...r.children]));
    doc.querySelectorAll('td,th').forEach(c => { def(c, 'rowSpan', () => 1); def(c, 'colSpan', () => 1); });
    return doc;
  }
}
const days = ['星期一','星期二','星期三','星期四','星期五','星期六','星期日'];
const page = who => '<html><body><div>2026-2027-1</div><table><tr><th>节次</th>' + days.map(d => '<th>' + d + '</th>').join('') +
  '</tr><tr><td>第1节</td>' + days.map(() => '<td>本部<br>' + who + '-course<br>教师 1-52周<br>' + who + '101</td>').join('') + '</tr></table></body></html>';
const emptyPage = '<html><body><div>2026-2027-1</div><table><tr><th>节次</th>' + days.map(d => '<th>' + d + '</th>').join('') + '</tr></table></body></html>';

const aData = owner => {
  const own = owner === null ? {} : { owner };
  const course = { day: 1, section: 1, endSection: 1, name: 'A-course', weeks: '1-52周', detail: ['A101'] };
  return {
    cache_jw_kb: { data: { courses: [course] }, updatedAt: 1, quality: 'fresh', ...own },
    cache_jw_exam: { data: { rows: [{ '课程': 'A-exam' }] }, updatedAt: 1, quality: 'fresh', ...own },
    cache_jw_grades: { data: { rows: [{ '课程/环节': 'A-grade', '成绩': '90' }] }, updatedAt: 1, quality: 'fresh', ...own },
    cache_academic: { text: 'A-academic', updatedAt: 1, ...own },
    jw_status: { kb: { ok: false, msg: 'A-error', at: 1 } },
    status_jw: { ok: false, msg: 'A-error', at: 1 },
    ...(owner ? { jw_owner: owner } : {}),
  };
};

function makeEnv(seed) {
  const secure = new Map(Object.entries(seed).map(([k, v]) => [k, JSON.stringify(v)]));
  const els = {}, listeners = {}, widget = [], held = [], calls = [];
  const mk = id => ({ id, style: {}, dataset: {}, value: '', checked: false, textContent: '', innerHTML: '', disabled: false,
    classList: { add(){}, remove(){}, toggle(){}, contains(){ return false; } },
    addEventListener(ev, fn) { (listeners[id + ':' + ev] ||= []).push(fn); },
    querySelectorAll(){ return []; }, querySelector(){ return null; }, appendChild(){}, remove(){}, scrollIntoView(){},
    setAttribute(){}, removeAttribute(){}, getAttribute(){ return null; }, focus(){} });
  const $ = id => els[id] ||= mk(id);
  const opt = { who: 'B', hold: false, fetchFail: false, empty: false, loginFail: false };
  let ctx;
  const reply = (id, o) => setImmediate(() => ctx.window.__nativeCb(id, o));
  const answer = (id, body) => {
    const r = () => reply(id, body);
    if (opt.hold) held.push(r); else r();
  };
  const content = () => opt.fetchFail ? { ok: false, error: '取数失败' } : { ok: true, html: opt.empty ? emptyPage : page(opt.who), loginPage: false };
  const impl = {
    secureGet: k => secure.get(k) || '', secureSet: (k, v) => secure.set(k, v), secureRemove: k => secure.delete(k), secureDel: k => secure.delete(k),
    setWidgetData: s => widget.push(s),
    // Complete clean startup state: both native cleanup fields are boolean false, so the
    // login hold is released and B1 can exercise web login. jwLocal/jwSessionReady stay false
    // so the login form remains visible while A's cache is still on disk. A failed getState
    // is UNKNOWN and keeps jwLoginHold, which blocks web login before the B1 assertions.
    getState: id => reply(id, {
      ok: true,
      jwLogoutPending: false,
      persistenceUnconfirmed: false,
      jwLocal: false,
      jwLoggedIn: false,
      jwSessionReady: false,
      jwUser: '',
      jwAuthIdentity: null,
      jwAuthEpoch: 'epoch-cleared',
      shuidianLoggedIn: false,
      shuidianUser: '',
      sdAuthPending: false,
      sdPersistenceUnconfirmed: false,
      sdSessionReady: false,
      sdLocal: false,
      ywtbUser: '',
      notifyGranted: false,
      version: 'b1-test',
    }),
    jwWebLogin: id => reply(id, opt.loginFail ? { ok: false, error: '网页登录失败' } : { ok: true, unverified: true }),
    jwLogin: id => reply(id, { ok: true }),
    jwFetch: id => { calls.push('jwFetch'); answer(id, content()); },
    jwRenderFetch: id => { calls.push('jwRenderFetch'); answer(id, content()); },
  };
  const Native = new Proxy(impl, { get: (t, k) => t[k] || ((id) => { if (typeof id === 'string' && /^cb\d+$/.test(id)) reply(id, { ok: false, error: 'unused' }); }) });
  const ls = new Map();
  ctx = { Native, console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, setImmediate, DOMParser: Parser, URLSearchParams,
    navigator: { onLine: true }, confirm: () => true,
    localStorage: { get length() { return ls.size; }, key: i => [...ls.keys()][i], getItem: k => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k) },
    document: { hidden: false, getElementById: $, querySelectorAll: () => [], querySelector: () => null, addEventListener() {}, createElement: mk, body: mk('body') },
    addEventListener() {} };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(script.replace('bootApp();\n', 'globalThis.__b1 = { renderAcademic };\n  bootApp();\n'), ctx);
  const tick = async (n = 40) => { for (let i = 0; i < n; i++) await new Promise(setImmediate); };
  const click = id => { const ps = (listeners[id + ':click'] || []).map(f => f({ target: $(id) })); return Promise.all(ps); };
  const get = k => secure.has(k) ? JSON.parse(secure.get(k)) : null;
  const release = () => held.splice(0).forEach(r => r());
  const webLogin = user => { $('jw-user').value = user; return click('jw-web-login-btn'); };
  const screen = () => Object.values(els).map(e => String(e.innerHTML) + String(e.textContent)).join('\n');
  const renderAcademic = () => vm.runInContext('__b1.renderAcademic()', ctx);
  return { renderAcademic, $, opt, widget, held, calls, secure, get, tick, click, release, webLogin, screen };
}

const CACHES = ['cache_jw_kb', 'cache_jw_exam', 'cache_jw_grades', 'cache_academic'];
const hasA = v => JSON.stringify(v).includes('A-');
let pass = 0, fail = 0, done = false;
const ok = (name, cond, detail = '') => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || !detail ? '' : '  -- ' + detail)); };
process.on('exit', () => { if (!done) { console.log('FAIL test run did not finish'); process.exitCode = 2; } });

(async () => {
  for (const [label, owner] of [['same web-unverified owner', 'web-unverified'], ['legacy cache without owner', null]]) {
    const E = makeEnv(aData(owner)); await E.tick();
    // Put A's academic-progress page in the DOM (the legacy no-owner variant is hidden by that renderer).
    if (owner) { E.renderAcademic(); ok(label + ': setup, A content is in the DOM before B logs in', E.screen().includes('A-academic')); }
    E.opt.hold = true; const w0 = E.widget.length;
    const p = E.webLogin('B'); await E.tick();
    ok(label + ': before B data, every A cache is gone', CACHES.every(k => !hasA(E.get(k))), CACHES.filter(k => hasA(E.get(k))).join());
    ok(label + ': A status records are gone', !hasA(E.get('jw_status')) && !hasA(E.get('status_jw')));
    ok(label + ': widget cleared', E.widget.slice(w0).includes('') && !E.widget.slice(w0).some(w => w.includes('A-course')));
    if (owner) ok(label + ': nothing of A left on screen', !E.screen().includes('A-'));
    E.opt.hold = false; E.release(); await p; await E.tick();
    ok(label + ': B data is shown afterwards', hasA(E.get('cache_jw_kb')) === false && JSON.stringify(E.get('cache_jw_kb')).includes('B-course'));
  }
  for (const [label, key] of [['B fetch fails', 'fetchFail'], ['B kb is empty', 'empty']]) {
    const E = makeEnv(aData('web-unverified')); await E.tick();
    E.opt[key] = true; await E.webLogin('B'); await E.tick();
    ok(label + ': A data is not kept as fallback', CACHES.every(k => !hasA(E.get(k))) && !E.screen().includes('A-course'));
  }
  {
    const E = makeEnv(aData('web-unverified')); await E.tick();
    const before = JSON.stringify([...E.secure]), w0 = E.widget.length;
    E.opt.loginFail = true; await E.webLogin('B'); await E.tick();
    ok('login failure: stored data untouched', JSON.stringify([...E.secure]) === before);
    ok('login failure: widget not cleared, form still shown', E.widget.length === w0 && E.$('jw-login').style.display !== 'none');
    ok('login failure: no fetch started', E.calls.length === 0);
  }
  for (const [label, late] of [['late A success', {}], ['late A failure', { fetchFail: true }]]) {
    // Function-level: the handler is fired while the form is hidden; real UI reachability is not claimed.
    const E = makeEnv({}); await E.tick();
    Object.assign(E.opt, { who: 'A', hold: true }, late); const pA = E.webLogin('A'); await E.tick();
    const stale = E.held.splice(0);
    Object.assign(E.opt, { who: 'B', hold: false, fetchFail: false }); const pB = E.webLogin('B'); await E.tick(); await pB;
    const snapshot = JSON.stringify([...E.secure]), wN = E.widget.length;
    ok(label + ': A request really was in flight', stale.length > 0);
    stale.forEach(r => r()); await E.tick(); E.release(); await pA; await E.tick();
    ok(label + ': B caches and status unchanged', JSON.stringify([...E.secure]) === snapshot);
    ok(label + ': no A widget push', !E.widget.slice(wN).some(w => w.includes('A-course')));
  }
  {
    // academic request issued by the previous session, answered after B logged in
    const E = makeEnv({}); await E.tick();
    E.opt.who = 'A'; await E.webLogin('A'); await E.tick();
    E.renderAcademic();
    E.opt.hold = true; const pAc = E.click('btn-academic'); await E.tick();
    const stale = E.held.splice(0);
    E.opt.hold = false; E.opt.who = 'B'; await E.webLogin('B'); await E.tick();
    stale.forEach(r => r()); await pAc; await E.tick();
    ok('late A academic: request was in flight and is discarded', stale.length === 1 && E.get('cache_academic') === null);
  }
  {
    const E = makeEnv({ ...aData('2024001'), jw_status: {}, status_jw: null }); await E.tick();
    E.opt.hold = true; E.$('jw-user').value = '2024001'; E.$('jw-pass').value = 'x';
    const p = E.click('jw-login-btn'); await E.tick();
    ok('password re-login, same account: cache kept', CACHES.every(k => E.get(k) !== null));
    E.opt.hold = false; E.release(); await p;
  }
  done = true;
  console.log(`b1: ${pass} pass, ${fail} fail`);
  process.exitCode = fail ? 1 : 0;
})().catch(e => { console.error(e); done = true; process.exitCode = 2; });
