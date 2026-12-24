#!/usr/bin/env node
// JW login recovery entry: when native rejects login with 「旧凭证清理未确认」, the login form must
// immediately re-read native getState and show 「退出并清理旧凭证」, and the error must point at that button.
// Runs the production <script> of index.html in a Node vm with a fake Native bridge and clicks the real
// production button handlers (jw-login-btn / jw-web-login-btn / jw-recover-logout). Needs linkedom only for parity
// with tests/b1-jw-web-login.js (no DOM parsing is required here).
// Usage: node tests/jw-login-recover-ui.js [path/to/index.html]
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const htmlPath = process.argv[2] || path.join(__dirname, '../app/src/main/assets/index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

const REJECT = '旧凭证清理未确认，请先退出后重试';
const pendingState = { ok: true, jwLogoutPending: true, persistenceUnconfirmed: false, jwLocal: true, jwSessionReady: false, jwUser: '' };
const unconfirmedState = { ok: true, jwLogoutPending: false, persistenceUnconfirmed: true, jwLocal: true, jwSessionReady: false, jwUser: '' };
const cleanState = { ok: true, jwLogoutPending: false, persistenceUnconfirmed: false, jwLocal: false, jwSessionReady: false, jwUser: '' };

// native.boot: 'fail' (startup getState fails) | state object
// native.state: what getState returns after boot: state object | 'fail'
// native.login / native.web: 'reject-cleanup' | 'fail:<msg>' | 'ok'
// native.logout: 'ok' | 'fail'
function makeEnv(native, seed = {}) {
  const secure = new Map(Object.entries(seed).map(([k, v]) => [k, JSON.stringify(v)]));
  const els = {}, listeners = {}, calls = [];
  const mk = id => ({ id, style: {}, dataset: {}, value: '', checked: false, textContent: '', innerHTML: '', disabled: false,
    classList: { _s: new Set(), add(c){ this._s.add(c); }, remove(c){ this._s.delete(c); }, toggle(){}, contains(c){ return this._s.has(c); } },
    addEventListener(ev, fn) { (listeners[id + ':' + ev] ||= []).push(fn); },
    querySelectorAll(){ return []; }, querySelector(){ return null; }, appendChild(){}, remove(){}, scrollIntoView(){} });
  const $ = id => els[id] ||= mk(id);
  const opt = Object.assign({ boot: 'fail', state: pendingState, login: 'reject-cleanup', web: 'reject-cleanup', logout: 'ok', booted: false }, native);
  let ctx;
  const reply = (id, o) => setImmediate(() => ctx.window.__nativeCb(id, o));
  const impl = {
    secureGet: k => secure.get(k) || '', secureSet: (k, v) => secure.set(k, v), secureRemove: k => secure.delete(k), secureDel: k => secure.delete(k),
    setWidgetData() {},
    getState: id => {
      calls.push('getState');
      if (!opt.booted) { opt.booted = true; return reply(id, opt.boot === 'fail' ? { ok: false, error: 'state unavailable' } : opt.boot); }
      return reply(id, opt.state === 'fail' ? { ok: false, error: 'state unavailable' } : opt.state);
    },
    jwLogin: id => { calls.push('jwLogin'); return reply(id, opt.login === 'ok' ? { ok: true } : { ok: false, error: opt.login === 'reject-cleanup' ? REJECT : opt.login.slice(5) }); },
    jwWebLogin: id => { calls.push('jwWebLogin'); return reply(id, opt.web === 'ok' ? { ok: true, unverified: true } : { ok: false, error: opt.web === 'reject-cleanup' ? REJECT : opt.web.slice(5) }); },
    jwLogout: id => { calls.push('jwLogout'); return reply(id, opt.logout === 'ok' ? { ok: true } : { ok: false, error: '凭证清理未完成' }); },
    jwFetch: id => { calls.push('jwFetch'); return reply(id, { ok: false, error: 'unused' }); },
    jwRenderFetch: id => { calls.push('jwRenderFetch'); return reply(id, { ok: false, error: 'unused' }); },
  };
  const Native = new Proxy(impl, { get: (t, k) => t[k] || ((id) => { if (typeof id === 'string' && /^cb\d+$/.test(id)) reply(id, { ok: false, error: 'unused' }); }) });
  const ls = new Map();
  ctx = { Native, console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, setImmediate, URLSearchParams,
    navigator: { onLine: true }, confirm: () => true,
    localStorage: { get length() { return ls.size; }, key: i => [...ls.keys()][i], getItem: k => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k) },
    document: { hidden: false, getElementById: $, querySelectorAll: () => [], querySelector: () => null, addEventListener() {}, createElement: mk, body: mk('body') },
    addEventListener() {} };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(script, ctx);
  const tick = async (n = 40) => { for (let i = 0; i < n; i++) await new Promise(setImmediate); };
  const click = id => Promise.all((listeners[id + ':click'] || []).map(f => f({ target: $(id) })));
  const login = async () => { $('jw-user').value = '2026001'; $('jw-pass').value = 'pw'; calls.length = 0; const p = click('jw-login-btn'); await tick(); await p; await tick(); };
  const webLogin = async () => { $('jw-user').value = '2026001'; calls.length = 0; const p = click('jw-web-login-btn'); await tick(); await p; await tick(); };
  const recoverVisible = () => $('jw-recover-wrap').style.display === 'flex';
  const err = () => String($('jw-error').textContent || '');
  const btnRestored = () => { const b = $('jw-login-btn'); return b.disabled === false && !b.classList.contains('loading') && b.textContent === '登录并同步课表'; };
  return { $, opt, calls, tick, click, login, webLogin, recoverVisible, err, btnRestored, secure };
}

let pass = 0, fail = 0, done = false;
const ok = (name, cond, detail = '') => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || !detail ? '' : '  -- ' + detail)); };
process.on('exit', () => { if (!done) { console.log('FAIL test run did not finish'); process.exitCode = 2; } });
const pointsAtButton = t => t.includes('退出并清理旧凭证') && !t.includes('请先退出后重试');

(async () => {
  console.log('index.html: ' + htmlPath);
  for (const [label, key, run] of [['native login', 'login', 'login'], ['web login', 'web', 'webLogin']]) {
    for (const [stLabel, st] of [['native pending', pendingState], ['persistenceUnconfirmed', unconfirmedState]]) {
      const E = makeEnv({ state: st }); await E.tick();
      ok(label + ' / ' + stLabel + ': setup, recovery entry hidden before login (startup getState failed)', !E.recoverVisible(), 'display=' + E.$('jw-recover-wrap').style.display);
      await E[run]();
      ok(label + ' / ' + stLabel + ': rejected login re-reads native getState', E.calls.includes('getState'), 'calls=' + E.calls.join(','));
      ok(label + ' / ' + stLabel + ': recovery entry visible right after rejection', E.recoverVisible(), 'display=' + E.$('jw-recover-wrap').style.display);
      ok(label + ' / ' + stLabel + ': error points at 「退出并清理旧凭证」', pointsAtButton(E.err()), 'error=' + E.err());
      ok(label + ' / ' + stLabel + ': still on login form (gate not bypassed)', E.$('jw-result').style.display !== 'block' && E.$('jw-login').style.display !== 'none');
      if (run === 'login') ok(label + ' / ' + stLabel + ': login button restored', E.btnRestored(), 'disabled=' + E.$('jw-login-btn').disabled + ' text=' + E.$('jw-login-btn').textContent);
    }
    // getState fails after the rejection
    {
      const E = makeEnv({ state: 'fail' }); await E.tick();
      await E[run]();
      ok(label + ' / getState fails: recovery entry visible', E.recoverVisible(), 'display=' + E.$('jw-recover-wrap').style.display);
      ok(label + ' / getState fails: error says state unconfirmed and points at cleanup button', E.err().includes('无法确认') && E.err().includes('退出并清理旧凭证') && !E.err().includes('请先退出后重试'), 'error=' + E.err());
      ok(label + ' / getState fails: does not claim cleanup confirmed/succeeded', !/已清理|清理成功|清理完成|已确认/.test(E.err()), 'error=' + E.err());
      ok(label + ' / getState fails: still on login form (fail-closed)', E.$('jw-result').style.display !== 'block');
      if (run === 'login') ok(label + ' / getState fails: login button restored', E.btnRestored());
    }
    // GPT review r2: partial / wrongly typed getState after the rejection must be treated as unknown:
    // recovery entry visible, state-unconfirmed message, never interpreted as cleanup success.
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
        await E[run]();
        const tag = label + ' / ' + bootLabel + ' / partial state: ' + pLabel;
        ok(tag + ': recovery entry visible', E.recoverVisible(), 'display=' + E.$('jw-recover-wrap').style.display + ' error=' + E.err());
        ok(tag + ': error says state unconfirmed and points at cleanup button', E.err().includes('无法确认') && E.err().includes('退出并清理旧凭证') && !E.err().includes('请先退出后重试'), 'error=' + E.err());
        ok(tag + ': not interpreted as cleanup success', !/已清理|清理成功|清理完成|已确认|请重新尝试登录/.test(E.err()), 'error=' + E.err());
        ok(tag + ': still on login form (fail-closed)', E.$('jw-result').style.display !== 'block');
        if (run === 'login') ok(tag + ': login button restored', E.btnRestored());
      }
    }
    // Control: complete boolean clean state re-read keeps existing behavior (button hidden by existing rule).
    {
      const E = makeEnv({ state: cleanState }); await E.tick();
      await E[run]();
      ok(label + ' / re-read clean boolean state: recovery entry hidden by existing rule', !E.recoverVisible(), 'display=' + E.$('jw-recover-wrap').style.display);
      ok(label + ' / re-read clean boolean state: still on login form', E.$('jw-result').style.display !== 'block');
    }
    // GPT review r3: native clean (both false) but jwLocal=true while JS still holds jw_logout_pending:
    // jwRecoverLogoutNeeded() shows the recovery entry, so the message must point at it, not suggest retrying login.
    {
      const localClean = { ok: true, jwLogoutPending: false, persistenceUnconfirmed: false, jwLocal: true, jwSessionReady: false, jwUser: '' };
      const E = makeEnv({ boot: localClean, state: localClean }, { jw_logout_pending: { at: 1 } }); await E.tick();
      await E[run]();
      const tag = label + ' / native clean + jwLocal + JS jw_logout_pending intent';
      ok(tag + ': JS logout intent still present', E.secure.has('jw_logout_pending'));
      ok(tag + ': recovery entry visible (existing rule)', E.recoverVisible(), 'display=' + E.$('jw-recover-wrap').style.display);
      ok(tag + ': error points at 「退出并清理旧凭证」 and does not suggest retrying login', pointsAtButton(E.err()) && !E.err().includes('请重新尝试登录'), 'error=' + E.err());
      ok(tag + ': still on login form (fail-closed)', E.$('jw-result').style.display !== 'block');
      if (run === 'login') ok(tag + ': login button restored', E.btnRestored());
    }
    // Control: native clean, jwLocal=true, no JS intent -> recovery not needed, retry-login message kept.
    {
      const localClean = { ok: true, jwLogoutPending: false, persistenceUnconfirmed: false, jwLocal: true, jwSessionReady: false, jwUser: '' };
      const E = makeEnv({ boot: localClean, state: localClean }); await E.tick();
      await E[run]();
      const tag = label + ' / native clean + jwLocal, no JS intent';
      ok(tag + ': recovery entry hidden', !E.recoverVisible(), 'display=' + E.$('jw-recover-wrap').style.display);
      ok(tag + ': retry-login message kept', E.err() === '登录未成功：旧凭证清理未确认，请重新尝试登录', 'error=' + E.err());
    }
    // ordinary failures with clean native state
    for (const msg of ['密码错误', '网络连接失败', '需要验证码']) {
      const E = makeEnv({ boot: cleanState, state: cleanState }); E.opt[key] = 'fail:' + msg; await E.tick();
      await E[run]();
      ok(label + ' / ordinary failure (' + msg + '): recovery entry not shown', !E.recoverVisible(), 'display=' + E.$('jw-recover-wrap').style.display);
      ok(label + ' / ordinary failure (' + msg + '): original error text unchanged', E.err() === msg, 'error=' + E.err());
      if (run === 'login') ok(label + ' / ordinary failure (' + msg + '): login button restored', E.btnRestored());
    }
    // recovery: rejection -> button visible -> click cleanup -> hidden -> login succeeds
    {
      const E = makeEnv({ state: pendingState }); await E.tick();
      await E[run]();
      const shownAfterReject = E.recoverVisible();
      E.opt.state = cleanState; E.opt[key] = 'ok';
      await E.click('jw-recover-logout'); await E.tick();
      ok(label + ' / recovery: cleanup called native jwLogout', E.calls.includes('jwLogout'));
      ok(label + ' / recovery: entry hidden and error cleared after successful cleanup', !E.recoverVisible() && E.err() === '', 'display=' + E.$('jw-recover-wrap').style.display + ' error=' + E.err());
      await E[run]();
      ok(label + ' / recovery: shown after rejection, then login succeeds after cleanup', shownAfterReject && E.$('jw-result').style.display === 'block', 'shownAfterReject=' + shownAfterReject + ' result=' + E.$('jw-result').style.display + ' error=' + E.err());
    }
  }
  // duplicate click on native login while the rejection + state re-read is in flight
  {
    const E = makeEnv({ state: pendingState }); await E.tick();
    E.$('jw-user').value = '2026001'; E.$('jw-pass').value = 'pw';
    const p1 = E.click('jw-login-btn');
    const disabledDuring = E.$('jw-login-btn').disabled === true;
    const p2 = E.click('jw-login-btn');
    await E.tick(); await Promise.all([p1, p2]); await E.tick();
    ok('native login: button disabled while in flight', disabledDuring);
    // Note: the production handler has no JS-side re-entry guard; in the real WebView a disabled <button> does not
    // dispatch clicks. The vm harness invokes listeners directly, so the jwLogin count is only reported, not asserted.
    console.log('INFO native login: jwLogin calls after two direct listener invocations = ' + E.calls.filter(c => c === 'jwLogin').length + ' (calls=' + E.calls.join(',') + ')');
  }
  done = true;
  console.log('jw-login-recover-ui: ' + pass + ' pass, ' + fail + ' fail');
  process.exitCode = fail ? 1 : 0;
})().catch(e => { console.error(e); done = true; process.exitCode = 2; });
