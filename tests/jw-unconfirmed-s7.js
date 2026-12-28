#!/usr/bin/env node
// Risk7 S7: U=true persistence-unconfirmed panel (rev8 5.8): explanation,
// re-read, confirmed restart. JS behavior only. Usage: node tests/jw-unconfirmed-s7.js
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const htmlPath = process.argv[2] || path.join(__dirname, '../app/src/main/assets/index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]).sort((a,b)=>b.length-a.length)[0]; // 最长脚本=主脚本（head 有首帧主题小脚本）
function snap(o) {
  o = o || {};
  const pending = !!o.pending, unconfirmed = !!o.unconfirmed;
  const identity = o.identity === undefined ? '2026001' : o.identity;
  const noCred = identity === null;
  return Object.assign({
    ok: true, jwLogoutPending: pending, persistenceUnconfirmed: unconfirmed,
    jwLocal: !noCred, jwSessionReady: false,
    jwUser: identity || '',
    jwAuthSnapshotAvailable: true, jwAuthIdentity: identity,
    jwAuthEpoch: o.epoch === undefined ? (noCred ? null : 'epoch-1') : o.epoch,
    jwAuthNoCredentials: noCred, jwAuthPending: pending,
    jwAuthPersistenceUnconfirmed: unconfirmed, jwEpochMigrationFailed: false,
    jwAuthMigrationState: o.epoch === null && !noCred ? 'epoch_missing' : 'ok',
  }, o.extra || {});
}
const uSnap = () => snap({ pending: true, unconfirmed: true });
const pendingA = () => snap({ pending: true });
const credsA = () => snap({});
function makeEnv(opt, seed) {
  opt = Object.assign({ states: [uSnap()], rec: ['cleared'], restart: 'ok' }, opt || {});
  const secure = new Map(Object.entries(seed || {}).map(([k, v]) => [k, JSON.stringify(v)]));
  const els = {}, listeners = {}, calls = [];
  const mk = id => ({ id, style: {}, dataset: {}, value: '', checked: true, textContent: '', innerHTML: '', disabled: false,
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle() {}, contains(c) { return this._s.has(c); } },
    addEventListener(ev, fn) { (listeners[id + ':' + ev] ||= []).push(fn); },
    querySelectorAll() { return []; }, querySelector() { return null; }, appendChild() {}, remove() {}, scrollIntoView() {},
    setAttribute() {}, removeAttribute() {}, getAttribute() { return null; }, focus() {} });
  const $ = id => els[id] ||= mk(id);
  let ctx;
  const reply = (id, o) => setImmediate(() => ctx.window.__nativeCb(id, o));
  const impl = {
    secureGet: k => secure.get(k) || '', secureSet: (k, v) => secure.set(k, v),
    secureRemove: k => secure.delete(k), secureDel: k => secure.delete(k),
    setWidgetData() {}, requestNotifyPermission() {},
    getState: id => { calls.push(['getState']);
      const st = opt.states.length > 1 ? opt.states.shift() : opt.states[0];
      return reply(id, st); },
    jwConditionalLogout: id => { calls.push(['jwConditionalLogout']);
      return reply(id, { ok: true, result: 'cleared' }); },
    jwRecoveryConditionalLogout: (id, i, e, en) => { calls.push(['jwRecoveryConditionalLogout', i, e, en]);
      const code = opt.rec.length > 1 ? opt.rec.shift() : opt.rec[0];
      return reply(id, code === 'cleared' ? { ok: true, result: 'cleared' }
        : { ok: false, result: code, error: code }); },
    jwLogout: id => { calls.push(['jwLogout']); return reply(id, { ok: true }); },
    jwRestartApp: id => { calls.push(['jwRestartApp']);
      return reply(id, opt.restart === 'ok' ? { ok: true, result: 'restarting' }
        : { ok: false, result: opt.restart, error: opt.restart }); },
    jwLogin: id => reply(id, { ok: false, error: 'unused' }),
    jwFetch: id => reply(id, { ok: false, error: 'unused' }),
    jwRenderFetch: id => reply(id, { ok: false, error: 'unused' }),
  };
  const Native = new Proxy(impl, { get: (t, k) => t[k] || ((id) => { if (typeof id === 'string' && /^cb\d+$/.test(id)) reply(id, { ok: false, error: 'unused' }); }) });
  const ls = new Map();
  ctx = { Native, console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, setImmediate, URLSearchParams,
    navigator: { onLine: true }, confirm: () => true,
    localStorage: { get length() { return ls.size; }, key: i => [...ls.keys()][i], getItem: k => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k) },
    document: { hidden: false, getElementById: $, querySelectorAll: () => [], querySelector: () => null,
      addEventListener() {}, createElement: mk, body: mk('body') },
    addEventListener() {} };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(script, ctx);
  const tick = async (n) => { for (let i = 0; i < (n || 60); i++) await new Promise(setImmediate); };
  const click = async id => { const p = Promise.all((listeners[id + ':click'] || []).map(f => f({ target: $(id) }))); await tick(); await p; await tick(); };
  return { $, opt, calls, tick, click,
    n: name => calls.filter(c => c[0] === name).length,
    panel: () => { if (ctx.syncJwPanelVisibility) ctx.syncJwPanelVisibility('course'); return $('jw-recover-panel').style.display === 'block'; },
    msg: () => String($('jw-recover-msg').textContent || ''),
    held: () => $('jw-login-btn').disabled === true,
    intent: () => secure.has('jw_logout_pending') ? JSON.parse(secure.get('jw_logout_pending')) : null,
    restartVisible: () => $('jw-recover-restart').style.display !== 'none',
  };
}
let pass = 0, fail = 0, done = false;
const ok = (name, cond, detail) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || !detail ? '' : '  -- ' + detail)); };
process.on('exit', () => { if (!done) { console.log('FAIL test run did not finish'); process.exitCode = 2; } });
(async () => {
  console.log('index.html: ' + htmlPath);
  ok('html: restart button present', html.includes('id="jw-recover-restart"'));
  { // U-1 startup auto R4 -> U panel; two-step confirmed restart; no downgrade
    const E = makeEnv({}, { jw_logout_pending: { at: 1, owner: '2026001' } });
    await E.tick();
    ok('U-1 startup: no auto cleanup on unconfirmed, U panel restart visible',
      E.n('jwRecoveryConditionalLogout') === 0 && E.panel() && E.restartVisible(), E.msg());
    ok('U-1 panel: explains no deletion + login unavailable, retain/logout hidden',
      E.msg().includes('没有删除凭证') && E.msg().includes('登录暂时不可用')
      && E.$('jw-recover-retain').style.display === 'none'
      && E.$('jw-recover-confirm-logout').style.display === 'none'
      && E.$('jw-recover-reread').style.display !== 'none');
    ok('U-1: hold+intent kept, no jwLogout/conditional, no auto restart',
      E.held() && !!E.intent() && E.n('jwLogout') === 0 && E.n('jwConditionalLogout') === 0
      && E.n('jwRestartApp') === 0);
    await E.click('jw-recover-restart');
    ok('restart step1: confirm state only, native not called',
      E.n('jwRestartApp') === 0 && E.msg().includes('确认重新启动')
      && E.$('jw-recover-restart').textContent === '确认重新启动');
    await E.click('jw-recover-restart');
    ok('restart step2: jwRestartApp once, still no cleanup/logout',
      E.n('jwRestartApp') === 1 && E.n('jwLogout') === 0
      && E.n('jwRecoveryConditionalLogout') === 0 && E.msg().includes('请重新打开'));
  }
  { // U-2 explicit click cleans unconfirmed; U-3 reread dismisses panel
    const E = makeEnv({ states: [uSnap(), uSnap(), uSnap(), uSnap(), snap({ identity: null, epoch: 'epoch-2' })] },
      { jw_logout_pending: { at: 1 } });
    await E.tick();
    ok('U-2 startup: no auto cleanup', E.n('jwRecoveryConditionalLogout') === 0 && E.panel());
    await E.click('jw-recover-reread');
    ok('U-3 reread: panel dismissed, hold+intent kept, no cleanup',
      !E.panel() && E.n('jwRecoveryConditionalLogout') === 0 && E.held() && !!E.intent());
    await E.click('jw-recover-logout');
    ok('U-2 explicit click: recovery cleanup once, intent gone, hold released',
      E.n('jwRecoveryConditionalLogout') === 1 && !E.intent() && !E.held());
  }
  { // U-4 reread U=false P=true -> 1A normal panel, no auto cleanup; user click then cleans
    const E = makeEnv({ states: [uSnap(), uSnap(), pendingA(), pendingA(),
      snap({ identity: null, epoch: 'epoch-2' })],
      rec: ['cleared'] }, { jw_logout_pending: { at: 1 } });
    await E.tick();
    ok('U-4 setup: U panel', E.restartVisible());
    await E.click('jw-recover-reread');
    ok('U-4 reread: panel dismissed, no auto cleanup',
      !E.panel() && E.n('jwRecoveryConditionalLogout') === 0 && E.held(), E.msg());
    await E.click('jw-recover-logout');
    ok('U-4 user click after reread: cleanup cleared, intent gone, hold released',
      E.n('jwRecoveryConditionalLogout') === 1 && !E.intent() && !E.held());
  }
  { // U-4b reread U=false P=false -> branch4, restart hidden, no cleanup
    const E = makeEnv({ states: [uSnap(), uSnap(), credsA()] }, { jw_logout_pending: { at: 1 } });
    await E.tick();
    await E.click('jw-recover-reread');
    ok('U-4b reread clean creds: panel dismissed, no cleanup',
      !E.panel() && E.n('jwRecoveryConditionalLogout') === 0 && E.n('jwLogout') === 0);
  }
  { // U-6 restart native failure -> panel stays, full-close guidance, re-arm needed
    const E = makeEnv({ restart: 'persistence_not_unconfirmed' }, { jw_logout_pending: { at: 1 } });
    await E.tick();
    await E.click('jw-recover-restart');
    await E.click('jw-recover-restart');
    ok('U-6 restart failed: panel+restart visible, full-close guidance, hold kept',
      E.panel() && E.restartVisible() && E.msg().includes('完全关闭')
      && E.$('jw-recover-restart').textContent === '重新启动应用' && E.held() && !!E.intent());
    await E.click('jw-recover-restart');
    ok('U-6 after failure: next click only re-arms', E.n('jwRestartApp') === 1
      && E.$('jw-recover-restart').textContent === '确认重新启动');
  }
  { // epoch_missing + U (migration gap): 1B classification but U panel w/ restart, no cleanup
    const E = makeEnv({ states: [snap({ pending: true, unconfirmed: true, epoch: null })] },
      { jw_logout_pending: { at: 1 } });
    await E.tick();
    ok('epoch_missing+U startup: no auto cleanup (1B), hold kept',
      E.n('jwRecoveryConditionalLogout') === 0 && E.held());
    await E.click('jw-recover-logout');
    ok('epoch_missing+U manual: U panel restart visible, still no cleanup/logout',
      E.panel() && E.restartVisible() && E.n('jwRecoveryConditionalLogout') === 0
      && E.n('jwLogout') === 0 && !!E.intent(), E.msg());
  }
  { // non-U branch4: restart never visible
    const E = makeEnv({ states: [credsA(), credsA(), snap({ identity: null, epoch: 'epoch-2' })] }, { jw_logout_pending: { at: 1 } });
    await E.tick();
    await E.click('jw-recover-logout');
    ok('non-U branch4 explicit: cleaned, hold released', !E.intent() && !E.held());
  }
  { // armed restart cancelled by reread (U still true): next restart click re-arms only
    const E = makeEnv({}, { jw_logout_pending: { at: 1 } });
    await E.tick();
    await E.click('jw-recover-restart');
    await E.click('jw-recover-reread');
    await E.click('jw-recover-restart');
    ok('armed cancelled by reread: no native restart, back to confirm state',
      E.n('jwRestartApp') === 0 && E.$('jw-recover-restart').textContent === '确认重新启动');
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  done = true;
  if (fail) process.exitCode = 1;
})();
