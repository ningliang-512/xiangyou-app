#!/usr/bin/env node
// Risk7 S6: rev5 branch flow (D0=A) + conditional/recovery cleanup JS behavior.
// Runs production <script> in Node vm with scripted getState snapshots and
// conditional-cleanup result codes. Proves JS only; native concurrency is
// covered by device tests. Usage: node tests/jw-recovery-s6.js [index.html]
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const htmlPath = process.argv[2] || path.join(__dirname, '../app/src/main/assets/index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function snap(o) {
  o = o || {};
  const pending = !!o.pending, unconfirmed = !!o.unconfirmed;
  const identity = o.identity === undefined ? '2026001' : o.identity;
  const noCred = identity === null;
  return Object.assign({
    ok: true, jwLogoutPending: pending, persistenceUnconfirmed: unconfirmed,
    jwLocal: !noCred, jwSessionReady: !!o.sessionReady,
    jwUser: o.jwUser === undefined ? (identity || '') : o.jwUser,
    jwAuthSnapshotAvailable: o.available === undefined ? true : o.available,
    jwAuthIdentity: identity,
    jwAuthEpoch: o.epoch === undefined ? (noCred ? null : 'epoch-1') : o.epoch,
    jwAuthNoCredentials: noCred,
    jwAuthPending: pending, jwAuthPersistenceUnconfirmed: unconfirmed,
    jwEpochMigrationFailed: !!o.migrationFailed,
    jwAuthMigrationState: o.epoch === null && !noCred ? 'epoch_missing' : 'ok',
  }, o.extra || {});
}
const cleanNoCred = () => snap({ identity: null, epoch: 'epoch-2' });
const pendingA = () => snap({ pending: true });
const credsA = () => snap({});

function makeEnv(opt, seed) {
  opt = Object.assign({ states: [cleanNoCred()], cond: ['cleared'], rec: ['cleared'], logout: 'ok', login: 'ok' }, opt || {});
  const secure = new Map(Object.entries(seed || {}).map(([k, v]) => [k, JSON.stringify(v)]));
  const els = {}, listeners = {}, calls = [];
  const mk = id => ({ id, style: {}, dataset: {}, value: '', checked: true, textContent: '', innerHTML: '', disabled: false,
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle() {}, contains(c) { return this._s.has(c); } },
    addEventListener(ev, fn) { (listeners[id + ':' + ev] ||= []).push(fn); },
    querySelectorAll() { return []; }, querySelector() { return null; }, appendChild() {}, remove() {}, scrollIntoView() {} });
  const $ = id => els[id] ||= mk(id);
  let ctx;
  const reply = (id, o) => setImmediate(() => ctx.window.__nativeCb(id, o));
  const resultReply = (id, code) => reply(id, code === 'cleared'
    ? { ok: true, result: 'cleared' } : { ok: false, result: code, error: code });
  const impl = {
    secureGet: k => secure.get(k) || '', secureSet: (k, v) => secure.set(k, v),
    secureRemove: k => secure.delete(k), secureDel: k => secure.delete(k),
    setWidgetData() {}, requestNotifyPermission() {},
    getState: id => { calls.push(['getState']);
      const st = opt.states.length > 1 ? opt.states.shift() : opt.states[0];
      return reply(id, st === 'fail' ? { ok: false, error: 'state unavailable' } : st); },
    jwConditionalLogout: (id, identity, epoch) => { calls.push(['jwConditionalLogout', identity, epoch]);
      return resultReply(id, opt.cond.length > 1 ? opt.cond.shift() : opt.cond[0]); },
    jwRecoveryConditionalLogout: (id, identity, epoch, en) => { calls.push(['jwRecoveryConditionalLogout', identity, epoch, en]);
      if (opt.recDeferred) { opt.recDeferredId = id; return; }
      return resultReply(id, opt.rec.length > 1 ? opt.rec.shift() : opt.rec[0]); },
    jwLogout: id => { calls.push(['jwLogout']);
      return reply(id, opt.logout === 'ok' ? { ok: true } : { ok: false, error: '凭证清理未完成' }); },
    jwLogin: id => { calls.push(['jwLogin']); return reply(id, opt.login === 'ok' ? { ok: true } : { ok: false, error: opt.login }); },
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
  return { $, opt, calls, tick, click, secure, ctx,
    n: name => calls.filter(c => c[0] === name).length,
    args: name => calls.filter(c => c[0] === name),
    panel: () => $('jw-recover-panel').style.display === 'block',
    msg: () => String($('jw-recover-msg').textContent || ''),
    held: () => $('jw-login-btn').disabled === true,
    intent: () => secure.has('jw_logout_pending') ? JSON.parse(secure.get('jw_logout_pending')) : null,
    replyDeferred: code => ctx.window.__nativeCb(opt.recDeferredId,
      code === 'cleared' ? { ok: true, result: 'cleared' } : { ok: false, result: code, error: code }),
  };
}

let pass = 0, fail = 0, done = false;
const ok = (name, cond, detail) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || !detail ? '' : '  -- ' + detail)); };
process.on('exit', () => { if (!done) { console.log('FAIL test run did not finish'); process.exitCode = 2; } });

(async () => {
  console.log('index.html: ' + htmlPath);

  { // startup 1A auto: expectation from recover classification snapshot, cleared -> intent deleted, hold released
    const E = makeEnv({ states: [pendingA(), pendingA(), cleanNoCred()] }, { jw_logout_pending: { at: 1, owner: '2026001' } });
    await E.tick();
    ok('startup 1A: recovery conditional once with snapshot expectation',
      JSON.stringify(E.args('jwRecoveryConditionalLogout')) === JSON.stringify([['jwRecoveryConditionalLogout', '2026001', 'epoch-1', false]]),
      JSON.stringify(E.calls));
    ok('startup 1A: no unconditional/conditional downgrade', E.n('jwLogout') === 0 && E.n('jwConditionalLogout') === 0);
    ok('startup 1A cleared: intent deleted, hold released', !E.intent() && !E.held());
  }
  { // snapshot unavailable first: P=true but no auto cleanup; manual -> 1B reread only
    const unavail = snap({ pending: true, available: false });
    const E = makeEnv({ states: [unavail] }, { jw_logout_pending: { at: 1 } });
    await E.tick();
    ok('snapshot unavailable: no auto cleanup, hold kept', E.n('jwRecoveryConditionalLogout') === 0 && E.n('jwLogout') === 0 && E.held());
    await E.click('jw-recover-logout');
    ok('snapshot unavailable manual: 1B panel, no cleanup, intent kept',
      E.panel() && E.msg().includes('snapshot_unavailable') && E.n('jwRecoveryConditionalLogout') === 0 && !!E.intent(), E.msg());
    ok('1B panel: retain/logout hidden', E.$('jw-recover-retain').style.display === 'none' && E.$('jw-recover-confirm-logout').style.display === 'none');
  }
  { // branch4 opt2 cleared
    const E = makeEnv({ states: [credsA(), credsA(), credsA(), cleanNoCred()] }, { jw_logout_pending: { at: 1 } });
    await E.tick();
    ok('branch4 startup: hold, no auto cleanup', E.held() && E.n('jwConditionalLogout') === 0 && E.n('jwRecoveryConditionalLogout') === 0);
    await E.click('jw-recover-logout');
    ok('branch4 panel: authority identity + both options', E.panel() && E.msg().includes('2026001')
      && E.$('jw-recover-retain').style.display !== 'none' && E.$('jw-recover-confirm-logout').style.display !== 'none', E.msg());
    await E.click('jw-recover-confirm-logout');
    ok('branch4 opt2: conditional with confirm-snapshot expectation',
      JSON.stringify(E.args('jwConditionalLogout')) === JSON.stringify([['jwConditionalLogout', '2026001', 'epoch-1']]), JSON.stringify(E.calls));
    ok('branch4 opt2 cleared: intent deleted, hold released, no jwLogout', !E.intent() && !E.held() && E.n('jwLogout') === 0);
  }
  { // branch4 opt2 reread epoch changed: no cleanup
    const changed = snap({ epoch: 'epoch-9' });
    const E = makeEnv({ states: [credsA(), credsA(), changed] }, { jw_logout_pending: { at: 1 } });
    await E.tick(); await E.click('jw-recover-logout'); await E.click('jw-recover-confirm-logout');
    ok('branch4 opt2 reread changed: no conditional call, hold+intent kept',
      E.n('jwConditionalLogout') === 0 && E.held() && !!E.intent() && E.msg().includes('状态已变化'), E.msg());
  }
  { // branch4 opt1 retain
    const E = makeEnv({ states: [credsA(), credsA(), credsA()] }, { jw_logout_pending: { at: 1 } });
    await E.tick(); await E.click('jw-recover-logout'); await E.click('jw-recover-retain');
    ok('branch4 opt1: intent deleted, hold released, no cleanup',
      !E.intent() && !E.held() && E.n('jwConditionalLogout') === 0 && E.n('jwRecoveryConditionalLogout') === 0 && E.n('jwLogout') === 0);
  }
  { // branch3 different account: retain only
    const b = snap({ identity: '2026002' });
    const E = makeEnv({ states: [b, b, b] }, { jw_logout_pending: { at: 1, owner: '2026001' } });
    await E.tick(); await E.click('jw-recover-logout');
    ok('branch3 panel: retain only, shows current account', E.panel() && E.msg().includes('2026002')
      && E.$('jw-recover-confirm-logout').style.display === 'none', E.msg());
    await E.click('jw-recover-retain');
    ok('branch3 retain: intent deleted, no cleanup', !E.intent() && E.n('jwConditionalLogout') === 0 && E.n('jwLogout') === 0);
  }
  { // branch2 manual: reread confirm, delete intent only
    const E = makeEnv({ states: [cleanNoCred(), cleanNoCred(), cleanNoCred()] }, { jw_logout_pending: { at: 1 } });
    await E.tick();
    ok('branch2 startup: no auto action, hold kept', E.held() && E.n('jwLogout') === 0);
    await E.click('jw-recover-logout');
    ok('branch2 manual: intent deleted, hold released, no cleanup',
      !E.intent() && !E.held() && E.n('jwConditionalLogout') === 0 && E.n('jwRecoveryConditionalLogout') === 0);
  }
  { // branch2 reread turns 1A (A11): recovery with reread snapshot
    const E = makeEnv({ states: [cleanNoCred(), cleanNoCred(), pendingA(), cleanNoCred()] }, { jw_logout_pending: { at: 1 } });
    await E.tick(); await E.click('jw-recover-logout');
    ok('branch2->1A reread: recovery once from reread snapshot, no jwLogout',
      E.n('jwRecoveryConditionalLogout') === 1 && E.n('jwLogout') === 0 && !E.intent(), JSON.stringify(E.calls));
  }
  { // conditional native_pending -> reread 1A -> recovery once (C2 loop avoidance)
    const E = makeEnv({ states: [credsA(), credsA(), credsA(), pendingA(), cleanNoCred()], cond: ['native_pending'] },
      { jw_logout_pending: { at: 1 } });
    await E.tick(); await E.click('jw-recover-logout'); await E.click('jw-recover-confirm-logout');
    ok('C2: conditional once, recovery once, never jwLogout',
      E.n('jwConditionalLogout') === 1 && E.n('jwRecoveryConditionalLogout') === 1 && E.n('jwLogout') === 0, JSON.stringify(E.calls));
    ok('C2 cleared: intent deleted, hold released', !E.intent() && !E.held());
  }
  for (const code of ['persistence_unconfirmed', 'busy', 'state_unknown', 'cleanup_failed']) {
    const E = makeEnv({ states: [pendingA(), pendingA()], rec: [code] }, { jw_logout_pending: { at: 1 } });
    await E.tick();
    ok('recovery ' + code + ': panel, hold+intent kept, no downgrade',
      E.panel() && E.held() && !!E.intent() && E.n('jwLogout') === 0 && E.n('jwConditionalLogout') === 0, E.msg());
    const before = E.n('jwRecoveryConditionalLogout');
    await E.click('jw-recover-reread');
    ok('recovery ' + code + ': reread only reads, no auto cleanup', E.n('jwRecoveryConditionalLogout') === before);
  }
  { // recovery state_changed -> reclassify branch4, no auto second cleanup
    const E = makeEnv({ states: [pendingA(), pendingA(), credsA()], rec: ['state_changed'] }, { jw_logout_pending: { at: 1 } });
    await E.tick();
    ok('recovery state_changed: reclassified to branch4 panel, one cleanup call',
      E.panel() && E.$('jw-recover-confirm-logout').style.display !== 'none'
      && E.n('jwRecoveryConditionalLogout') === 1 && E.n('jwLogout') === 0 && !!E.intent(), E.msg());
  }
  { // web-unverified branch4: display distinguished, expectation is disk identity
    const web = snap({ identity: 'web-unverified', jwUser: '2026001' });
    const E = makeEnv({ states: [web, web, web, cleanNoCred()] }, { jw_logout_pending: { at: 1 } });
    await E.tick(); await E.click('jw-recover-logout');
    ok('web-unverified panel distinguishes disk identity', E.msg().includes('web-unverified') && E.msg().includes('未核验'), E.msg());
    await E.click('jw-recover-confirm-logout');
    ok('web-unverified opt2 expectation is disk identity',
      JSON.stringify(E.args('jwConditionalLogout')) === JSON.stringify([['jwConditionalLogout', 'web-unverified', 'epoch-1']]), JSON.stringify(E.calls));
  }
  { // display mismatch -> 1B
    const bad = snap({ identity: '2026001', jwUser: '2026002' });
    const E = makeEnv({ states: [bad, bad] }, { jw_logout_pending: { at: 1 } });
    await E.tick(); await E.click('jw-recover-logout');
    ok('display mismatch: 1B, no cleanup', E.panel() && E.msg().includes('display_identity_mismatch')
      && E.n('jwConditionalLogout') === 0 && E.n('jwRecoveryConditionalLogout') === 0, E.msg());
  }
  { // epoch missing (migration not implemented) -> 1B fail-closed
    const miss = snap({ epoch: null });
    const E = makeEnv({ states: [miss, miss] }, { jw_logout_pending: { at: 1 } });
    await E.tick(); await E.click('jw-recover-logout');
    ok('epoch_missing: 1B only reread, intent kept', E.panel() && E.msg().includes('epoch_missing') && !!E.intent(), E.msg());
  }
  { // EN no credentials no epoch pending: rev8 params sent, native state_unknown handled (known gap)
    const en = snap({ identity: null, epoch: null, pending: true });
    const E = makeEnv({ states: [en, en], rec: ['state_unknown'] }, { jw_logout_pending: { at: 1 } });
    await E.tick();
    ok('EN empty epoch: params per rev8, state_unknown kept gated',
      JSON.stringify(E.args('jwRecoveryConditionalLogout')) === JSON.stringify([['jwRecoveryConditionalLogout', '', '', true]])
      && E.held() && !!E.intent() && E.n('jwLogout') === 0, JSON.stringify(E.calls) + ' ' + E.msg());
  }
  { // normal logout A10 success: reread clean -> intent deleted; owner recorded variant kept on pending reread
    const live = snap({ sessionReady: true });
    const E = makeEnv({ states: [live, cleanNoCred()] }, { jw_owner: '2026001' });
    await E.tick(); await E.click('jw-logout');
    ok('normal logout: unconditional jwLogout once, intent deleted after clean reread',
      E.n('jwLogout') === 1 && !E.intent(), JSON.stringify(E.calls));
    const E2 = makeEnv({ states: [live, pendingA()] }, { jw_owner: '2026001' });
    await E2.tick(); await E2.click('jw-logout');
    ok('normal logout pending reread: intent kept with owner for branch3 proof',
      !!E2.intent() && E2.intent().owner === '2026001' && E2.held(), JSON.stringify(E2.intent()));
  }
  { // retain reread turns 1A (A11)
    const E = makeEnv({ states: [credsA(), credsA(), pendingA(), cleanNoCred()] }, { jw_logout_pending: { at: 1 } });
    await E.tick(); await E.click('jw-recover-logout'); await E.click('jw-recover-retain');
    ok('retain->1A reread: recovery once, no conditional/jwLogout',
      E.n('jwRecoveryConditionalLogout') === 1 && E.n('jwConditionalLogout') === 0 && E.n('jwLogout') === 0 && !E.intent(), JSON.stringify(E.calls));
  }
  { // confirm reread turns 1A same identity/epoch: recovery, not conditional
    const E = makeEnv({ states: [credsA(), credsA(), pendingA(), cleanNoCred()] }, { jw_logout_pending: { at: 1 } });
    await E.tick(); await E.click('jw-recover-logout'); await E.click('jw-recover-confirm-logout');
    ok('confirm->1A reread: recovery once, no conditional',
      E.n('jwRecoveryConditionalLogout') === 1 && E.n('jwConditionalLogout') === 0 && !E.intent(), JSON.stringify(E.calls));
  }
  { // double click during deferred recovery: one call
    const E = makeEnv({ states: [pendingA(), pendingA(), cleanNoCred()], recDeferred: true }, { jw_logout_pending: { at: 1 } });
    await E.tick(10);
    ok('deferred recovery in flight once', E.n('jwRecoveryConditionalLogout') === 1, JSON.stringify(E.calls));
    await E.click('jw-recover-logout');
    ok('double click during recovery: still one call', E.n('jwRecoveryConditionalLogout') === 1);
    E.replyDeferred('cleared'); await E.tick();
    ok('deferred cleared: intent deleted, hold released', !E.intent() && !E.held());
  }

  done = true;
  console.log('jw-recovery-s6: ' + pass + ' pass, ' + fail + ' fail');
  process.exitCode = fail ? 1 : 0;
})().catch(e => { console.error(e); done = true; process.exitCode = 2; });
