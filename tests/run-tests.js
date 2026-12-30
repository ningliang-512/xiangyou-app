// P0-3 测试基础：从 index.html 提取纯函数做断言，node tests/run-tests.js
const fs = require('fs');
const html = fs.readFileSync(__dirname + '/../app/src/main/assets/index.html', 'utf8');
function extract(name) {
  const i = html.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('missing ' + name);
  let depth = 0, j = html.indexOf('{', i);
  for (let k = j; k < html.length; k++) {
    if (html[k] === '{') depth++;
    if (html[k] === '}' && --depth === 0) return html.slice(i, k + 1);
  }
  throw new Error('unbalanced ' + name);
}
eval(extract('parseWeeks'));
eval(extract('parseExamDate'));
let pass = 0, fail = 0;
function eq(label, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++; else { fail++; console.log('FAIL', label, 'got', g, 'want', w); }
}
// 课表周次解析（真实规格样本）
eq('单周', parseWeeks('教师 11-13(单)周 教室'), [11, 13]);
eq('单周号', parseWeeks('12周'), [12]);
eq('逗号段', parseWeeks('8,15-16周'), [8, 15, 16]);
eq('逗号段2', parseWeeks('9,17-19周'), [9, 17, 18, 19]);
eq('双周', parseWeeks('2-10(双)周'), [2, 4, 6, 8, 10]);
eq('无周次', parseWeeks('本部 课程名 教师 教室'), null);
eq('空串', parseWeeks(''), null);
// 考试日期解析
eq('标准日期', parseExamDate('2027-01-15')?.getTime(), new Date(2027, 0, 15).getTime());
eq('斜杠日期', parseExamDate('2027/1/5')?.getDate(), 5);
eq('中文日期', parseExamDate('2027年1月15日')?.getDate(), 15);
eq('非法日期', parseExamDate('2027-02-30'), null);
eq('空日期', parseExamDate(''), null);
eq('无日期文本', parseExamDate('待定'), null);
// --- 追加：连上合并 / 水电合计 / 空数据防护 ---
eval(extract('mergeSections'));
const c1 = { name: '高数', detail: ['本部', '张老师 1-16周'], section: 1 };
const c2 = { name: '高数', detail: ['本部', '张老师 1-16周'], section: 2 };
const c3 = { name: '英语', detail: ['本部', '李老师 1-16周'], section: 3 };
eq('连上合并', mergeSections([c1, c2, c3]).map(x => [x.name, x.section, x.endSection]),
   [['高数', 1, 2], ['英语', 3, 3]]);
eq('空课表', mergeSections([]), []);
const totalOf = rooms => rooms.reduce((s, r) =>
  s + (parseFloat(r.meterBalance) || 0) + (parseFloat(r.walletBalance) || 0), 0);
eq('水电合计', totalOf([{ meterBalance: '10.5', walletBalance: '54.16' }]), 64.66);
eq('水电null防护', totalOf([{ meterBalance: null, walletBalance: 'null' }]), 0);
eq('水电空数组', totalOf([]), 0);
// --- 追加：N3 账号归属门控 ---
eval(extract('jwCacheVisible'));
eq('N3同账号可见', jwCacheVisible({ owner: '2026001' }, '2026001'), true);
eq('N3换号不可见', jwCacheVisible({ owner: '2026001' }, '2026002'), false);
eq('N3旧缓存迁移可见', jwCacheVisible({ data: [] }, '2026001'), true);
eq('N3无当前账号隐藏带owner缓存', jwCacheVisible({ owner: '2026001' }, ''), false);
eq('N3空缓存', jwCacheVisible(null, '2026001'), false);
eval(extract('jwRequestStale'));
eq('N3同账号同序号有效', jwRequestStale(3, 3, '2026001', '2026001'), false);
eq('N3换号后旧请求失效', jwRequestStale(3, 3, '2026001', '2026002'), true);
eq('N3序号递增后旧请求失效', jwRequestStale(3, 4, '2026001', '2026001'), true);
eq('N3换号且序号递增失效', jwRequestStale(3, 4, '2026001', '2026002'), true);
eval(extract('jwCanRefresh'));
eq('N3正常状态可刷新', jwCanRefresh(false), true);
eq('N3退出门控禁止刷新', jwCanRefresh(true), false);
// --- 追加：跨重启退出意图状态转换 ---
eval(extract('jwLogoutPending'));
eval(extract('jwGateAfter'));
eq('N3无意图重启不门控', jwLogoutPending(null, false), false);
eq('N3仅JS意图重启门控', jwLogoutPending({ at: 1 }, false), true);
eq('N3仅原生标记重启门控', jwLogoutPending(null, true), true);
eq('N3退出开始关门控', jwGateAfter('logout-start', false), true);
eq('N3退出成功仍关门控', jwGateAfter('logout-success', true), true);
eq('N3退出失败仍关门控', jwGateAfter('logout-failure', true), true);
eq('N3带意图重启关门控', jwGateAfter('restart-pending', false), true);
eq('N3干净重启开门控', jwGateAfter('restart-clean', false), false);
eq('N3登录成功解除门控', jwGateAfter('login-success', true), false);
eq('N3登录失败保持门控', jwGateAfter('login-failure', true), true);
eq('N3登录失败不误关正常门控', jwGateAfter('login-failure', false), false);
// 完整链：退出失败 -> 重启(带意图) -> 登录失败 -> 登录成功
let gate = jwGateAfter('logout-start', false);
gate = jwGateAfter('logout-failure', gate);
gate = jwGateAfter('restart-pending', false);
gate = jwGateAfter('login-failure', gate);
eq('N3退出失败链重启后仍门控', gate, true);
gate = jwGateAfter('login-success', gate);
eq('N3退出失败链登录成功解除', gate, false);

// --- 阶段4 C1-C3：缓存归属（提取生产函数） ---
eval(extract('cacheVisible'));
eval(extract('historyFor'));
eval(extract('sessCapture')); eval(extract('sessValid')); eval(extract('sessEstablish')); eval(extract('sessInvalidate')); eval(extract('sessSwitchFailed'));
eval(extract('notifyPrevVisible'));
eq('S4 owner未初始化隐藏', cacheVisible({owner:'A'}, ''), false);
eq('S4 同owner可见', cacheVisible({owner:'A'}, 'A'), true);
eq('S4 异owner隐藏', cacheVisible({owner:'A'}, 'B'), false);
eq('S4 无owner旧缓存隔离', cacheVisible({records:[]}, 'A'), false);
eq('S4 空缓存隐藏', cacheVisible(null, 'A'), false);
const histMix = [{t:1,total:10,owner:'A'},{t:2,total:9},{t:3,total:20,owner:'B'},{t:4,total:8,owner:'A'}];
eq('S4 历史严格过滤A', historyFor(histMix,'A').map(h=>h.total), [10,8]);
eq('S4 历史严格过滤B', historyFor(histMix,'B').map(h=>h.total), [20]);
eq('S4 无owner历史任何账号取不到', historyFor(histMix,'').length, 0);
eq('S4 历史过滤不改原数组', histMix.length, 4);
// 生产顺序模拟：capture -> 返回 valid -> establish（不预设 owner=B）
{
  const sess = {owner:'A', epoch:1, switchOwner:'', switchEpoch:0, nextEpoch:1};
  const capB = sessCapture(sess, 'B', 5);
  eq('S4 B切换请求返回时有效(生产顺序)', sessValid(capB, sess, 5), true);
  eq('S4 B首次establish为切换', sessEstablish(sess, 'B', capB.epoch), true);
  eq('S4 establish后owner=B', sess.owner, 'B');
  const capOldA = {owner:'A', epoch:1, seq:4};
  eq('S4 A旧请求切换后stale', sessValid(capOldA, sess, 4), false);
  // ABA: 切回 A（新 epoch），最初 A 请求仍 stale
  const capA2 = sessCapture(sess, 'A', 6);
  sessEstablish(sess, 'A', capA2.epoch);
  eq('S4 ABA最初A请求不复活', sessValid(capOldA, sess, 4), false);
  eq('S4 ABA新A请求有效', sessValid(capA2, sess, 6), true);
  // 退出后同账号重登，旧请求 stale
  const capBeforeLogout = {owner:'A', epoch:sess.epoch, seq:7};
  sessInvalidate(sess);
  const capRelogin = sessCapture(sess, 'A', 8);
  eq('S4 退出后旧请求stale', sessValid(capBeforeLogout, sess, 7), false);
  sessEstablish(sess, 'A', capRelogin.epoch);
  eq('S4 同号重登旧请求不复活', sessValid(capBeforeLogout, sess, 7), false);
  // B 登录失败：switch 事务清除，A 会话保留，B 迟到请求 stale
  const sess2 = {owner:'A', epoch:1, switchOwner:'', switchEpoch:0, nextEpoch:1};
  const capFail = sessCapture(sess2, 'B', 1);
  sessSwitchFailed(sess2, capFail);
  eq('S4 B失败后A保留', sess2.owner, 'A');
  eq('S4 B失败迟到请求stale', sessValid(capFail, sess2, 1), false);
}
eq('S4 通知prev异owner不对比', notifyPrevVisible({owner:'A'}, 'B'), false);
eq('S4 通知prev同owner对比', notifyPrevVisible({owner:'A'}, 'A'), true);
// 生产调用路径：stale 校验必须在所有副作用之前（静态顺序检查，查生产原文）
function bodyOf(name) { return extract(name); }
function before(label, body, first, second) {
  const i = body.indexOf(first), j = body.indexOf(second);
  eq(label, i >= 0 && j >= 0 && i < j, true);
}
const owf = bodyOf('onWaterFresh');
before('S4 onWaterFresh stale先于写缓存', owf, 'sessValid', "store.set('cache_water'");
before('S4 onWaterFresh stale先于历史追加', owf, 'sessValid', 'hist.push');
before('S4 onWaterFresh stale先于通知', owf, 'sessValid', 'notifyOnce');
before('S4 onWaterFresh stale先于渲染', owf, 'sessValid', 'renderWater');
const owFail = bodyOf('onWaterFail');
before('S4 onWaterFail stale先于状态更新', owFail, 'sessValid', 'setWaterStatus');
before('S4 onWaterFail stale先于回显', owFail, 'sessValid', 'renderWater');
const rc = bodyOf('refreshConduct');
before('S4 refreshConduct stale先于写缓存', rc, 'sessValid', "store.set('cache_conduct'");
before('S4 refreshConduct stale先于渲染', rc, 'sessValid', 'renderConduct(records, false)');
before('S4 refreshConduct stale先于通知', rc, 'sessValid', "callNative('notify'");
eq('S4 refreshConduct失败回显门控', rc.includes('cacheVisible(rawCache, ywtbSess.owner)'), true);
eq('S4 refreshConduct切换失败不回显', rc.includes('!switching && cacheVisible'), true);
const ra = bodyOf('renderAcademic');
before('S4 renderAcademic stale先于写缓存', ra, 'cap.epoch !== acctGen.jw', "store.set('cache_academic'");
eq('S4 renderAcademic读门控', ra.includes('cacheVisible(rawAc, jwOwner)'), true);
{
  const hySeg = html.slice(html.indexOf("$('btn-hygiene')"), html.indexOf("$('btn-conduct-refresh')"));
  eq('S4 卫生stale先于写缓存(限handler)', hySeg.indexOf('sessValid(cap, ywtbSess, reqSeq.hygiene)') >= 0 &&
     hySeg.indexOf('sessValid(cap, ywtbSess, reqSeq.hygiene)') < hySeg.indexOf("store.set('cache_hygiene'"), true);
  eq('S4 卫生stale先于DOM渲染(限handler)', hySeg.indexOf('sessValid') < hySeg.indexOf("$('hygiene-meta').textContent = '更新于"), true);
}
// 启动顺序检查见下方 bootSeg 限定段
const bootSeg = html.slice(html.indexOf('// ---------- 启动 ----------'));
const sdStartSeg = extract('applySdStartup');
eq('S4 启动先owner后渲染water', sdStartSeg.indexOf('sdSess.owner = state.shuidianUser') >= 0 && sdStartSeg.indexOf('sdSess.owner = state.shuidianUser') < sdStartSeg.indexOf('cacheVisible(cache, sdSess.owner)'), true);
eq('S4 启动先owner后渲染conduct2', bootSeg.indexOf('ywtbSess.owner = state.ywtbUser') < bootSeg.indexOf('cacheVisible(conductCache, ywtbSess.owner)'), true);

// --- 阶段4 修订轮：实际执行路径场景 ---
// 跨通道交错（生产顺序）：A 在线，B 操行分+卫生同时 capture，操行分先 valid+establish，卫生仍 valid
{
  const sess = {owner:'A', epoch:1, switchOwner:'', switchEpoch:0, nextEpoch:1};
  const capConduct = sessCapture(sess, 'B', 3);
  const capHygiene = sessCapture(sess, 'B', 2);
  eq('S4R 跨通道共享切换epoch', capConduct.epoch === capHygiene.epoch, true);
  eq('S4R B操行分返回有效', sessValid(capConduct, sess, 3), true);
  sessEstablish(sess, 'B', capConduct.epoch);
  eq('S4R B卫生跨通道不误杀', sessValid(capHygiene, sess, 2), true);
  eq('S4R B卫生二次establish非切换', sessEstablish(sess, 'B', capHygiene.epoch), false);
}
// 学业会话重建：epoch+seq 双 bump 后旧请求 stale（静态检查在下方）
// 退出异常路径：DOM/缓存清理必须在 await 原生退出之前，且有 finally
{
  const sdOut = html.slice(html.indexOf("$('sd-logout')"), html.indexOf("$('sd-logout')") + 900);
  eq('S4R 水电退出先隐藏DOM后await', sdOut.indexOf("$('water-result').style.display = 'none'") < sdOut.indexOf('runLogoutExclusive(sdLogoutState'), true);
  eq('S4R 水电退出先删缓存后await', sdOut.indexOf("store.del('cache_water')") < sdOut.indexOf('runLogoutExclusive(sdLogoutState'), true);
  eq('S4R 水电退出互斥协调', sdOut.includes('runLogoutExclusive(sdLogoutState'), true);
  const cdOut = html.slice(html.indexOf("$('btn-conduct-logout')"), html.indexOf("$('btn-conduct-logout')") + 1000);
  eq('S4R 操行分退出先清DOM后await', cdOut.indexOf("$('conduct-list').innerHTML = ''") < cdOut.indexOf('runLogoutExclusive(ywtbLogoutState'), true);
  eq('S4R 卫生DOM退出先清', cdOut.indexOf("$('hygiene-body').innerHTML = ''") < cdOut.indexOf('runLogoutExclusive(ywtbLogoutState'), true);
  eq('S4R 操行分退出互斥协调', cdOut.includes('runLogoutExclusive(ywtbLogoutState'), true);
}
// pending 独立阻断：syncLoginStates pending 时清 owner+隐藏 DOM+渲染条件含 pending
{
  const sync = bodyOf('applySyncResult') + bodyOf('applySyncFailure');
  eq('S4R pending清sdOwner', sync.includes('sessInvalidate(sdSess)'), true);
  eq('S4R pending隐藏water DOM', sync.includes("$('water-result').style.display = 'none'"), true);
  eq('S4R pending阻断缓存渲染', sync.includes('!sdLogoutState.pending && !sdDisplayBlocked && st.shuidianLoggedIn && sdNativeAuthConfirmed(st)'), true);
  eq('S4R sync发现ywtb变化统一清理', sync.includes('establishYwtb(st.ywtbUser'), true);
  eq('S4R sync发现sd变化统一清理', sync.includes('establishSd(st.shuidianUser'), true);
}
// B 登录失败后重启：JS 不落盘 sdOwner，启动 owner 只来自原生状态（失败未改原生凭证）
eq('S4R sdOwner不落盘', html.includes("store.set('sd_owner'") || html.includes('store.set("sd_owner"'), false);
eq('S4R ywtbOwner不落盘', html.includes("store.set('ywtb_owner'"), false);
// academic 纳入教务代次：invalidateJwRequests bump gen+seq，cap 用 acctGen.jw
{
  const inv = bodyOf('invalidateJwRequests');
  eq('S4R invalidate bump jw gen', inv.includes('acctGen.jw++'), true);
  eq('S4R invalidate bump academic seq', inv.includes('reqSeq.academic++'), true);
  eq('S4R academic cap用jw代次', html.includes('epoch: acctGen.jw, seq: ++reqSeq.academic'), true);
}

// --- 阶段4 第三轮：空账号转换 / getState 不确定 / finally 序号 ---
eval(extract('syncOwnerAction'));
eq('S4T A变空invalidate', syncOwnerAction('A', true, ''), 'invalidate');
eq('S4T 空变空none', syncOwnerAction('', true, ''), 'none');
eq('S4T 字段缺失hide不失效', syncOwnerAction('A', false, undefined), 'hide');
eq('S4T A变B establish', syncOwnerAction('A', true, 'B'), 'establish');
eq('S4T 同账号none', syncOwnerAction('A', true, 'A'), 'none');
{
  // A -> 空：在途请求返回必须无副作用（sessValid 为所有副作用共同门）
  const sess = {owner:'A', epoch:1, switchOwner:'', switchEpoch:0, nextEpoch:1};
  const cap = {owner:'A', epoch:1, seq:3};
  sessInvalidate(sess);
  eq('S4T 变空后在途请求stale', sessValid(cap, sess, 3), false);
  eq('S4T 变空后owner为空', sess.owner, '');
  // getState 失败/缺失不误恢复：hide 不改变会话，旧缓存门控仍按原 owner 且 DOM 已隐藏（生产 catch 段）
  const sync = bodyOf('applySyncResult') + bodyOf('applySyncFailure');
  eq('S4T sync空账号水电清缓存DOM', sync.includes("store.del('cache_water')") && sync.includes('renderHome()'), true);
  eq('S4T sync空账号操行分清缓存DOM', sync.includes("store.del('cache_conduct')") && sync.includes('hideYwtbDisplay()'), true);
  eq('S4T sync字段缺失走hide', sync.includes("syncOwnerAction(sdSess.owner, 'shuidianUser' in st") && sync.includes("syncOwnerAction(ywtbSess.owner, 'ywtbUser' in st"), true);
  const catchSeg = bodyOf('applySyncFailure');
  eq('S4T getState失败隐藏DOM不失效会话', catchSeg.includes("$('water-result').style.display = 'none'") &&
     catchSeg.includes('hideYwtbDisplay()') &&
     !catchSeg.includes('sessInvalidate'), true);
  // refreshWater finally 序号绑定（限函数体）
  const rw = bodyOf('refreshWater');
  eq('S4T refreshWater finally绑定seq', rw.includes('if (cap.seq === reqSeq.sd)'), true);
  eq('S4T refreshWater stale先于副作用', rw.indexOf('sessValid(cap, sdSess, reqSeq.sd)') < rw.indexOf('onWaterFresh'), true);
}

// --- 阶段4 第四轮：展示阻断 / 跨通道一成一败 / finally seq ---
{
  // 操行分切换 B 失败、卫生切换 B 成功：失败不误杀另一通道
  const sess = {owner:'A', epoch:1, switchOwner:'', switchEpoch:0, nextEpoch:1, switchRefs:0};
  const capC = sessCapture(sess, 'B', 3);
  const capH = sessCapture(sess, 'B', 2);
  sessSwitchFailed(sess, capC);
  eq('S4F 一通道失败后另一通道仍有效', sessValid(capH, sess, 2), true);
  sessEstablish(sess, 'B', capH.epoch);
  eq('S4F 卫生成功establish B', sess.owner, 'B');
  const sync = bodyOf('applySyncResult') + bodyOf('applySyncFailure');
  eq('S4F 字段缺失最终渲染门控', sync.includes('!sdLogoutState.pending && !sdDisplayBlocked && st.shuidianLoggedIn && sdNativeAuthConfirmed(st)'), true);
  const pendSeg = sync.slice(sync.indexOf('if (st.sdAuthPending && !sdNativeAuthConfirmed(st))'), sync.indexOf('} else {', sync.indexOf('if (st.sdAuthPending && !sdNativeAuthConfirmed(st))')));
  eq('S4F pending阻断+首页+历史', pendSeg.includes('sdDisplayBlocked = true') && pendSeg.includes('renderHome()') && pendSeg.includes("$('history-card').style.display = 'none'"), true);
  const catchSeg = bodyOf('applySyncFailure');
  eq('S4F getState失败全入口阻断', catchSeg.includes('sdDisplayBlocked = true; sdBlockEpoch++;') && catchSeg.includes('ywtbDisplayBlocked = true; ywtbBlockEpoch++;') && catchSeg.includes('hideYwtbDisplay()') &&
     catchSeg.includes("$('history-card').style.display = 'none'") && catchSeg.includes('renderHome()') &&
     !catchSeg.includes('sessInvalidate'), true);
  const rh = bodyOf('renderHome');
  eq('S4F renderHome受阻断门控', rh.includes('!sdDisplayBlocked && cacheVisible(rawHome, sdSess.owner)'), true);
  const rHist = bodyOf('renderHistory');
  eq('S4F renderHistory受阻断门控', rHist.includes('sdDisplayBlocked ? []'), true);
  const ra2 = bodyOf('renderAcademic');
  eq('S4F academic finally绑定seq', ra2.includes('if (cap.seq === reqSeq.academic) setBtnLoading'), true);
  const rc2 = bodyOf('refreshConduct');
  eq('S4F conduct finally绑定seq', rc2.includes('if (cap.seq === reqSeq.conduct) setBtnLoading'), true);
  const hySeg2 = html.slice(html.indexOf("$('btn-hygiene')"), html.indexOf("$('btn-conduct-refresh')"));
  eq('S4F hygiene finally绑定seq(限handler)', hySeg2.includes('if (cap.seq === reqSeq.hygiene) setBtnLoading'), true);
}

// --- 阶段4 第五轮：卫生展示闭环 / 过期失败回调 ---
{
  const hideFn = bodyOf('hideYwtbDisplay');
  eq('S4G hide清卫生DOM', hideFn.includes("$('hygiene-body').innerHTML = ''") && hideFn.includes("$('hygiene-meta').textContent = ''"), true);
  eq('S4G hide清操行分DOM', hideFn.includes("$('conduct-list').innerHTML = ''") && hideFn.includes("$('conduct-result').style.display = 'none'"), true);
  const sync2 = bodyOf('applySyncResult') + bodyOf('applySyncFailure');
  const hideSeg = sync2.slice(sync2.indexOf("yAct === 'hide'"), sync2.indexOf("if (yAct !== 'hide')"));
  eq('S4G 字段缺失隐藏卫生', hideSeg.includes('ywtbDisplayBlocked = true') && hideSeg.includes('hideYwtbDisplay()'), true);
  const catchSeg2 = bodyOf('applySyncFailure');
  eq('S4G getState失败隐藏卫生', catchSeg2.includes('hideYwtbDisplay()') && catchSeg2.includes('ywtbDisplayBlocked = true'), true);
  const rc3 = bodyOf('renderConduct');
  eq('S4G renderConduct受阻断门控', rc3.indexOf('if (ywtbDisplayBlocked)') >= 0 && rc3.indexOf('if (ywtbDisplayBlocked)') < rc3.indexOf("$('conduct-result').style.display = 'block'"), true);
  const ra3 = bodyOf('renderAcademic');
  eq('S4G academic catch先验stale', ra3.indexOf('cap.epoch === acctGen.jw') < ra3.lastIndexOf("showError($('jw-error2')"), true);
  const rCond = bodyOf('refreshConduct');
  eq('S4G conduct catch先验stale', rCond.indexOf('const wasValid = sessValid(cap, ywtbSess, reqSeq.conduct)') < rCond.lastIndexOf("showError($('conduct-error')"), true);
  const hySeg3 = html.slice(html.indexOf("$('btn-hygiene')"), html.indexOf("$('btn-conduct-refresh')"));
  eq('S4G hygiene catch先验stale(限handler)', hySeg3.indexOf('const wasValid = sessValid(cap, ywtbSess, reqSeq.hygiene)') < hySeg3.lastIndexOf("showError($('hygiene-error')"), true);
  // A->B 切换 establish 清卫生 DOM（限 establishYwtb 函数体）
  const est = bodyOf('establishYwtb');
  eq('S4G 切换清卫生DOM', est.includes("$('hygiene-body').innerHTML = ''"), true);
}

// --- 阶段4 第六轮：展示阻断时序（执行生产 onWaterFresh/onWaterFail） ---
eval(extract('displaySuppressed'));
eq('S4H 阻断前发出被抑制', displaySuppressed(true, 0, 1), true);
eq('S4H 阻断后新验证不抑制', displaySuppressed(true, 1, 1), false);
eq('S4H 未阻断不抑制', displaySuppressed(false, 0, 1), false);
{
  // 生产回调执行：stub 依赖后 eval 原文 onWaterFresh/onWaterFail
  let writes = [], renders = 0, notifies = 0;
  global.store = { get: (k) => k === 'history_water' ? [] : null, set: (k,v) => writes.push(k), del: () => {} };
  global.settings = { notifyAnomaly:false, notifyLow:false, notifyLogin:false, lowThreshold:10, plainConsentSd:true, plainConsentYwtb:true };
  global.totalOf = rooms => rooms.reduce((a,r)=>a+(r.meterBalance||0),0);
  global.notifyOnce = () => notifies++;
  global.setWaterStatus = () => {};
  global.renderWater = () => renders++;
  global.showError = () => {};
  global.clearSdBanners = () => {};
  global.$ = () => ({ style:{} });
  global.sdSess = {owner:'A', epoch:1, switchOwner:'', switchEpoch:0, nextEpoch:1, switchRefs:0};
  global.reqSeq = {sd:5, conduct:0, hygiene:0, academic:0};
  global.sdDisplayBlocked = true; global.sdBlockEpoch = 1;
  global.sdLoginOp = null; global.sdAuthPendingHold = false;
  eval(extract('sdLoginOpActive'));
  eval(extract('sdWaterWriteAllowed'));
  eval(extract('onWaterFresh')); eval(extract('onWaterFail'));
  const capOld = {owner:'A', epoch:1, seq:5, blockEpoch:0};
  onWaterFresh([{meterBalance:50}], capOld);
  eq('S4H 阻断后旧水电成功不写不渲染', writes.length + renders + notifies, 0);
  onWaterFail(new Error('x'), false, capOld);
  eq('S4H 阻断后旧水电失败不回显', renders, 0);
  eq('S4H 旧请求不自行解除阻断', global.sdDisplayBlocked, true);
  const capNew = {owner:'A', epoch:1, seq:5, blockEpoch:1};
  global.sdDisplayBlocked = false; // 明确重新验证后由登录回调解除
  onWaterFresh([{meterBalance:50}], capNew);
  eq('S4H 重新验证后恢复写入渲染', writes.length > 0 && renders > 0, true);
  // conduct/hygiene 抑制检查位于 establish/写缓存之前（限函数/handler）
  const rc4 = bodyOf('refreshConduct');
  eq('S4H conduct抑制先于establish', rc4.indexOf('displaySuppressed(ywtbDisplayBlocked, cap.blockEpoch, ywtbBlockEpoch)') < rc4.indexOf('establishYwtb'), true);
  const hySeg4 = html.slice(html.indexOf("$('btn-hygiene')"), html.indexOf("$('btn-conduct-refresh')"));
  eq('S4H hygiene抑制先于establish', hySeg4.indexOf('displaySuppressed(ywtbDisplayBlocked, cap.blockEpoch, ywtbBlockEpoch)') < hySeg4.indexOf('establishYwtb'), true);
}

// --- 阶段4 第七轮：阻断期间普通刷新不得绕过（执行生产回调） ---
{
  let writes2 = [], renders2 = 0, status2 = 0;
  global.store = { get: (k) => k === 'history_water' ? [] : (k === 'cache_water' ? {rooms:[{meterBalance:9}], updatedAt:1, owner:'A'} : null),
                   set: (k,v) => writes2.push(k), del: () => {} };
  global.setWaterStatus = () => status2++;
  global.renderWater = () => renders2++;
  global.showError = () => {};
  global.$ = () => ({ style:{} });
  global.sdSess = {owner:'A', epoch:1, switchOwner:'', switchEpoch:0, nextEpoch:1, switchRefs:0};
  global.reqSeq = {sd:5, conduct:0, hygiene:0, academic:0};
  global.sdDisplayBlocked = true; global.sdBlockEpoch = 1;
  global.sdLoginOp = null; global.sdAuthPendingHold = false;
  eval(extract('sdLoginOpActive'));
  eval(extract('sdWaterWriteAllowed'));
  eval(extract('onWaterFresh')); eval(extract('onWaterFail'));
  // 场景A/B：阻断期间新发起普通刷新（blockEpoch 相同）成功/失败均无副作用
  const capRefresh = {owner:'A', epoch:1, seq:5, blockEpoch:1, kind:'refresh'};
  onWaterFresh([{meterBalance:50}], capRefresh);
  eq('S4I A阻断期普通刷新成功无副作用', writes2.length + renders2 + status2, 0);
  onWaterFail(new Error('x'), false, capRefresh);
  eq('S4I B阻断期普通刷新失败不回显不更新状态', renders2 + status2, 0);
  eq('S4I 普通刷新不解除阻断', global.sdDisplayBlocked, true);
  // 场景D：阻断前发出的登录请求成功返回仍被抑制
  const capOldLogin = {owner:'A', epoch:1, seq:5, blockEpoch:0, kind:'login'};
  onWaterFresh([{meterBalance:50}], capOldLogin);
  eq('S4I D旧登录请求不能写入展示', writes2.length + renders2, 0);
  // 场景C：阻断期间重新登录验证成功（登录回调解除阻断后）正常写入渲染
  const capLogin = {owner:'A', epoch:1, seq:5, blockEpoch:1, kind:'login'};
  global.sdDisplayBlocked = false;
  onWaterFresh([{meterBalance:50}], capLogin);
  eq('S4I C重新登录后恢复写入渲染', writes2.length > 0 && renders2 > 0, true);
}

// --- 阶段4 第八轮：退出 pending 期间 sync 不重建会话 ---
eval(extract('syncActionWithPending'));
{
  // 生产顺序模拟：退出开始 pending+invalidate -> getState 仍返回旧账号 -> sync 决策 pending，不 establish
  for (const src of ['sd','ywtb']) {
    const sess = {owner:'A', epoch:1, switchOwner:'', switchEpoch:0, nextEpoch:1, switchRefs:0};
    let pending = true; sessInvalidate(sess);
    const act = syncActionWithPending(pending, syncOwnerAction(sess.owner, true, 'A'));
    eq('S4J ' + src + '退出pending sync不establish', act, 'pending');
    eq('S4J ' + src + '退出pending旧会话不恢复', sess.owner, '');
    pending = false; // 原生退出成功清 pending，getState 应返回空账号
    eq('S4J ' + src + '退出成功后空账号不恢复', syncActionWithPending(pending, syncOwnerAction(sess.owner, true, '')), 'none');
  }
  const sync3 = bodyOf('applySyncResult');
  eq('S4J sync水电pending门控', sync3.includes('syncActionWithPending(sdLogoutState.pending,'), true);
  eq('S4J sync一网通办pending门控', sync3.includes('syncActionWithPending(ywtbLogoutState.pending,'), true);
  eq('S4J sync pending不解除水电阻断', sync3.includes("sAct !== 'hide' && sAct !== 'pending'"), true);
  eq('S4J sync pending不解除操行分阻断', sync3.includes("yAct !== 'hide' && yAct !== 'pending'"), true);
  eq('S4J sync pending不渲染水电缓存', sync3.includes('!sdLogoutState.pending && !sdDisplayBlocked && st.shuidianLoggedIn && sdNativeAuthConfirmed(st)'), true);
  const sdOut2 = html.slice(html.indexOf("$('sd-logout')"), html.indexOf("$('sd-logout')") + 1100);
  eq('S4J 水电退出先pending后invalidate', sdOut2.indexOf('if (sdLogoutState.pending) return;') < sdOut2.indexOf('sessInvalidate(sdSess)'), true);
  eq('S4J 水电退出finally清pending', sdOut2.includes('runLogoutExclusive(sdLogoutState'), true);
  eq('S4J 水电退出失败保持阻断', sdOut2.includes('sdDisplayBlocked = true; sdBlockEpoch++;'), true);
  const cdOut2 = html.slice(html.indexOf("$('btn-conduct-logout')"), html.indexOf("$('btn-conduct-logout')") + 1200);
  eq('S4J 一网通办退出先pending后invalidate', cdOut2.indexOf('if (ywtbLogoutState.pending) return;') < cdOut2.indexOf('sessInvalidate(ywtbSess)'), true);
  eq('S4J 一网通办退出finally清pending', cdOut2.includes('runLogoutExclusive(ywtbLogoutState'), true);
  eq('S4J 一网通办退出失败保持阻断', cdOut2.includes('ywtbDisplayBlocked = true; ywtbBlockEpoch++;'), true);
}

// --- 阶段4 第九轮：退出代次与入口互斥 ---
{
  // 代次模拟（与生产 finally 同判定）：A finally 不清 B pending
  let gen = 0, pending = false;
  const genA = ++gen; pending = true;
  const genB = ++gen; pending = true;
  if (genA === gen) pending = false;
  eq('S4K 旧退出finally不清新pending', pending, true);
  if (genB === gen) pending = false;
  eq('S4K 当前退出finally清pending', pending, false);
  const rw2 = bodyOf('refreshWater');
  eq('S4K 刷新入口pending互斥先于原生', rw2.indexOf('if (sdLogoutState.pending) return;') >= 0 &&
     rw2.indexOf('if (sdLogoutState.pending) return;') < rw2.indexOf("callNative('shuidianBalance')"), true);
  const sdLogin = html.slice(html.indexOf("$('sd-login-btn')"), html.indexOf("$('sd-refresh')"));
  eq('S4K 水电登录入口pending互斥先于原生', sdLogin.indexOf('if (sdLogoutState.pending)') < sdLogin.indexOf("callNative('shuidianLogin'"), true);
  const rc5 = bodyOf('refreshConduct');
  eq('S4K 操行分入口pending互斥先于原生', rc5.indexOf('if (ywtbLogoutState.pending)') < rc5.indexOf("callNative('conductFetch'"), true);
  const hySeg5 = html.slice(html.indexOf("$('btn-hygiene')"), html.indexOf("$('btn-conduct-refresh')"));
  eq('S4K 卫生入口pending互斥先于原生', hySeg5.indexOf('if (ywtbLogoutState.pending)') < hySeg5.indexOf("callNative('hygieneFetch'"), true);
  const sdOut3 = html.slice(html.indexOf("$('sd-logout')"), html.indexOf("$('sd-logout')") + 1200);
  eq('S4K 水电退出互斥拒绝重复', sdOut3.includes('if (sdLogoutState.pending) return;'), true);
  const cdOut3 = html.slice(html.indexOf("$('btn-conduct-logout')"), html.indexOf("$('btn-conduct-logout')") + 1300);
  eq('S4K 一网通办退出互斥拒绝重复', cdOut3.includes('if (ywtbLogoutState.pending) return;'), true);
  eq('S4K 两通道状态独立', html.includes('const sdLogoutState') && html.includes('const ywtbLogoutState'), true);
}

// --- 阶段4 第十轮：退出互斥异步交错（可控 Promise 执行生产协调函数） ---
eval('async ' + extract('runLogoutExclusive'));
global.__asyncTests = [ (async () => {
  const defer = () => { let r, j; const p = new Promise((res, rej) => { r = res; j = rej; }); return {p, r, j}; };
  // 重复退出拒绝，原生只调用一次；pending 期间登录被拒（入口 guard 同判定）
  const st1 = {pending:false, gen:0}; let calls = 0; const d1 = defer();
  const first = runLogoutExclusive(st1, () => { calls++; return d1.p; });
  const second = await runLogoutExclusive(st1, () => { calls++; return Promise.resolve(); });
  eq('S4L 重复退出被拒绝', second, 'rejected');
  eq('S4L 原生logout只调用一次', calls, 1);
  eq('S4L pending期间登录入口拒绝', st1.pending, true);
  d1.r(); eq('S4L 首次退出完成', await first, 'done');
  eq('S4L 退出后pending清除可登录', st1.pending, false);
  // 退出失败 fail-closed 回调执行，pending 清除
  const st2 = {pending:false, gen:0}; let failCb = 0;
  const res2 = await runLogoutExclusive(st2, () => Promise.reject(new Error('x')), () => failCb++);
  eq('S4L 退出失败回调执行', res2 + ':' + failCb + ':' + st2.pending, 'failed:1:false');
  // 两通道互不影响
  const sdSt = {pending:false, gen:0}, ywSt = {pending:false, gen:0}; const d2 = defer();
  const pSd = runLogoutExclusive(sdSt, () => d2.p);
  eq('S4L 水电pending不影响一网通办', await runLogoutExclusive(ywSt, () => Promise.resolve()), 'done');
  d2.r(); await pSd;
  // 旧 finally 不清新 pending：gen 被外部推进时 finally 不清
  const st3 = {pending:false, gen:0}; const d3 = defer();
  const p3 = runLogoutExclusive(st3, () => d3.p);
  st3.gen++; // 模拟新一轮操作代次推进
  d3.r(); await p3;
  eq('S4L 旧finally不清新pending', st3.pending, true);
})() ];

// --- 阶段4 第十一轮：旧 getState 不复活退出会话（deferred 顺序） ---
global.__asyncTests.push((async () => {
  const defer = () => { let r; const p = new Promise(res => r = res); return {p, r}; };
  // 模拟生产 sync 决策：capture gen -> await getState -> stale 判断 -> act
  async function simSync(state, getStatePromise) {
    const capSd = state.sdSyncGen, capYw = state.ywtbSyncGen;
    const st = await getStatePromise;
    const sdStale = capSd !== state.sdSyncGen, ywStale = capYw !== state.ywtbSyncGen;
    return {
      sdAct: syncActionWithPending(state.sdPending || sdStale, syncOwnerAction(state.sdOwner, 'shuidianUser' in st, st.shuidianUser)),
      ywAct: syncActionWithPending(state.ywPending || ywStale, syncOwnerAction(state.ywOwner, 'ywtbUser' in st, st.ywtbUser)),
    };
  }
  // A 水电：退出前 getState，退出完成，旧结果返回不 establish
  {
    const state = {sdSyncGen:0, ywtbSyncGen:0, sdPending:false, ywPending:false, sdOwner:'A', ywOwner:'A'};
    const d = defer(); const syncP = simSync(state, d.p);
    state.sdSyncGen++; state.sdPending = true; state.sdOwner = '';
    state.sdPending = false; // logout 完成
    d.r({shuidianUser:'A', ywtbUser:'A'});
    const r = await syncP;
    eq('S4M A旧getState不复活水电', r.sdAct, 'pending');
    eq('S4M C水电退出不误杀一网通办同步', r.ywAct, 'none');
  }
  // B 一网通办反向
  {
    const state = {sdSyncGen:0, ywtbSyncGen:0, sdPending:false, ywPending:false, sdOwner:'A', ywOwner:'A'};
    const d = defer(); const syncP = simSync(state, d.p);
    state.ywtbSyncGen++; state.ywPending = true; state.ywOwner = '';
    state.ywPending = false;
    d.r({shuidianUser:'A', ywtbUser:'A'});
    const r = await syncP;
    eq('S4M B旧getState不复活一网通办', r.ywAct, 'pending');
    eq('S4M C一网通办退出不误杀水电同步', r.sdAct, 'none');
  }
  // D 正常同步
  {
    const state = {sdSyncGen:0, ywtbSyncGen:0, sdPending:false, ywPending:false, sdOwner:'', ywOwner:''};
    const r = await simSync(state, Promise.resolve({shuidianUser:'A', ywtbUser:'A'}));
    eq('S4M D正常同步establish', r.sdAct + ':' + r.ywAct, 'establish:establish');
  }
  // E pending 期间返回
  {
    const state = {sdSyncGen:0, ywtbSyncGen:0, sdPending:false, ywPending:false, sdOwner:'A', ywOwner:'A'};
    const d = defer(); const syncP = simSync(state, d.p);
    state.sdSyncGen++; state.sdPending = true; state.sdOwner = '';
    d.r({shuidianUser:'A', ywtbUser:'A'});
    const r = await syncP;
    eq('S4M E pending期间旧结果不恢复', r.sdAct, 'pending');
  }
  const sync4 = bodyOf('coordinateSync') + bodyOf('applySyncResult');
  eq('S4M sync捕获双通道代次', sync4.includes('const capSdGen = sdSyncGen, capYwGen = ywtbSyncGen;'), true);
  eq('S4M sync按通道判stale', sync4.includes('capSdGen !== sdSyncGen || capSdSeq !== sdSyncSeq') && sync4.includes('capYwGen !== ywtbSyncGen || capYwSeq !== ywtbSyncSeq'), true);
})());

// --- 阶段4 第十二轮：过期 sync 通道完全跳过（执行生产 applySyncResult/Failure） ---
{
  const els = {};
  const mkEl = () => ({ style:{display:'block'}, innerHTML:'OLD', textContent:'OLD' });
  global.$ = id => els[id] || (els[id] = mkEl());
  let homeRenders = 0, waterRenders = 0;
  global.renderHome = () => homeRenders++;
  global.renderWater = () => waterRenders++;
  global.store = { get: () => null, set: () => {}, del: () => {} };
  global.hideYwtbDisplay = () => { global.$('conduct-result').style.display='none'; global.$('hygiene-body').innerHTML=''; };
  global.establishSd = (u,e) => { sessEstablish(global.sdSess, u, e); };
  global.establishYwtb = (u,e) => { sessEstablish(global.ywtbSess, u, e); };
  eval(extract('showError'));
  eval(extract('clearSdBanners'));
  eval(extract('restoreSdLoginBtn'));
  eval(extract('sdLoginOpActive'));
  eval(extract('sdNotePending'));
  eval(extract('sdNativeAuthConfirmed'));
  eval(extract('applySyncResult')); eval(extract('applySyncFailure'));
  const reset = () => {
    global.sdSess = {owner:'B', epoch:5, switchOwner:'', switchEpoch:0, nextEpoch:5, switchRefs:0};
    global.ywtbSess = {owner:'B', epoch:5, switchOwner:'', switchEpoch:0, nextEpoch:5, switchRefs:0};
    global.sdLogoutState = {pending:false, gen:1}; global.ywtbLogoutState = {pending:false, gen:1};
    global.sdDisplayBlocked = false; global.ywtbDisplayBlocked = false;
    global.sdBlockEpoch = 0; global.ywtbBlockEpoch = 0;
    global.reqSeq = {sd:0, conduct:0, hygiene:0, academic:0};
    global.sdLoginOp = null; global.sdLoginOpSeq = 0; global.sdAuthPendingHold = false;
    Object.keys(els).forEach(k => delete els[k]); homeRenders = 0; waterRenders = 0;
  };
  // A 水电 stale，B 会话不受影响；一网通办正常
  reset();
  applySyncResult({shuidianUser:'A', ywtbUser:'B', shuidianLoggedIn:true, sdAuthPending:false, sdPersistenceUnconfirmed:false}, {sd:true, yw:false});
  eq('S4N A水电stale不覆盖B会话', global.sdSess.owner + ':' + global.sdSess.epoch, 'B:5');
  eq('S4N A水电stale不隐藏B界面', (els['water-result'] ? els['water-result'].style.display : 'block'), 'block');
  // B 一网通办 stale
  reset();
  applySyncResult({shuidianUser:'B', ywtbUser:'A'}, {sd:false, yw:true});
  eq('S4N B一网通办stale不覆盖B会话', global.ywtbSess.owner + ':' + global.ywtbSess.epoch, 'B:5');
  eq('S4N B卫生DOM不被旧结果清', els['hygiene-body'] ? els['hygiene-body'].innerHTML : 'OLD', 'OLD');
  // D stale + sdAuthPending 不失效新会话
  reset();
  applySyncResult({shuidianUser:'A', ywtbUser:'B', sdAuthPending:true}, {sd:true, yw:false});
  eq('S4N D stale pending不失效新会话', global.sdSess.owner + ':' + global.sdDisplayBlocked, 'B:false');
  // E 旧 getState reject：stale 通道不阻断，另一通道 fail-closed
  reset();
  applySyncFailure({sd:true, yw:false});
  eq('S4N E stale水电不阻断新会话', global.sdDisplayBlocked, false);
  eq('S4N E 有效一网通办fail-closed', global.ywtbDisplayBlocked, true);
  reset();
  applySyncFailure({sd:false, yw:true});
  eq('S4N E stale一网通办不阻断', global.ywtbDisplayBlocked, false);
  eq('S4N E 有效水电fail-closed', global.sdDisplayBlocked, true);
  // F 正常同步双通道 establish
  reset(); global.sdSess.owner=''; global.ywtbSess.owner='';
  applySyncResult({shuidianUser:'A', ywtbUser:'A', shuidianLoggedIn:false, sdAuthPending:false, sdPersistenceUnconfirmed:false}, {sd:false, yw:false});
  eq('S4N F正常同步双通道establish', global.sdSess.owner + ':' + global.ywtbSess.owner, 'A:A');
  // G pending 期间旧状态不恢复
  reset(); global.sdSess.owner=''; global.sdLogoutState.pending = true;
  applySyncResult({shuidianUser:'A', ywtbUser:'B', shuidianLoggedIn:true, sdAuthPending:false, sdPersistenceUnconfirmed:false}, {sd:false, yw:false});
  eq('S4N G pending期间不恢复水电会话', global.sdSess.owner, '');
}

// --- 阶段4 第十三轮：sync 并发逆序（deferred 执行生产 coordinateSync） ---
global.__asyncTests.push((async () => {
  eval('async ' + extract('coordinateSync'));
  const defer = () => { let r, j; const p = new Promise((res, rej) => { r = res; j = rej; }); return {p, r, j}; };
  const resetSync = () => {
    global.sdSess = {owner:'', epoch:0, switchOwner:'', switchEpoch:0, nextEpoch:0, switchRefs:0};
    global.ywtbSess = {owner:'', epoch:0, switchOwner:'', switchEpoch:0, nextEpoch:0, switchRefs:0};
    global.sdLogoutState = {pending:false, gen:0}; global.ywtbLogoutState = {pending:false, gen:0};
    global.sdDisplayBlocked = false; global.ywtbDisplayBlocked = false;
    global.sdBlockEpoch = 0; global.ywtbBlockEpoch = 0;
    global.reqSeq = {sd:0, conduct:0, hygiene:0, academic:0};
    global.sdSyncGen = 0; global.ywtbSyncGen = 0; global.sdSyncSeq = 0; global.ywtbSyncSeq = 0;
  };
  // A 逆序：新先建 B，旧后返 A 保持 B
  resetSync();
  const dOld = defer(), dNew = defer();
  const pOld = coordinateSync(() => dOld.p);
  const pNew = coordinateSync(() => dNew.p);
  dNew.r({shuidianUser:'B', ywtbUser:'B', shuidianLoggedIn:false, sdAuthPending:false, sdPersistenceUnconfirmed:false}); await pNew;
  dOld.r({shuidianUser:'A', ywtbUser:'A', shuidianLoggedIn:false, sdAuthPending:false, sdPersistenceUnconfirmed:false}); await pOld;
  eq('S4O A逆序旧结果不覆盖B', global.sdSess.owner + ':' + global.ywtbSess.owner, 'B:B');
  // D 退出前 getState 退出后返回不复活
  resetSync(); global.sdSess.owner = 'A';
  const dD = defer(); const pD = coordinateSync(() => dD.p);
  global.sdSyncGen++; global.sdSess.owner = '';
  dD.r({shuidianUser:'A', ywtbUser:'A', shuidianLoggedIn:false, sdAuthPending:false, sdPersistenceUnconfirmed:false}); await pD;
  eq('S4O D退出后旧getState不复活水电', global.sdSess.owner, '');
  eq('S4O E一网通办仍可establish', global.ywtbSess.owner, 'A');
  // F 旧 reject 不阻断新会话
  resetSync();
  const dF1 = defer(), dF2 = defer();
  const pF1 = coordinateSync(() => dF1.p);
  const pF2 = coordinateSync(() => dF2.p);
  dF2.r({shuidianUser:'B', ywtbUser:'B', shuidianLoggedIn:false, sdAuthPending:false, sdPersistenceUnconfirmed:false}); await pF2;
  dF1.j(new Error('old')); await pF1;
  eq('S4O F旧reject不阻断新会话', global.sdDisplayBlocked + ':' + global.ywtbDisplayBlocked + ':' + global.sdSess.owner, 'false:false:B');
  // F 有效 reject fail-closed
  resetSync();
  await coordinateSync(() => Promise.reject(new Error('x')));
  eq('S4O F有效reject双通道fail-closed', global.sdDisplayBlocked + ':' + global.ywtbDisplayBlocked, 'true:true');
  // G 普通同步有效
  resetSync();
  await coordinateSync(() => Promise.resolve({shuidianUser:'A', ywtbUser:'A', shuidianLoggedIn:false, sdAuthPending:false, sdPersistenceUnconfirmed:false}));
  eq('S4O G普通同步establish', global.sdSess.owner + ':' + global.ywtbSess.owner, 'A:A');
})());

// --- 阶段4 修订：P0-1 水电刷新状态释放 / P0-2 getState不绕过阻断 / P2 换号失败（可控 Promise 执行生产函数） ---
const __prevAsyncTests = (global.__asyncTests || []).slice();
global.__asyncTests.push((async () => {
  await Promise.all(__prevAsyncTests);
  const defer = () => { let r, j; const p = new Promise((res, rej) => { r = res; j = rej; }); return { p, r, j }; };
  const mkBtn = (text) => {
    const classes = new Set();
    return {
      style: { display: 'block' }, innerHTML: '', textContent: text || '', value: '', checked: true,
      disabled: false, dataset: {},
      classList: {
        add: c => classes.add(c),
        remove: c => classes.delete(c),
        contains: c => classes.has(c),
      },
    };
  };

  let els = {};
  let mem = {};
  let waterRenders = [];
  let homeRenders = 0;
  let conductRenders = 0;
  let nativeHandler = async () => ({});

  const resetEnv = () => {
    els = {
      'sd-refresh': mkBtn('刷新余额'),
      'sd-login-btn': mkBtn('登录并查余额'),
      'sd-user': mkBtn(''),
      'sd-pass': mkBtn(''),
      'sd-remember': mkBtn(''),
      'sd-error': mkBtn(''),
      'sd-error2': mkBtn(''),
      'water-result': mkBtn(''),
      'water-login': mkBtn(''),
      'history-card': mkBtn(''),
      'ywtb-user': mkBtn(''),
      'ywtb-pass': mkBtn(''),
      'ywtb-remember': mkBtn(''),
      'btn-conduct': mkBtn('查询操行分'),
      'conduct-error': mkBtn(''),
      'conduct-result': mkBtn(''),
      'conduct-login': mkBtn(''),
      'conduct-list': mkBtn(''),
      'conduct-meta': mkBtn(''),
      'hygiene-body': mkBtn(''),
      'hygiene-meta': mkBtn(''),
      'hygiene-error': mkBtn(''),
    };
    mem = {};
    waterRenders = [];
    homeRenders = 0;
    conductRenders = 0;
    global.$ = id => els[id] || (els[id] = mkBtn(''));
    global.store = {
      get: (k, d) => (k in mem ? mem[k] : d),
      set: (k, v) => { mem[k] = v; },
      del: k => { delete mem[k]; },
    };
    global.settings = { notifyAnomaly: false, notifyLow: false, notifyLogin: false, notifyGrade: false, lowThreshold: 10, plainConsentSd: true, plainConsentYwtb: true };
    global.totalOf = rooms => (rooms || []).reduce((a, r) => a + (parseFloat(r.meterBalance) || 0) + (parseFloat(r.walletBalance) || 0), 0);
    global.notifyOnce = () => {};
    global.setWaterStatus = (ok, msg) => { mem.status_water = { ok, msg, at: Date.now() }; };
    global.renderWater = (rooms, fromCache) => {
      waterRenders.push({ rooms, fromCache, owner: global.sdSess.owner });
      els['water-result'].style.display = 'block';
      els['water-login'].style.display = 'none';
    };
    global.renderHome = () => { homeRenders++; };
    global.renderConduct = (records, fromCache) => {
      if (global.ywtbDisplayBlocked) { global.hideYwtbDisplay(); return; }
      conductRenders++;
      els['conduct-result'].style.display = 'block';
      els['conduct-login'].style.display = 'none';
    };
    global.parseConduct = data => JSON.parse(data);
    global.Native = { requestNotifyPermission: () => {} };
    global.callNative = (...args) => nativeHandler(...args);
    global.sdSess = { owner: 'A', epoch: 1, switchOwner: '', switchEpoch: 0, nextEpoch: 1, switchRefs: 0 };
    global.ywtbSess = { owner: 'A', epoch: 1, switchOwner: '', switchEpoch: 0, nextEpoch: 1, switchRefs: 0 };
    global.sdLogoutState = { pending: false, gen: 0 };
    global.ywtbLogoutState = { pending: false, gen: 0 };
    global.sdDisplayBlocked = false;
    global.ywtbDisplayBlocked = false;
    global.sdBlockEpoch = 0;
    global.ywtbBlockEpoch = 0;
    global.sdSyncGen = 0;
    global.ywtbSyncGen = 0;
    global.sdSyncSeq = 0;
    global.ywtbSyncSeq = 0;
    global.reqSeq = { sd: 0, conduct: 0, hygiene: 0, academic: 0 };
    global.refreshing = false;
    global.lastRefreshAt = 0;
    global.sdRefreshSeq = 0;
    global.sdLoginOp = null;
    global.sdLoginOpSeq = 0;
    global.sdAuthPendingHold = false;
  };

  eval(extract('setBtnLoading'));
  eval(extract('showError'));
  eval(extract('clearSdBanners'));
  eval(extract('sdLoginFailReason'));
  eval(extract('restoreSdLoginBtn'));
  eval(extract('sdLoginOpActive'));
  eval(extract('sdLoginOpIs'));
  eval(extract('beginSdLoginOp'));
  eval(extract('markSdLoginNativeIssued'));
  eval(extract('endSdLoginOp'));
  eval(extract('restoreSdLoginBtnForOp'));
  eval(extract('sdNotePending'));
  eval(extract('sdNativeAuthConfirmed'));
  eval(extract('sdRefreshBlockedByLogin'));
  eval(extract('sdWaterWriteAllowed'));
  eval('async ' + extract('sdConfirmNativeOwner'));
  eval('async ' + extract('sdReconcilePendingAfterLogin'));
  eval(extract('hideYwtbDisplay'));
  eval(extract('releaseSdRefresh'));
  global.releaseSdRefresh = releaseSdRefresh;
  eval(extract('establishSd'));
  global.establishSd = establishSd;
  eval(extract('establishYwtb'));
  global.establishYwtb = establishYwtb;
  eval(extract('onWaterFresh'));
  eval(extract('onWaterFail'));
  eval(extract('plainGate'));
  global.PLAIN_SRC = { sd: { name: '水电', host: 'hnydsd.189jxt.com', consent: 'plainConsentSd', off: 'srcSdOff' }, ywtb: { name: '操行分', host: 'ywtb.hnxyjf.com', consent: 'plainConsentYwtb', off: 'srcYwtbOff' } };
  eval(extract('ensurePlainConsent'));
  eval('async ' + extract('refreshWater'));
  eval(extract('plainGate')); eval(extract('ensurePlainConsent'));
  eval('async ' + extract('loginShuidian'));
  eval('async ' + extract('logoutShuidian'));
  eval('async ' + extract('refreshConduct'));
  eval(extract('applySyncResult'));
  eval(extract('applySyncFailure'));
  eval('async ' + extract('coordinateSync'));

  // ===== P0-1A: 正常刷新完成释放锁与按钮 =====
  resetEnv();
  {
    const d = defer();
    nativeHandler = (fn) => {
      if (fn === 'shuidianBalance') return d.p;
      if (fn === 'getState') return Promise.resolve({ shuidianUser: 'A', sdAuthPending: false, sdPersistenceUnconfirmed: false, shuidianLoggedIn: true });
      return Promise.resolve({});
    };
    const p = refreshWater(false);
    eq('P0-1A 刷新中refreshing为true', global.refreshing, true);
    eq('P0-1A 刷新中按钮禁用loading', els['sd-refresh'].disabled && els['sd-refresh'].classList.contains('loading'), true);
    d.r({ rooms: [{ meterBalance: 42 }] });
    await p;
    eq('P0-1A 完成后refreshing释放', global.refreshing, false);
    eq('P0-1A 完成后按钮恢复', !els['sd-refresh'].disabled && !els['sd-refresh'].classList.contains('loading'), true);
    eq('P0-1A 完成后缓存归属A', mem.cache_water && mem.cache_water.owner, 'A');
  }

  // ===== P0-1B: 刷新中登录，刷新锁立即释放，旧刷新返回不破坏新刷新锁 =====
  resetEnv();
  {
    const dRef1 = defer(), dLogin = defer(), dRef2 = defer();
    let balCalls = 0;
    nativeHandler = (fn) => {
      if (fn === 'shuidianBalance') return (++balCalls === 1 ? dRef1.p : dRef2.p);
      if (fn === 'shuidianLogin') return dLogin.p;
      if (fn === 'getState') return Promise.resolve({ shuidianUser: global.sdSess.owner || 'A', sdAuthPending: false, sdPersistenceUnconfirmed: false, shuidianLoggedIn: true });
      return Promise.resolve({});
    };
    const pRef1 = refreshWater(false);
    eq('P0-1B 旧刷新启动锁定', global.refreshing, true);

    els['sd-user'].value = 'A'; els['sd-pass'].value = 'pw';
    const pLogin = loginShuidian();
    eq('P0-1B 刷新中登录立即释放refreshing', global.refreshing, false);
    eq('P0-1B 刷新中登录立即恢复刷新按钮', !els['sd-refresh'].disabled && !els['sd-refresh'].classList.contains('loading'), true);

    dLogin.r({ rooms: [{ meterBalance: 60 }] });
    await pLogin;

    // 登录后启动新刷新，再让旧刷新 settle（不应释放新刷新锁）
    const pRef2 = refreshWater(false);
    eq('P0-1B 新刷新启动锁定', global.refreshing, true);
    eq('P0-1B 新刷新按钮loading', els['sd-refresh'].disabled && els['sd-refresh'].classList.contains('loading'), true);

    dRef1.r({ rooms: [{ meterBalance: 11 }] });
    await pRef1;
    eq('P0-1B 旧刷新返回不释放新刷新锁', global.refreshing, true);
    eq('P0-1B 旧刷新返回不破坏新刷新按钮loading', els['sd-refresh'].disabled && els['sd-refresh'].classList.contains('loading'), true);
    eq('P0-1B 旧刷新不覆盖登录后缓存', mem.cache_water.rooms[0].meterBalance, 60);

    dRef2.r({ rooms: [{ meterBalance: 65 }] });
    await pRef2;
    eq('P0-1B 新刷新完成后释放锁', global.refreshing, false);
    eq('P0-1B 新刷新完成后恢复按钮', !els['sd-refresh'].disabled && !els['sd-refresh'].classList.contains('loading'), true);
    eq('P0-1B 新刷新写入最新缓存', mem.cache_water.rooms[0].meterBalance, 65);
  }

  // ===== P0-1C: 刷新中退出，刷新锁立即释放，旧刷新失败/成功不遗留锁 =====
  resetEnv();
  {
    const dRef1 = defer(), dOut = defer();
    nativeHandler = (fn) => fn === 'shuidianBalance' ? dRef1.p : dOut.p;
    const pRef1 = refreshWater(false);
    eq('P0-1C 刷新中锁定', global.refreshing, true);
    const pOut = logoutShuidian();
    eq('P0-1C 退出立即释放refreshing', global.refreshing, false);
    eq('P0-1C 退出立即恢复按钮', !els['sd-refresh'].disabled && !els['sd-refresh'].classList.contains('loading'), true);
    dOut.r({});
    await pOut;
    dRef1.j(new Error('net'));
    await pRef1;
    eq('P0-1C 旧刷新reject后不遗留锁', global.refreshing, false);
    eq('P0-1C 旧刷新reject无缓存写入', mem.cache_water === undefined, true);
  }

  // ===== P0-1D: 刷新中切换账号（sync establish B），锁立即释放，旧A刷新不破坏B新刷新 =====
  resetEnv();
  {
    const dRefA = defer(), dRefB = defer();
    let n = 0;
    nativeHandler = (fn) => {
      if (fn === 'getState') return Promise.resolve({ shuidianUser: global.sdSess.owner || 'B', sdAuthPending: false, sdPersistenceUnconfirmed: false, shuidianLoggedIn: true });
      return (++n === 1 ? dRefA.p : dRefB.p);
    };
    const pRefA = refreshWater(false);
    eq('P0-1D A刷新中锁定', global.refreshing, true);

    applySyncResult({ shuidianUser: 'B', ywtbUser: 'A', shuidianLoggedIn: false, sdAuthPending: false, sdPersistenceUnconfirmed: false }, { sd: false, yw: false });
    eq('P0-1D sync切号B后owner为B', global.sdSess.owner, 'B');
    eq('P0-1D sync切号B立即释放刷新锁', global.refreshing, false);
    eq('P0-1D sync切号B立即恢复按钮', !els['sd-refresh'].disabled, true);

    const pRefB = refreshWater(false);
    eq('P0-1D B新刷新可正常启动', global.refreshing, true);
    dRefA.r({ rooms: [{ meterBalance: 99 }] });
    await pRefA;
    eq('P0-1D 旧A刷新不释放B刷新锁', global.refreshing, true);
    eq('P0-1D 旧A刷新不写缓存', mem.cache_water === undefined, true);

    dRefB.r({ rooms: [{ meterBalance: 25 }] });
    await pRefB;
    eq('P0-1D B刷新完成后释放锁', global.refreshing, false);
    eq('P0-1D B缓存归属B', mem.cache_water && mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'B:25');
  }

  // ===== P0-1E: reqSeq.sd 被推进未显式释放时，旧刷新自身结束仍兜底释放且不卡死 =====
  resetEnv();
  {
    const dRef = defer();
    nativeHandler = (fn) => fn === 'getState'
      ? Promise.resolve({ shuidianUser: 'A', sdAuthPending: false, sdPersistenceUnconfirmed: false, shuidianLoggedIn: true })
      : dRef.p;
    const pRef = refreshWater(false);
    global.reqSeq.sd++; // 模拟仅推进序号未显式释放
    dRef.r({ rooms: [{ meterBalance: 10 }] });
    await pRef;
    eq('P0-1E reqSeq推进后旧刷新兜底释放refreshing', global.refreshing, false);
    eq('P0-1E reqSeq推进后按钮恢复', !els['sd-refresh'].disabled, true);
  }

  // ===== P0-2A: getState 失败 -> getState 成功且同账号（none）不得自动解除阻断 =====
  resetEnv();
  {
    mem.cache_water = { rooms: [{ meterBalance: 50 }], updatedAt: 1000, owner: 'A' };
    mem.cache_conduct = { records: [{ score: 90 }], updatedAt: 1000, owner: 'A' };
    await coordinateSync(() => Promise.reject(new Error('getState fail')));
    eq('P0-2A getState失败建立双通道阻断', global.sdDisplayBlocked + ':' + global.ywtbDisplayBlocked, 'true:true');

    await coordinateSync(() => Promise.resolve({ shuidianUser: 'A', ywtbUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false }));
    eq('P0-2A 同账号getState成功不解除水电阻断', global.sdDisplayBlocked, true);
    eq('P0-2A 同账号getState成功不解除一网通办阻断', global.ywtbDisplayBlocked, true);
    eq('P0-2A 同账号getState成功不渲染水电缓存', waterRenders.length, 0);
    eq('P0-2A 同账号getState成功保持隐藏DOM', els['water-result'].style.display + ':' + els['conduct-result'].style.display, 'none:none');
  }

  // ===== P0-2B: getState 失败 -> getState 成功但账号变化（A -> B）不得自动解除阻断 =====
  resetEnv();
  {
    mem.cache_water = { rooms: [{ meterBalance: 50 }], updatedAt: 1000, owner: 'A' };
    mem.cache_conduct = { records: [{ score: 90 }], updatedAt: 1000, owner: 'A' };
    mem.cache_hygiene = { text: 'A卫生', updatedAt: 1000, owner: 'A' };
    await coordinateSync(() => Promise.reject(new Error('getState fail')));
    eq('P0-2B getState失败建立阻断', global.sdDisplayBlocked + ':' + global.ywtbDisplayBlocked, 'true:true');

    await coordinateSync(() => Promise.resolve({ shuidianUser: 'B', ywtbUser: 'B', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false }));
    eq('P0-2B 换号getState成功仍维持水电阻断', global.sdDisplayBlocked, true);
    eq('P0-2B 换号getState成功仍维持一网通办阻断', global.ywtbDisplayBlocked, true);
    eq('P0-2B 换号同步清理A旧缓存', (mem.cache_water === undefined) + ':' + (mem.cache_conduct === undefined) + ':' + (mem.cache_hygiene === undefined), 'true:true:true');
    eq('P0-2B 换号getState成功不渲染水电', waterRenders.length, 0);
    eq('P0-2B 换号getState成功保持隐藏DOM', els['water-result'].style.display + ':' + els['conduct-result'].style.display, 'none:none');
  }

  // ===== P0-2C: 阻断期间普通刷新不得绕过阻断且不卡死 =====
  resetEnv();
  {
    await coordinateSync(() => Promise.reject(new Error('getState fail')));
    nativeHandler = () => Promise.resolve({ rooms: [{ meterBalance: 77 }] });
    await refreshWater(false);
    eq('P0-2C 阻断期普通刷新不解除阻断', global.sdDisplayBlocked, true);
    eq('P0-2C 阻断期普通刷新不写缓存', mem.cache_water === undefined, true);
    eq('P0-2C 阻断期普通刷新不渲染', waterRenders.length, 0);
    eq('P0-2C 阻断期普通刷新释放锁', global.refreshing, false);
  }

  // ===== P0-2D: 阻断期间重新登录成功，仅解除对应授权通道 =====
  resetEnv();
  {
    await coordinateSync(() => Promise.reject(new Error('getState fail')));
    eq('P0-2D 初始双通道均阻断', global.sdDisplayBlocked + ':' + global.ywtbDisplayBlocked, 'true:true');

    els['sd-user'].value = 'A'; els['sd-pass'].value = 'ok';
    nativeHandler = (fn) => {
      if (fn === 'shuidianLogin') return Promise.resolve({ rooms: [{ meterBalance: 88 }] });
      if (fn === 'conductFetch') return Promise.resolve({ data: JSON.stringify([{ score: 95 }]) });
      if (fn === 'getState') return Promise.resolve({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false });
      return Promise.resolve({});
    };
    await loginShuidian();
    eq('P0-2D 水电重登成功解除水电阻断', global.sdDisplayBlocked, false);
    eq('P0-2D 水电重登不影响一网通办阻断', global.ywtbDisplayBlocked, true);
    eq('P0-2D 水电重登恢复渲染与缓存', waterRenders.length > 0 && mem.cache_water.owner === 'A', true);

    els['ywtb-user'].value = 'A'; els['ywtb-pass'].value = 'ok';
    await refreshConduct();
    eq('P0-2D 操行分重登成功解除一网通办阻断', global.ywtbDisplayBlocked, false);
    eq('P0-2D 操行分重登恢复渲染与缓存', conductRenders > 0 && mem.cache_conduct.owner === 'A', true);
  }

  // ===== P0-2E: 双通道一边阻断、一边正常（完全独立） + pending/hide 维持阻断 =====
  resetEnv();
  {
    mem.cache_water = { rooms: [{ meterBalance: 55 }], updatedAt: 1000, owner: 'A' };
    // 仅水电阻断，一网通办正常
    applySyncFailure({ sd: false, yw: true });
    eq('P0-2E 仅水电阻断一网通办正常', global.sdDisplayBlocked + ':' + global.ywtbDisplayBlocked, 'true:false');
    applySyncResult({ shuidianUser: 'A', ywtbUser: 'B', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false }, { sd: false, yw: false });
    eq('P0-2E 普通getState后水电仍阻断一网通办正常', global.sdDisplayBlocked + ':' + global.ywtbDisplayBlocked, 'true:false');
    eq('P0-2E 一网通办正常完成owner同步B', global.ywtbSess.owner, 'B');
    eq('P0-2E 水电阻断不渲染缓存', waterRenders.length, 0);

    // 反向：仅一网通办阻断，水电正常
    resetEnv();
    mem.cache_water = { rooms: [{ meterBalance: 55 }], updatedAt: 1000, owner: 'A' };
    applySyncFailure({ sd: true, yw: false });
    eq('P0-2E 仅一网通办阻断水电正常', global.sdDisplayBlocked + ':' + global.ywtbDisplayBlocked, 'false:true');
    applySyncResult({ shuidianUser: 'A', ywtbUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false }, { sd: false, yw: false });
    eq('P0-2E 普通getState后一网通办仍阻断水电正常', global.sdDisplayBlocked + ':' + global.ywtbDisplayBlocked, 'false:true');
    eq('P0-2E 水电正常渲染缓存', waterRenders.length, 1);

    // pending 与 hide 维持阻断
    global.sdDisplayBlocked = true; global.sdLogoutState.pending = true;
    applySyncResult({ shuidianUser: 'A', ywtbUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false }, { sd: false, yw: false });
    eq('P0-2E pending维持阻断', global.sdDisplayBlocked, true);
    global.sdLogoutState.pending = false;
    applySyncResult({ ywtbUser: 'A' }, { sd: false, yw: false }); // shuidianUser 字段缺失 -> hide
    eq('P0-2E hide维持阻断', global.sdDisplayBlocked, true);
  }

  // ===== P2: 水电换号失败（A -> B，B 登录失败）执行路径验证 =====
  resetEnv();
  {
    mem.cache_water = { rooms: [{ meterBalance: 88 }], updatedAt: 1000, owner: 'A' };
    mem.history_water = [{ t: 1000, total: 88, owner: 'A' }];
    els['water-result'].style.display = 'block';
    els['sd-user'].value = 'B'; els['sd-pass'].value = 'wrong';
    nativeHandler = (fn) => {
      if (fn === 'shuidianLogin') return Promise.reject(new Error('密码错误'));
      if (fn === 'shuidianBalance') return Promise.resolve({ rooms: [{ meterBalance: 86 }] });
      if (fn === 'getState') return Promise.resolve({ shuidianUser: 'A', sdAuthPending: false, sdPersistenceUnconfirmed: false, shuidianLoggedIn: true });
      return Promise.resolve({});
    };

    await loginShuidian();
    eq('P2 B失败后A会话仍有效(owner+epoch)', global.sdSess.owner + ':' + global.sdSess.epoch, 'A:1');
    eq('P2 B失败后switch事务清理', global.sdSess.switchOwner + ':' + global.sdSess.switchRefs, ':0');
    eq('P2 B失败后A缓存归属不变', mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'A:88');
    eq('P2 B失败后历史归属不变', mem.history_water[0].owner + ':' + mem.history_water.length, 'A:1');
    eq('P2 B失败后不显示A数据冒充B', els['water-result'].style.display + ':' + waterRenders.length, 'none:0');
    eq('P2 B失败显示未切换提示', els['sd-error'].textContent.includes('新账号登录失败') && els['sd-error'].textContent.includes('未切换'), true);

    // 恢复路径1（非阻断态）：syncLoginStates/applySyncResult 或 refreshWater 恢复旧账号 A 展示
    applySyncResult({ shuidianUser: 'A', ywtbUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false }, { sd: false, yw: true });
    eq('P2 非阻断态sync恢复A缓存展示', waterRenders.length === 1 && waterRenders[0].owner === 'A' && els['water-result'].style.display === 'block', true);
    await refreshWater(false);
    eq('P2 非阻断态refreshWater按A刷新成功', mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'A:86');

    // 恢复路径2（阻断态下 B 换号失败）：仍维持阻断，需 A 明确重登成功才恢复
    global.sdDisplayBlocked = true; global.sdBlockEpoch++;
    els['water-result'].style.display = 'none';
    waterRenders = [];
    els['sd-user'].value = 'B'; els['sd-pass'].value = 'wrong';
    await loginShuidian();
    eq('P2 阻断态B失败仍维持阻断且不展示A', global.sdDisplayBlocked + ':' + els['water-result'].style.display + ':' + waterRenders.length, 'true:none:0');
    eq('P2 阻断态B失败A会话与缓存归属仍为A', global.sdSess.owner + ':' + mem.cache_water.owner, 'A:A');
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'okA';
    nativeHandler = (fn) => fn === 'shuidianLogin' ? Promise.resolve({ rooms: [{ meterBalance: 85 }] }) : Promise.resolve({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false });
    await loginShuidian();
    eq('P2 阻断态A重登成功解除阻断并恢复展示', global.sdDisplayBlocked + ':' + els['water-result'].style.display + ':' + mem.cache_water.owner, 'false:block:A');
  }

  // ===== 定点验证：syncLoginStates 真实入口，同账号 getState 不得解除阻断 =====
  eval('async ' + extract('syncLoginStates'));
  eval(extract('jwRecoverLogoutNeeded'));
  eval(extract('rememberJwNativeState'));
  eval(extract('updateJwRecoverUi'));
  global.jwRefreshBlocked = false;
  global.jwLastNativeState = null;
  global.jwRecoverCleaning = false;
  global.renderLxtBalance = () => {};
  resetEnv();
  {
    mem.cache_water = { rooms: [{ meterBalance: 50 }], updatedAt: 1000, owner: 'A' };
    els['water-result'].style.display = 'block';
    nativeHandler = (fn) => {
      if (fn === 'getState') return Promise.reject(new Error('getState fail'));
      if (fn === 'lxtState') return Promise.resolve({ loggedIn: false });
      return Promise.resolve({});
    };
    await syncLoginStates();
    eq('定点 syncLoginStates失败建立水电阻断', global.sdDisplayBlocked, true);
    eq('定点 syncLoginStates失败隐藏水电', els['water-result'].style.display, 'none');

    nativeHandler = (fn) => {
      if (fn === 'getState') return Promise.resolve({ shuidianUser: 'A', ywtbUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false });
      if (fn === 'lxtState') return Promise.resolve({ loggedIn: false });
      return Promise.resolve({});
    };
    waterRenders = [];
    await syncLoginStates();
    eq('定点 syncLoginStates同账号成功不解除水电阻断', global.sdDisplayBlocked, true);
    eq('定点 syncLoginStates同账号成功不渲染水电缓存', waterRenders.length, 0);
    eq('定点 syncLoginStates同账号成功保持隐藏', els['water-result'].style.display, 'none');
    eq('定点 syncLoginStates同账号成功owner仍为A', global.sdSess.owner, 'A');
  }

  // ===== 定点验证：阻断态 A 重登走生产 loginShuidian，核对 owner/epoch/序号/缓存/展示 =====
  resetEnv();
  {
    mem.cache_water = { rooms: [{ meterBalance: 88 }], updatedAt: 1000, owner: 'A' };
    await coordinateSync(() => Promise.reject(new Error('getState fail')));
    eq('定点 A重登前已阻断', global.sdDisplayBlocked, true);
    const beforeOwner = global.sdSess.owner;
    const beforeEpoch = global.sdSess.epoch;
    const beforeSeq = global.reqSeq.sd;
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'okA';
    let loginCalls = 0;
    nativeHandler = (fn, user) => {
      if (fn === 'shuidianLogin') { loginCalls++; return Promise.resolve({ rooms: [{ meterBalance: 85 }] }); }
      if (fn === 'getState') return Promise.resolve({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false });
      return Promise.resolve({});
    };
    waterRenders = [];
    await loginShuidian();
    eq('定点 A重登调用了生产登录原生入口', loginCalls, 1);
    eq('定点 A重登后owner仍为A', global.sdSess.owner, 'A');
    eq('定点 A重登前owner为A', beforeOwner, 'A');
    eq('定点 A同账号重登epoch不变', global.sdSess.epoch, beforeEpoch);
    eq('定点 A重登推进reqSeq.sd', global.reqSeq.sd > beforeSeq, true);
    eq('定点 A重登解除水电阻断', global.sdDisplayBlocked, false);
    eq('定点 A重登缓存归属A', mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'A:85');
    eq('定点 A重登恢复水电展示', els['water-result'].style.display + ':' + (waterRenders.length > 0), 'block:true');
    eq('定点 A重登后refreshing未卡住', global.refreshing, false);
  }

  // ===== 定点验证：A 刷新期间用登录入口切换到 B =====
  resetEnv();
  {
    const dA = defer(), dLogin = defer(), dB = defer();
    let bal = 0;
    nativeHandler = (fn) => {
      if (fn === 'shuidianBalance') return (++bal === 1 ? dA.p : dB.p);
      if (fn === 'shuidianLogin') return dLogin.p;
      if (fn === 'getState') return Promise.resolve({ shuidianUser: global.sdSess.owner || 'B', sdAuthPending: false, sdPersistenceUnconfirmed: false, shuidianLoggedIn: true });
      return Promise.resolve({});
    };
    mem.cache_water = { rooms: [{ meterBalance: 88 }], updatedAt: 1000, owner: 'A' };
    const pA = refreshWater(false);
    eq('定点 切号前A刷新占用', global.refreshing, true);
    const aSeq = global.sdRefreshSeq;
    els['sd-user'].value = 'B'; els['sd-pass'].value = 'pwB';
    const pLogin = loginShuidian();
    eq('定点 A刷新期间登录B立即释放refreshing', global.refreshing, false);
    eq('定点 A刷新期间登录B立即恢复按钮', !els['sd-refresh'].disabled, true);
    dLogin.r({ rooms: [{ meterBalance: 30 }] });
    await pLogin;
    eq('定点 登录B成功后owner为B', global.sdSess.owner, 'B');
    eq('定点 登录B成功后缓存归属B', mem.cache_water && mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'B:30');

    const pB = refreshWater(false);
    eq('定点 B刷新已开始并占用', global.refreshing, true);
    const bSeq = global.sdRefreshSeq;
    eq('定点 B刷新序号不同于A', bSeq !== aSeq && bSeq === global.reqSeq.sd, true);
    dA.r({ rooms: [{ meterBalance: 99 }] });
    await pA;
    eq('定点 旧A刷新返回不释放B的refreshing', global.refreshing, true);
    eq('定点 旧A刷新返回不改B的刷新序号', global.sdRefreshSeq, bSeq);
    eq('定点 旧A刷新返回按钮仍loading', els['sd-refresh'].disabled && els['sd-refresh'].classList.contains('loading'), true);
    eq('定点 旧A刷新不把缓存写回A', mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'B:30');

    dB.r({ rooms: [{ meterBalance: 25 }] });
    await pB;
    eq('定点 B刷新完成后释放refreshing', global.refreshing, false);
    eq('定点 B刷新完成后缓存归属B', mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'B:25');
  }

  // ===== 定点验证：A 刷新期间退出，旧请求成功返回也不遗留 refreshing =====
  resetEnv();
  {
    const dRef = defer(), dOut = defer();
    nativeHandler = (fn) => fn === 'shuidianBalance' ? dRef.p : dOut.p;
    mem.cache_water = { rooms: [{ meterBalance: 88 }], updatedAt: 1000, owner: 'A' };
    const pRef = refreshWater(false);
    eq('定点 退出前A刷新占用', global.refreshing, true);
    const pOut = logoutShuidian();
    eq('定点 A刷新期间退出立即释放refreshing', global.refreshing, false);
    dOut.r({});
    await pOut;
    dRef.r({ rooms: [{ meterBalance: 77 }] });
    await pRef;
    eq('定点 退出后旧刷新成功返回不遗留refreshing', global.refreshing, false);
    eq('定点 退出后旧刷新成功返回不写缓存', mem.cache_water === undefined, true);
    eq('定点 退出后按钮恢复', !els['sd-refresh'].disabled, true);
  }

  // ===== 定点验证：请求失效且没有新刷新接手时，旧请求结束必须释放 refreshing =====
  resetEnv();
  {
    const dRef = defer();
    nativeHandler = (fn) => fn === 'getState'
      ? Promise.resolve({ shuidianUser: 'A', sdAuthPending: false, sdPersistenceUnconfirmed: false, shuidianLoggedIn: true })
      : dRef.p;
    const pRef = refreshWater(false);
    eq('定点 失效前刷新占用', global.refreshing, true);
    global.reqSeq.sd++;
    eq('定点 序号失效后锁仍由旧请求持有', global.refreshing, true);
    dRef.j(new Error('stale'));
    await pRef;
    eq('定点 失效旧请求结束后refreshing释放', global.refreshing, false);
    eq('定点 失效旧请求结束后按钮恢复', !els['sd-refresh'].disabled, true);
    nativeHandler = (fn) => fn === 'getState'
      ? Promise.resolve({ shuidianUser: 'A', sdAuthPending: false, sdPersistenceUnconfirmed: false, shuidianLoggedIn: true })
      : Promise.resolve({ rooms: [{ meterBalance: 12 }] });
    global.lastRefreshAt = 0;
    await refreshWater(false);
    eq('定点 释放后可以再次刷新', mem.cache_water && mem.cache_water.rooms[0].meterBalance, 12);
    eq('定点 再次刷新完成后释放', global.refreshing, false);
  }
})());

// --- 阶段4 定点修订：P0 阻断期同账号登录失败不回显 / P1 一网通办切换双视图立即隐藏 / P1 loading 收尾（执行生产函数与生产 handler） ---
const __prevAsyncTests2 = (global.__asyncTests || []).slice();
global.__asyncTests.push((async () => {
  await Promise.all(__prevAsyncTests2);
  const defer = () => { let r, j; const p = new Promise((res, rej) => { r = res; j = rej; }); return { p, r, j }; };
  const mkEl = (text) => {
    const classes = new Set();
    const listeners = {};
    return {
      style: { display: 'block' }, innerHTML: '', textContent: text || '', value: '', checked: true,
      disabled: false, dataset: {}, _listeners: listeners,
      classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) },
      addEventListener: (ev, fn) => { listeners[ev] = fn; },
    };
  };
  // 从生产原文提取匿名 handler：marker 之后的 async (...) => { ... }
  function extractArrow(marker) {
    const i = html.indexOf(marker);
    if (i < 0) throw new Error('missing ' + marker);
    const arrow = html.indexOf('=>', i);
    const j = html.indexOf('{', arrow);
    let depth = 0;
    for (let k = j; k < html.length; k++) {
      if (html[k] === '{') depth++;
      if (html[k] === '}' && --depth === 0) return 'async () => ' + html.slice(j, k + 1);
    }
    throw new Error('unbalanced ' + marker);
  }
  let els = {}, mem = {}, waterRenders = [], nativeHandler = async () => ({});
  const resetEnv = () => {
    els = {}; mem = {}; waterRenders = [];
    global.$ = id => els[id] || (els[id] = mkEl(''));
    ['sd-refresh','sd-login-btn','sd-user','sd-pass','sd-remember','sd-error','sd-error2','water-result','water-login','history-card',
     'ywtb-user','ywtb-pass','ywtb-remember','btn-conduct','conduct-error','conduct-result','conduct-login','conduct-list','conduct-meta',
     'btn-hygiene','hygiene-body','hygiene-meta','hygiene-error',
     'jw-body','jw-meta','jw-error2','jw-result','jw-login','jw-pass','jw-user','jw-sync','jw-refresh'].forEach(id => { els[id] = mkEl(''); });
    global.store = { get: (k, d) => (k in mem ? mem[k] : d), set: (k, v) => { mem[k] = v; }, del: k => { delete mem[k]; } };
    global.settings = { notifyAnomaly: false, notifyLow: false, notifyLogin: false, notifyGrade: false, lowThreshold: 10, plainConsentSd: true, plainConsentYwtb: true };
    global.totalOf = rooms => (rooms || []).reduce((a, r) => a + (parseFloat(r.meterBalance) || 0) + (parseFloat(r.walletBalance) || 0), 0);
    global.notifyOnce = () => {};
    global.setWaterStatus = (ok, msg) => { mem.status_water = { ok, msg, at: Date.now() }; };
    global.renderWater = (rooms, fromCache) => { waterRenders.push({ rooms, fromCache }); els['water-result'].style.display = 'block'; els['water-login'].style.display = 'none'; };
    global.renderHome = () => {};
    global.renderConduct = (records, fromCache) => {
      if (global.ywtbDisplayBlocked) { global.hideYwtbDisplay(); return; }
      els['conduct-result'].style.display = 'block'; els['conduct-login'].style.display = 'none';
      els['conduct-list'].innerHTML = 'conduct:' + JSON.stringify(records);
    };
    global.parseConduct = data => JSON.parse(data);
    global.Native = { requestNotifyPermission: () => {} };
    global.callNative = (...args) => nativeHandler(...args);
    global.sdSess = { owner: 'A', epoch: 1, switchOwner: '', switchEpoch: 0, nextEpoch: 1, switchRefs: 0 };
    global.ywtbSess = { owner: 'A', epoch: 1, switchOwner: '', switchEpoch: 0, nextEpoch: 1, switchRefs: 0 };
    global.sdLogoutState = { pending: false, gen: 0 }; global.ywtbLogoutState = { pending: false, gen: 0 };
    global.sdDisplayBlocked = false; global.ywtbDisplayBlocked = false;
    global.sdBlockEpoch = 0; global.ywtbBlockEpoch = 0;
    global.sdSyncGen = 0; global.ywtbSyncGen = 0; global.sdSyncSeq = 0; global.ywtbSyncSeq = 0;
    global.reqSeq = { sd: 0, conduct: 0, hygiene: 0, academic: 0 };
    global.acctGen = { jw: 0 }; global.jwSeqByKind = { kb: 0, exam: 0, grades: 0 }; global.jwSyncing = {};
    global.refreshing = false; global.lastRefreshAt = 0; global.sdRefreshSeq = 0;
    global.sdLoginOp = null; global.sdLoginOpSeq = 0; global.sdAuthPendingHold = false;
    global.jwOwner = 'A';
  };
  eval(extract('setBtnLoading')); eval(extract('showError'));
  eval(extract('clearSdBanners')); eval(extract('sdLoginFailReason')); eval(extract('restoreSdLoginBtn'));
  eval(extract('sdLoginOpActive')); eval(extract('sdLoginOpIs')); eval(extract('beginSdLoginOp'));
  eval(extract('markSdLoginNativeIssued')); eval(extract('endSdLoginOp')); eval(extract('restoreSdLoginBtnForOp'));
  eval(extract('sdNotePending')); eval(extract('sdNativeAuthConfirmed')); eval(extract('sdRefreshBlockedByLogin')); eval(extract('sdWaterWriteAllowed'));
  eval('async ' + extract('sdConfirmNativeOwner')); eval('async ' + extract('sdReconcilePendingAfterLogin'));
  eval(extract('hideYwtbDisplay'));
  eval(extract('releaseSdRefresh')); global.releaseSdRefresh = releaseSdRefresh;
  eval(extract('establishSd')); global.establishSd = establishSd;
  eval(extract('establishYwtb')); global.establishYwtb = establishYwtb;
  eval(extract('onWaterFresh')); eval(extract('onWaterFail'));
  eval('async ' + extract('refreshWater'));
  eval(extract('plainGate')); eval(extract('ensurePlainConsent'));
  eval('async ' + extract('loginShuidian'));
  eval('async ' + extract('refreshConduct'));
  eval(extract('applySyncResult')); eval(extract('applySyncFailure'));
  eval('async ' + extract('coordinateSync'));
  eval('async ' + extract('runLogoutExclusive'));
  const hygieneQuery = eval('(' + extractArrow("$('btn-hygiene').addEventListener('click'") + ')');
  const logoutYwtb = eval('(' + extractArrow("$('btn-conduct-logout').addEventListener('click'") + ')');
  const loading = id => els[id].disabled && els[id].classList.contains('loading');
  const restored = id => !els[id].disabled && !els[id].classList.contains('loading');
  const fillBothViews = () => {
    els['conduct-result'].style.display = 'block'; els['conduct-login'].style.display = 'none';
    els['conduct-list'].innerHTML = 'A操行分'; els['conduct-meta'].innerHTML = 'A操行分meta';
    els['hygiene-body'].innerHTML = 'A卫生'; els['hygiene-meta'].textContent = 'A卫生meta';
    mem.cache_conduct = { records: [{ score: 90 }], updatedAt: 1000, owner: 'A' };
    mem.cache_hygiene = { text: 'A卫生', updatedAt: 1000, owner: 'A' };
  };
  const viewsHidden = () => els['conduct-result'].style.display === 'none' && els['conduct-list'].innerHTML === '' &&
    els['hygiene-body'].innerHTML === '' && els['hygiene-meta'].textContent === '';

  // ===== P0：阻断态下同账号 A 登录失败，不得回显旧缓存 =====
  resetEnv();
  {
    mem.cache_water = { rooms: [{ meterBalance: 88 }], updatedAt: 1000, owner: 'A' };
    els['water-result'].style.display = 'block';
    await coordinateSync(() => Promise.reject(new Error('getState fail')));
    eq('修订P0 getState失败建立水电阻断', global.sdDisplayBlocked, true);
    eq('修订P0 阻断后水电DOM隐藏', els['water-result'].style.display, 'none');
    const cacheBefore = JSON.stringify(mem.cache_water);
    const writes = [];
    const origSet = global.store.set;
    global.store.set = (k, v) => { writes.push(k); origSet(k, v); };
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'wrongA';
    let loginCalls = 0;
    nativeHandler = (fn) => { if (fn === 'shuidianLogin') { loginCalls++; return Promise.reject(new Error('密码错误')); } return Promise.resolve({}); };
    waterRenders = [];
    await loginShuidian();
    global.store.set = origSet;
    eq('修订P0 同账号登录失败走了生产登录原生入口', loginCalls, 1);
    eq('修订P0 同账号登录失败后阻断仍存在', global.sdDisplayBlocked, true);
    eq('修订P0 同账号登录失败后水电DOM仍隐藏', els['water-result'].style.display, 'none');
    eq('修订P0 同账号登录失败无缓存回显', waterRenders.length, 0);
    eq('修订P0 同账号登录失败无缓存写入', writes.filter(k => k === 'cache_water').length + ':' + JSON.stringify(mem.cache_water), '0:' + cacheBefore);
    eq('修订P0 同账号登录失败owner仍为A', global.sdSess.owner, 'A');
    // 失败后只有明确登录成功才解除
    els['sd-pass'].value = 'okA';
    nativeHandler = (fn) => fn === 'shuidianLogin' ? Promise.resolve({ rooms: [{ meterBalance: 85 }] }) : Promise.resolve({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false });
    await loginShuidian();
    eq('修订P0 失败后再明确登录成功才解除阻断', global.sdDisplayBlocked + ':' + els['water-result'].style.display, 'false:block');
  }
  // 非阻断态同账号登录失败仍按原逻辑回显缓存（确认修订只收紧阻断态）
  resetEnv();
  {
    mem.cache_water = { rooms: [{ meterBalance: 88 }], updatedAt: 1000, owner: 'A' };
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'wrongA';
    nativeHandler = (fn) => fn === 'shuidianLogin' ? Promise.reject(new Error('密码错误')) : Promise.resolve({});
    await loginShuidian();
    eq('修订P0 非阻断态同账号登录失败仍回显A缓存', waterRenders.length === 1 && waterRenders[0].fromCache === true, true);
  }

  // ===== P1：一网通办切换账号时两个视图立即隐藏 =====
  resetEnv();
  {
    fillBothViews();
    const d = defer();
    nativeHandler = (fn) => fn === 'conductFetch' ? d.p : Promise.resolve({});
    els['ywtb-user'].value = 'B'; els['ywtb-pass'].value = 'pwB';
    const p = refreshConduct();
    eq('修订P1 B操行分请求进行中', loading('btn-conduct'), true);
    eq('修订P1 B操行分请求开始即隐藏操行分视图', els['conduct-result'].style.display + ':' + els['conduct-list'].innerHTML, 'none:');
    eq('修订P1 B操行分请求开始即同时清空卫生视图', els['hygiene-body'].innerHTML + ':' + els['hygiene-meta'].textContent, ':');
    eq('修订P1 B操行分请求开始即两视图均隐藏', viewsHidden(), true);
    eq('修订P1 B操行分请求进行中A持久缓存保留', mem.cache_conduct.owner + ':' + mem.cache_hygiene.owner, 'A:A');
    d.j(new Error('B密码错误'));
    await p;
    eq('修订P1 B操行分失败后两视图仍不展示A', viewsHidden(), true);
    eq('修订P1 B操行分失败后A持久缓存保留', mem.cache_conduct.owner + ':' + mem.cache_hygiene.owner, 'A:A');
    eq('修订P1 B操行分失败后A会话保留', global.ywtbSess.owner, 'A');
  }
  resetEnv();
  {
    fillBothViews();
    const d = defer();
    nativeHandler = (fn) => fn === 'hygieneFetch' ? d.p : Promise.resolve({});
    els['ywtb-user'].value = 'B'; els['ywtb-pass'].value = 'pwB';
    const p = hygieneQuery();
    eq('修订P1 B卫生请求进行中', loading('btn-hygiene'), true);
    eq('修订P1 B卫生请求开始即清空卫生视图', els['hygiene-body'].innerHTML + ':' + els['hygiene-meta'].textContent, ':');
    eq('修订P1 B卫生请求开始即同时隐藏操行分视图', els['conduct-result'].style.display + ':' + els['conduct-list'].innerHTML, 'none:');
    eq('修订P1 B卫生请求开始即两视图均隐藏', viewsHidden(), true);
    eq('修订P1 B卫生请求进行中A持久缓存保留', mem.cache_conduct.owner + ':' + mem.cache_hygiene.owner, 'A:A');
    d.j(new Error('B密码错误'));
    await p;
    eq('修订P1 B卫生失败后两视图仍不展示A', viewsHidden(), true);
    eq('修订P1 B卫生失败后A持久缓存保留', mem.cache_conduct.owner + ':' + mem.cache_hygiene.owner, 'A:A');
  }
  // 同账号查询不应触发切换隐藏
  resetEnv();
  {
    fillBothViews();
    const d = defer();
    nativeHandler = (fn) => fn === 'hygieneFetch' ? d.p : Promise.resolve({});
    els['ywtb-user'].value = 'A'; els['ywtb-pass'].value = 'pwA';
    const p = hygieneQuery();
    eq('修订P1 同账号卫生查询不隐藏操行分视图', els['conduct-result'].style.display + ':' + els['conduct-list'].innerHTML, 'block:A操行分');
    d.r({ data: JSON.stringify({ a: 1 }) });
    await p;
    eq('修订P1 同账号卫生查询完成后释放按钮', restored('btn-hygiene'), true);
  }

  // ===== P1 loading 收尾：操行分 / 卫生 退出 =====
  resetEnv();
  {
    const dC = defer(), dH = defer(), dOut = defer();
    let cN = 0;
    nativeHandler = (fn) => {
      if (fn === 'conductFetch') return (++cN === 1 ? dC.p : Promise.resolve({ data: JSON.stringify([{ score: 70 }]) }));
      if (fn === 'hygieneFetch') return dH.p;
      if (fn === 'conductLogout') return dOut.p;
      return Promise.resolve({});
    };
    els['ywtb-user'].value = 'A'; els['ywtb-pass'].value = 'pwA';
    fillBothViews();
    const pC = refreshConduct();
    const pH = hygieneQuery();
    eq('修订L 退出前操行分按钮loading', loading('btn-conduct'), true);
    eq('修订L 退出前卫生按钮loading', loading('btn-hygiene'), true);
    const pOut = logoutYwtb();
    eq('修订L 退出立即恢复操行分按钮', restored('btn-conduct'), true);
    eq('修订L 退出立即恢复卫生按钮', restored('btn-hygiene'), true);
    dOut.r({});
    await pOut;
    dC.r({ data: JSON.stringify([{ score: 91 }]) });
    dH.r({ data: JSON.stringify({ x: 1 }) });
    await pC; await pH;
    eq('修订L 退出后旧操行分返回按钮仍恢复', restored('btn-conduct'), true);
    eq('修订L 退出后旧卫生返回按钮仍恢复', restored('btn-hygiene'), true);
    eq('修订L 退出后旧请求不写缓存', (mem.cache_conduct === undefined) + ':' + (mem.cache_hygiene === undefined), 'true:true');
    // 再次操作
    els['ywtb-user'].value = 'A'; els['ywtb-pass'].value = 'pwA';
    await refreshConduct();
    eq('修订L 退出后可再次查询操行分', mem.cache_conduct && mem.cache_conduct.records[0].score, 70);
    eq('修订L 再次查询操行分完成后按钮恢复', restored('btn-conduct'), true);
  }

  // ===== P1 loading 收尾：sync 判定一网通办账号为空（invalidate） =====
  resetEnv();
  {
    const dC = defer(), dH = defer();
    nativeHandler = (fn) => fn === 'conductFetch' ? dC.p : (fn === 'hygieneFetch' ? dH.p : Promise.resolve({}));
    els['ywtb-user'].value = 'A'; els['ywtb-pass'].value = 'pwA';
    const pC = refreshConduct();
    const pH = hygieneQuery();
    eq('修订L sync失效前两按钮loading', loading('btn-conduct') && loading('btn-hygiene'), true);
    applySyncResult({ shuidianUser: 'A', ywtbUser: '' }, { sd: false, yw: false });
    eq('修订L sync失效立即恢复操行分按钮', restored('btn-conduct'), true);
    eq('修订L sync失效立即恢复卫生按钮', restored('btn-hygiene'), true);
    dC.j(new Error('stale')); dH.j(new Error('stale'));
    await pC; await pH;
    eq('修订L sync失效后旧请求结束按钮仍恢复', restored('btn-conduct') && restored('btn-hygiene'), true);
  }

  // ===== P1 loading 收尾：旧请求不能清除新请求的 loading =====
  resetEnv();
  {
    const dOld = defer(), dNew = defer(), dOut = defer();
    let n = 0;
    nativeHandler = (fn) => {
      if (fn === 'conductFetch') return (++n === 1 ? dOld.p : dNew.p);
      if (fn === 'conductLogout') return dOut.p;
      return Promise.resolve({});
    };
    els['ywtb-user'].value = 'A'; els['ywtb-pass'].value = 'pwA';
    const pOld = refreshConduct();
    const pOut = logoutYwtb(); dOut.r({}); await pOut;
    eq('修订L 退出后操行分按钮可再次操作', restored('btn-conduct'), true);
    global.ywtbSess.owner = 'A'; global.ywtbSess.epoch = ++global.ywtbSess.nextEpoch;
    els['ywtb-user'].value = 'A'; els['ywtb-pass'].value = 'pwA';  // 退出清空了密码框
    const pNew = refreshConduct();
    eq('修订L 新操行分请求进入loading', loading('btn-conduct'), true);
    dOld.r({ data: JSON.stringify([{ score: 1 }]) });
    await pOld;
    eq('修订L 旧操行分返回不清除新请求loading', loading('btn-conduct'), true);
    dNew.r({ data: JSON.stringify([{ score: 2 }]) });
    await pNew;
    eq('修订L 新操行分完成后按钮恢复', restored('btn-conduct'), true);
  }
  resetEnv();
  {
    const dOld = defer(), dNew = defer(), dOut = defer();
    let n = 0;
    nativeHandler = (fn) => {
      if (fn === 'hygieneFetch') return (++n === 1 ? dOld.p : dNew.p);
      if (fn === 'conductLogout') return dOut.p;
      return Promise.resolve({});
    };
    els['ywtb-user'].value = 'A'; els['ywtb-pass'].value = 'pwA';
    const pOld = hygieneQuery();
    const pOut = logoutYwtb(); dOut.r({}); await pOut;
    eq('修订L 退出后卫生按钮可再次操作', restored('btn-hygiene'), true);
    global.ywtbSess.owner = 'A'; global.ywtbSess.epoch = ++global.ywtbSess.nextEpoch;
    els['ywtb-user'].value = 'A'; els['ywtb-pass'].value = 'pwA';  // 退出清空了密码框
    const pNew = hygieneQuery();
    eq('修订L 新卫生请求进入loading', loading('btn-hygiene'), true);
    dOld.j(new Error('old'));
    await pOld;
    eq('修订L 旧卫生返回不清除新请求loading', loading('btn-hygiene'), true);
    dNew.r({ data: JSON.stringify({ y: 2 }) });
    await pNew;
    eq('修订L 新卫生完成后按钮恢复', restored('btn-hygiene'), true);
  }

  // ===== 学业进程：按实际 DOM 生命周期验证 =====
  resetEnv();
  {
    eval(extract('cacheVisible'));
    eval(extract('invalidateJwRequests'));
    global.fmtTime = () => 'T';
    global.esc = s => String(s);
    // jw-body 重设 innerHTML 会销毁并重建 #btn-academic（模拟浏览器行为）
    const body = els['jw-body'];
    let bodyHtml = '';
    Object.defineProperty(body, 'innerHTML', {
      get: () => bodyHtml,
      set: v => { bodyHtml = v; if (String(v).includes('id="btn-academic"')) els['btn-academic'] = mkEl('刷新学业进程'); else delete els['btn-academic']; },
    });
    eval(extract('renderAcademic'));
    eval(extract('purgeMemosFor'));
    const logoutJw = eval('(' + extractArrow("$('jw-logout').addEventListener('click'") + ')');
    eval(extract('jwRecoverLogoutNeeded'));
    eval(extract('rememberJwNativeState'));
    eval(extract('updateJwRecoverUi'));
    global.jwRefreshBlocked = false;
    global.jwLastNativeState = null;
    global.jwRecoverCleaning = false;
    global.jwGateAfter = (ev, prev) => ev !== 'login-success';
    global.clearWidgetData = () => {};
    global.store.set('jw_logout_pending', null);
    renderAcademic();
    const btn1 = els['btn-academic'];
    const dA = defer();
    nativeHandler = (fn) => fn === 'jwRenderFetch' ? dA.p : Promise.resolve({});
    const pA = btn1._listeners.click();
    eq('修订AC 学业请求中按钮loading', btn1.disabled && btn1.classList.contains('loading'), true);
    const pOut = logoutJw();
    await pOut;
    eq('修订AC 退出后学业序号失效', global.reqSeq.academic > 0, true);
    eq('修订AC 退出隐藏jw-result', els['jw-result'].style.display, 'none');
    dA.r({ html: '<x/>' });
    await pA;
    eq('修订AC 退出后旧学业请求不写缓存', mem.cache_academic === undefined, true);
    // 重新登录后显示结果并同步：refreshJw 结束时按当前分段重绘
    eq('修订AC 退出后旧学业按钮节点仍停留loading(隐藏于jw-result内)', btn1.disabled && btn1.classList.contains('loading'), true);
    els['jw-result'].style.display = 'block';
    global.jwRefreshBlocked = false;  // 登录成功解除门控（生产 login handler: jwGateAfter('login-success')）
    global.jwTab = 'academic';
    global.jwCanRefresh = () => true;
    global.jwFetchParsed = async () => ({ rows: [{ a: 1 }], courses: [] });
    global.JW_RENDER = { academic: renderAcademic, kb: () => { body.innerHTML = 'kb'; }, exam: () => { body.innerHTML = 'exam'; }, grades: () => { body.innerHTML = 'grades'; } };
    global.renderSyncPanel = () => {};
    global.pushBgSync = () => {}; global.pushWidget = () => {};
    global.notifyEvent = () => {};
    global.jwCacheVisible = () => true;
    global.jwCache = () => null;
    global.jwRequestStale = (a, b, c, d) => a !== b || c !== d;
    eval('async ' + extract('refreshJw'));
    await refreshJw(false);
    const btn2 = els['btn-academic'];
    eq('修订AC 重新显示学业页后按钮为重建节点', btn2 !== btn1, true);
    eq('修订AC 重建后的学业按钮不处于loading', !btn2.disabled && !btn2.classList.contains('loading'), true);
    // 重建按钮可再次操作；旧按钮节点已脱离 DOM
    const dB = defer();
    nativeHandler = (fn) => fn === 'jwRenderFetch' ? dB.p : Promise.resolve({});
    const pB = btn2._listeners.click();
    eq('修订AC 重建按钮可再次发起并loading', btn2.disabled && btn2.classList.contains('loading'), true);
    // 再次失效（模拟换号 invalidate），随后切换分段再回到学业：重建
    invalidateJwRequests();
    global.JW_RENDER.kb();
    renderAcademic();
    const btn3 = els['btn-academic'];
    eq('修订AC 失效后回到学业页按钮重建且未loading', btn3 !== btn2 && !btn3.disabled, true);
    dB.j(new Error('stale'));
    await pB;
    eq('修订AC 旧学业请求返回不改新按钮状态', !btn3.disabled && !btn3.classList.contains('loading'), true);
  }
})());

// --- 阶段4 定点补充：阻断期间同账号登录失败须在登录界面显示失败原因（执行生产 loginShuidian / coordinateSync / renderWater） ---
const __prevAsyncTests3 = (global.__asyncTests || []).slice();
global.__asyncTests.push((async () => {
  await Promise.all(__prevAsyncTests3);
  const mkEl = (text) => {
    const classes = new Set();
    return {
      style: { display: 'block' }, innerHTML: '', textContent: text || '', value: '', checked: true,
      disabled: false, dataset: {},
      classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) },
    };
  };
  let els = {}, mem = {}, waterRenders = [], nativeHandler = async () => ({});
  const resetEnv = () => {
    els = {}; mem = {}; waterRenders = [];
    global.$ = id => els[id] || (els[id] = mkEl(''));
    ['sd-refresh','sd-login-btn','sd-user','sd-pass','sd-remember','sd-error','sd-error2','water-result','water-login','history-card',
     'rooms','water-meta','home-water','conduct-result','conduct-login','conduct-list','conduct-meta','hygiene-body','hygiene-meta','hygiene-error'].forEach(id => { els[id] = mkEl(''); });
    global.store = { get: (k, d) => (k in mem ? mem[k] : d), set: (k, v) => { mem[k] = v; }, del: k => { delete mem[k]; } };
    global.settings = { notifyAnomaly: false, notifyLow: false, notifyLogin: false, notifyGrade: false, lowThreshold: 10, plainConsentSd: true, plainConsentYwtb: true };
    global.totalOf = rooms => (rooms || []).reduce((a, r) => a + (parseFloat(r.meterBalance) || 0) + (parseFloat(r.walletBalance) || 0), 0);
    global.notifyOnce = () => {};
    global.setWaterStatus = (ok, msg) => { mem.status_water = { ok, msg, at: Date.now() }; };
    global.renderHome = () => {};
    global.Native = { requestNotifyPermission: () => {} };
    global.callNative = (...args) => nativeHandler(...args);
    global.sdSess = { owner: 'A', epoch: 1, switchOwner: '', switchEpoch: 0, nextEpoch: 1, switchRefs: 0 };
    global.ywtbSess = { owner: 'A', epoch: 1, switchOwner: '', switchEpoch: 0, nextEpoch: 1, switchRefs: 0 };
    global.sdLogoutState = { pending: false, gen: 0 }; global.ywtbLogoutState = { pending: false, gen: 0 };
    global.sdDisplayBlocked = false; global.ywtbDisplayBlocked = false;
    global.sdBlockEpoch = 0; global.ywtbBlockEpoch = 0;
    global.sdSyncGen = 0; global.ywtbSyncGen = 0; global.sdSyncSeq = 0; global.ywtbSyncSeq = 0;
    global.reqSeq = { sd: 0, conduct: 0, hygiene: 0, academic: 0 };
    global.refreshing = false; global.lastRefreshAt = 0; global.sdRefreshSeq = 0;
    global.sdLoginOp = null; global.sdLoginOpSeq = 0; global.sdAuthPendingHold = false;
  };
  eval(extract('setBtnLoading')); eval(extract('showError'));
  eval(extract('clearSdBanners')); eval(extract('sdLoginFailReason')); eval(extract('restoreSdLoginBtn'));
  eval(extract('sdLoginOpActive')); eval(extract('sdLoginOpIs')); eval(extract('beginSdLoginOp'));
  eval(extract('markSdLoginNativeIssued')); eval(extract('endSdLoginOp')); eval(extract('restoreSdLoginBtnForOp'));
  eval(extract('sdNotePending')); eval(extract('sdNativeAuthConfirmed')); eval(extract('sdRefreshBlockedByLogin')); eval(extract('sdWaterWriteAllowed'));
  eval('async ' + extract('sdConfirmNativeOwner')); eval('async ' + extract('sdReconcilePendingAfterLogin'));
  eval(extract('hideYwtbDisplay'));
  eval(extract('releaseSdRefresh')); global.releaseSdRefresh = releaseSdRefresh;
  eval(extract('establishSd')); global.establishSd = establishSd;
  eval(extract('onWaterFresh')); eval(extract('onWaterFail'));
  eval(extract('plainGate')); eval(extract('ensurePlainConsent'));
  eval('async ' + extract('loginShuidian'));
  eval(extract('applySyncResult')); eval(extract('applySyncFailure'));
  eval('async ' + extract('coordinateSync'));
  // 生产 renderWater：会隐藏 #water-login
  global.fmtTime = () => 'T';
  global.renderHistory = () => {};
  global.esc = s => String(s);
  eval(extract('cacheVisible')); eval(extract('waterStatus'));
  eval(extract('renderWater'));
  const prodRenderWater = renderWater;
  const wrapRender = () => { waterRenders = []; global.renderWater = (rooms, fromCache) => { waterRenders.push({ rooms, fromCache }); prodRenderWater(rooms, fromCache); }; };

  resetEnv();
  {
    mem.cache_water = { rooms: [{ meterBalance: 88 }], updatedAt: 1000, owner: 'A' };
    wrapRender();
    // A 已登录并展示余额：生产 renderWater 隐藏登录面板
    renderWater(mem.cache_water.rooms, true);
    eq('补充E 展示余额后登录面板隐藏', els['water-login'].style.display + ':' + els['water-result'].style.display, 'none:block');
    await coordinateSync(() => Promise.reject(new Error('getState fail')));
    eq('补充E getState失败建立水电阻断', global.sdDisplayBlocked, true);
    eq('补充E getState失败隐藏结果区但不显示登录面板(前提)', els['water-result'].style.display + ':' + els['water-login'].style.display, 'none:none');

    const cacheBefore = JSON.stringify(mem.cache_water);
    const writes = [];
    const origSet = global.store.set;
    global.store.set = (k, v) => { writes.push(k); origSet(k, v); };
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'wrongA';
    let loginCalls = 0;
    const dLogin = (() => { let j; const p = new Promise((_, rej) => { j = rej; }); return { p, j }; })();
    nativeHandler = (fn) => { if (fn === 'shuidianLogin') { loginCalls++; return dLogin.p; } return Promise.resolve({}); };
    waterRenders = [];
    const pLogin = loginShuidian();
    eq('补充E 登录中按钮loading', els['sd-login-btn'].disabled && els['sd-login-btn'].classList.contains('loading'), true);
    dLogin.j(new Error('密码错误'));
    await pLogin;
    global.store.set = origSet;

    eq('补充E 走了生产登录原生入口', loginCalls, 1);
    eq('补充E 阻断期间同账号登录失败不回显旧缓存', waterRenders.length, 0);
    eq('补充E 阻断期间同账号登录失败结果区仍隐藏', els['water-result'].style.display, 'none');
    eq('补充E 阻断期间同账号登录失败不解除阻断', global.sdDisplayBlocked, true);
    eq('补充E 阻断期间同账号登录失败不写缓存', writes.filter(k => k === 'cache_water').length, 0);
    eq('补充E 阻断期间同账号登录失败旧缓存owner与余额不变', JSON.stringify(mem.cache_water), cacheBefore);
    eq('补充E 阻断期间同账号登录失败旧缓存owner与余额值', mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'A:88');
    eq('补充E 登录失败后登录面板可见', els['water-login'].style.display, 'block');
    eq('补充E 登录界面显示明确失败原因', els['sd-error'].textContent.includes('登录失败') && els['sd-error'].textContent.includes('密码错误'), true);
    eq('补充E 失败原因元素可见', els['sd-error'].style.display, 'block');
    eq('补充E 登录按钮恢复可用', !els['sd-login-btn'].disabled && !els['sd-login-btn'].classList.contains('loading'), true);
    eq('补充E 登录按钮文案恢复', els['sd-login-btn'].textContent, '登录并查余额');
    eq('补充E 登录失败后owner仍为A', global.sdSess.owner, 'A');

    // 普通同步成功不解除阻断
    await coordinateSync(() => Promise.resolve({ shuidianUser: 'A', ywtbUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false }));
    eq('补充E 失败后普通同步成功仍阻断且不回显', global.sdDisplayBlocked + ':' + waterRenders.length + ':' + els['water-result'].style.display, 'true:0:none');

    // 明确登录成功才解除阻断
    els['sd-pass'].value = 'okA';
    nativeHandler = (fn) => fn === 'shuidianLogin' ? Promise.resolve({ rooms: [{ meterBalance: 85 }] }) : Promise.resolve({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false });
    await loginShuidian();
    eq('补充E 明确登录成功解除阻断并展示结果', global.sdDisplayBlocked + ':' + els['water-result'].style.display + ':' + els['water-login'].style.display, 'false:block:none');
    eq('补充E 明确登录成功后缓存归属A', mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'A:85');
    eq('补充E 成功登录按钮恢复', !els['sd-login-btn'].disabled && els['sd-login-btn'].textContent === '登录并查余额', true);
  }

  // 阻断期间刷新失败仍不回显、不显示登录面板错误（本次只改登录失败路径）
  resetEnv();
  {
    mem.cache_water = { rooms: [{ meterBalance: 88 }], updatedAt: 1000, owner: 'A' };
    wrapRender();
    renderWater(mem.cache_water.rooms, true);
    await coordinateSync(() => Promise.reject(new Error('getState fail')));
    waterRenders = [];
    global.renderWater = (rooms, fromCache) => { waterRenders.push({ rooms, fromCache }); prodRenderWater(rooms, fromCache); };
    onWaterFail(new Error('refresh fail'), false, { owner: 'A', epoch: 1, seq: global.reqSeq.sd, blockEpoch: global.sdBlockEpoch, kind: 'refresh' });
    eq('补充E 阻断期间刷新失败仍不回显', waterRenders.length + ':' + els['water-result'].style.display, '0:none');
    eq('补充E 阻断期间刷新失败不解除阻断', global.sdDisplayBlocked, true);
  }
})());

// --- 阶段4 P1：教务 pending 状态下恢复退出入口 ---
{
  eq('P1 恢复按钮在登录页', html.includes('id="jw-recover-logout"') && html.indexOf('id="jw-recover-logout"') < html.indexOf('id="jw-result"'), true);
  eq('P1 恢复按钮不在结果区', html.slice(html.indexOf('id="jw-result"'), html.indexOf('id="page-water"')).includes('jw-recover-logout'), false);
  eq('P1 恢复按钮文案', html.includes('退出并清理旧凭证'), true);
  eval(extract('jwNativeCleanupConfirmed'));
  eval(extract('jwRecoverLogoutNeeded'));
  eq('P1 原生pending需要恢复', jwRecoverLogoutNeeded(null, { jwLogoutPending: true, persistenceUnconfirmed: false, jwLocal: false }), true);
  eq('P1 持久化未确认需要恢复', jwRecoverLogoutNeeded(null, { jwLogoutPending: false, persistenceUnconfirmed: true, jwLocal: false }), true);
  eq('P1 仅JS意图且原生已清理不需要恢复', jwRecoverLogoutNeeded({ at: 1 }, { jwLogoutPending: false, persistenceUnconfirmed: false, jwLocal: false }), false);
  eq('P1 仅JS意图且原生凭证仍在需要恢复', jwRecoverLogoutNeeded({ at: 1 }, { jwLogoutPending: false, persistenceUnconfirmed: false, jwLocal: true }), true);
  eq('P1 JS意图不把原生pending判成真', jwRecoverLogoutNeeded({ at: 1 }, { jwLogoutPending: false, persistenceUnconfirmed: false, jwLocal: false }), false);
  eq('P1 原生状态未知且有JS意图才恢复', jwRecoverLogoutNeeded({ at: 1 }, null), true);
  eq('P1 原生状态未知且无JS意图不误报pending', jwRecoverLogoutNeeded(null, null), false);
  eq('P1 清理确认要求原生字段齐全', jwNativeCleanupConfirmed({ jwLogoutPending: false, persistenceUnconfirmed: false }), true);
  eq('P1 pending仍在不能确认清理', jwNativeCleanupConfirmed({ jwLogoutPending: true, persistenceUnconfirmed: false }), false);
  eq('P1 字段缺失不能确认清理', jwNativeCleanupConfirmed({ ok: true }), false);
  const recoverSrc = extract('recoverJwLogout');
  eq('P1 恢复入口不检查jwRefreshBlocked', recoverSrc.includes('jwRefreshBlocked) return') || recoverSrc.includes('if (jwRefreshBlocked)'), false);
  eq('S6 恢复入口不调用无条件jwLogout', recoverSrc.includes("callNative('jwLogout')"), false);
  eq('S6 恢复流程含条件/恢复条件入口', html.includes("callNative('jwConditionalLogout'") && html.includes("callNative('jwRecoveryConditionalLogout'"), true);
  eq('S6 分类先查快照可用性', html.includes('jwAuthSnapshotAvailable !== true'), true);
  eq('S6 清理成功后复核getState', recoverSrc.includes("callNative('getState')") && html.includes('jwNativeCleanupConfirmed(st)'), true);
  eq('P1 恢复使用独立清理中标记', recoverSrc.includes('jwRecoverCleaning'), true);
  const normalLogout = html.slice(html.indexOf("$('jw-logout').addEventListener('click'"), html.indexOf("$('jw-recover-logout').addEventListener('click'"));
  eq('P1 普通退出仍受jwRefreshBlocked防抖', normalLogout.includes('if (jwRefreshBlocked) return;'), true);
}

const __prevAsyncTestsP1 = (global.__asyncTests || []).slice();
global.__asyncTests.push((async () => {
  await Promise.all(__prevAsyncTestsP1);
  const defer = () => { let r, j; const p = new Promise((res, rej) => { r = res; j = rej; }); return { p, r, j }; };
  const mkEl = (text) => {
    const classes = new Set();
    const listeners = {};
    return {
      style: { display: 'block' }, innerHTML: '', textContent: text || '', value: '', checked: true,
      disabled: false, dataset: {}, _listeners: listeners,
      classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) },
      addEventListener: (ev, fn) => { listeners[ev] = fn; },
    };
  };
  function extractArrow(marker) {
    const i = html.indexOf(marker);
    if (i < 0) throw new Error('missing ' + marker);
    const arrow = html.indexOf('=>', i);
    const j = html.indexOf('{', arrow);
    let depth = 0;
    for (let k = j; k < html.length; k++) {
      if (html[k] === '{') depth++;
      if (html[k] === '}' && --depth === 0) return 'async () => ' + html.slice(j, k + 1);
    }
    throw new Error('unbalanced ' + marker);
  }

  let els = {}, mem = {}, nativeCalls = [], nativeHandler = async () => ({});
  const resetEnv = () => {
    els = {}; mem = {}; nativeCalls = [];
    global.$ = id => els[id] || (els[id] = mkEl(''));
    ['jw-login','jw-result','jw-user','jw-pass','jw-remember','jw-error','jw-login-btn','jw-web-login-btn',
     'jw-recover-wrap','jw-recover-logout','jw-recover-panel','jw-recover-msg','jw-recover-retain',
     'jw-recover-confirm-logout','jw-recover-reread',
     'jw-logout','jw-refresh','jw-body','jw-meta','jw-error2','jw-sync'].forEach(id => {
      els[id] = mkEl('');
    });
    els['jw-login'].style.display = 'block';
    els['jw-result'].style.display = 'none';
    els['jw-recover-wrap'].style.display = 'none';
    els['jw-recover-logout'].textContent = '退出并清理旧凭证';
    els['jw-body'].innerHTML = 'OLD-TIMETABLE';
    global.store = { get: (k, d) => (k in mem ? mem[k] : d), set: (k, v) => { mem[k] = v; }, del: k => { delete mem[k]; } };
    global.callNative = (...args) => { nativeCalls.push(args[0]); return nativeHandler(...args); };
    global.Native = { requestNotifyPermission: () => {}, setWidgetData: () => {} };
    global.renderHome = () => {};
    global.clearWidgetData = () => {};
    global.refreshJw = async () => {};
    global.setJwOwner = (user) => { if (user) { global.jwOwner = user; mem.jw_owner = user; } };
    global.jwOwner = '';
    global.jwRefreshBlocked = false;
    global.jwLastNativeState = null;
    global.jwRecoverCleaning = false;
    global.jwRecoverChoice = null;
    global.jwLoginHold = true;
    global.jwSessionDataBlocked = true;
    global.jwRecoveryUnlockedThisProcess = false;
    global.jwTab = 'kb';
    global.JW_RENDER = { kb: () => { els['jw-body'].innerHTML = 'RENDERED-KB'; }, exam: () => {}, grades: () => {}, academic: () => {} };
    global.acctGen = { jw: 0 };
    global.reqSeq = { academic: 0 };
    global.jwSeqByKind = { kb: 0, exam: 0, grades: 0 };
    global.jwSyncing = {};
  };

  eval(extract('showError'));
  eval(extract('jwLogoutPending'));
  eval(extract('jwGateAfter'));
  eval(extract('jwNativeCleanupConfirmed'));
  eval(extract('jwRecoverLogoutNeeded'));
  eval(extract('rememberJwNativeState'));
  eval(extract('classifyJwRecovery'));
  eval(extract('applyJwLoginHoldButtons'));
  eval(extract('showJwRecoverEntryExplicit'));
  eval(extract('updateJwRecoverUi'));
  eval(extract('hideJwResultKeepLogin'));
  eval(extract('keepJwHoldAndBlockOldSession'));
  eval(extract('releaseJwHoldAfterConfirmedRecovery'));
  eval(extract('invalidateJwRequests'));
  eval(extract('applyJwStartupAuth'));
  eval(extract('hideJwRecoverPanel'));
  eval(extract('showJwRecoverPanel'));
  eval(extract('jwRecoveryIdentityText'));
  eval(extract('presentJwRecovery'));
  eval(extract('clearJwRecoverySessionData'));
  eval(extract('finishJwRecovery'));
  eval(extract('settleJwRecoverUi'));
  eval('async ' + extract('handleJwCleanupResult'));
  eval('async ' + extract('runJwRecoveryCleanup'));
  eval('async ' + extract('runJwConditionalCleanup'));
  eval('async ' + extract('recoverJwLogout'));
  eval('async ' + extract('retainJwRecovery'));
  eval('async ' + extract('confirmJwRecoveryLogout'));
  eval('async ' + extract('rereadJwRecovery'));
  const loginJw = eval('(' + extractArrow("$('jw-login-btn').addEventListener('click'") + ')');
  eval(extract('purgeMemosFor'));
    const logoutJw = eval('(' + extractArrow("$('jw-logout').addEventListener('click'") + ')');
  const recoverClick = () => recoverJwLogout();

  const snap = (pending, unconfirmed, identity) => ({
    jwAuthSnapshotAvailable: true, jwAuthIdentity: identity,
    jwAuthEpoch: identity ? 'epoch-1' : 'epoch-2', jwAuthNoCredentials: !identity,
    jwAuthPending: pending, jwAuthPersistenceUnconfirmed: unconfirmed,
    jwEpochMigrationFailed: false, jwAuthMigrationState: 'ok' });
  const pendingState = {
    jwLogoutPending: true, persistenceUnconfirmed: false, jwLocal: true, jwUser: '2026001',
    jwSessionReady: false, jwLoggedIn: true, ...snap(true, false, '2026001'),
  };
  const cleanState = {
    jwLogoutPending: false, persistenceUnconfirmed: false, jwLocal: false, jwUser: '',
    jwSessionReady: false, jwLoggedIn: false, ...snap(false, false, null),
  };
  const credsState = {
    jwLogoutPending: false, persistenceUnconfirmed: false, jwLocal: true, jwUser: '2026001',
    jwSessionReady: false, jwLoggedIn: true, ...snap(false, false, '2026001'),
  };

  // 1+2+10 启动/冷启动 pending：显示恢复入口，隐藏旧课表和结果区
  resetEnv();
  {
    mem.jw_logout_pending = { at: 1 };
    mem.cache_jw_kb = { owner: '2026001', courses: [{ name: '高数' }] };
    nativeHandler = (fn) => fn === 'getState' ? Promise.resolve(pendingState) : Promise.resolve({});
    applyJwStartupAuth(pendingState);
    eq('P1-1 pending启动显示恢复退出入口', els['jw-recover-wrap'].style.display, 'flex');
    eq('P1-1 pending启动停留登录页', els['jw-login'].style.display + ':' + els['jw-result'].style.display, 'block:none');
    eq('P1-2 pending时旧课表结果区不可见', els['jw-result'].style.display, 'none');
    eq('P1-2 pending时清理旧课表缓存', mem.cache_jw_kb === undefined, true);
    eq('P1-10 冷启动pending恢复入口仍可见', els['jw-recover-wrap'].style.display, 'flex');
    applyJwStartupAuth(pendingState);
    eq('P1-10 再次冷启动pending恢复入口仍可见', els['jw-recover-wrap'].style.display + ':' + els['jw-result'].style.display, 'flex:none');
  }

  // 3 jwRefreshBlocked 为 true 时点击恢复仍走恢复条件清理（S6，不降级 jwLogout）
  resetEnv();
  {
    mem.jw_logout_pending = { at: 1 };
    global.jwRefreshBlocked = true;
    global.jwLastNativeState = pendingState;
    updateJwRecoverUi();
    let logoutCalls = 0, recCalls = 0, stateReads = 0;
    nativeHandler = (fn) => {
      if (fn === 'jwLogout') { logoutCalls++; return Promise.resolve({ ok: true }); }
      if (fn === 'jwRecoveryConditionalLogout') { recCalls++; return Promise.resolve({ ok: true, result: 'cleared' }); }
      if (fn === 'getState') return Promise.resolve(stateReads++ === 0 ? pendingState : cleanState);
      return Promise.resolve({});
    };
    await recoverClick();
    eq('S6 门控关闭时恢复走恢复条件清理且不降级', recCalls + ':' + logoutCalls, '1:0');
    eq('P1-3 恢复过程未靠解除jwRefreshBlocked', global.jwRefreshBlocked, true);
  }

  // 4 清理成功且 pending 消失：恢复正常登录
  resetEnv();
  {
    mem.jw_logout_pending = { at: 1 };
    global.jwRefreshBlocked = true;
    applyJwStartupAuth(pendingState);
    let stateReads4 = 0;
    nativeHandler = (fn) => {
      if (fn === 'jwRecoveryConditionalLogout') return Promise.resolve({ ok: true, result: 'cleared' });
      if (fn === 'getState') return Promise.resolve(stateReads4++ === 0 ? pendingState : cleanState);
      if (fn === 'jwLogin') return Promise.resolve({ ok: true });
      return Promise.resolve({});
    };
    await recoverJwLogout();
    eq('P1-4 清理成功后仍停在登录页', els['jw-login'].style.display + ':' + els['jw-result'].style.display, 'block:none');
    eq('P1-4 清理成功后恢复入口隐藏', els['jw-recover-wrap'].style.display, 'none');
    eq('P1-4 清理成功后不展示旧课表', els['jw-result'].style.display, 'none');
    eq('P1-4 清理成功后错误清空', els['jw-error'].textContent, '');
    els['jw-user'].value = '2026001'; els['jw-pass'].value = 'pw';
    await loginJw();
    eq('P1-4 清理成功后可正常登录', nativeCalls.includes('jwLogin') && els['jw-result'].style.display, 'block');
  }

  // 5 清理失败：不开放登录结果页，允许再次清理
  resetEnv();
  {
    mem.jw_logout_pending = { at: 1 };
    applyJwStartupAuth(pendingState);
    let logoutCalls = 0, recCalls = 0;
    nativeHandler = (fn) => {
      if (fn === 'jwLogout') { logoutCalls++; return Promise.resolve({ ok: true }); }
      if (fn === 'jwRecoveryConditionalLogout') { recCalls++; return Promise.reject(new Error('cleanup_failed')); }
      if (fn === 'getState') return Promise.resolve(pendingState);
      if (fn === 'jwLogin') return Promise.reject(new Error('旧凭证清理未确认，请先退出后重试'));
      return Promise.resolve({});
    };
    await recoverJwLogout();
    eq('P1-5 清理失败停留登录页', els['jw-login'].style.display + ':' + els['jw-result'].style.display, 'block:none');
    eq('S6 清理失败面板显示结果码且不降级', els['jw-recover-msg'].textContent.includes('cleanup_failed') && logoutCalls === 0, true);
    eq('P1-5 清理失败恢复入口仍可重试', els['jw-recover-wrap'].style.display, 'flex');
    els['jw-user'].value = '2026001'; els['jw-pass'].value = 'pw';
    await loginJw();
    eq('P1-5 清理失败不开放结果页', els['jw-result'].style.display, 'none');
    eq('S6 清理失败登录仍被门控阻止', nativeCalls.includes('jwLogin'), false);
    await recoverJwLogout();
    eq('P1-5 失败后允许再次清理', recCalls, 2);
  }

  // 5b cleared 回报但复读 pending 仍在：不得恢复登录
  resetEnv();
  {
    applyJwStartupAuth(pendingState);
    nativeHandler = (fn) => {
      if (fn === 'jwRecoveryConditionalLogout') return Promise.resolve({ ok: true, result: 'cleared' });
      if (fn === 'getState') return Promise.resolve(pendingState);
      return Promise.resolve({});
    };
    await recoverJwLogout();
    eq('P1-5b 成功回报但pending仍在不开放结果页', els['jw-result'].style.display, 'none');
    eq('S6 pending仍在面板说明未解除门控', els['jw-recover-msg'].textContent.includes('未解除门控'), true);
    eq('P1-5b pending仍在可再次清理', els['jw-recover-wrap'].style.display, 'flex');
  }

  // 6 清理期间重复点击只产生一次有效调用
  resetEnv();
  {
    applyJwStartupAuth(pendingState);
    const d = defer();
    let recCalls = 0, stateReads6 = 0;
    nativeHandler = (fn) => {
      if (fn === 'jwRecoveryConditionalLogout') { recCalls++; return d.p; }
      if (fn === 'getState') return Promise.resolve(stateReads6++ === 0 ? pendingState : cleanState);
      return Promise.resolve({});
    };
    const p1 = recoverJwLogout();
    const p2 = recoverJwLogout();
    const p3 = recoverJwLogout();
    await Promise.resolve(); await Promise.resolve();
    eq('P1-6 清理中重复点击尚未完成首次调用', recCalls, 1);
    d.r({ ok: true, result: 'cleared' });
    await Promise.all([p1, p2, p3]);
    eq('S6 清理期间重复点击只一次恢复条件清理', recCalls, 1);
  }

  // 7 清理成功后重新登录：正常登录和退出可用
  resetEnv();
  {
    applyJwStartupAuth(pendingState);
    let stateReads7 = 0;
    nativeHandler = (fn) => {
      if (fn === 'jwRecoveryConditionalLogout') return Promise.resolve({ ok: true, result: 'cleared' });
      if (fn === 'getState') return Promise.resolve(stateReads7++ === 0 ? pendingState : cleanState);
      if (fn === 'jwLogin') return Promise.resolve({ ok: true });
      return Promise.resolve({});
    };
    await recoverJwLogout();
    els['jw-user'].value = '2026001'; els['jw-pass'].value = 'pw';
    await loginJw();
    eq('P1-7 恢复后登录进入结果页', els['jw-result'].style.display + ':' + els['jw-login'].style.display, 'block:none');
    eq('P1-7 登录成功解除刷新门控', global.jwRefreshBlocked, false);
    nativeHandler = (fn) => {
      if (fn === 'jwLogout') return Promise.resolve({ ok: true });
      if (fn === 'getState') return Promise.resolve(cleanState);
      return Promise.resolve({});
    };
    await logoutJw();
    eq('P1-7 正常退出回到登录页', els['jw-login'].style.display + ':' + els['jw-result'].style.display, 'block:none');
    eq('P1-7 正常退出后门控保持关闭', global.jwRefreshBlocked, true);
  }

  // 8 正常结果页重复点击退出：旧防抖仍有效
  resetEnv();
  {
    els['jw-login'].style.display = 'none';
    els['jw-result'].style.display = 'block';
    global.jwRefreshBlocked = false;
    global.jwLastNativeState = { jwLogoutPending: false, persistenceUnconfirmed: false, jwLocal: true };
    const d = defer();
    let logoutCalls = 0;
    nativeHandler = (fn) => {
      if (fn === 'jwLogout') { logoutCalls++; return d.p; }
      if (fn === 'getState') return Promise.resolve(cleanState);
      return Promise.resolve({});
    };
    const first = logoutJw();
    const second = logoutJw();
    eq('P1-8 普通退出首次已关门控', global.jwRefreshBlocked, true);
    d.r({ ok: true });
    await Promise.all([first, second]);
    eq('P1-8 普通退出重复点击只一次jwLogout', logoutCalls, 1);
  }

  // 9 仅有 JS 意图、没有原生 pending：按真实业务状态处理
  resetEnv();
  {
    mem.jw_logout_pending = { at: 1 };
    mem.cache_jw_kb = { owner: '2026001', courses: [{ name: '旧课表' }] };
    global.jwLoginHold = false; const jsOnlyClean = { jwLogoutPending: false, persistenceUnconfirmed: false, jwLocal: false, jwUser: '', jwSessionReady: false, ...snap(false, false, null) };
    applyJwStartupAuth(jsOnlyClean);
    eq('P1-9 仅JS意图不把原生pending当成仍在', global.jwLastNativeState.jwLogoutPending, false);
    eq('P1-9 仅JS意图且原生已清理不显示恢复入口', els['jw-recover-wrap'].style.display, 'none');
    eq('P1-9 仅JS意图仍隐藏结果区避免旧课表', els['jw-result'].style.display, 'none');
    let loginCalls = 0;
    nativeHandler = (fn) => {
      if (fn === 'jwLogin') { loginCalls++; return Promise.resolve({ ok: true }); }
      return Promise.resolve(jsOnlyClean);
    };
    els['jw-user'].value = '2026001'; els['jw-pass'].value = 'pw';
    await loginJw();
    eq('P1-9 原生已清理时允许登录', els['jw-result'].style.display, 'block');
    eq('P1-9 登录请求确实调用一次', loginCalls, 1);
    eq('P1-9 登录成功后解除jwRefreshBlocked', global.jwRefreshBlocked, false);
    eq('P1-9 登录成功后恢复按钮隐藏', els['jw-recover-wrap'].style.display, 'none');
    eq('P1-9 登录成功后不重新显示旧课表缓存', mem.cache_jw_kb === undefined, true);
  }
  resetEnv();
  {
    mem.jw_logout_pending = { at: 1 };
    const jsOnlyCredsRemain = credsState;
    applyJwStartupAuth(jsOnlyCredsRemain);
    eq('P1-9 仅JS意图但原生凭证仍在需要恢复清理', els['jw-recover-wrap'].style.display, 'flex');
    eq('P1-9 凭证仍在时不展示结果区', els['jw-result'].style.display, 'none');
    let logoutCalls = 0, cleanupCalls = 0;
    nativeHandler = (fn) => {
      if (fn === 'jwLogout') { logoutCalls++; return Promise.resolve({ ok: true }); }
      if (fn === 'jwConditionalLogout' || fn === 'jwRecoveryConditionalLogout') { cleanupCalls++; return Promise.resolve({ ok: true, result: 'cleared' }); }
      if (fn === 'getState') return Promise.resolve(jsOnlyCredsRemain);
      return Promise.resolve({});
    };
    global.currentPage = 'course'; // 面板只在登录页显示
    await recoverJwLogout();
    eq('S6 凭证残留旧格式意图进分支4面板不自动清理',
      els['jw-recover-panel'].style.display === 'block' && cleanupCalls === 0 && logoutCalls === 0, true);
    await retainJwRecovery();
    eq('S6 分支4选项1保留后意图删除且不清理', !mem.jw_logout_pending && cleanupCalls === 0, true);
    eq('P1-9 恢复后以原生getState确认pending消失', global.jwLastNativeState.jwLogoutPending, false);
    applyJwStartupAuth(cleanState);
    eq('P1-9 残留JS意图在下次启动不重新显示恢复入口', els['jw-recover-wrap'].style.display, 'none');
    eq('P1-9 残留JS意图在下次启动仍不展示旧课表', els['jw-result'].style.display, 'none');
  }
})());

// --- 水电：错误横幅生命周期与登录失败反馈 ---
const __prevAsyncTestsWater = (global.__asyncTests || []).slice();
global.__asyncTests.push((async () => {
  await Promise.all(__prevAsyncTestsWater);
  const defer = () => { let r, j; const p = new Promise((res, rej) => { r = res; j = rej; }); return { p, r, j }; };
  const mkEl = (text) => {
    const classes = new Set();
    return {
      style: { display: 'block' }, innerHTML: '', textContent: text || '', value: '', checked: true,
      disabled: false, dataset: {},
      classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) },
    };
  };
  let els = {}, mem = {}, waterRenders = [], nativeHandler = async () => ({});
  const resetEnv = () => {
    els = {}; mem = {}; waterRenders = [];
    global.$ = id => els[id] || (els[id] = mkEl(''));
    ['sd-refresh','sd-login-btn','sd-user','sd-pass','sd-remember','sd-error','sd-error2','water-result','water-login','history-card',
     'rooms','water-meta'].forEach(id => { els[id] = mkEl(''); });
    els['sd-error'].style.display = 'none';
    els['sd-error2'].style.display = 'none';
    els['water-login'].style.display = 'block';
    els['water-result'].style.display = 'none';
    els['sd-login-btn'].textContent = '登录并查余额';
    global.store = { get: (k, d) => (k in mem ? mem[k] : d), set: (k, v) => { mem[k] = v; }, del: k => { delete mem[k]; } };
    global.settings = { notifyAnomaly: false, notifyLow: false, notifyLogin: false, notifyGrade: false, lowThreshold: 10, plainConsentSd: true, plainConsentYwtb: true };
    global.totalOf = rooms => (rooms || []).reduce((a, r) => a + (parseFloat(r.meterBalance) || 0) + (parseFloat(r.walletBalance) || 0), 0);
    global.notifyOnce = () => {};
    global.setWaterStatus = (ok, msg) => { mem.status_water = { ok, msg, at: Date.now() }; };
    global.renderWater = (rooms, fromCache) => {
      waterRenders.push({ rooms, fromCache, owner: global.sdSess.owner });
      els['water-result'].style.display = 'block';
      els['water-login'].style.display = 'none';
      els['rooms'].innerHTML = 'BAL:' + ((rooms[0] && rooms[0].meterBalance) || '');
    };
    global.renderHome = () => {};
    global.renderHistory = () => { els['history-card'].style.display = 'block'; };
    global.notifyCalls = [];
    global.notifyOnce = (kind, id, title, body) => { global.notifyCalls.push({ kind, id, title, body }); };
    global.Native = { requestNotifyPermission: () => {}, notify: (id, title, body) => { global.notifyCalls.push({ id, title, body }); } };
    global.callNative = (...args) => nativeHandler(...args);
    global.sdSess = { owner: 'A', epoch: 1, switchOwner: '', switchEpoch: 0, nextEpoch: 1, switchRefs: 0 };
    global.ywtbSess = { owner: '', epoch: 0, switchOwner: '', switchEpoch: 0, nextEpoch: 0, switchRefs: 0 };
    global.sdLogoutState = { pending: false, gen: 0 };
    global.sdDisplayBlocked = false;
    global.sdBlockEpoch = 0;
    global.sdSyncGen = 0;
    global.reqSeq = { sd: 0, conduct: 0, hygiene: 0, academic: 0 };
    global.refreshing = false; global.lastRefreshAt = 0; global.sdRefreshSeq = 0;
    global.sdLoginOp = null; global.sdLoginOpSeq = 0; global.sdAuthPendingHold = false;
    global.bindSettings = () => {};
    global.rememberJwNativeState = () => {};
    global.applyJwStartupAuth = () => false;
    global.renderConduct = () => {};
    global.refreshJw = async () => {};
    global.pushBgSync = () => {};
    global.pushWidget = () => {};
  };
  eval(extract('setBtnLoading'));
  eval(extract('showError'));
  eval(extract('clearSdBanners'));
  eval(extract('sdLoginFailReason'));
  eval(extract('restoreSdLoginBtn'));
  eval(extract('sdLoginOpActive'));
  eval(extract('sdLoginOpIs'));
  eval(extract('beginSdLoginOp'));
  eval(extract('markSdLoginNativeIssued'));
  eval(extract('endSdLoginOp'));
  eval(extract('restoreSdLoginBtnForOp'));
  eval(extract('sdNotePending'));
  eval(extract('sdNativeAuthConfirmed'));
  eval(extract('sdRefreshBlockedByLogin'));
  eval(extract('sdWaterWriteAllowed'));
  eval('async ' + extract('sdConfirmNativeOwner'));
  eval('async ' + extract('sdReconcilePendingAfterLogin'));
  eval(extract('applySdStartupBanners'));
  eval(extract('captureSdStartup'));
  eval(extract('sdStartupStale'));
  eval(extract('applySdStartup'));
  eval('async ' + extract('bootApp'));
  eval(extract('releaseSdRefresh')); global.releaseSdRefresh = releaseSdRefresh;
  eval(extract('establishSd')); global.establishSd = establishSd;
  eval(extract('onWaterFresh')); eval(extract('onWaterFail'));
  eval('async ' + extract('refreshWater'));
  eval(extract('plainGate')); eval(extract('ensurePlainConsent'));
  eval('async ' + extract('loginShuidian'));
  eval(extract('onNetworkOnline'));
  eval('async ' + extract('logoutShuidian'));
  eval('async ' + extract('runLogoutExclusive'));
  eval(extract('displaySuppressed'));
  eval(extract('cacheVisible'));
  eval(extract('applySyncResult'));
  eval(extract('applySyncFailure'));
  eval('async ' + extract('coordinateSync'));
  eval('async ' + extract('syncLoginStates'));
  eval(extract('rememberJwNativeState'));
  eval(extract('updateJwRecoverUi'));
  eval(extract('jwLogoutPending'));
  eval(extract('jwGateAfter'));
  global.jwRefreshBlocked = false;
  global.jwLastNativeState = null;
  global.renderLxtBalance = () => {};
  global.settings.autoRefresh = true;

  const loginOk = (user, bal) => {
    els['sd-user'].value = user; els['sd-pass'].value = 'ok';
    nativeHandler = (fn) => fn === 'shuidianLogin' ? Promise.resolve({ rooms: [{ meterBalance: bal }] }) : Promise.resolve({ shuidianUser: user, shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false });
    return loginShuidian();
  };

  // 1 A 刷新失败后切到 B：A 的失败横幅消失
  resetEnv();
  {
    await loginOk('A', 88);
    nativeHandler = () => Promise.reject(new Error('网络断开'));
    global.lastRefreshAt = 0; global.refreshing = false;
    await refreshWater(false);
    eq('W1 输入:A刷新失败后sd-error2有A失败文案', els['sd-error2'].textContent.includes('网络断开'), true);
    const dB = defer();
    els['sd-user'].value = 'B'; els['sd-pass'].value = 'pwB';
    nativeHandler = (fn) => fn === 'shuidianLogin' ? dB.p : Promise.resolve({});
    const pB = loginShuidian();
    eq('W1 预期:切到B开始后A失败横幅消失', els['sd-error2'].textContent + ':' + els['sd-error'].textContent, ':');
    dB.j(new Error('B密码错误'));
    await pB;
    eq('W1 实际:切到B后A失败横幅不再保留', els['sd-error2'].textContent.includes('网络断开'), false);
  }

  // 2 A 刷新失败后退出：横幅清空
  resetEnv();
  {
    await loginOk('A', 88);
    nativeHandler = () => Promise.reject(new Error('网络断开'));
    global.lastRefreshAt = 0; global.refreshing = false;
    await refreshWater(false);
    eq('W2 输入:退出前sd-error2仍显示A刷新失败', els['sd-error2'].style.display + ':' + els['sd-error2'].textContent.includes('网络断开'), 'block:true');
    nativeHandler = () => Promise.resolve({});
    await logoutShuidian();
    eq('W2 预期/实际:退出后sd-error与sd-error2均清空', els['sd-error'].textContent + ':' + els['sd-error2'].textContent + ':' + els['sd-error'].style.display + ':' + els['sd-error2'].style.display, '::none:none');
  }

  // 3 B 登录成功：A 的旧失败横幅不再显示
  resetEnv();
  {
    await loginOk('A', 88);
    nativeHandler = () => Promise.reject(new Error('网络断开'));
    global.lastRefreshAt = 0; global.refreshing = false;
    await refreshWater(false);
    els['sd-user'].value = 'B'; els['sd-pass'].value = 'okB';
    nativeHandler = (fn) => fn === 'shuidianLogin' ? Promise.resolve({ rooms: [{ meterBalance: 30 }] }) : Promise.resolve({});
    await loginShuidian();
    eq('W3 预期/实际:B登录成功后A旧失败横幅不再显示', els['sd-error2'].textContent.includes('网络断开') + ':' + els['sd-error'].textContent + ':' + global.sdSess.owner, 'false::B');
  }

  // 4 登录成功经 onWaterFresh 清除 #sd-error2
  resetEnv();
  {
    els['sd-error2'].textContent = '刷新失败，显示的是缓存：旧错误';
    els['sd-error2'].style.display = 'block';
    global.sdSess = { owner: '', epoch: 0, switchOwner: '', switchEpoch: 0, nextEpoch: 0, switchRefs: 0 };
    await loginOk('A', 66);
    eq('W4 预期/实际:登录成功经onWaterFresh清除sd-error2', els['sd-error2'].textContent + ':' + els['sd-error2'].style.display, ':none');
    const freshSrc = extract('onWaterFresh');
    eq('W4 onWaterFresh成功路径清除sd-error2', freshSrc.includes("showError($('sd-error2'), '')"), true);
  }

  // 5 当前有效登录密码错误：#sd-error 显示真实原因（含退出后路径）
  resetEnv();
  {
    await loginOk('A', 88);
    nativeHandler = () => Promise.resolve({});
    await logoutShuidian();
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'wrong';
    nativeHandler = (fn) => fn === 'shuidianLogin' ? Promise.reject(new Error('水电登录失败：账号或密码不对')) : Promise.resolve({});
    await loginShuidian();
    eq('W5 预期/实际:退出后错误密码登录页显示真实原因', els['water-login'].style.display + ':' + els['sd-error'].style.display + ':' + els['sd-error'].textContent.includes('账号或密码不对'), 'block:block:true');
    eq('W5 退出后错误密码不回显旧余额', els['water-result'].style.display + ':' + waterRenders.filter(x => x.fromCache).length, 'none:0');
  }

  // 5b 原生未返回错误原因
  resetEnv();
  {
    global.sdSess = { owner: '', epoch: 0, switchOwner: '', switchEpoch: 0, nextEpoch: 0, switchRefs: 0 };
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'wrong';
    nativeHandler = (fn) => fn === 'shuidianLogin' ? Promise.reject(new Error('')) : Promise.resolve({});
    await loginShuidian();
    eq('W5b 预期/实际:无错误详情时显示固定文案', els['sd-error'].textContent, '登录失败，未收到有效错误详情');
    eq('W5b 无错误详情时横幅可见', els['sd-error'].style.display, 'block');
  }

  // 6 登录失败且无缓存：不显示旧余额
  resetEnv();
  {
    global.sdSess = { owner: '', epoch: 0, switchOwner: '', switchEpoch: 0, nextEpoch: 0, switchRefs: 0 };
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'wrong';
    nativeHandler = (fn) => fn === 'shuidianLogin' ? Promise.reject(new Error('密码错误')) : Promise.resolve({});
    waterRenders = [];
    await loginShuidian();
    eq('W6 预期/实际:无缓存登录失败不显示旧余额', waterRenders.length + ':' + els['water-result'].style.display + ':' + (els['rooms'].innerHTML || ''), '0:none:');
    eq('W6 无缓存登录失败仍显示真实原因', els['sd-error'].textContent.includes('密码错误'), true);
  }

  // 7 阻断期间有旧缓存的登录失败：不回显缓存
  resetEnv();
  {
    mem.cache_water = { rooms: [{ meterBalance: 88 }], updatedAt: 1000, owner: 'A' };
    mem.history_water = [{ t: 1000, total: 88, owner: 'A' }];
    global.sdDisplayBlocked = true; global.sdBlockEpoch = 1;
    els['water-result'].style.display = 'none';
    els['water-login'].style.display = 'block';
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'wrongA';
    nativeHandler = (fn) => fn === 'shuidianLogin' ? Promise.reject(new Error('密码错误')) : Promise.resolve({});
    waterRenders = [];
    await loginShuidian();
    eq('W7 预期/实际:阻断且有旧缓存时登录失败不回显缓存', waterRenders.length + ':' + els['water-result'].style.display + ':' + global.sdDisplayBlocked, '0:none:true');
    eq('W7 阻断登录失败显示真实原因', els['sd-error'].textContent.includes('密码错误') && els['water-login'].style.display === 'block', true);
    eq('W7 阻断登录失败旧缓存仍保留但不展示', mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'A:88');
  }

  // 8 账号已切换后旧登录请求失败：不得覆盖新账号错误
  resetEnv();
  {
    await loginOk('A', 88);
    const dOld = defer();
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'wrongA';
    nativeHandler = (fn) => fn === 'shuidianLogin' ? dOld.p : Promise.resolve({});
    const pOld = loginShuidian();
    const dB = defer();
    els['sd-user'].value = 'B'; els['sd-pass'].value = 'wrongB';
    nativeHandler = (fn) => fn === 'shuidianLogin' ? dB.p : Promise.resolve({});
    const pB = loginShuidian();
    dB.j(new Error('B真实失败原因'));
    await pB;
    eq('W8 输入:新账号B失败后显示B的错误', els['sd-error'].textContent.includes('B真实失败原因'), true);
    dOld.j(new Error('A旧请求失败原因'));
    await pOld;
    eq('W8 预期/实际:旧登录失败不覆盖新账号错误', els['sd-error'].textContent.includes('B真实失败原因') && !els['sd-error'].textContent.includes('A旧请求失败原因'), true);
  }

  // 9 连续点击登录：旧请求 finally 不得清掉更新的按钮或错误状态
  resetEnv();
  {
    global.sdSess = { owner: '', epoch: 0, switchOwner: '', switchEpoch: 0, nextEpoch: 0, switchRefs: 0 };
    const d1 = defer(), d2 = defer();
    let calls = 0;
    nativeHandler = (fn) => {
      if (fn !== 'shuidianLogin') return Promise.resolve({});
      calls++;
      return calls === 1 ? d1.p : d2.p;
    };
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'wrong';
    const p1 = loginShuidian();
    const p2 = loginShuidian();
    const secondEpoch = global.sdSess.switchEpoch;
    const secondSeq = global.reqSeq.sd;
    const ownerAfterSecond = global.sdSess.owner;
    const epochAfterSecond = global.sdSess.epoch;
    eq('W9 第二次请求发出后记录epoch', secondEpoch > 0, true);
    eq('W9 第二次请求发出后记录请求序号', secondSeq, 2);
    eq('W9 输入:第二次登录进行中按钮保持loading', els['sd-login-btn'].disabled && els['sd-login-btn'].classList.contains('loading'), true);
    d1.j(new Error('第一次失败'));
    await p1;
    eq('W9 第一次失败后第二次请求仍然有效', sessValid({ owner: 'A', epoch: secondEpoch, seq: secondSeq }, global.sdSess, global.reqSeq.sd), true);
    eq('W9 预期:旧请求结束后新请求按钮仍loading', els['sd-login-btn'].disabled + ':' + els['sd-login-btn'].textContent, 'true:登录中…');
    eq('W9 旧请求结束后不提前写出过期错误', els['sd-error'].textContent.includes('第一次失败'), false);
    eq('W9 第一次请求没有写入错误', els['sd-error'].textContent, '');
    eq('W9 旧请求不得修改新请求的会话owner', global.sdSess.owner, ownerAfterSecond);
    eq('W9 旧请求不得修改新请求的会话epoch', global.sdSess.epoch, epochAfterSecond);
    eq('W9 旧请求不得改掉第二次请求序号', global.reqSeq.sd, secondSeq);
    d2.j(new Error('第二次真实失败'));
    await p2;
    eq('W9 实际:新请求失败显示新错误且按钮恢复', els['sd-error'].textContent.includes('第二次真实失败') + ':' + els['sd-login-btn'].disabled + ':' + els['sd-login-btn'].textContent, 'true:false:登录并查余额');
    eq('W9 第二次失败后按钮loading class恢复', els['sd-login-btn'].classList.contains('loading'), false);
    eq('W9 第二次失败后会话仍未被旧请求改写', global.sdSess.owner + ':' + global.sdSess.epoch, ownerAfterSecond + ':' + epochAfterSecond);
  }

  // 10 冷启动：必须跑生产 bootApp，检查真实展示与会话结果
  resetEnv();
  {
    global.sdSess = { owner: '', epoch: 0, switchOwner: '', switchEpoch: 0, nextEpoch: 0, switchRefs: 0 };
    els['sd-error'].textContent = '上一进程登录失败';
    els['sd-error'].style.display = 'block';
    els['sd-error2'].textContent = '刷新失败，显示的是缓存：上一进程';
    els['sd-error2'].style.display = 'block';
    mem.status_water = { ok: false, msg: '上一进程失败', at: 1 };
    mem.cache_water = { rooms: [{ meterBalance: 88 }], updatedAt: 1000, owner: 'A' };
    nativeHandler = (fn) => fn === 'getState'
      ? Promise.resolve({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false, sdSessionReady: false, sdLocal: false, ywtbUser: '' })
      : Promise.resolve({});
    waterRenders = [];
    await bootApp();
    eq('W10 预期/实际:冷启动不恢复上一进程临时错误横幅', els['sd-error'].textContent + ':' + els['sd-error2'].textContent + ':' + els['sd-error'].style.display + ':' + els['sd-error2'].style.display, '::none:none');
    eq('W10 普通冷启动确认owner后可展示同账号缓存', global.sdSess.owner + ':' + (waterRenders.length > 0) + ':' + els['water-result'].style.display, 'A:true:block');
  }

  resetEnv();
  {
    global.sdSess = { owner: '', epoch: 0, switchOwner: '', switchEpoch: 0, nextEpoch: 0, switchRefs: 0 };
    mem.cache_water = { rooms: [{ meterBalance: 88 }], updatedAt: 1000, owner: 'A' };
    mem.history_water = [{ t: 1000, total: 88, owner: 'A' }];
    nativeHandler = (fn) => fn === 'getState'
      ? Promise.resolve({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: true, sdSessionReady: false, sdLocal: true, ywtbUser: '' })
      : Promise.resolve({});
    waterRenders = [];
    await bootApp();
    eq('W10 pending冷启动不得把旧owner写成有效owner', global.sdSess.owner, '');
    eq('W10 pending冷启动不得仅凭shuidianLoggedIn展示缓存', waterRenders.length + ':' + els['water-result'].style.display + ':' + els['water-login'].style.display, '0:none:block');
    eq('W10 pending冷启动旧缓存内容保持隔离保留', mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'A:88');
    eq('W10 pending冷启动登录态未建立', global.sdSess.owner + ':' + global.sdDisplayBlocked, ':true');
  }

  resetEnv();
  {
    global.sdSess = { owner: '', epoch: 0, switchOwner: '', switchEpoch: 0, nextEpoch: 0, switchRefs: 0 };
    mem.cache_water = { rooms: [{ meterBalance: 77 }], updatedAt: 1000, owner: 'A' };
    nativeHandler = (fn) => fn === 'getState' ? Promise.reject(new Error('native getState failed')) : Promise.resolve({});
    waterRenders = [];
    await bootApp();
    eq('W10 原生状态读取失败不得写入owner', global.sdSess.owner, '');
    eq('W10 原生状态读取失败不能误开放旧缓存', waterRenders.length + ':' + els['water-result'].style.display, '0:none');
    eq('W10 原生状态读取失败旧缓存仍保留', mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'A:77');
  }

  resetEnv();
  {
    global.sdSess = { owner: '', epoch: 0, switchOwner: '', switchEpoch: 0, nextEpoch: 0, switchRefs: 0 };
    mem.cache_water = { rooms: [{ meterBalance: 10 }], updatedAt: 1000, owner: 'OLD' };
    const dState = defer();
    let bootStateCalls = 0;
    nativeHandler = (fn, user) => {
      if (fn === 'getState') {
        bootStateCalls++;
        if (bootStateCalls === 1) return dState.p;
        return Promise.resolve({ shuidianUser: 'NEW', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false, sdSessionReady: true, sdLocal: true, ywtbUser: '' });
      }
      if (fn === 'shuidianLogin') return Promise.resolve({ rooms: [{ meterBalance: 55 }] });
      return Promise.resolve({});
    };
    waterRenders = [];
    const bootP = bootApp();
    els['sd-user'].value = 'NEW'; els['sd-pass'].value = 'ok';
    await loginShuidian();
    const ownerAfterLogin = global.sdSess.owner;
    const epochAfterLogin = global.sdSess.epoch;
    const cacheAfterLogin = JSON.stringify(mem.cache_water);
    eq('W10 交错输入:启动期间登录成功', ownerAfterLogin + ':' + els['water-result'].style.display + ':' + (mem.cache_water && mem.cache_water.owner), 'NEW:block:NEW');
    dState.r({ shuidianUser: 'OLD', shuidianLoggedIn: true, sdAuthPending: true, sdSessionReady: false, sdLocal: true, ywtbUser: '' });
    await bootP;
    eq('W10 启动期间登录成功后晚到pending不得改owner', global.sdSess.owner, ownerAfterLogin);
    eq('W10 启动期间登录成功后晚到pending不得改epoch', global.sdSess.epoch, epochAfterLogin);
    eq('W10 启动期间登录成功后晚到pending不得改缓存内容', JSON.stringify(mem.cache_water), cacheAfterLogin);
    eq('W10 启动期间登录成功后结果区保持新登录展示', els['water-result'].style.display + ':' + els['water-login'].style.display, 'block:none');
    eq('W10 启动期间登录成功后登录状态保持有效', global.sdSess.owner + ':' + global.sdDisplayBlocked + ':' + (mem.cache_water.rooms[0].meterBalance), 'NEW:false:55');
    eq('W10 晚到pending不得把旧owner缓存展示出来', waterRenders.every(x => x.owner === 'NEW' && x.rooms[0].meterBalance === 55), true);
  }

  resetEnv();
  {
    global.sdSess = { owner: '', epoch: 0, switchOwner: '', switchEpoch: 0, nextEpoch: 0, switchRefs: 0 };
    const dState = defer();
    let bootStateCalls2 = 0;
    nativeHandler = (fn) => {
      if (fn === 'getState') {
        bootStateCalls2++;
        if (bootStateCalls2 === 1) return dState.p;
        return Promise.resolve({ shuidianUser: 'NEW', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false, sdSessionReady: true, sdLocal: true, ywtbUser: '' });
      }
      if (fn === 'shuidianLogin') return Promise.resolve({ rooms: [{ meterBalance: 41 }] });
      return Promise.resolve({});
    };
    const bootP = bootApp();
    els['sd-user'].value = 'NEW'; els['sd-pass'].value = 'ok';
    await loginShuidian();
    const ownerAfterLogin = global.sdSess.owner;
    const epochAfterLogin = global.sdSess.epoch;
    dState.r({ shuidianUser: 'OLD', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false, sdSessionReady: true, sdLocal: true, ywtbUser: '' });
    await bootP;
    eq('W10 晚到非pending旧getState也不得覆盖新登录owner', global.sdSess.owner, ownerAfterLogin);
    eq('W10 晚到非pending旧getState也不得覆盖新登录epoch', global.sdSess.epoch, epochAfterLogin);
    eq('W10 晚到旧getState后缓存仍属新登录', mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'NEW:41');
  }

  // 当前有效请求正在展示的错误，不得被无关清理抹掉；过期成功回调不得产生副作用
  resetEnv();
  {
    global.sdSess = { owner: '', epoch: 0, switchOwner: '', switchEpoch: 0, nextEpoch: 0, switchRefs: 0 };
    mem.cache_water = { rooms: [{ meterBalance: 88 }], updatedAt: 1000, owner: 'A' };
    mem.history_water = [{ t: 1000, total: 88, owner: 'A' }];
    mem.status_water = { ok: true, msg: '', at: 1 };
    const cacheBefore = JSON.stringify(mem.cache_water);
    const histBefore = JSON.stringify(mem.history_water);
    const statusBefore = JSON.stringify(mem.status_water);
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'wrong';
    nativeHandler = (fn) => fn === 'shuidianLogin' ? Promise.reject(new Error('当前请求密码错误')) : Promise.resolve({});
    waterRenders = [];
    global.notifyCalls = [];
    await loginShuidian();
    eq('W6b 当前有效登录失败后错误仍在', els['sd-error'].textContent.includes('当前请求密码错误'), true);
    const resultDisplayBefore = els['water-result'].style.display;
    const loginDisplayBefore = els['water-login'].style.display;
    const roomsBefore = els['rooms'].innerHTML;
    onWaterFresh([{ meterBalance: 1 }], { owner: 'Z', epoch: 99, seq: 0, blockEpoch: 0, kind: 'refresh' });
    eq('W6b 过期成功回调不得清掉当前有效错误', els['sd-error'].textContent.includes('当前请求密码错误'), true);
    eq('W6b 过期成功回调不得修改cache_water', JSON.stringify(mem.cache_water), cacheBefore);
    eq('W6b 过期成功回调不得修改history_water', JSON.stringify(mem.history_water), histBefore);
    eq('W6b 过期成功回调不得修改status_water', JSON.stringify(mem.status_water), statusBefore);
    eq('W6b 过期成功回调不得触发通知', global.notifyCalls.length, 0);
    eq('W6b 过期成功回调不得触发页面展示', waterRenders.length + ':' + els['water-result'].style.display + ':' + els['water-login'].style.display + ':' + els['rooms'].innerHTML, '0:' + resultDisplayBefore + ':' + loginDisplayBefore + ':' + roomsBefore);
  }

  resetEnv();
  {
    global.sdSess = { owner: '', epoch: 0, switchOwner: '', switchEpoch: 0, nextEpoch: 0, switchRefs: 0 };
    mem.cache_water = { rooms: [{ meterBalance: 12 }], updatedAt: 1000, owner: 'A' };
    mem.history_water = [{ t: 1000, total: 12, owner: 'A' }];
    mem.status_water = { ok: false, msg: '旧状态', at: 2 };
    const dOld = defer();
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'ok-old';
    nativeHandler = (fn) => fn === 'shuidianLogin' ? dOld.p : Promise.resolve({});
    const pOld = loginShuidian();
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'wrong';
    nativeHandler = (fn) => fn === 'shuidianLogin' ? Promise.reject(new Error('当前请求密码错误')) : Promise.resolve({});
    await loginShuidian();
    eq('W6b 新请求失败后错误已展示', els['sd-error'].textContent.includes('当前请求密码错误'), true);
    const cacheBefore = JSON.stringify(mem.cache_water);
    const histBefore = JSON.stringify(mem.history_water);
    const statusBefore = JSON.stringify(mem.status_water);
    const ownerBefore = global.sdSess.owner;
    const epochBefore = global.sdSess.epoch;
    waterRenders = [];
    global.notifyCalls = [];
    dOld.r({ rooms: [{ meterBalance: 99 }] });
    await pOld;
    eq('W6b 过期登录成功回调不得清掉当前有效错误', els['sd-error'].textContent.includes('当前请求密码错误'), true);
    eq('W6b 过期登录成功回调不得修改cache_water', JSON.stringify(mem.cache_water), cacheBefore);
    eq('W6b 过期登录成功回调不得修改history_water', JSON.stringify(mem.history_water), histBefore);
    eq('W6b 过期登录成功回调不得修改status_water', JSON.stringify(mem.status_water), statusBefore);
    eq('W6b 过期登录成功回调不得改会话', global.sdSess.owner + ':' + global.sdSess.epoch, ownerBefore + ':' + epochBefore);
    eq('W6b 过期登录成功回调不得触发通知或展示', global.notifyCalls.length + ':' + waterRenders.length, '0:0');
  }

  const snapStore = () => JSON.stringify({
    cache: mem.cache_water === undefined ? null : mem.cache_water,
    history: mem.history_water === undefined ? null : mem.history_water,
    status: mem.status_water === undefined ? null : mem.status_water,
  });
  const btnState = () => (!!els['sd-login-btn'].disabled) + ':' + els['sd-login-btn'].classList.contains('loading') + ':' + els['sd-login-btn'].textContent;

  // ===== P0 登录事务：切页 pending / 失败 / 并发登录 / 网络恢复 / 按钮终态 =====
  resetEnv();
  {
    global.sdSess = { owner: '', epoch: 0, switchOwner: '', switchEpoch: 0, nextEpoch: 0, switchRefs: 0 };
    const dLogin = defer();
    nativeHandler = (fn) => {
      if (fn === 'shuidianLogin') return dLogin.p;
      if (fn === 'getState') return Promise.resolve({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: true, ywtbUser: '', jwLogoutPending: false });
      if (fn === 'lxtState') return Promise.resolve({ loggedIn: false });
      return Promise.resolve({});
    };
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'ok';
    const pLogin = loginShuidian();
    eq('P0 登录在途按钮loading', btnState(), 'true:true:登录中…');
    const seqDuringLogin = global.reqSeq.sd;
    await syncLoginStates();
    eq('P0 切页getState pending不得推进登录序号', global.reqSeq.sd, seqDuringLogin);
    eq('P0 切页pending期间按钮仍由当前登录持有', btnState(), 'true:true:登录中…');
    nativeHandler = (fn) => {
      if (fn === 'shuidianLogin') return dLogin.p;
      if (fn === 'getState') return Promise.resolve({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false, ywtbUser: '' });
      if (fn === 'lxtState') return Promise.resolve({ loggedIn: false });
      return Promise.resolve({});
    };
    dLogin.r({ rooms: [{ meterBalance: 42 }] });
    await pLogin;
    eq('P0 切页pending后登录成功按钮恢复', btnState(), 'false:false:登录并查余额');
    eq('P0 切页pending后登录成功owner为A', global.sdSess.owner, 'A');
    eq('P0 切页pending后登录成功缓存归属A', mem.cache_water && mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'A:42');
    nativeHandler = (fn) => fn === 'shuidianLogin' ? Promise.resolve({ rooms: [{ meterBalance: 43 }] }) : Promise.resolve({ shuidianUser: 'A', sdAuthPending: false, sdPersistenceUnconfirmed: false });
    await loginShuidian();
    eq('P0 登录结束后按钮可再次登录', mem.cache_water.rooms[0].meterBalance, 43);
    eq('P0 再次登录后按钮恢复可用', btnState(), 'false:false:登录并查余额');
  }

  resetEnv();
  {
    global.sdSess = { owner: '', epoch: 0, switchOwner: '', switchEpoch: 0, nextEpoch: 0, switchRefs: 0 };
    const dLogin = defer();
    nativeHandler = (fn) => {
      if (fn === 'shuidianLogin') return dLogin.p;
      if (fn === 'getState') return Promise.resolve({ shuidianUser: '', shuidianLoggedIn: false, sdAuthPending: true, ywtbUser: '' });
      if (fn === 'lxtState') return Promise.resolve({ loggedIn: false });
      return Promise.resolve({});
    };
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'bad';
    const pLogin = loginShuidian();
    await syncLoginStates();
    dLogin.j(new Error('密码错误'));
    await pLogin;
    eq('P0 切页pending后登录失败按钮恢复', btnState(), 'false:false:登录并查余额');
    eq('P0 切页pending后登录失败仍显示原因', els['sd-error'].textContent.includes('密码错误') || els['sd-error'].textContent.includes('登录失败'), true);
  }

  resetEnv();
  {
    await loginOk('A', 88);
    const dA = defer(), dB = defer();
    let loginN = 0;
    nativeHandler = (fn) => {
      if (fn === 'shuidianLogin') return (++loginN === 1 ? dA.p : dB.p);
      if (fn === 'getState') return Promise.resolve({ shuidianUser: global.sdSess.owner || 'A', sdAuthPending: false, sdPersistenceUnconfirmed: false, shuidianLoggedIn: true });
      return Promise.resolve({});
    };
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'okA';
    const pA = loginShuidian();
    els['sd-user'].value = 'B'; els['sd-pass'].value = 'okB';
    const pB = loginShuidian();
    eq('P0 A在途再发B后按钮由B持有', btnState(), 'true:true:登录中…');
    dA.r({ rooms: [{ meterBalance: 11 }] });
    await pA;
    eq('P0 A finally不得恢复B的按钮', btnState(), 'true:true:登录中…');
    eq('P0 A过期成功不得把缓存写成A', mem.cache_water.owner, 'A');
    dB.r({ rooms: [{ meterBalance: 22 }] });
    await pB;
    eq('P0 B结束后按钮恢复', btnState(), 'false:false:登录并查余额');
    eq('P0 B成功后缓存归属B', mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'B:22');
  }

  resetEnv();
  {
    await loginOk('A', 88);
    const dLogin = defer();
    let balCalls = 0;
    nativeHandler = (fn) => {
      if (fn === 'shuidianLogin') return dLogin.p;
      if (fn === 'shuidianBalance') { balCalls++; return Promise.resolve({ rooms: [{ meterBalance: 1 }] }); }
      if (fn === 'getState') return Promise.resolve({ shuidianUser: 'A', sdAuthPending: true, shuidianLoggedIn: true });
      return Promise.resolve({});
    };
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'ok';
    const pLogin = loginShuidian();
    const before = snapStore();
    onNetworkOnline();
    eq('P0 登录在途网络恢复不得发起余额刷新', balCalls, 0);
    eq('P0 登录在途网络恢复不得改缓存JSON', snapStore(), before);
    dLogin.r({ rooms: [{ meterBalance: 88 }] });
    await pLogin;
    eq('P0 网络恢复交错后登录按钮恢复', btnState(), 'false:false:登录并查余额');
  }

  // ===== P1 登录切换与刷新并发：禁止错配写入 =====
  resetEnv();
  {
    await loginOk('A', 88);
    mem.history_water = [{ t: 1000, total: 88, owner: 'A' }];
    const before = snapStore();
    const dLogin = defer();
    let balCalls = 0;
    nativeHandler = (fn) => {
      if (fn === 'shuidianLogin') return dLogin.p;
      if (fn === 'shuidianBalance') { balCalls++; return Promise.resolve({ rooms: [{ meterBalance: 30, houseNo: 'B-room' }] }); }
      if (fn === 'getState') return Promise.resolve({ shuidianUser: 'B', sdAuthPending: true, shuidianLoggedIn: true });
      return Promise.resolve({});
    };
    els['sd-user'].value = 'B'; els['sd-pass'].value = 'pwB';
    const pLogin = loginShuidian();
    await refreshWater(true);
    await refreshWater(false);
    onNetworkOnline();
    eq('P1 A切B期间自动/手动/网络刷新都不得发起', balCalls, 0);
    eq('P1 A切B期间缓存历史状态JSON不变', snapStore(), before);
    dLogin.r({ rooms: [{ meterBalance: 30, houseNo: 'B-room' }] });
    nativeHandler = (fn) => {
      if (fn === 'getState') return Promise.resolve({ shuidianUser: 'B', sdAuthPending: false, sdPersistenceUnconfirmed: false, shuidianLoggedIn: true });
      return Promise.resolve({});
    };
    await pLogin;
    eq('P1 B登录成功后缓存归属B', mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'B:30');
    eq('P1 B登录成功后历史不得出现owner A写入B余额', (mem.history_water || []).some(h => h.owner === 'A' && h.total === 30), false);
  }

  resetEnv();
  {
    await loginOk('A', 88);
    mem.history_water = [{ t: 1000, total: 88, owner: 'A' }];
    mem.status_water = { ok: true, msg: '', at: 1 };
    const dRef = defer(), dLogin = defer();
    nativeHandler = (fn) => {
      if (fn === 'shuidianBalance') return dRef.p;
      if (fn === 'shuidianLogin') return dLogin.p;
      if (fn === 'getState') return Promise.resolve({ shuidianUser: global.sdSess.owner || 'A', sdAuthPending: !!global.sdLoginOp, shuidianLoggedIn: true });
      return Promise.resolve({});
    };
    const cacheBefore = JSON.stringify(mem.cache_water);
    const histBefore = JSON.stringify(mem.history_water);
    const statusBefore = JSON.stringify(mem.status_water);
    const pRef = refreshWater(false);
    eq('P1 旧A刷新已发出', global.refreshing, true);
    els['sd-user'].value = 'B'; els['sd-pass'].value = 'pwB';
    const pLogin = loginShuidian();
    dLogin.r({ rooms: [{ meterBalance: 30, houseNo: 'B-room' }] });
    await pLogin;
    eq('P1 旧刷新未返回前B登录成功缓存属B', mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'B:30');
    dRef.r({ rooms: [{ meterBalance: 99, houseNo: 'B-after-A-refresh' }] });
    await pRef;
    eq('P1 旧A刷新晚到不得把B余额写入A', mem.cache_water.owner, 'B');
    eq('P1 旧A刷新晚到不得改B缓存内容为错配余额', mem.cache_water.rooms[0].meterBalance, 30);
    eq('P1 旧A刷新晚到history不得写入A名下的B余额', (mem.history_water || []).some(h => h.owner === 'A' && h.total === 99), false);
    eq('P1 旧刷新发出前A缓存JSON基线仍可核对', cacheBefore.includes('"owner":"A"') && histBefore.includes('"owner":"A"') && statusBefore.includes('"ok":true'), true);
  }

  resetEnv();
  {
    await loginOk('A', 88);
    mem.history_water = [{ t: 1000, total: 88, owner: 'A' }];
    const dLogin = defer(), dRef = defer();
    let nativeOrder = [];
    nativeHandler = (fn) => {
      nativeOrder.push(fn);
      if (fn === 'shuidianLogin') return dLogin.p;
      if (fn === 'shuidianBalance') return dRef.p;
      if (fn === 'getState') return Promise.resolve({ shuidianUser: 'B', sdAuthPending: false, sdPersistenceUnconfirmed: false, shuidianLoggedIn: true });
      return Promise.resolve({});
    };
    els['sd-user'].value = 'B'; els['sd-pass'].value = 'pwB';
    const pLogin = loginShuidian();
    const refreshP = refreshWater(false);
    eq('P1 登录B后刷新请求不得进入原生队列', nativeOrder.includes('shuidianBalance'), false);
    dLogin.r({ rooms: [{ meterBalance: 30 }] });
    await pLogin;
    await refreshP;
    // 模拟：若旧实现让刷新排在登录后，原生会先执行B登录再执行余额查询。即便回调带回B房间，也不得写入A。
    const cacheBeforeStale = JSON.stringify(mem.cache_water);
    const histBeforeStale = JSON.stringify(mem.history_water);
    const statusBeforeStale = JSON.stringify(mem.status_water);
    onWaterFresh([{ meterBalance: 30, houseNo: 'B-room' }], { owner: 'A', epoch: 1, seq: 1, blockEpoch: 0, kind: 'refresh' });
    onWaterFail(new Error('stale B balance'), false, { owner: 'A', epoch: 1, seq: 1, blockEpoch: 0, kind: 'refresh' });
    eq('P1 过期成功回调不得改cache JSON', JSON.stringify(mem.cache_water), cacheBeforeStale);
    eq('P1 过期成功回调不得改history JSON', JSON.stringify(mem.history_water), histBeforeStale);
    eq('P1 过期失败回调不得改status JSON', JSON.stringify(mem.status_water), statusBeforeStale);
    eq('P1 过期回调后owner仍为B', global.sdSess.owner + ':' + mem.cache_water.owner, 'B:B');
  }

  resetEnv();
  {
    await loginOk('A', 88);
    mem.history_water = [{ t: 1000, total: 88, owner: 'A' }];
    mem.status_water = { ok: true, msg: '', at: 1 };
    const cacheBefore = JSON.stringify(mem.cache_water);
    const histBefore = JSON.stringify(mem.history_water);
    nativeHandler = (fn) => {
      if (fn === 'shuidianLogin') return Promise.reject(new Error('B密码错误'));
      if (fn === 'getState') return Promise.resolve({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: true });
      if (fn === 'shuidianBalance') return Promise.resolve({ rooms: [{ meterBalance: 30, houseNo: 'B-room' }] });
      return Promise.resolve({});
    };
    els['sd-user'].value = 'B'; els['sd-pass'].value = 'badB';
    await loginShuidian();
    eq('P1 登录B失败且pending仍在不得把缓存改成B', JSON.stringify(mem.cache_water), cacheBefore);
    eq('P1 登录B失败且pending仍在历史仍属A且内容不变', JSON.stringify(mem.history_water), histBefore);
    eq('P1 登录B失败后不得把未确认原生会话写成B', global.sdSess.owner, 'A');
    eq('P1 登录B失败pending仍在不得展示旧缓存为已确认会话', global.sdDisplayBlocked + ':' + els['water-result'].style.display, 'true:none');
    let balAfterFail = 0;
    nativeHandler = (fn) => {
      if (fn === 'shuidianBalance') { balAfterFail++; return Promise.resolve({ rooms: [{ meterBalance: 30 }] }); }
      if (fn === 'getState') return Promise.resolve({ shuidianUser: 'A', sdAuthPending: true });
      return Promise.resolve({});
    };
    await refreshWater(false);
    eq('P1 登录B失败pending仍在刷新不得发起', balAfterFail, 0);
    eq('P1 登录B失败后缓存JSON仍为失败前A数据', JSON.stringify(mem.cache_water), cacheBefore);
  }

  resetEnv();
  {
    await loginOk('A', 88);
    mem.history_water = [{ t: 1000, total: 88, owner: 'A' }];
    mem.status_water = { ok: true, msg: '', at: 1 };
    const cacheBefore = JSON.stringify(mem.cache_water);
    const histBefore = JSON.stringify(mem.history_water);
    const statusBefore = JSON.stringify(mem.status_water);
    const ownerBefore = global.sdSess.owner;
    onWaterFresh([{ meterBalance: 77, houseNo: 'B-room' }], { owner: 'A', epoch: 99, seq: 0, blockEpoch: 0, kind: 'refresh' });
    onWaterFail(new Error('expired fail'), false, { owner: 'B', epoch: 99, seq: 0, blockEpoch: 0, kind: 'refresh' });
    eq('P1 过期成功回调无cache副作用', JSON.stringify(mem.cache_water), cacheBefore);
    eq('P1 过期成功回调无history副作用', JSON.stringify(mem.history_water), histBefore);
    eq('P1 过期失败回调无status副作用', JSON.stringify(mem.status_water), statusBefore);
    eq('P1 过期回调不得改会话owner', global.sdSess.owner, ownerBefore);
  }

  resetEnv();
  {
    applySyncResult({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: true, ywtbUser: '' }, { sd: false, yw: false });
    eq('P1 无当前登录时pending必须fail-closed清owner', global.sdSess.owner, '');
    eq('P1 无当前登录时pending阻断展示', global.sdDisplayBlocked, true);
  }

  const waitForReconcile = async (stateCallsRef) => {
    for (let i = 0; i < 30 && stateCallsRef.n === 0; i++) await Promise.resolve();
  };

  // 登录成功后的 reconcile getState 窗口：同步不得把已确认会话永久藏住
  resetEnv();
  {
    await loginOk('A', 88);
    mem.history_water = mem.history_water || [{ t: 1, total: 88, owner: 'A' }];
    const dLogin = defer(), dState = defer();
    const stateCalls = { n: 0 };
    nativeHandler = (fn) => {
      if (fn === 'shuidianLogin') return dLogin.p;
      if (fn === 'getState') { stateCalls.n++; return dState.p; }
      return Promise.resolve({});
    };
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'ok';
    const pLogin = loginShuidian();
    dLogin.r({ rooms: [{ meterBalance: 90 }] });
    await waitForReconcile(stateCalls);
    eq('P0b 收尾窗口输入:登录操作仍在且结果已展示', (!!global.sdLoginOp) + ':' + global.sdSess.owner + ':' + global.sdDisplayBlocked + ':' + els['water-result'].style.display, 'true:A:false:block');
    applySyncResult({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false, ywtbUser: '' }, { sd: false, yw: false });
    eq('P0b 收尾窗口非pending同步会暂时隐藏结果区', global.sdDisplayBlocked + ':' + els['water-result'].style.display, 'true:none');
    dState.r({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false });
    await pLogin;
    const cacheAfter = JSON.stringify(mem.cache_water);
    const histAfter = JSON.stringify(mem.history_water);
    const statusAfter = JSON.stringify(mem.status_water);
    eq('P0b 非pending同步后登录确认不得永久阻断', global.sdSess.owner + ':' + global.sdDisplayBlocked + ':' + els['water-result'].style.display + ':' + els['water-login'].style.display, 'A:false:block:none');
    eq('P0b 非pending同步后按钮恢复', btnState(), 'false:false:登录并查余额');
    eq('P0b 非pending同步后缓存仍属A', mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'A:90');
    applySyncResult({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false, ywtbUser: '' }, { sd: false, yw: false });
    eq('P0b 后续非pending同步保持已确认展示', global.sdDisplayBlocked + ':' + els['water-result'].style.display + ':' + global.sdSess.owner, 'false:block:A');
    eq('P0b 后续同步不得改cache JSON', JSON.stringify(mem.cache_water), cacheAfter);
    eq('P0b 后续同步不得改history JSON', JSON.stringify(mem.history_water), histAfter);
    eq('P0b 后续同步不得改status JSON', JSON.stringify(mem.status_water), statusAfter);
    onWaterFresh([{ meterBalance: 1 }], { owner: 'Z', epoch: 99, seq: 0, blockEpoch: 0, kind: 'refresh' });
    eq('P0b 过期成功回调不得改cache JSON', JSON.stringify(mem.cache_water), cacheAfter);
    eq('P0b 过期成功回调不得改history JSON', JSON.stringify(mem.history_water), histAfter);
    eq('P0b 过期成功回调不得改status JSON', JSON.stringify(mem.status_water), statusAfter);
  }

  resetEnv();
  {
    await loginOk('A', 88);
    mem.history_water = mem.history_water || [{ t: 1, total: 88, owner: 'A' }];
    const dLogin = defer(), dState = defer();
    const stateCalls = { n: 0 };
    nativeHandler = (fn) => {
      if (fn === 'shuidianLogin') return dLogin.p;
      if (fn === 'getState') { stateCalls.n++; return dState.p; }
      return Promise.resolve({});
    };
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'ok';
    const pLogin = loginShuidian();
    dLogin.r({ rooms: [{ meterBalance: 91 }] });
    await waitForReconcile(stateCalls);
    eq('P0b pending交错输入:登录操作仍在且结果已展示', (!!global.sdLoginOp) + ':' + global.sdSess.owner + ':' + global.sdDisplayBlocked + ':' + els['water-result'].style.display, 'true:A:false:block');
    applySyncResult({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: true, ywtbUser: '' }, { sd: false, yw: false });
    eq('P0b 收尾窗口pending同步暂时隐藏且不清owner', global.sdSess.owner + ':' + global.sdDisplayBlocked + ':' + els['water-result'].style.display, 'A:true:none');
    dState.r({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false });
    await pLogin;
    const cacheAfter = JSON.stringify(mem.cache_water);
    const histAfter = JSON.stringify(mem.history_water);
    const statusAfter = JSON.stringify(mem.status_water);
    eq('P0b pending同步后reconcile确认不得永久阻断', global.sdSess.owner + ':' + global.sdDisplayBlocked + ':' + global.sdAuthPendingHold + ':' + els['water-result'].style.display + ':' + els['water-login'].style.display, 'A:false:false:block:none');
    eq('P0b pending交错后按钮恢复', btnState(), 'false:false:登录并查余额');
    eq('P0b pending交错后缓存仍属A', mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'A:91');
    applySyncResult({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false, ywtbUser: '' }, { sd: false, yw: false });
    eq('P0b pending交错后后续同步保持已确认展示', global.sdDisplayBlocked + ':' + els['water-result'].style.display + ':' + global.sdSess.owner, 'false:block:A');
    eq('P0b pending交错后cache JSON保持', JSON.stringify(mem.cache_water), cacheAfter);
    eq('P0b pending交错后history JSON保持', JSON.stringify(mem.history_water), histAfter);
    eq('P0b pending交错后status JSON保持', JSON.stringify(mem.status_water), statusAfter);
    onWaterFail(new Error('stale'), false, { owner: 'A', epoch: 99, seq: 0, blockEpoch: 0, kind: 'refresh' });
    eq('P0b 过期失败回调不得改status JSON', JSON.stringify(mem.status_water), statusAfter);
    eq('P0b 过期失败回调不得改cache JSON', JSON.stringify(mem.cache_water), cacheAfter);
  }

  // sdPersistenceUnconfirmed 与缺失/非布尔确认字段必须 fail-closed
  resetEnv();
  {
    global.sdSess = { owner: '', epoch: 0, switchOwner: '', switchEpoch: 0, nextEpoch: 0, switchRefs: 0 };
    mem.cache_water = { rooms: [{ meterBalance: 88 }], updatedAt: 1000, owner: 'A' };
    mem.history_water = [{ t: 1000, total: 88, owner: 'A' }];
    let balCalls = 0;
    nativeHandler = (fn) => {
      if (fn === 'getState') return Promise.resolve({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: true, sdSessionReady: true, sdLocal: true, ywtbUser: '' });
      if (fn === 'shuidianBalance') { balCalls++; return Promise.resolve({ rooms: [{ meterBalance: 1 }] }); }
      return Promise.resolve({});
    };
    waterRenders = [];
    await bootApp();
    eq('U1 启动未确认不得写入有效owner', global.sdSess.owner, '');
    eq('U1 启动未确认不得展示旧缓存', waterRenders.length + ':' + els['water-result'].style.display + ':' + els['water-login'].style.display, '0:none:block');
    eq('U1 启动未确认不得自动刷新', balCalls, 0);
    eq('U1 启动未确认旧缓存仍隔离保留', mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'A:88');
  }

  resetEnv();
  {
    await loginOk('A', 88);
    mem.history_water = mem.history_water || [{ t: 1, total: 88, owner: 'A' }];
    const cacheBefore = JSON.stringify(mem.cache_water);
    waterRenders = [];
    applySyncResult({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: true, ywtbUser: '' }, { sd: false, yw: false });
    eq('U1 普通同步未确认不得恢复水电展示', global.sdDisplayBlocked + ':' + els['water-result'].style.display + ':' + waterRenders.length, 'true:none:0');
    eq('U1 普通同步未确认不得改缓存JSON', JSON.stringify(mem.cache_water), cacheBefore);
  }

  resetEnv();
  {
    await loginOk('A', 88);
    const cacheBefore = JSON.stringify(mem.cache_water);
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'bad';
    nativeHandler = (fn) => {
      if (fn === 'shuidianLogin') return Promise.reject(new Error('密码错误'));
      if (fn === 'getState') return Promise.resolve({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: true });
      return Promise.resolve({});
    };
    waterRenders = [];
    await loginShuidian();
    eq('U1 登录失败后未确认不得恢复旧缓存展示', els['water-result'].style.display + ':' + els['water-login'].style.display + ':' + global.sdDisplayBlocked, 'none:block:true');
    eq('U1 登录失败后未确认缓存JSON不变', JSON.stringify(mem.cache_water), cacheBefore);
    eq('U1 登录失败后按钮仍恢复', btnState(), 'false:false:登录并查余额');
  }

  resetEnv();
  {
    await loginOk('A', 88);
    mem.history_water = mem.history_water || [{ t: 1, total: 88, owner: 'A' }];
    mem.status_water = mem.status_water || { ok: true, msg: '', at: 1 };
    const cacheBefore = JSON.stringify(mem.cache_water);
    const histBefore = JSON.stringify(mem.history_water);
    const statusBefore = JSON.stringify(mem.status_water);
    nativeHandler = (fn) => {
      if (fn === 'shuidianBalance') return Promise.resolve({ rooms: [{ meterBalance: 12, houseNo: 'X' }] });
      if (fn === 'getState') return Promise.resolve({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: true });
      return Promise.resolve({});
    };
    global.lastRefreshAt = 0; global.refreshing = false;
    await refreshWater(false);
    eq('U1 刷新写回前未确认不得改cache JSON', JSON.stringify(mem.cache_water), cacheBefore);
    eq('U1 刷新写回前未确认不得改history JSON', JSON.stringify(mem.history_water), histBefore);
    eq('U1 刷新写回前未确认不得改status JSON', JSON.stringify(mem.status_water), statusBefore);
  }

  resetEnv();
  {
    await loginOk('A', 88);
    applySyncResult({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: true, ywtbUser: '' }, { sd: false, yw: false });
    eq('U1 恢复前展示已阻断', global.sdDisplayBlocked, true);
    els['sd-user'].value = 'A'; els['sd-pass'].value = 'ok';
    nativeHandler = (fn) => {
      if (fn === 'shuidianLogin') return Promise.resolve({ rooms: [{ meterBalance: 77 }] });
      if (fn === 'getState') return Promise.resolve({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false });
      return Promise.resolve({});
    };
    await loginShuidian();
    eq('U1 原生重新确认后登录恢复展示', global.sdSess.owner + ':' + global.sdDisplayBlocked + ':' + els['water-result'].style.display, 'A:false:block');
    nativeHandler = (fn) => {
      if (fn === 'shuidianBalance') return Promise.resolve({ rooms: [{ meterBalance: 78 }] });
      if (fn === 'getState') return Promise.resolve({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: false });
      return Promise.resolve({});
    };
    global.lastRefreshAt = 0; global.refreshing = false; global.sdAuthPendingHold = false;
    await refreshWater(false);
    eq('U1 原生重新确认后刷新可写回', mem.cache_water.owner + ':' + mem.cache_water.rooms[0].meterBalance, 'A:78');
  }

  resetEnv();
  {
    global.sdSess = { owner: '', epoch: 0, switchOwner: '', switchEpoch: 0, nextEpoch: 0, switchRefs: 0 };
    mem.cache_water = { rooms: [{ meterBalance: 66 }], updatedAt: 1000, owner: 'A' };
    nativeHandler = (fn) => fn === 'getState'
      ? Promise.resolve({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdSessionReady: true, sdLocal: true, ywtbUser: '' })
      : Promise.resolve({});
    waterRenders = [];
    await bootApp();
    eq('U1 启动缺失sdPersistenceUnconfirmed视为未确认', global.sdSess.owner + ':' + waterRenders.length + ':' + els['water-result'].style.display, ':0:none');
  }

  resetEnv();
  {
    await loginOk('A', 88);
    applySyncResult({ shuidianUser: 'A', shuidianLoggedIn: true, sdAuthPending: false, sdPersistenceUnconfirmed: 'no', ywtbUser: '' }, { sd: false, yw: false });
    eq('U1 非布尔sdPersistenceUnconfirmed不得恢复展示', global.sdDisplayBlocked + ':' + els['water-result'].style.display, 'true:none');
    applySyncResult({ shuidianUser: 'A', shuidianLoggedIn: true, sdPersistenceUnconfirmed: false, ywtbUser: '' }, { sd: false, yw: false });
    eq('U1 缺失sdAuthPending不得恢复展示', global.sdDisplayBlocked + ':' + els['water-result'].style.display, 'true:none');
    eq('U1 缺失或非布尔确认字段保持hold', global.sdAuthPendingHold, true);
  }
})());

Promise.all(global.__asyncTests || []).then(() => { console.log(`tests2: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0); });
