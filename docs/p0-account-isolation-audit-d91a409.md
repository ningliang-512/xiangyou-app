# 湘邮助手 P0 账号隔离只读审查报告

- **唯一审查基线**：`main` = `d91a409cc1e4b35e67a76d3c26e8b611eb95dee9`
- **审查日期**：2026-12-24（UTC+8）
- **审查性质**：全程只读，直接基于 `app/src/main/assets/index.html` 与 `app/src/main/java/com/ning/xiangyou/*.kt` 真实生产源码推演；未修改任何业务代码、未触碰 Kotlin A5 冻结状态，未以 mock 测试通过等同于生产安全。

---

## 一、第一优先级：R1 独立复核结论（水电登录与静默刷新交错）

**结论：R1 真实存在、生产环境确定性可达，且会导致【错误账号归属 + 错误 UI 展示 + 永久性持久化污染（`history_water`）与跨账号缓存错标（`cache_water`）】。评级：P0。**

### 1. `reqSeq.sd`、`releaseSdRefresh()`、`sessCapture()`、`sessValid()` 的实际关系

- **`reqSeq.sd`（`index.html:1268`）**：`loginShuidian`（`L796`）与 `refreshWater`（`L769`）**共用同一个单调递增序号 `reqSeq.sd`**。登录在途期间触发刷新，`++reqSeq.sd` 会直接使在途登录的 `cap.seq` 失效。
- **`releaseSdRefresh()`（`index.html:756-762`）**：`loginShuidian` 在发起原生登录前主动调用 `releaseSdRefresh()`（`L795`），将 `refreshing = false`、`sdRefreshSeq = 0`，导致 1–5 秒登录网络窗口内**刷新互斥锁完全打开**。
- **`sessCapture(sdSess, "B", ++reqSeq.sd)`（`index.html:1212-1217`）**：切号时**不修改 `sdSess.owner` 和 `sdSess.epoch`**，仅设置 `switchOwner = "B"`、`switchEpoch = ++sdSess.nextEpoch`。登录完成前，`sdSess.owner` 仍是 `"A"`。
- **`sessValid(cap, sdSess, reqSeq.sd)`（`index.html:1218-1223`）**：先查 `cap.seq === reqSeq.sd`，再查是否匹配 `sdSess.owner/epoch` 或 `switchOwner/switchEpoch`。后发起的静默刷新捕获 `(owner: "A", epoch: 1, seq: 2)`，精准匹配尚未切换的 `sdSess` 而直接放行。

### 2. 生产代码完整事件时序（JS + Kotlin 线程模型）

前提：账号 A 已在线（`sdSess.owner="A", epoch=1`，`reqSeq.sd=0`），用户输入账号 B 点击登录。

1. **T1（WebView JS 线程）**：`loginShuidian()`（`index.html:785`）隐藏 `#water-result`、调 `releaseSdRefresh()`（`L795`），捕获 `cap1 = sessCapture(sdSess, "B", ++reqSeq.sd)`（`seq=1`，`owner` 仍为 `"A"`），`await callNative('shuidianLogin', "B", ...)`（`L798`）→ `Bridge.shuidianLogin`（`Bridge.kt:101`）同步落盘 `sd_tx_pending`（`CryptoStore.kt:183, 414-433`），并将登录任务入队到**进程级单线程 FIFO `CryptoStore.io`**（`CryptoStore.kt:282`）。
2. **T2（WebView JS 线程，发生在 `shuidianLogin` 网络耗时窗口内）**：`MainActivity.kt:153-159` `NetworkCallback.onAvailable` → `window.__networkOnline()`（`index.html:845-847`）→ `refreshWater(true)`（`index.html:763`）。因 `refreshing` 已被 `L795` 释放且无退出 pending，直接放行，捕获 `cap2 = { owner: "A", epoch: 1, seq: ++reqSeq.sd (2), blockEpoch: 0, kind: 'refresh' }`（`L769`），调 `Bridge.shuidianBalance`（`Bridge.kt:149-150`）→ `MainActivity.runAsync`（`MainActivity.kt:178-180`）入队到**同一条 `CryptoStore.io` FIFO**（严格排在登录 B 之后）。
3. **T3（`CryptoStore.io` 线程，登录 B 提交）**：`Bridge.kt:108-133` 完成 `snap.login("B")`、`persistSdLogin`、`sdSetOwner("B")` 并执行 **`shuidian.restore(snap.openId, "B", snap.cookieJson())`**（共享客户端已切为 B），回调 `cb1`。
4. **T4（WebView JS 线程，`cb1` 登录续体被丢弃）**：`index.html:800` `sessValid(cap1, sdSess, reqSeq.sd)` 因 `1 !== 2` 返回 `false`，直接 `return`，**跳过 `L802` `establishSd("B")`** → 原生已是 `"B"`，JS `sdSess.owner` 仍是 `"A"`。
5. **T5（`CryptoStore.io` 线程，执行排队的 `shuidianBalance`）**：`Bridge.kt:152` `shuidian.fetchRooms()` 使用已切为 B 的 `shuidian.openId`，拉回 **B 的房间余额 `roomsB`**，回调 `cb2`。
6. **T6（WebView JS 线程，`cb2` 刷新续体通过校验并落盘）**：`index.html:773` & `L684` `sessValid(cap2, sdSess, reqSeq.sd)` 通过 → `onWaterFresh(roomsB, cap2)`（`L683-713`）全线执行。

### 3. 真实可达性与三项污染判定

- **真实可达性**：**高且确定性可达**。单线程 FIFO 保证了只要登录窗口内触发一次默认网络回调（`registerDefaultNetworkCallback` → `__networkOnline`），就必然按 `Login(B) → Balance(拉B数据)` 串行命中。
- **错误账号归属**：**是**。B 的数据被标为 `owner: "A"`。
- **错误 UI 展示**：**是**。`renderWater`（`L712`）与 `renderHome`（`L648`）在 A 会话下渲染 B 余额，且可能按 `B余额 - A旧余额` 误发余额异常通知（`L691-697`）。
- **持久化污染**：**是（含永久性污染）**：
  - `cache_water`（`L699`）被覆盖为 `{ rooms: roomsB, ..., owner: "A" }`（直到下次同步 `establishSd("B")` 才删）；
  - `history_water`（`L704-705`）追加 `{ t, total: totalB, owner: "A" }`，且 `establishSd`（`L1273`）不删 `history_water`，**该错标记录永久留在账号 A 的历史与消耗统计中**。

---

## 二、第二优先级：R2 独立复核结论（`sdAuthPending` 与水电登录续体）

**结论：R2 真实存在、生产可达；触发后在当前 WebView 会话内会永久停留在 `sdDisplayBlocked = true` 阻断态（切页、刷新、退出均无法解除）。评级：P1（状态卡死，无跨账号泄漏）。**

1. **时序**：`loginShuidian`（`index.html:796-798`）记录 `cap.seq=1, blockEpoch=0` → `CryptoStore.accept`（`CryptoStore.kt:417`）同步落盘 `sd_tx_pending`，登录耗时期间 `Bridge.kt:65` 返回 `sdAuthPending: true` → 用户切换一级页触发 `showPage()`（`L563-573`）→ `syncLoginStates()` → `applySyncResult`（`L477-483`）命中 `st.sdAuthPending`，执行 `sessInvalidate(sdSess); reqSeq.sd++; sdDisplayBlocked = true; sdBlockEpoch++;` → 原生登录成功后，`L800-801` 被 `sessValid` 与 `displaySuppressed` 双重拦截，跳过 `L802` → 切回水电页时，`L504-508` 明确禁止 `getState` 解除 `sdDisplayBlocked`，界面持续隐藏 `#water-result`、显示 `#water-login`，`refreshWater` 也被 `L685` 拒绝。
2. **解除条件**：全文件唯一将 `sdDisplayBlocked` 置 `false` 的位置仅 `index.html:802`。会话内切页、刷新、退出均无法解除，只有**重新输密码再登一次且期间不切页**，或**强停/冷启动 App**（`L1239` 内存重置）才能恢复。
3. **附带缺口**：`bindSettings`（`L978-979`）改设置重渲染水电时**漏检 `sdDisplayBlocked`**，在未删缓存的阻断态（如 `getState` 失败 `L521`）下会绕过阻断重新渲染。

---

## 三、全量账号隔离问题清单与 P0 / P1 / P2 风险分级

- **P0（阻断级）**：真实可达的跨账号数据错标、跨账号缓存展示/持久化污染或未授权账号恢复/串号。
- **P1（高危级）**：会话永久卡死、`remember=false`/`pending` 态冷启动违规展示或重登、跨账号误删缓存、共享 WebView/Cookie 竞态。
- **P2（中低危）**：单槽缓存切号丢失、死缓存、全局通知去重与次要模块缺归属隔离。

| 编号 | 级别 | 维度 | 问题摘要 |
|---|---|---|---|
| **I-01 (R1)** | **P0** | 水电 / 异步交错 | 登录与静默刷新共用 `reqSeq.sd` 且登录先调 `releaseSdRefresh()`，导致 B 余额错标 `owner:"A"` 写入 `cache_water`、永久污染 `history_water` 并错误渲染。 |
| **I-02** | **P0** | 教务 / 网页登录切号 | `jwWebLogin` 对所有账号硬编码 `setJwOwner('web-unverified')`（`L1798`）。A→B 连续网页登录时 `user !== jwOwner` 为 `false`，跳过清理与请求失效，直接把 A 的课表/考试/成绩/学业进程/小组件暴露给 B，空数据时还会保留 A 缓存并误发变更通知。 |
| **I-03** | **P0** | 操行分与卫生 / 切号与 `remember=false` | `ConductFetcher.kt:105-109` 在 `remember=false` 时不清除旧 `ywtb_user`/`ywtb_pass`/`ywtb_refresh`，且无并发/退出保护。A 记住登录后切 B 不记住登录，原生仍保留 A 的 `ywtb_user`，下次切页 `syncLoginStates()` 会把 `ywtbSess.owner` 切回 A 并删 B 缓存；退出并发时还可能把 A 凭证写回磁盘。 |
| **I-04** | **P0** | 教务 / 读取入口门控 | `jwCacheVisible(c, owner)`（`L1166-1170`）对无 `owner` 旧缓存直接 `return true`（无视 `owner` 为空或已退出）。退出或 `jw_logout_pending` 状态下仍会被概览页、考试提醒、`TodayWidget`、`visibilitychange`/`__networkOnline` 读取并写回桌面小组件。 |
| **I-05 (R2)** | **P1** | 水电 / `sdAuthPending` 时序 | 登录期间切页读到 `sdAuthPending=true` 导致成功登录被丢弃、会话内永久卡死在阻断态；且 `bindSettings`（`L978-979`）漏检 `sdDisplayBlocked`。 |
| **I-06** | **P1** | 水电 / 强停与冷启动 | 冷启动 `L2070` 仅判 `sdSessionReady \|\| sdLocal` 而**未判 `!state.sdAuthPending`**，在 `sd_tx_pending` 态仍自动触发 `refreshWater(true)` 用旧密码重登；且 JS 完全未读取 `sdPersistenceUnconfirmed` 与 `persistenceUnconfirmed`。 |
| **I-07** | **P1** | 水电与教务 / `remember=false` 冷启动 | ① 水电 `remember=false` 仍存 `shuidian_user`，冷启动 `shuidianLoggedIn=false` 但 `L2043` 仍置 `sdSess.owner="A"`，`renderHome`（`L880-885`）未检登录态直接渲染 A 余额。② 教务 `remember=false` 因 `jiaowu_user` 在盘上，`getState` 返回 `jwLocal=true`，冷启动与切页同步隐藏登录框、展示旧缓存并触发无效刷新。 |
| **I-08** | **P1** | 教务 / 渲染取数 Cookie 污染 | `RenderFetcher.kt:29-33` 注入 `chaoxing.cookies` 到全局 `CookieManager` 前未清旧教务域 Cookie、结束未清、遍历未加锁（未用 `snapshotCookies()`）；`Bridge.jwLogin` 仅在 `!remember` 时清 Cookie，切号后隐藏 WebView 存在 Cookie 混用风险。 |
| **I-09** | **P1** | 操行分与卫生 / 并发 WebView 共享存储 | `ConductFetcher.kt:51-54, 119` 将令牌写入共享源 `https://xg.eduzhyx.cn` 的 `localStorage('uisAccessToken')` 并在 `finish()` 删除，操行分与卫生并发查询或切号并发会互相覆盖/提前清空令牌。 |
| **I-10** | **P1** | 水电 / 缓存误删 | 设置页「清除历史」（`L1003`）执行 `store.del('history_water')`，一次删光所有账号历史；且 `history_water` 共用全局 180 条上限（`L705`），单账号高频刷新会挤出其他账号记录。 |
| **I-11** | **P1** | 状态缓存 / 读取入口缺 `owner` | `status_water`、`status_jw`、`jw_status` 均无 `owner` 字段，`renderHome`（`L882, L900-901, L952-954`）与 `jwMeta`（`L1305`）直接读取，切号/退出/阻断态未清空时会跨账号显示失败提示。 |
| **I-12** | **P2** | 全量 / 单槽持久化口径 | `cache_water`、`cache_conduct`、`cache_hygiene`、`cache_jw_*`、`cache_academic` 均为单槽键，切号直接删上一账号缓存（不串号，但切回后缓存已丢）。 |
| **I-13** | **P2** | 操行分与卫生 / 死缓存与读取细节 | `cache_hygiene`（`L2003`）只写不读；`renderConduct`（`L1926`）读 `cache_conduct` 更新时间未走 `cacheVisible`；`L1974` 调 `callNative('notify', ...)` 但 `Bridge.notify` 无 `cbId` 导致通知静默报错。 |
| **I-14** | **P2** | 其他共享状态与乐校通 | `notify_sent`/`notify_events`（`L436, L444`）无账号维度致跨账号通知抑制；`kb_semester`（`Bridge.kt:341`）为全局单槽键；`window.__onAuthState`（`L363`）为空实现；乐校通 `cache_lxt_balance`（`L560, L1848, L1901`）无 `owner` 且切号不清缓存。 |

### 全量 `store.get` 读取入口盘点

- **已接入 `cacheVisible` / `historyFor`**：`cache_water`（其中 `L978` 缺阻断校验、`L880` 缺登录态校验）、`history_water`、`cache_academic`、`cache_conduct`（`L1926` 元信息读取漏接）。
- **门控有缺口或无归属校验**：`cache_jw_kb/exam/grades`（**I-04**）、`status_water`/`status_jw`/`jw_status`（**I-11**）、`cache_lxt_balance`（**I-14**）。
- **应用级共享（无需按账号隔离）**：`cache_calendar`、`settings`。

---

## 四、生产代码证据索引

- **I-01 (R1)**：`index.html:756-762, 763-783, 785-818 (L795-803), 683-713 (L699, L704-705), 845-849, 1212-1223`；`Bridge.kt:101-173`；`CryptoStore.kt:282`；`MainActivity.kt:150-165, 178-188`。
- **I-02**：`index.html:1792-1805 (L1798), 1294-1303, 1706-1735`；`JwWebLogin.kt:124-131`。
- **I-03**：`ConductFetcher.kt:105-109`；`Bridge.kt:67, 406-411`；`index.html:457-475, 2044`。
- **I-04**：`index.html:1166-1170, 1286-1289, 841, 848, 863, 903, 1449, 2072`。
- **I-05 (R2)**：`CryptoStore.kt:129-131, 174-175, 417`；`Bridge.kt:65`；`index.html:477-516, 685, 800-802, 978-979, 1239`。
- **I-06**：`MainActivity.kt:48-52`；`Bridge.kt:51-54`；`index.html:2043, 2070`。
- **I-07**：`Bridge.kt:51-58, 115-120`；`CryptoStore.kt:190-200`；`index.html:552-554, 880-885, 2043, 2058-2071`。
- **I-08**：`RenderFetcher.kt:29-33`；`ChaoxingClient.kt:53`；`Bridge.kt:211`。
- **I-09**：`ConductFetcher.kt:51-54, 119`。
- **I-10**：`index.html:700-706, 1002-1005`。
- **I-11**：`index.html:610-613, 640, 882, 900-901, 952-954, 1305, 1749-1762`。
- **I-12 ~ I-14**：`index.html:363, 434-449, 560, 1272, 1278, 1297-1299, 1848, 1901, 1926, 1974, 2003`；`Bridge.kt:92, 341`。

---

## 五、最小修复范围建议（仅方案与边界，不写代码，严守 A5 冻结）

**冻结红线**：不动 `CryptoStore.kt` 的 A5 核心事务机制（`AuthSession` / `PrefsTxPersistence` / `persistLock` / `jw_tx_pending` / `sd_tx_pending`）；仅在 `index.html` 与非 A5 冻结的业务适配文件（`ConductFetcher.kt`、`RenderFetcher.kt`）做最小化定向修复：

1. **I-01 (R1)（仅 JS）**：引入独立 `sdLoginInFlight` 门控，登录在途期间禁止 `refreshWater` 启动；解耦登录与刷新的序号，刷新不得令在途登录 `cap` 失效。
2. **I-02（仅 JS）**：每次 `jwWebLogin` 成功一律视为新会话（强制 `invalidateJwRequests()`、清教务全部缓存与状态、`clearWidgetData()`，或为每次网页登录分配递增会话标识的 `jwOwner`）。
3. **I-03 & I-09（`ConductFetcher.kt` + JS）**：`remember=false` 时显式清除旧 `ywtb_user`/`ywtb_pass`/`ywtb_refresh`；为一网通办请求增加代次与串行互斥，防止 `conductLogout` 后旧回调回写凭证及操行分/卫生并发覆盖 `localStorage`。
4. **I-04（仅 JS）**：将 `jwCacheVisible(c, owner)` 收紧为 `!!(c && owner && c.owner === owner)`，无 `owner` 旧缓存一律不展示、不写桌面小组件。
5. **I-05 (R2)（仅 JS）**：本端 `sdLoginInFlight === true` 时，`applySyncResult` 遇到 `st.sdAuthPending === true` 属预期中的本端登录事务，不再递增 `reqSeq.sd` 或置永久 `sdDisplayBlocked`；并在 `bindSettings`（`L979`）补上 `!sdDisplayBlocked` 校验。
6. **I-06 / I-07 / I-08 / I-10 / I-11**：
   - JS 启动 `L2070` 补 `!state.sdAuthPending && !state.sdPersistenceUnconfirmed && state.shuidianLoggedIn` 门控；`renderHome` 补登录态校验；教务冷启动与切页同步区分 `remember=false` 且 `!jwSessionReady`，不再误显旧缓存或触发无效刷新。
   - 「清除历史」改为仅过滤删除当前 `sdSess.owner` 的条目；`status_water`/`status_jw`/`jw_status` 补 `owner` 校验或在切号/阻断态严格隐藏。
   - `RenderFetcher.kt` 改用 `chaoxing.snapshotCookies()` 并在注入前与结束后清理教务域 `CookieManager`。

---

## 六、是否具备进入修复阶段的条件

**结论：具备进入定向修复阶段的条件，但需先确认 3 项前提：**

1. **锁定口径**：确认 P0 阶段是否接受「单槽缓存切号清除旧账号缓存（I-12）」以防过度重构；并确认允许小范围修改非 A5 冻结的 `ConductFetcher.kt` 与 `RenderFetcher.kt`（`CryptoStore.kt` 及 `Bridge.kt` A5 事务层保持完全冻结）。
2. **严控范围**：本轮仅修 **P0（I-01~I-04）+ 核心 P1（I-05~I-11）**，不混入 P2。
3. **真机验收**：除补充 R1/R2/I-02/I-04 的自动化时序用例外，必须完成**真机多账号切号、断网重连、强停冷启动**验证。
