#!/usr/bin/env node
// JW login recovery entry and phase-2 startup auto-recovery.
// Runs the production <script> of index.html in a Node vm with a fake Native bridge and clicks the real
// production button handlers (jw-login-btn / jw-web-login-btn / jw-recover-logout).
// Usage: node tests/jw-login-recover-ui.js [path/to/index.html]
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const htmlPath = process.argv[2] || path.join(__dirname, '../app/src/main/assets/index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

const REJECT = '旧凭证清理未确认，请先退出后重试';
const pendingState = { ok: true, jwLogoutPending: true, persistenceUnconfirmed: false, jwLocal: true, jwLoggedIn: true, jwSessionReady: true, jwUser: '2026001', jwAuthIdentity: '2026001', jwAuthEpoch: 'epoch-a' };
const unconfirmedState = { ok: true, jwLogoutPending: false, persistenceUnconfirmed: true, jwLocal: true, jwLoggedIn: true, jwSessionReady: true, jwUser: '2026001', jwAuthIdentity: '2026001', jwAuthEpoch: 'epoch-a' };
const cleanState = { ok: true, jwLogoutPending: false, persistenceUnconfirmed: false, jwLocal: false, jwLoggedIn: false, jwSessionReady: false, jwUser: '', jwAuthIdentity: null, jwAuthEpoch: 'epoch-cleared' };
const liveSession = { ok: true, jwLogoutPending: false, persistenceUnconfirmed: false, jwLocal: true, jwLoggedIn: true, jwSessionReady: true, jwUser: '2026001', jwAuthIdentity: '2026001', jwAuthEpoch: 'epoch-a' };
const branch4State = { ok: true, jwLogoutPending: false, persistenceUnconfirmed: false, jwLocal: true, jwLoggedIn: true, jwSessionReady: false, jwUser: '2026001', jwAuthIdentity: '2026001', jwAuthEpoch: 'epoch-a' };

const oldKb = {
  owner: '2026001', updatedAt: Date.now() - 40 * 60000, quality: 'fresh',
  data: { courses: [{ day: ((new Date().getDay() + 6) % 7) + 1, section: 1, endSection: 1, name: 'OLD-COURSE', weeks: '1-52周', detail: [] }] }
};
const oldSessionSeed = {
  jw_owner: '2026001',
  cache_jw_kb: oldKb,
  cache_jw_exam: { owner: '2026001', updatedAt: 1, quality: 'fresh', data: { rows: [{ '课程': 'OLD-EXAM' }] } },
  cache_academic: { owner: '2026001', text: 'OLD-ACADEMIC', updatedAt: 1 },
  status_jw: { ok: true, msg: '', at: 1 },
};

function makeEnv(native, seed = {}) {
  const secure = new Map(Object.entries(seed).map(([k, v]) => [k, JSON.stringify(v)]));
  const els = {}, listeners = {}, docListeners = {}, calls = [], condCalls = [];
  const mk = id => ({ id, style: {}, dataset: {}, value: '', checked: false, textContent: '', innerHTML: '', disabled: false,
    classList: { _s: new Set(), add(c){ this._s.add(c); }, remove(c){ this._s.delete(c); }, toggle(){}, contains(c){ return this._s.has(c); } },
    addEventListener(ev, fn) { (listeners[id + ':' + ev] ||= []).push(fn); },
    querySelectorAll(){ return []; }, querySelector(){ return null; }, appendChild(){}, remove(){}, scrollIntoView(){} });
  const $ = id => els[id] ||= mk(id);
  const opt = Object.assign({
    boot: cleanState, state: pendingState, login: 'reject-cleanup', web: 'reject-cleanup', logout: 'ok',
    booted: false, holdBoot: false, heldBoot: null,
  }, native);
  let ctx;
  const reply = (id, o) => setImmediate(() => ctx.window.__nativeCb(id, o));
  const impl = {
    secureGet: k => secure.get(k) || '', secureSet: (k, v) => secure.set(k, v), secureRemove: k => secure.delete(k), secureDel: k => secure.delete(k),
    setWidgetData() {},
    getState: id => {
      calls.push('getState');
      if (!opt.booted) {
        opt.booted = true;
        const payload = opt.boot === 'fail' ? { ok: false, error: 'state unavailable' } : opt.boot;
        if (opt.holdBoot) { opt.heldBoot = () => reply(id, payload); return; }
        return reply(id, payload);
      }
      return reply(id, opt.state === 'fail' ? { ok: false, error: 'state unavailable' } : opt.state);
    },
    jwLogin: id => { calls.push('jwLogin'); return reply(id, opt.login === 'ok' ? { ok: true } : { ok: false, error: opt.login === 'reject-cleanup' ? REJECT : opt.login.slice(5) }); },
    jwWebLogin: id => { calls.push('jwWebLogin'); return reply(id, opt.web === 'ok' ? { ok: true, unverified: true } : { ok: false, error: opt.web === 'reject-cleanup' ? REJECT : opt.web.slice(5) }); },
    jwLogout: id => {
      calls.push('jwLogout');
      if (opt.logout === 'ok') opt.state = cleanState;
      return reply(id, opt.logout === 'ok' ? { ok: true } : { ok: false, error: '凭证清理未完成' });
    },
    jwConditionalLogout: (id, identity, epoch) => {
      calls.push('jwConditionalLogout');
      condCalls.push({ identity, epoch, stateAtCall: opt.state });
      const planned = opt.conditional || 'cleared';
      if (planned === 'match-current') {
        const st = opt.state || {};
        if (identity !== st.jwAuthIdentity || epoch !== st.jwAuthEpoch) {
          return reply(id, { ok: false, result: 'state_changed' });
        }
        opt.state = cleanState;
        return reply(id, { ok: true, result: 'cleared' });
      }
      if (planned === 'cleared') {
        opt.state = cleanState;
        return reply(id, { ok: true, result: 'cleared' });
      }
      return reply(id, { ok: false, result: planned });
    },
    jwFetch: id => { calls.push('jwFetch'); return reply(id, { ok: false, error: 'unused' }); },
    jwRenderFetch: id => { calls.push('jwRenderFetch'); return reply(id, { ok: false, error: 'unused' }); },
  };
  const Native = new Proxy(impl, { get: (t, k) => t[k] || ((id) => { if (typeof id === 'string' && /^cb\d+$/.test(id)) reply(id, { ok: false, error: 'unused' }); }) });
  const ls = new Map();
  ctx = { Native, console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, setImmediate, URLSearchParams,
    navigator: { onLine: true }, confirm: () => opt.confirm !== false,
    localStorage: { get length() { return ls.size; }, key: i => [...ls.keys()][i], getItem: k => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k) },
    document: { hidden: false, getElementById: $, querySelectorAll: () => [], querySelector: () => null,
      addEventListener(ev, fn) { (docListeners[ev] ||= []).push(fn); }, createElement: mk, body: mk('body') },
    addEventListener() {} };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(script, ctx);
  const tick = async (n = 60) => { for (let i = 0; i < n; i++) await new Promise(setImmediate); };
  const click = id => Promise.all((listeners[id + ':click'] || []).map(f => f({ target: $(id) })));
  const login = async () => { $('jw-user').value = '2026001'; $('jw-pass').value = 'pw'; const p = click('jw-login-btn'); await tick(); await p; await tick(); };
  const webLogin = async () => { $('jw-user').value = '2026001'; const p = click('jw-web-login-btn'); await tick(); await p; await tick(); };
  const recoverVisible = () => $('jw-recover-wrap').style.display === 'flex';
  const err = () => String($('jw-error').textContent || '');
  const btnRestored = () => { const b = $('jw-login-btn'); return b.disabled === false && !b.classList.contains('loading') && b.textContent === '登录并同步课表'; };
  const loginHeld = () => $('jw-login-btn').disabled === true;
  const resultHidden = () => $('jw-result').style.display !== 'block';
  const homeShowsOld = () => String($('home-next-course').textContent || $('home-next-course').innerHTML || '').includes('OLD-COURSE')
    || String($('home-next-course').innerHTML || '').includes('OLD-COURSE');
  const cacheKept = () => secure.has('cache_jw_kb');
  const refreshCalls = () => calls.filter(c => c === 'jwFetch' || c === 'jwRenderFetch').length;
  const logoutCalls = () => calls.filter(c => c === 'jwLogout').length;
  const conditionalCalls = () => calls.filter(c => c === 'jwConditionalLogout').length;
  const releaseBoot = () => { if (opt.heldBoot) { const fn = opt.heldBoot; opt.heldBoot = null; fn(); } };
  const foreground = async () => { ctx.document.hidden = false; await Promise.all((docListeners.visibilitychange || []).map(f => f())); await tick(); };
  const network = async () => { if (typeof ctx.__networkOnline === 'function') ctx.__networkOnline(); await tick(); };
  const syncPages = async () => { if (typeof ctx.syncLoginStates === 'function') await ctx.syncLoginStates(); await tick(); };
  const manualRefresh = async () => { if (typeof ctx.refreshJw === 'function') await ctx.refreshJw(false); await tick(); };
  const partitionRefresh = async () => { if (typeof ctx.refreshJw === 'function') await ctx.refreshJw(false, ['kb']); await tick(); };
  return { $, opt, calls, condCalls, tick, click, login, webLogin, recoverVisible, err, btnRestored, loginHeld, resultHidden,
    homeShowsOld, cacheKept, refreshCalls, logoutCalls, conditionalCalls, releaseBoot, foreground, network, syncPages, manualRefresh,
    partitionRefresh, secure, ctx };
}

let pass = 0, fail = 0, done = false;
const ok = (name, cond, detail = '') => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || !detail ? '' : '  -- ' + detail)); };
process.on('exit', () => { if (!done) { console.log('FAIL test run did not finish'); process.exitCode = 2; } });
const pointsAtButton = t => t.includes('退出并清理旧凭证') && !t.includes('请先退出后重试');

(async () => {
  console.log('index.html: ' + htmlPath);

  // ----- 3890022 recovery-entry regression (startup must be classifiable so login can be attempted) -----
  for (const [label, key, run] of [['native login', 'login', 'login'], ['web login', 'web', 'webLogin']]) {
    for (const [stLabel, st] of [['native pending', pendingState], ['persistenceUnconfirmed', unconfirmedState]]) {
      const E = makeEnv({ boot: cleanState, state: st }); await E.tick();
      ok(label + ' / ' + stLabel + ': setup, recovery entry hidden before login (startup clean)', !E.recoverVisible(), 'display=' + E.$('jw-recover-wrap').style.display);
      await E[run]();
      ok(label + ' / ' + stLabel + ': rejected login re-reads native getState', E.calls.includes('getState'), 'calls=' + E.calls.join(','));
      ok(label + ' / ' + stLabel + ': recovery entry visible right after rejection', E.recoverVisible(), 'display=' + E.$('jw-recover-wrap').style.display);
      ok(label + ' / ' + stLabel + ': error points at 「退出并清理旧凭证」', pointsAtButton(E.err()), 'error=' + E.err());
      ok(label + ' / ' + stLabel + ': still on login form (gate not bypassed)', E.$('jw-result').style.display !== 'block' && E.$('jw-login').style.display !== 'none');
      if (run === 'login') ok(label + ' / ' + stLabel + ': login button restored', E.btnRestored(), 'disabled=' + E.$('jw-login-btn').disabled + ' text=' + E.$('jw-login-btn').textContent);
    }
    {
      const E = makeEnv({ boot: cleanState, state: 'fail' }); await E.tick();
      await E[run]();
      ok(label + ' / getState fails: recovery entry visible', E.recoverVisible(), 'display=' + E.$('jw-recover-wrap').style.display);
      ok(label + ' / getState fails: error says state unconfirmed and points at cleanup button', E.err().includes('无法确认') && E.err().includes('退出并清理旧凭证') && !E.err().includes('请先退出后重试'), 'error=' + E.err());
      ok(label + ' / getState fails: does not claim cleanup confirmed/succeeded', !/已清理|清理成功|清理完成|已确认/.test(E.err()), 'error=' + E.err());
      ok(label + ' / getState fails: still on login form (fail-closed)', E.$('jw-result').style.display !== 'block');
      if (run === 'login') ok(label + ' / getState fails: login button restored', E.btnRestored());
    }
    const base = { ok: true, jwLocal: true, jwSessionReady: false, jwUser: '' };
    const partials = [
      ['missing persistenceUnconfirmed (jwLogoutPending=false)', { ...base, jwLogoutPending: false }],
      ['missing persistenceUnconfirmed (jwLogoutPending=true)', { ...base, jwLogoutPending: true }],
      ['missing jwLogoutPending (persistenceUnconfirmed=false)', { ...base, persistenceUnconfirmed: false }],
      ['missing both fields', { ...base }],
      ['persistenceUnconfirmed is string "false"', { ...base, jwLogoutPending: false, persistenceUnconfirmed: 'false' }],
      ['persistenceUnconfirmed is null', { ...base, jwLogoutPending: false, persistenceUnconfirmed: null }],
      ['persistenceUnconfirmed is 0', { ...base, jwLogoutPending: false, persistenceUnconfirmed: 0 }],
      ['jwLogoutPending is string "false"', { ...base, jwLogoutPending: 'false', persistenceUnconfirmed: false }],
      ['jwLogoutPending is null', { ...base, jwLogoutPending: null, persistenceUnconfirmed: false }],
      ['both fields non-boolean', { ...base, jwLogoutPending: 'true', persistenceUnconfirmed: 1 }],
      ['getState returns null', null],
    ];
    for (const [bootLabel, boot] of [['startup getState failed', 'fail'], ['startup state clean', cleanState]]) {
      for (const [pLabel, pst] of partials) {
        const E = makeEnv({ boot, state: pst }); await E.tick();
        if (boot === 'fail') {
          const tag = label + ' / ' + bootLabel + ' / partial state: ' + pLabel;
          ok(tag + ': UNKNOWN startup shows recovery and blocks login', E.recoverVisible() && E.loginHeld(), 'display=' + E.$('jw-recover-wrap').style.display);
          await E[run]();
          ok(tag + ': login handler does not call native login', !E.calls.includes(run === 'login' ? 'jwLogin' : 'jwWebLogin'), 'calls=' + E.calls.join(','));
          continue;
        }
        await E[run]();
        const tag = label + ' / ' + bootLabel + ' / partial state: ' + pLabel;
        ok(tag + ': recovery entry visible', E.recoverVisible(), 'display=' + E.$('jw-recover-wrap').style.display + ' error=' + E.err());
        ok(tag + ': error says state unconfirmed and points at cleanup button', E.err().includes('无法确认') && E.err().includes('退出并清理旧凭证') && !E.err().includes('请先退出后重试'), 'error=' + E.err());
        ok(tag + ': not interpreted as cleanup success', !/已清理|清理成功|清理完成|已确认|请重新尝试登录/.test(E.err()), 'error=' + E.err());
        ok(tag + ': still on login form (fail-closed)', E.$('jw-result').style.display !== 'block');
        if (run === 'login') ok(tag + ': login button restored', E.btnRestored());
      }
    }
    {
      const E = makeEnv({ boot: cleanState, state: cleanState }); await E.tick();
      await E[run]();
      ok(label + ' / re-read clean boolean state: recovery entry hidden by existing rule', !E.recoverVisible(), 'display=' + E.$('jw-recover-wrap').style.display);
      ok(label + ' / re-read clean boolean state: still on login form', E.$('jw-result').style.display !== 'block');
    }
    {
      const localClean = { ok: true, jwLogoutPending: false, persistenceUnconfirmed: false, jwLocal: true, jwSessionReady: false, jwUser: '' };
      const E = makeEnv({ boot: localClean, state: localClean }, { jw_logout_pending: { at: 1 } }); await E.tick();
      await E[run]();
      const tag = label + ' / native clean + jwLocal + JS jw_logout_pending intent';
      ok(tag + ': JS logout intent still present', E.secure.has('jw_logout_pending'));
      ok(tag + ': recovery entry visible (existing rule)', E.recoverVisible(), 'display=' + E.$('jw-recover-wrap').style.display);
      ok(tag + ': login stays blocked until manual recovery', !E.calls.includes(run === 'login' ? 'jwLogin' : 'jwWebLogin'), 'calls=' + E.calls.join(','));
      ok(tag + ': still on login form (fail-closed)', E.$('jw-result').style.display !== 'block');
    }
    {
      const localClean = { ok: true, jwLogoutPending: false, persistenceUnconfirmed: false, jwLocal: true, jwSessionReady: false, jwUser: '' };
      const E = makeEnv({ boot: localClean, state: localClean }); await E.tick();
      await E[run]();
      const tag = label + ' / native clean + jwLocal, no JS intent';
      ok(tag + ': recovery entry hidden', !E.recoverVisible(), 'display=' + E.$('jw-recover-wrap').style.display);
      ok(tag + ': retry-login message kept', E.err() === '登录未成功：旧凭证清理未确认，请重新尝试登录', 'error=' + E.err());
    }
    for (const msg of ['密码错误', '网络连接失败', '需要验证码']) {
      const E = makeEnv({ boot: cleanState, state: cleanState }); E.opt[key] = 'fail:' + msg; await E.tick();
      await E[run]();
      ok(label + ' / ordinary failure (' + msg + '): recovery entry not shown', !E.recoverVisible(), 'display=' + E.$('jw-recover-wrap').style.display);
      ok(label + ' / ordinary failure (' + msg + '): original error text unchanged', E.err() === msg, 'error=' + E.err());
      if (run === 'login') ok(label + ' / ordinary failure (' + msg + '): login button restored', E.btnRestored());
    }
    {
      const E = makeEnv({ boot: cleanState, state: pendingState }); await E.tick();
      await E[run]();
      const shownAfterReject = E.recoverVisible();
      E.opt[key] = 'ok';
      await E.click('jw-recover-logout'); await E.tick();
      ok(label + ' / recovery: branch 1A cleanup called native jwLogout', E.calls.includes('jwLogout'));
      ok(label + ' / recovery: branch 1A did not call conditional logout', !E.calls.includes('jwConditionalLogout'));
      ok(label + ' / recovery: entry hidden and error cleared after successful cleanup', !E.recoverVisible() && E.err() === '', 'display=' + E.$('jw-recover-wrap').style.display + ' error=' + E.err());
      await E[run]();
      ok(label + ' / recovery: shown after rejection, then login succeeds after cleanup', shownAfterReject && E.$('jw-result').style.display === 'block', 'shownAfterReject=' + shownAfterReject + ' result=' + E.$('jw-result').style.display + ' error=' + E.err());
    }
  }
  {
    const E = makeEnv({ boot: cleanState, state: pendingState }); await E.tick();
    E.$('jw-user').value = '2026001'; E.$('jw-pass').value = 'pw';
    const p1 = E.click('jw-login-btn');
    const disabledDuring = E.$('jw-login-btn').disabled === true;
    const p2 = E.click('jw-login-btn');
    await E.tick(); await Promise.all([p1, p2]); await E.tick();
    ok('native login: button disabled while in flight', disabledDuring);
    console.log('INFO native login: jwLogin calls after two direct listener invocations = ' + E.calls.filter(c => c === 'jwLogin').length + ' (calls=' + E.calls.join(',') + ')');
  }

  // ----- r2 / r3 / r4 / r5 startup auto-recovery -----
  {
    const E = makeEnv({ boot: liveSession, holdBoot: true }, oldSessionSeed);
    await E.tick(5);
    await E.login(); await E.webLogin();
    ok('r3 click before startup getState returns: native login not called', !E.calls.includes('jwLogin'), 'calls=' + E.calls.join(','));
    ok('r3 click before startup getState returns: web login not called', !E.calls.includes('jwWebLogin'), 'calls=' + E.calls.join(','));
    ok('r3 click before startup getState returns: login button stays held', E.loginHeld());
    E.releaseBoot(); await E.tick();
  }

  {
    const E = makeEnv({ boot: pendingState, state: pendingState, logout: 'ok' }, oldSessionSeed); await E.tick();
    ok('r2/r4 native pending: auto cleanup attempted once', E.logoutCalls() === 1, 'logout=' + E.logoutCalls() + ' calls=' + E.calls.join(','));
    ok('r3 pending auto recovery success: confirmed cleanup deletes JS intent and releases hold', !E.secure.has('jw_logout_pending') && !E.loginHeld(), 'intent=' + E.secure.has('jw_logout_pending') + ' disabled=' + E.$('jw-login-btn').disabled);
    E.opt.login = 'ok';
    await E.login();
    ok('r3 pending auto recovery success: user can login afterwards', E.calls.includes('jwLogin') && E.$('jw-result').style.display === 'block', 'result=' + E.$('jw-result').style.display + ' calls=' + E.calls.join(','));
  }

  {
    const E = makeEnv({ boot: unconfirmedState, state: unconfirmedState, logout: 'ok' }); await E.tick();
    ok('r4 persistenceUnconfirmed true with both fields boolean: auto cleanup attempted', E.logoutCalls() === 1, 'logout=' + E.logoutCalls());
  }

  {
    const E = makeEnv({ boot: pendingState, state: pendingState, logout: 'fail' }, oldSessionSeed); await E.tick();
    ok('r3 auto recovery failure: login remains held', E.loginHeld());
    ok('r3 auto recovery failure: recovery entry remains visible', E.recoverVisible());
    ok('r5 auto recovery failure: old JW result stays hidden', E.resultHidden());
    const before = E.refreshCalls();
    await E.manualRefresh();
    ok('r5 auto recovery failure: manual refresh blocked', E.refreshCalls() === before, 'refresh=' + E.refreshCalls());
  }

  const unknownBoots = [
    ['startup getState failed', 'fail'],
    ['jwLogoutPending true, persistenceUnconfirmed missing', { ok: true, jwLogoutPending: true, jwLocal: true, jwSessionReady: true, jwUser: '2026001' }],
    ['jwLogoutPending missing, persistenceUnconfirmed true', { ok: true, persistenceUnconfirmed: true, jwLocal: true, jwSessionReady: true, jwUser: '2026001' }],
    ['jwLogoutPending true, persistenceUnconfirmed "false"', { ok: true, jwLogoutPending: true, persistenceUnconfirmed: 'false', jwLocal: true, jwSessionReady: true, jwUser: '2026001' }],
    ['persistenceUnconfirmed missing, no JS intent, live session', { ok: true, jwLogoutPending: false, jwLocal: true, jwSessionReady: true, jwUser: '2026001' }],
  ];
  for (const [label, boot] of unknownBoots) {
    const E = makeEnv({ boot, state: boot === 'fail' ? 'fail' : boot }, oldSessionSeed); await E.tick();
    ok('r4/r5 UNKNOWN ' + label + ': no automatic cleanup', E.logoutCalls() === 0, 'logout=' + E.logoutCalls());
    ok('r4/r5 UNKNOWN ' + label + ': login held', E.loginHeld());
    ok('r4/r5 UNKNOWN ' + label + ': recovery entry explicitly shown', E.recoverVisible(), 'display=' + E.$('jw-recover-wrap').style.display);
    ok('r5 UNKNOWN ' + label + ': old JW result not restored', E.resultHidden(), 'result=' + E.$('jw-result').style.display);
    ok('r5 UNKNOWN ' + label + ': home JW cache not displayed', !E.homeShowsOld(), 'home=' + (E.$('home-next-course').textContent || E.$('home-next-course').innerHTML));
    const existingPendingDeletes = boot !== 'fail' && boot && boot.jwLogoutPending === true;
    if (!existingPendingDeletes) ok('r5 UNKNOWN ' + label + ': cache not deleted merely by the gate', E.cacheKept());
    else console.log('INFO r5 UNKNOWN ' + label + ': existing jwPending path may clear JW caches; gate itself does not add deletion');
    ok('r5 UNKNOWN ' + label + ': startup auto refresh not started', E.refreshCalls() === 0, 'refresh=' + E.refreshCalls());
    await E.login(); await E.webLogin();
    ok('r4 UNKNOWN ' + label + ': login handlers do not call native', !E.calls.includes('jwLogin') && !E.calls.includes('jwWebLogin'), 'calls=' + E.calls.join(','));
    ok('r4 UNKNOWN ' + label + ': native login finally does not re-enable button', E.loginHeld());
    const before = E.refreshCalls();
    await E.foreground(); await E.network(); await E.manualRefresh(); await E.partitionRefresh(); await E.syncPages();
    ok('r5 UNKNOWN ' + label + ': foreground/network/manual/partition/sync do not refresh JW', E.refreshCalls() === before, 'refresh=' + E.refreshCalls() + ' before=' + before);
    ok('r5 UNKNOWN ' + label + ': syncLoginStates does not restore old result', E.resultHidden());
    ok('r5 UNKNOWN ' + label + ': home cache still hidden after later paths', !E.homeShowsOld());
    if (!existingPendingDeletes) ok('r5 UNKNOWN ' + label + ': cache still retained after later paths', E.cacheKept());
  }

  for (const [label, local] of [['jwLocal true', true], ['jwLocal false', false], ['jwLocal missing', undefined], ['jwLocal non-boolean', 'yes']]) {
    const boot = { ok: true, jwLogoutPending: false, persistenceUnconfirmed: false, jwSessionReady: true, jwUser: '2026001' };
    if (local !== undefined) boot.jwLocal = local;
    const E = makeEnv({ boot, state: boot }, Object.assign({ jw_logout_pending: { at: 1 } }, oldSessionSeed)); await E.tick();
    ok('r3/r4 JS intent only / ' + label + ': no automatic cleanup', E.logoutCalls() === 0, 'logout=' + E.logoutCalls());
    ok('r3/r4 JS intent only / ' + label + ': login held', E.loginHeld());
    ok('r3/r4 JS intent only / ' + label + ': recovery entry shown', E.recoverVisible(), 'display=' + E.$('jw-recover-wrap').style.display);
    ok('r5 JS intent only / ' + label + ': old JW result blocked', E.resultHidden());
    await E.login();
    ok('r3 JS intent only / ' + label + ': native login not called', !E.calls.includes('jwLogin'));
  }

  {
    const E = makeEnv({ boot: unconfirmedState, state: unconfirmedState, logout: 'fail' }, oldSessionSeed); await E.tick();
    ok('r5 persistenceUnconfirmed true before confirm: old result hidden', E.resultHidden());
    ok('r5 persistenceUnconfirmed true before confirm: startup refresh blocked', E.refreshCalls() === 0, 'refresh=' + E.refreshCalls());
  }

  {
    const localClean = { ok: true, jwLogoutPending: false, persistenceUnconfirmed: false, jwLocal: true, jwLoggedIn: true, jwSessionReady: false, jwUser: '2026001', jwAuthIdentity: '2026001', jwAuthEpoch: 'epoch-a' };
    const E = makeEnv({ boot: localClean, state: localClean, logout: 'ok', conditional: 'cleared' }, { jw_logout_pending: { at: 1 } }); await E.tick();
    ok('r3 manual recovery setup: JS intent keeps hold', E.loginHeld() && E.recoverVisible());
    await E.click('jw-recover-logout'); await E.tick();
    ok('r3 branch 4 click does not call jwLogout or conditional logout before choice', E.logoutCalls() === 0 && E.conditionalCalls() === 0, 'calls=' + E.calls.join(','));
    ok('r3 branch 4 keeps hold until explicit choice', E.loginHeld());
    await E.click('jw-recover-logout-current'); await E.tick();
    ok('r3 branch 4 option 2 calls jwConditionalLogout with snapshot identity and epoch', E.condCalls.length === 1 && E.condCalls[0].identity === '2026001' && E.condCalls[0].epoch === 'epoch-a', JSON.stringify(E.condCalls));
    ok('r3 branch 4 option 2 does not call unconditional jwLogout', E.logoutCalls() === 0, 'logout=' + E.logoutCalls());
    ok('r3 manual recovery success: JS intent deleted after confirmed cleanup', !E.secure.has('jw_logout_pending'));
    ok('r3 manual recovery success: hold released after confirmed cleanup', !E.loginHeld(), 'disabled=' + E.$('jw-login-btn').disabled);
    await E.syncPages();
    ok('r3 leftover JS intent after confirmed recovery does not re-apply hold', !E.loginHeld());
    ok('r5 recovery confirm does not treat unlock as login success', E.resultHidden());
    E.opt.login = 'ok';
    await E.login();
    ok('r3 manual recovery success: login allowed after confirm', E.$('jw-result').style.display === 'block', 'result=' + E.$('jw-result').style.display);
  }

  {
    const E = makeEnv({ boot: pendingState, state: pendingState, logout: 'fail' }, { jw_logout_pending: { at: 1 } }); await E.tick();
    await E.click('jw-recover-logout'); await E.tick();
    ok('r3 manual recovery logout failure: hold kept', E.loginHeld());
    ok('r3 manual recovery logout failure: recovery entry kept', E.recoverVisible());
    ok('r3 manual recovery logout failure: did not fall back to conditional logout', E.conditionalCalls() === 0);
  }
  {
    const localClean = { ok: true, jwLogoutPending: false, persistenceUnconfirmed: false, jwLocal: false, jwLoggedIn: false, jwSessionReady: false, jwUser: '' };
    const E = makeEnv({ boot: localClean, state: 'fail', logout: 'ok' }, { jw_logout_pending: { at: 1 } }); await E.tick();
    await E.click('jw-recover-logout'); await E.tick();
    ok('r3 manual recovery re-read failure: hold kept', E.loginHeld());
    ok('r3 manual recovery re-read failure: recovery entry kept', E.recoverVisible());
    ok('r3 branch 1B re-read failure: no cleanup call', E.logoutCalls() === 0 && E.conditionalCalls() === 0, 'calls=' + E.calls.join(','));
  }
  {
    const localClean = { ok: true, jwLogoutPending: false, persistenceUnconfirmed: false, jwLocal: false, jwLoggedIn: false, jwSessionReady: false, jwUser: '' };
    const bad = { ok: true, jwLogoutPending: false, jwLocal: false };
    const E = makeEnv({ boot: localClean, state: bad, logout: 'ok' }, { jw_logout_pending: { at: 1 } }); await E.tick();
    await E.click('jw-recover-logout'); await E.tick();
    ok('r3 manual recovery invalid fields: hold kept', E.loginHeld());
    ok('r3 manual recovery invalid fields: recovery entry kept', E.recoverVisible());
    ok('r3 branch 1B invalid fields: no cleanup call', E.logoutCalls() === 0 && E.conditionalCalls() === 0, 'calls=' + E.calls.join(','));
  }

  {
    const E = makeEnv({ boot: pendingState, state: pendingState, logout: 'ok' }); await E.tick();
    ok('r2 cookie best-effort: auto recovery success does not require a cookie API', E.logoutCalls() === 1 && !E.loginHeld());
  }

  {
    // Coverage record only: both JS intent and native pending missing after a force-stop is not claimed as covered.
    const E = makeEnv({ boot: cleanState, state: cleanState }); await E.tick();
    ok('r3 coverage record: no readable logout signal is not treated as auto-recovery coverage', E.logoutCalls() === 0 && !E.loginHeld() && !E.recoverVisible());
    console.log('INFO r3 coverage: force-stop after logout requested but before JS intent or native pending was durable is not claimed as covered');
  }

  {
    const E = makeEnv({ boot: liveSession, state: liveSession }, oldSessionSeed); await E.tick();
    ok('clean startup with live session: login hold released', !E.loginHeld());
    ok('clean startup with live session: recovery hidden', !E.recoverVisible());
    ok('clean startup with live session: old result may restore', E.$('jw-result').style.display === 'block', 'result=' + E.$('jw-result').style.display);
  }

  // ----- native conditional cleanup: JS result handling and argument passing only.
  // These Node checks do not prove native lock ordering, persistLock serialisation, or commit atomicity.
  {
    const E = makeEnv({ boot: branch4State, state: branch4State, conditional: 'cleared' }, { jw_logout_pending: { at: 1, user: '2026001' } });
    await E.tick();
    await E.click('jw-recover-logout'); await E.tick();
    const shown = String(E.$('jw-recover-account').textContent || '');
    ok('N26 branch 4 shows current account before choice', shown.includes('2026001'), 'account=' + shown);
    E.opt.state = Object.assign({}, branch4State, { jwAuthEpoch: 'epoch-later' });
    await E.click('jw-recover-logout-current'); await E.tick();
    ok('N12/N25 option 2 passes identity and epoch from the confirmation getState, not a later read',
      E.condCalls.length === 1 && E.condCalls[0].identity === '2026001' && E.condCalls[0].epoch === 'epoch-a',
      JSON.stringify(E.condCalls));
    ok('N16 option 2 success does not call unconditional jwLogout', E.logoutCalls() === 0);
  }
  {
    const web = { ok: true, jwLogoutPending: false, persistenceUnconfirmed: false, jwLocal: true, jwLoggedIn: true, jwSessionReady: true, jwUser: '2026001', jwAuthIdentity: 'web-unverified', jwAuthEpoch: 'epoch-web' };
    const E = makeEnv({ boot: web, state: web, conditional: 'cleared' }, { jw_logout_pending: { at: 1 } });
    await E.tick();
    await E.click('jw-recover-logout'); await E.tick();
    const shown = String(E.$('jw-recover-account').textContent || '');
    ok('N26 web-unverified UI distinguishes displayed identity from disk identity',
      shown.includes('2026001') && shown.includes('web-unverified'), 'account=' + shown);
    await E.click('jw-recover-logout-current'); await E.tick();
    ok('N26 expectedIdentity is disk jwAuthIdentity, not displayed jwUser',
      E.condCalls.length === 1 && E.condCalls[0].identity === 'web-unverified' && E.condCalls[0].epoch === 'epoch-web',
      JSON.stringify(E.condCalls));
  }
  for (const code of ['state_changed', 'state_unknown', 'busy', 'native_pending', 'no_credentials', 'cleanup_failed', 'submit_failed', 'superseded', 'failed']) {
    const E = makeEnv({ boot: branch4State, state: branch4State, conditional: code }, { jw_logout_pending: { at: 1, user: '2026001' } });
    await E.tick();
    await E.click('jw-recover-logout'); await E.tick();
    if (code === 'no_credentials') E.opt.state = cleanState;
    if (code === 'state_changed') E.opt.state = Object.assign({}, branch4State, { jwUser: '2026002', jwAuthIdentity: '2026002', jwAuthEpoch: 'epoch-b' });
    await E.click('jw-recover-logout-current'); await E.tick();
    if (code === 'native_pending') ok('N15 native_pending reclassifies to branch 1A authoritative jwLogout', E.logoutCalls() === 1 && E.conditionalCalls() === 1, 'calls=' + E.calls.join(','));
    else ok('N16 ' + code + ': rejection does not fall back to unconditional jwLogout', E.logoutCalls() === 0, 'calls=' + E.calls.join(','));
    ok('N16 ' + code + ': hold kept or reclassified without claiming cleanup', E.loginHeld() || code === 'no_credentials' || code === 'native_pending', 'held=' + E.loginHeld());
    if (code === 'state_unknown') ok('N14/N20 state_unknown enters branch 1B and does not clean', E.logoutCalls() === 0 && E.conditionalCalls() === 1 && E.loginHeld() && /不会执行退出或清理/.test(E.err()), 'error=' + E.err());
    if (code === 'busy') ok('N11 busy keeps hold and does not retry cleanup', E.loginHeld() && E.conditionalCalls() === 1 && /重新读取状态/.test(E.err()), 'error=' + E.err());
  }
  {
    const E = makeEnv({ boot: branch4State, state: branch4State, conditional: 'cleared', confirm: false }, { jw_logout_pending: { at: 1, user: '2026001' } });
    await E.tick();
    await E.click('jw-recover-logout'); await E.tick();
    await E.click('jw-recover-logout-current'); await E.tick();
    ok('branch 4 option 2 without explicit confirm does not call conditional logout', E.conditionalCalls() === 0 && E.loginHeld());
    ok('branch 4 cancel: jwConditionalLogout is not called', E.conditionalCalls() === 0, 'calls=' + E.calls.join(','));
    ok('branch 4 cancel: JS logout intent jw_logout_pending is not deleted', E.secure.has('jw_logout_pending'));
    ok('branch 4 cancel: login hold remains', E.loginHeld(), 'disabled=' + E.$('jw-login-btn').disabled);
    ok('branch 4 cancel: unconditional jwLogout is not called', E.logoutCalls() === 0, 'logout=' + E.logoutCalls());
  }
  {
    const E = makeEnv({ boot: branch4State, state: branch4State, conditional: 'state_changed' }, { jw_logout_pending: { at: 1, user: '2026001' } });
    await E.tick();
    await E.click('jw-recover-logout'); await E.tick();
    // Keep jwUser unchanged so the confirmation recheck still calls native jwConditionalLogout.
    // Native then returns state_changed; JS must not fall back to unconditional jwLogout.
    await E.click('jw-recover-logout-current'); await E.tick();
    ok('branch 4 state_changed: does not fall back to unconditional jwLogout', E.logoutCalls() === 0, 'calls=' + E.calls.join(','));
    ok('branch 4 state_changed: JS logout intent is not deleted', E.secure.has('jw_logout_pending'));
    ok('branch 4 state_changed: login hold remains', E.loginHeld(), 'disabled=' + E.$('jw-login-btn').disabled);
    ok('branch 4 state_changed: conditional logout was attempted once', E.conditionalCalls() === 1, 'cond=' + E.conditionalCalls());
  }
  {
    const E = makeEnv({ boot: branch4State, state: branch4State, conditional: 'busy' }, { jw_logout_pending: { at: 1, user: '2026001' } });
    await E.tick();
    await E.click('jw-recover-logout'); await E.tick();
    await E.click('jw-recover-logout-current'); await E.tick();
    ok('branch 4 busy: does not fall back to unconditional jwLogout', E.logoutCalls() === 0, 'calls=' + E.calls.join(','));
    ok('branch 4 busy: JS logout intent is not deleted', E.secure.has('jw_logout_pending'));
    ok('branch 4 busy: login hold remains', E.loginHeld(), 'disabled=' + E.$('jw-login-btn').disabled);
    ok('branch 4 busy: does not retry conditional cleanup', E.conditionalCalls() === 1, 'cond=' + E.conditionalCalls());
  }
  {
    const E = makeEnv({ boot: branch4State, state: branch4State, conditional: 'state_unknown' }, { jw_logout_pending: { at: 1, user: '2026001' } });
    await E.tick();
    await E.click('jw-recover-logout'); await E.tick();
    await E.click('jw-recover-logout-current'); await E.tick();
    ok('branch 4 state_unknown: does not fall back to unconditional jwLogout', E.logoutCalls() === 0, 'calls=' + E.calls.join(','));
    ok('branch 4 state_unknown: JS logout intent is not deleted', E.secure.has('jw_logout_pending'));
    ok('branch 4 state_unknown: login hold remains', E.loginHeld(), 'disabled=' + E.$('jw-login-btn').disabled);
    ok('branch 4 state_unknown: enters branch 1B without a second cleanup call', E.conditionalCalls() === 1 && /不会执行退出或清理/.test(E.err()), 'error=' + E.err() + ' calls=' + E.calls.join(','));
  }
  {
    // Design 5.3 routes native_pending to rev5 branch 1A, the authoritative jwLogout path.
    // Keep the existing N15 assertion. After a successful 1A cleanup, deleting the JS intent
    // and releasing the hold are 1A success rules, not a mistaken fallback from the
    // conditional rejection itself.
    const E = makeEnv({ boot: branch4State, state: branch4State, conditional: 'native_pending', logout: 'ok' }, { jw_logout_pending: { at: 1, user: '2026001' } });
    await E.tick();
    await E.click('jw-recover-logout'); await E.tick();
    await E.click('jw-recover-logout-current'); await E.tick();
    ok('branch 4 native_pending: designed 1A path calls authoritative jwLogout once', E.logoutCalls() === 1 && E.conditionalCalls() === 1, 'calls=' + E.calls.join(','));
    ok('branch 4 native_pending: 1A success deletes JS intent only after confirmed authoritative cleanup', !E.secure.has('jw_logout_pending'));
    ok('branch 4 native_pending: 1A success releases hold after confirmed cleanup', !E.loginHeld(), 'disabled=' + E.$('jw-login-btn').disabled);
  }
  {
    const E = makeEnv({ boot: branch4State, state: branch4State, conditional: 'native_pending', logout: 'fail' }, { jw_logout_pending: { at: 1, user: '2026001' } });
    await E.tick();
    await E.click('jw-recover-logout'); await E.tick();
    await E.click('jw-recover-logout-current'); await E.tick();
    ok('branch 4 native_pending then 1A jwLogout failure: JS logout intent is not deleted', E.secure.has('jw_logout_pending'));
    ok('branch 4 native_pending then 1A jwLogout failure: login hold remains', E.loginHeld(), 'disabled=' + E.$('jw-login-btn').disabled);
    ok('branch 4 native_pending then 1A jwLogout failure: conditional cleanup is not retried', E.conditionalCalls() === 1 && E.logoutCalls() === 1, 'calls=' + E.calls.join(','));
  }
  {
    const later = Object.assign({}, branch4State, { jwAuthIdentity: '2026002', jwAuthEpoch: 'epoch-later' });
    const E = makeEnv({ boot: branch4State, state: branch4State, conditional: 'match-current' }, { jw_logout_pending: { at: 1, user: '2026001' } });
    await E.tick();
    await E.click('jw-recover-logout'); await E.tick();
    E.opt.state = later;
    await E.click('jw-recover-logout-current'); await E.tick();
    ok('branch 4 confirmation snapshot: later getState does not replace expectedIdentity',
      E.condCalls.length === 1 && E.condCalls[0].identity === '2026001', JSON.stringify(E.condCalls));
    ok('branch 4 confirmation snapshot: later getState does not replace expectedEpoch',
      E.condCalls.length === 1 && E.condCalls[0].epoch === 'epoch-a', JSON.stringify(E.condCalls));
    ok('branch 4 confirmation snapshot: native jwConditionalLogout sees the later state but original expected values',
      E.condCalls.length === 1 && E.condCalls[0].stateAtCall && E.condCalls[0].stateAtCall.jwAuthIdentity === '2026002'
        && E.condCalls[0].stateAtCall.jwAuthEpoch === 'epoch-later'
        && E.condCalls[0].identity === '2026001' && E.condCalls[0].epoch === 'epoch-a',
      JSON.stringify(E.condCalls));
    ok('branch 4 confirmation snapshot: native decision uses original expectedIdentity/expectedEpoch, so later mismatch is state_changed',
      E.logoutCalls() === 0 && E.secure.has('jw_logout_pending') && E.loginHeld(),
      'calls=' + E.calls.join(',') + ' intent=' + E.secure.has('jw_logout_pending') + ' held=' + E.loginHeld());
  }
  {
    const missingEpoch = Object.assign({}, branch4State, { jwAuthEpoch: null });
    const E = makeEnv({ boot: missingEpoch, state: missingEpoch }, { jw_logout_pending: { at: 1, user: '2026001' } });
    await E.tick();
    await E.click('jw-recover-logout'); await E.tick();
    await E.click('jw-recover-logout-current'); await E.tick();
    ok('N20a untrusted/null epoch does not call conditional logout or jwLogout', E.conditionalCalls() === 0 && E.logoutCalls() === 0 && E.loginHeld(), 'calls=' + E.calls.join(','));
  }
  {
    const E = makeEnv({ boot: liveSession, state: liveSession }); await E.tick();
    ok('N22 clean startup still releases hold', !E.loginHeld() && !E.recoverVisible());
  }
  {
    const E = makeEnv({ boot: pendingState, state: pendingState, logout: 'ok' }); await E.tick();
    ok('N22 startup auto recovery still uses authoritative jwLogout', E.logoutCalls() === 1 && E.conditionalCalls() === 0);
  }

  done = true;
  console.log('jw-login-recover-ui: ' + pass + ' pass, ' + fail + ' fail');
  process.exitCode = fail ? 1 : 0;
})().catch(e => { console.error(e); done = true; process.exitCode = 2; });
