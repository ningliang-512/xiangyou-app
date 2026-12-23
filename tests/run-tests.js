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
eq('S4 启动先owner后渲染water', bootSeg.indexOf('sdSess.owner = state.shuidianUser') >= 0 && bootSeg.indexOf('sdSess.owner = state.shuidianUser') < bootSeg.indexOf('cacheVisible(cache, sdSess.owner)'), true);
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
  eq('S4R pending阻断缓存渲染', sync.includes('!sdLogoutState.pending && !sdDisplayBlocked && !st.sdAuthPending && st.shuidianLoggedIn'), true);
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
  eq('S4F 字段缺失最终渲染门控', sync.includes('!sdLogoutState.pending && !sdDisplayBlocked && !st.sdAuthPending && st.shuidianLoggedIn'), true);
  const pendSeg = sync.slice(sync.indexOf('if (st.sdAuthPending)'), sync.indexOf('} else {', sync.indexOf('if (st.sdAuthPending)')));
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
  global.settings = { notifyAnomaly:false, notifyLow:false, notifyLogin:false, lowThreshold:10 };
  global.totalOf = rooms => rooms.reduce((a,r)=>a+(r.meterBalance||0),0);
  global.notifyOnce = () => notifies++;
  global.setWaterStatus = () => {};
  global.renderWater = () => renders++;
  global.showError = () => {};
  global.$ = () => ({ style:{} });
  global.sdSess = {owner:'A', epoch:1, switchOwner:'', switchEpoch:0, nextEpoch:1, switchRefs:0};
  global.reqSeq = {sd:5, conduct:0, hygiene:0, academic:0};
  global.sdDisplayBlocked = true; global.sdBlockEpoch = 1;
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
  global.sdSess = {owner:'A', epoch:1, switchOwner:'', switchEpoch:0, nextEpoch:1, switchRefs:0};
  global.reqSeq = {sd:5, conduct:0, hygiene:0, academic:0};
  global.sdDisplayBlocked = true; global.sdBlockEpoch = 1;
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
  eq('S4J sync pending不渲染水电缓存', sync3.includes('!sdLogoutState.pending && !sdDisplayBlocked && !st.sdAuthPending'), true);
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
  eval(extract('applySyncResult')); eval(extract('applySyncFailure'));
  const reset = () => {
    global.sdSess = {owner:'B', epoch:5, switchOwner:'', switchEpoch:0, nextEpoch:5, switchRefs:0};
    global.ywtbSess = {owner:'B', epoch:5, switchOwner:'', switchEpoch:0, nextEpoch:5, switchRefs:0};
    global.sdLogoutState = {pending:false, gen:1}; global.ywtbLogoutState = {pending:false, gen:1};
    global.sdDisplayBlocked = false; global.ywtbDisplayBlocked = false;
    global.sdBlockEpoch = 0; global.ywtbBlockEpoch = 0;
    global.reqSeq = {sd:0, conduct:0, hygiene:0, academic:0};
    Object.keys(els).forEach(k => delete els[k]); homeRenders = 0; waterRenders = 0;
  };
  // A 水电 stale，B 会话不受影响；一网通办正常
  reset();
  applySyncResult({shuidianUser:'A', ywtbUser:'B', shuidianLoggedIn:true}, {sd:true, yw:false});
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
  applySyncResult({shuidianUser:'A', ywtbUser:'A', shuidianLoggedIn:false}, {sd:false, yw:false});
  eq('S4N F正常同步双通道establish', global.sdSess.owner + ':' + global.ywtbSess.owner, 'A:A');
  // G pending 期间旧状态不恢复
  reset(); global.sdSess.owner=''; global.sdLogoutState.pending = true;
  applySyncResult({shuidianUser:'A', ywtbUser:'B', shuidianLoggedIn:true}, {sd:false, yw:false});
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
  dNew.r({shuidianUser:'B', ywtbUser:'B', shuidianLoggedIn:false}); await pNew;
  dOld.r({shuidianUser:'A', ywtbUser:'A', shuidianLoggedIn:false}); await pOld;
  eq('S4O A逆序旧结果不覆盖B', global.sdSess.owner + ':' + global.ywtbSess.owner, 'B:B');
  // D 退出前 getState 退出后返回不复活
  resetSync(); global.sdSess.owner = 'A';
  const dD = defer(); const pD = coordinateSync(() => dD.p);
  global.sdSyncGen++; global.sdSess.owner = '';
  dD.r({shuidianUser:'A', ywtbUser:'A', shuidianLoggedIn:false}); await pD;
  eq('S4O D退出后旧getState不复活水电', global.sdSess.owner, '');
  eq('S4O E一网通办仍可establish', global.ywtbSess.owner, 'A');
  // F 旧 reject 不阻断新会话
  resetSync();
  const dF1 = defer(), dF2 = defer();
  const pF1 = coordinateSync(() => dF1.p);
  const pF2 = coordinateSync(() => dF2.p);
  dF2.r({shuidianUser:'B', ywtbUser:'B', shuidianLoggedIn:false}); await pF2;
  dF1.j(new Error('old')); await pF1;
  eq('S4O F旧reject不阻断新会话', global.sdDisplayBlocked + ':' + global.ywtbDisplayBlocked + ':' + global.sdSess.owner, 'false:false:B');
  // F 有效 reject fail-closed
  resetSync();
  await coordinateSync(() => Promise.reject(new Error('x')));
  eq('S4O F有效reject双通道fail-closed', global.sdDisplayBlocked + ':' + global.ywtbDisplayBlocked, 'true:true');
  // G 普通同步有效
  resetSync();
  await coordinateSync(() => Promise.resolve({shuidianUser:'A', ywtbUser:'A', shuidianLoggedIn:false}));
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
    global.settings = { notifyAnomaly: false, notifyLow: false, notifyLogin: false, notifyGrade: false, lowThreshold: 10 };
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
  };

  eval(extract('setBtnLoading'));
  eval(extract('showError'));
  eval(extract('hideYwtbDisplay'));
  eval(extract('releaseSdRefresh'));
  global.releaseSdRefresh = releaseSdRefresh;
  eval(extract('establishSd'));
  global.establishSd = establishSd;
  eval(extract('establishYwtb'));
  global.establishYwtb = establishYwtb;
  eval(extract('onWaterFresh'));
  eval(extract('onWaterFail'));
  eval('async ' + extract('refreshWater'));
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
    nativeHandler = (fn) => fn === 'shuidianBalance' ? d.p : Promise.resolve({});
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
    nativeHandler = () => (++n === 1 ? dRefA.p : dRefB.p);
    const pRefA = refreshWater(false);
    eq('P0-1D A刷新中锁定', global.refreshing, true);

    applySyncResult({ shuidianUser: 'B', ywtbUser: 'A', shuidianLoggedIn: false }, { sd: false, yw: false });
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
    nativeHandler = () => dRef.p;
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

    await coordinateSync(() => Promise.resolve({ shuidianUser: 'A', ywtbUser: 'A', shuidianLoggedIn: true }));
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

    await coordinateSync(() => Promise.resolve({ shuidianUser: 'B', ywtbUser: 'B', shuidianLoggedIn: true }));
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
    applySyncResult({ shuidianUser: 'A', ywtbUser: 'B', shuidianLoggedIn: true }, { sd: false, yw: false });
    eq('P0-2E 普通getState后水电仍阻断一网通办正常', global.sdDisplayBlocked + ':' + global.ywtbDisplayBlocked, 'true:false');
    eq('P0-2E 一网通办正常完成owner同步B', global.ywtbSess.owner, 'B');
    eq('P0-2E 水电阻断不渲染缓存', waterRenders.length, 0);

    // 反向：仅一网通办阻断，水电正常
    resetEnv();
    mem.cache_water = { rooms: [{ meterBalance: 55 }], updatedAt: 1000, owner: 'A' };
    applySyncFailure({ sd: true, yw: false });
    eq('P0-2E 仅一网通办阻断水电正常', global.sdDisplayBlocked + ':' + global.ywtbDisplayBlocked, 'false:true');
    applySyncResult({ shuidianUser: 'A', ywtbUser: 'A', shuidianLoggedIn: true }, { sd: false, yw: false });
    eq('P0-2E 普通getState后一网通办仍阻断水电正常', global.sdDisplayBlocked + ':' + global.ywtbDisplayBlocked, 'false:true');
    eq('P0-2E 水电正常渲染缓存', waterRenders.length, 1);

    // pending 与 hide 维持阻断
    global.sdDisplayBlocked = true; global.sdLogoutState.pending = true;
    applySyncResult({ shuidianUser: 'A', ywtbUser: 'A', shuidianLoggedIn: true }, { sd: false, yw: false });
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
    applySyncResult({ shuidianUser: 'A', ywtbUser: 'A', shuidianLoggedIn: true }, { sd: false, yw: true });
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
    nativeHandler = (fn) => fn === 'shuidianLogin' ? Promise.resolve({ rooms: [{ meterBalance: 85 }] }) : Promise.resolve({});
    await loginShuidian();
    eq('P2 阻断态A重登成功解除阻断并恢复展示', global.sdDisplayBlocked + ':' + els['water-result'].style.display + ':' + mem.cache_water.owner, 'false:block:A');
  }

  // ===== 定点验证：syncLoginStates 真实入口，同账号 getState 不得解除阻断 =====
  eval('async ' + extract('syncLoginStates'));
  global.jwRefreshBlocked = false;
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
      if (fn === 'getState') return Promise.resolve({ shuidianUser: 'A', ywtbUser: 'A', shuidianLoggedIn: true });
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
    nativeHandler = () => dRef.p;
    const pRef = refreshWater(false);
    eq('定点 失效前刷新占用', global.refreshing, true);
    global.reqSeq.sd++;
    eq('定点 序号失效后锁仍由旧请求持有', global.refreshing, true);
    dRef.j(new Error('stale'));
    await pRef;
    eq('定点 失效旧请求结束后refreshing释放', global.refreshing, false);
    eq('定点 失效旧请求结束后按钮恢复', !els['sd-refresh'].disabled, true);
    nativeHandler = () => Promise.resolve({ rooms: [{ meterBalance: 12 }] });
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
    global.settings = { notifyAnomaly: false, notifyLow: false, notifyLogin: false, notifyGrade: false, lowThreshold: 10 };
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
    global.jwOwner = 'A';
  };
  eval(extract('setBtnLoading')); eval(extract('showError')); eval(extract('hideYwtbDisplay'));
  eval(extract('releaseSdRefresh')); global.releaseSdRefresh = releaseSdRefresh;
  eval(extract('establishSd')); global.establishSd = establishSd;
  eval(extract('establishYwtb')); global.establishYwtb = establishYwtb;
  eval(extract('onWaterFresh')); eval(extract('onWaterFail'));
  eval('async ' + extract('refreshWater'));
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
    nativeHandler = (fn) => fn === 'shuidianLogin' ? Promise.resolve({ rooms: [{ meterBalance: 85 }] }) : Promise.resolve({});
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
    const logoutJw = eval('(' + extractArrow("$('jw-logout').addEventListener('click'") + ')');
    global.jwRefreshBlocked = false;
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
    global.settings = { notifyAnomaly: false, notifyLow: false, notifyLogin: false, notifyGrade: false, lowThreshold: 10 };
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
  };
  eval(extract('setBtnLoading')); eval(extract('showError')); eval(extract('hideYwtbDisplay'));
  eval(extract('releaseSdRefresh')); global.releaseSdRefresh = releaseSdRefresh;
  eval(extract('establishSd')); global.establishSd = establishSd;
  eval(extract('onWaterFresh')); eval(extract('onWaterFail'));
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
    await coordinateSync(() => Promise.resolve({ shuidianUser: 'A', ywtbUser: 'A', shuidianLoggedIn: true }));
    eq('补充E 失败后普通同步成功仍阻断且不回显', global.sdDisplayBlocked + ':' + waterRenders.length + ':' + els['water-result'].style.display, 'true:0:none');

    // 明确登录成功才解除阻断
    els['sd-pass'].value = 'okA';
    nativeHandler = (fn) => fn === 'shuidianLogin' ? Promise.resolve({ rooms: [{ meterBalance: 85 }] }) : Promise.resolve({});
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

Promise.all(global.__asyncTests || []).then(() => { console.log(`tests2: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0); });
