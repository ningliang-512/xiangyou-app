# 湘邮助手「旧凭证清理自动恢复」第二期 — 设计修订 r6：JS 退出意图生命周期（只做设计）

- 代码基线：实施分支 `feat/jw-cleanup-auto-recovery-3890022` 的 `60c5064f4bbd657d37753dcbdedc789fcf6ae8ca`
- 设计基线：r5，提交 `36aa2e542b9c7436cbf5d2e750dcfa41eeeaa64f`，文件 `docs/jw-cleanup-auto-recovery-phase2/phase2-design-r5.md`
- 定位依据：`review/jw-cleanup-auto-recovery-diagnosis-60c5064` 的 `d07c651b888339eef7be27c2c8544b490a13e1f8`，文件 `docs/jw-cleanup-auto-recovery-60c5064/diagnosis.md`
- 修订原因：Muse 真机回归中，B 项（正常退出后重启出现恢复入口并阻止登录）和 C 项（中断退出后自动恢复未观察到接管）不通过。只读定位确认 B 项是实现按 r5 执行的必然结果。
- 本轮性质：**只做设计修订，不是实施授权。** 本文没有修改生产代码或测试，没有提交、推送、合并，也没有创建 PR。任何代码改动都要等 GPT 独立只读审查和负责人的明确实施授权。

代码行号按 `60c5064` 计。`index.html` 指 `app/src/main/assets/index.html`。

> **修订记录 rev2（基于 `7ecc8429857b79ae47b79adbb0c815159444f21e`）**：按 GPT 对 r6 的独立只读审查，只做三项文档修订，不改变 r6 的架构、确认条件或安全边界，不修改生产代码和测试。
> 1. 修正场景 D：区分当前进程与重启后。回调丢失时 `finally` 不执行，当前进程中 `#jw-result` 的旧教务数据可能仍然可见（5.1 D、5.2、6.4）。
> 2. 新增场景 H：JS 意图未落盘且原生 pending 未写入的组合，作为明确的 fail-closed 缺口和验收限制；强停场景 B、C、D 及场景 E、F 区分 JS 意图已落盘与未落盘（5.1、5.2、8 风险 3）。
> 3. 将手动恢复可能清除新账号凭证标为未解决的 P1 风险（8 风险 7），并补充 `JwWebLogin.open()` 在打开网页登录前再次 best-effort 清理教务 Cookie 的事实（1.5、4.4、8、10）。

> **修订记录 rev3（基于 `93bc9cee4bdcec3844c30c1d6c11ea961888d042`）**：按负责人对 GPT 第二轮审查的决定，只针对 **P1 风险 7**（连续 `apply()` 删除未落盘后，手动恢复可能清除新账号凭证）做文档修订，不推翻 r6 的架构、确认条件和安全边界，不修改生产代码和测试。
> 1. 新增第 13 节：P1 风险 7 的解决方案与时序证明。核心保证是：**手动恢复（恢复入口 / `recoverJwLogout()`）不得仅凭可能残留的 JS `jw_logout_pending` 意图，就对当前账号执行 `callNative('jwLogout')`**。做法是：在同一键 `jw_logout_pending` 中把退出意图改为绑定账号的载荷 `{ at, user }`；手动恢复先强制复读 `getState`，再按四个分支处理；分支 4 改为展示当前账号并要求用户显式二选一。
> 2. 更新第 8 节风险 7、场景 A/B/B′/D 中对风险 7 的引用、5.2 表中相关行、第 2、4.2、9、10、11、12 节，使全文一致。场景 H 与 CookieManager best-effort 边界保持 rev2 原文不变。
> 3. rev3 同样**只是设计**，不是实施授权；不批准 `60c5064` 合并 `main`。

> **修订记录 rev4（基于 `21a2e6664016e1879a48f37f1e666e4a9155f338`）**：按负责人转达的 GPT 对 rev3 的复审意见，只做三项文档修订，不修改生产代码、测试、Kotlin、A5 或任何 pending key。
> 1. **P1：UNKNOWN 不再作为清理授权。** 手动恢复的 rev3 分支 1 拆为 **分支 1A**（原生 `P === true` 或 `U === true`：保留现有权威清理路径）和 **分支 1B**（UNKNOWN：`getState` 失败、抛错、超时，`P` 或 `U` 缺失或非布尔，或 `P === false && U === false` 但 `jwLoggedIn` 缺失或非布尔）。分支 1B 保持 fail-closed 门控，**不自动调用 `jwLogout`**，**不提供「保留当前账号并解除拦截」**，只允许重新读取 `getState`；读到有效状态后重新分类为 1A、2、3 或 4。同步修改 2、4.2、8 风险 5 与风险 7、10 第 9/17/22 项及新增第 25/26 项、11、12、13.2、13.3、13.4、13.5、13.6、13.7 时序 5，并新增时序 6。
> 2. **分支 4 选项 2 的防竞态复核。** 用户显式确认之后、调用 `jwLogout` 之前，再次 `getState`，必须同时满足 `P === false`、`U === false`、`jwLoggedIn === true`、当前账号与确认界面展示的账号严格一致（真实学号、`"web-unverified"`、空或无法识别均按展示时的值精确比较）。任一不满足或 UNKNOWN：立即中止，不执行 `jwLogout`，按复读结果重新分类。新增时序 7 和验收第 27 项。
> 3. **解除门控的并发安全分析（新增 13.9）。** 核对 `60c5064` 的 `Bridge.kt`、`CryptoStore.kt`、`JwWebLogin.kt`、`KbSync.kt`、`MainActivity.kt` 和 `index.html`，分析分支 2、3、4 中「`getState` 复读 → `store.del` → 解除门控」之间的窗口。结论：JS 单飞和按钮禁用只能阻止同一 WebView 内由 JS 点击发起的并发操作；现有机制**没有**跨越这三个步骤的跨调用事务、原生锁或 CAS，跨层并发安全**未被完全证明**。新增时序 8 和验收第 28 项，并把该限制写入第 8 节风险 10 和第 10 节验收限制。
> 4. D1/D3 不可区分的结论（13.4）、场景 H、Cookie best-effort 边界、r5 UNKNOWN 启动规则和其余 r6 安全边界保持不变。rev4 仍**只是设计**，不是实施授权；不批准 `60c5064` 合并 `main`。

> **修订记录 rev5（基于 `d3ad40d05fcdae3b3a027d0439a21d4da49cf199`）**：按负责人转达的 rev5 修订要求，只做文档修订，**不修改生产代码、测试、Kotlin、A5 冻结文件或任何 pending key**。rev5 **只是设计，不是实施授权**；不批准 `60c5064` 合并 `main`。
> 1. 修正第 7 节 UNKNOWN 提示文案：明确 UNKNOWN 状态下点击只重新读取 `getState`（重新检查状态），不执行退出清理；同步修正第 7 节 rev4 说明、13.4 分支 1B 的按钮与提示描述和时序 6，使任何 UNKNOWN 相关文案都不再暗示点击会执行退出或清理；并记录恢复入口按钮原文「退出并清理旧凭证」（`index.html:189`、`1610`、`1622`）在分支 1B 下会暗示清理。
> 2. 在第 8 节风险 7 和第 13.9 节（新增 13.9.6）明确记录跨层并发残余时序：恢复流程开始前已发起、尚未完成的密码登录（`jwLogin`）或网页登录（`jwWebLogin`）→ 前置 `getState` 读到账号 A → 用户显式确认退出 A → 确认后复读仍为 A → 已开始的登录事务完成并写入 B → `jwLogout` 随后取得认证互斥并清理 B。附时序 9，标明为跨层并发残余竞态，不是顺序执行证明。
> 3. 明确区分三点：（a）顺序执行情况下的盲目误删窗口已经关闭；（b）UNKNOWN 不再授权清理；（c）已开始的原生认证事务与恢复流程交错仍可能导致误删，尚未完全解决。
> 4. P1 风险 7 的状态统一改为「主要顺序时序已防护，跨层并发残余风险仍存在」，不再写成已关闭或已解决（5.1 A、第 8 节风险 7、第 10 节第 15 项、第 12 节、13.8）。
> 5. 第 10 节新增验收第 30 项：单元测试至少模拟已开始的登录事务与恢复流程交错；若现有架构无法保证安全，记录为未解决限制，模拟测试通过不得替代原生原子性保证。
> 6. 保留 rev4 的 UNKNOWN 拆分（分支 1A / 1B）、分支 4 选项 2 确认后复读、D1/D3 不可区分结论和 13.9 的并发限制；r6 其他安全边界不变。

## 0. 结论摘要

1. r6 只调整 JS 退出意图 `jw_logout_pending` 的清除时点：正常退出的原生 `jwLogout` 成功返回，并且随后重新读取 `getState`、两个原生字段都存在、都是布尔值、都为 `false` 时，才删除 JS 意图。自动恢复和手动恢复在同样的确认通过后，也删除 JS 意图。其他任何情况都保留意图和门控。
2. 这个确认只证明**原生持久化凭证清理已提交**，并且本进程内 `persistenceUnconfirmed` 为 `false`。它**不证明 WebView Cookie 清理已执行**，也不证明**所有旧凭证均已确认清除**。r6 不声称后两者成立。
3. JS 意图的删除本身不保证落盘。`store.del` 最终走 `SharedPreferences.apply()`，强停可能丢失这次删除。删除丢失后，重启仍看到 JS 意图，按 r5 原规则保持门控并显示手动恢复入口。这是保守的误拦截，不是错误放行。
4. 启动分类规则、自动清理授权条件、UNKNOWN 规则全部沿用 r5。r6 改变的是：正常退出或恢复确认完成后，磁盘上通常不再留下 JS 意图，因此下次启动更常落入 r5 的「两个字段都是 `false`，且没有 JS 退出意图」一行。
5. 登录按钮被门控禁用时增加说明文字。这是独立的展示层小项，不改变任何门控判断。

## 1. 现状核对（`60c5064`）

### 1.1 JS 意图的写入与删除

- 正常退出点击：`index.html:2257` 写入 `store.set('jw_logout_pending', { at: Date.now() })`，`index.html:2261` 调用原生 `jwLogout`。
- `index.html:2264` 注释写明「JS 意图保留到新登录成功才清除」，`finally` 中没有删除意图。
- 恢复入口 `recoverJwLogout()` 在 `index.html:2291` 也写入 JS 意图。
- 删除 `jw_logout_pending` 的位置只有 `index.html:2171`（密码登录成功）和 `index.html:2221`（网页登录成功）。

### 1.2 正常退出后的状态复读

正常退出的 `finally` 在 `index.html:2276-2279` 重新调用 `getState`，成功时只执行 `rememberJwNativeState(st)`，失败时注释为「原生状态未知时，若仍有退出意图则保留恢复入口」。随后 `index.html:2280` 调用 `updateJwRecoverUi()`。

这次复读**没有用于删除 JS 意图**，也没有检查两个字段是否有效。它只更新恢复入口的显示依据。

### 1.3 启动分类

- `index.html:2583` 读取 JS 意图。
- `index.html:2585`：`autoCleanup = fieldsOk && (state.jwLogoutPending === true || state.persistenceUnconfirmed === true)`。
- `index.html:2586-2587`：`allowLogin` 要求两个字段有效、都为 `false`、没有 JS 意图，且本进程没有已确认的恢复解锁。
- `index.html:2598`：其余情况调用 `keepJwHoldAndBlockOldSession()`，保持登录阻止、隐藏旧结果、显示恢复入口。
- `index.html:2599-2601`：只有 `autoCleanup` 为真才调用 `recoverJwLogout()`。

所以两个原生字段都为 `false`、只有 JS 意图时，不自动清理，保持门控，显示恢复入口。这与 r5 第 69 行一致，也是真机 B 项的直接原因。

### 1.4 恢复成功后的处理

`recoverJwLogout()` 在原生 `jwLogout` 未失败、重新 `getState` 成功且 `jwNativeCleanupConfirmed(st)` 为真时，`index.html:2341-2343` 调用 `releaseJwHoldAfterConfirmedRecovery()`。该函数注释（`index.html:1637`）写明「不清除 JS 退出意图」。因此恢复成功后 JS 意图仍在，下一次重启又会因这个意图进入门控。

`jwNativeCleanupConfirmed(st)`（`index.html:1458-1461`）要求两个字段都存在且都 `=== false`。

### 1.5 原生退出事务与 Cookie 清理时序

`Bridge.jwLogout`（`Bridge.kt:346-389`）：

1. `CryptoStore.jwLogoutTx` 进入 `AuthSession.logout()`（`CryptoStore.kt:445` 起）。
2. 同步写入原生 pending（`writePending` 用 `commit()`，`CryptoStore.kt:115-117`、`451`）。写入失败时置 `persistenceUnconfirmed = true`，终态 `failed`，不执行清理。
3. 清理任务在 FIFO 执行：`clearJwCredentials` 用单个 `commit()` 删除 `jiaowu_user`、`jiaowu_pass`、`jiaowu_cookies`、`jw_remember` 和本事务 pending（`CryptoStore.kt:137-145`、`224-228`）。
4. 只有结果为 `COMMITTED` 时，才在 `runIfCurrent` 内清内存会话，并通过 `activity.runOnUiThread { clearJwCookies() }` 投递 Cookie 清理（`Bridge.kt:378-382`）。
5. 之后 `logout()` 在 `COMMITTED` 分支置 `persistenceUnconfirmed = false` 并交付 `success`（`CryptoStore.kt:475-477`）。`finish("success")` 回调 JS（`Bridge.kt:355-369`）。

`reply` 本身也通过 `runOnUiThread` 投递 JS 回调（`MainActivity.kt:166-173`）。Cookie 清理和 JS 回调是两次独立的 UI 线程投递。回调到达 JS 时，Cookie 清理任务可能还没有执行。即使已投递，也没有完成通知回到 JS。

`clearJwCookies()`（`Bridge.kt:27-36`）是 best-effort：`getCookie` 返回 `null` 时直接返回；逐个写过期 Cookie 后 `flush()`；不回读，不报告结果。投递处的异常被吞掉（`Bridge.kt:381`）。

因此：

| 层次 | 含义 | 当前能否由 JS 确认 |
| --- | --- | --- |
| 原生持久化凭证清理已提交 | `commitClear` 返回 `COMMITTED`，磁盘上的 `jiaowu_*` 凭证和本事务 pending 已删除 | 间接可以：`jwLogout` 成功回调，加上复读两个原生字段都为 `false` |
| WebView Cookie 清理已执行 | UI 线程上的 `clearJwCookies()` 已经运行 | 不能。异步投递，无回读，无回调 |
| 所有旧凭证均已确认清除 | 持久化凭证和 WebView Cookie 都已清除 | 不能 |

`jiaowu_cookies` 是持久化在加密存储里的 Cookie 快照，属于第一层；CookieManager 中的 WebView Cookie 属于第二层。两者不能混称。

补充事实（rev2，`JwWebLogin.kt`，`60c5064`）：后续网页登录有一次独立的 Cookie 清理尝试，不完全依赖退出时那次异步投递。

- `JwWebLogin.open()`（`JwWebLogin.kt:36`）整体在 `activity.runOnUiThread`（`JwWebLogin.kt:37`）中执行。
- 在通过门控检查之后，它在 `JwWebLogin.kt:50` 调用 `clearJwCookies()`（注释：「打开前清残留 cookie，防直跳旧会话」），然后才在 `JwWebLogin.kt:52` 创建 `WebView`，并在 `JwWebLogin.kt:160` 用 `loadUrl` 加载登录页。
- `JwWebLogin.clearJwCookies()`（`JwWebLogin.kt:197-207`）的注释（`JwWebLogin.kt:197`）写明「best-effort，禁止 removeAllCookies」。它与 `Bridge.clearJwCookies` 口径相同：`getCookie` 为 `null` 时直接返回，逐个写过期 Cookie 后 `flush()`，不回读，不报告结果。
- 若 `open()` 因 `persistenceUnconfirmed` 或原生 pending 存在（`JwWebLogin.kt:38-41`），或认证互斥失败（`JwWebLogin.kt:44-47`），会在清理之前返回，不执行这次清理。

因此需要区分三件事：

1. 正常退出成功复核只证明**原生持久化凭证清理已提交**。
2. 后续网页登录会再次尝试清理教务 Cookie，但这次尝试同样是 best-effort。
3. 第 1 点和第 2 点**都不能证明所有 Cookie 已经彻底清除**。

### 1.6 JS 存储的落盘方式

- `store.set` 调用 `Native.secureSet`（`index.html:397-403`），`store.del` 调用 `Native.secureDel`（`index.html:404-411`）。
- `secureSet` 调用 `store.put`，`secureDel` 调用 `store.clear`（`Bridge.kt:289-291`），`clear` 即 `put(name, null)`（`CryptoStore.kt:267`）。
- `put` 使用 `apply()`（`CryptoStore.kt:71-76`）。`CryptoStore.kt:81` 的注释写明：`apply()` 只保证内存更新、磁盘异步，进程被杀可能丢失删除。

结论有两点：

1. JS 意图的**写入**同样走 `apply()`。`index.html:2256` 的注释说「先持久化退出意图」，但这次写入在 `store.set` 返回时并不保证已经落盘。
2. JS 意图的**删除**走 `apply()`。`store.del` 返回时，同一进程内 `store.get` 读到的是内存缓存（`index.html:389`），看起来已删除；强停后重启，磁盘上可能仍有意图。授权范围内没有同步删除 JS 键的接口，因为不能修改 Kotlin。r6 不声称删除已经持久化。

## 2. 相对 r5 的变更

| 项目 | r5 | r6 |
| --- | --- | --- |
| 正常退出成功后的 JS 意图 | 保留到新登录成功 | 原生成功且复读确认两个字段有效并为 `false` 后删除；删除不保证落盘 |
| 自动或手动恢复确认成功后的 JS 意图 | 不清除（r5 B 节） | 在同一确认条件下删除；删除不保证落盘 |
| 启动分类规则 | 见 r5 A 节表格 | 不变 |
| 两个字段都为 `false`、只有 JS 意图 | 不自动清理，保持门控，显示恢复入口，等待手动恢复 | 不变。r6 只是让正常完成后的意图通常不再残留 |
| 自动清理授权 | 只来自有效的原生 `jwLogoutPending` 或 `persistenceUnconfirmed` 为 `true` | 不变 |
| UNKNOWN | 不自动清理，保持门控，阻止旧数据 | 不变 |
| CookieManager | best-effort | 不变，并明确它不在确认条件内 |
| 手动恢复（rev3，rev4 修正） | 点击恢复入口即调用 `jwLogout`（`index.html:2302`） | 先复读 `getState`，按第 13 节分支 1A、1B、2、3、4 处理；两字段为 `false` 时不凭 JS 意图调用 `jwLogout`；UNKNOWN（分支 1B）不调用 `jwLogout`，只重新读取状态（rev4）。启动分类不变 |
| 登录按钮禁用时的说明 | 未规定 | 新增展示层说明，不改变门控 |
| 新登录成功时删除意图（`index.html:2171`、`2221`） | 保留 | 保留 |

r5 B 节「解除不等于登录成功，也不清除 JS 退出意图」在 r6 中改为：解除仍不等于登录成功；恢复确认通过后可以删除 JS 意图，但删除只影响下次启动的分类，不作为本次解锁的条件。

## 3. 正常退出成功的确认条件

r6 把「正常退出成功」定义为同时满足以下条件：

1. 本次 `callNative('jwLogout')` 收到成功回调，即 `logoutError` 为空（`index.html:2261-2262`）。成功回调表示原生退出事务以 `success` 结束，即 `commitClear` 已 `COMMITTED`。
2. 成功回调之后，本次重新调用 `getState` 成功。
3. 复读结果中 `jwLogoutPending` 和 `persistenceUnconfirmed` 都存在，且 `typeof` 都是 `'boolean'`。
4. 两个字段都 `=== false`。

只有 1 至 4 全部成立，才允许删除 JS 意图。这与 r3/r5 恢复确认条件一致。

不作为确认依据的内容：

- `jwLocal`、`jwSessionReady`：不能证明清理状态。
- JS 意图本身：不能证明原生事务状态（`index.html:1457`）。
- Cookie 清理：无法确认，见 1.5。

### 3.1 重点判断：JS 意图是否只能在原生事务成功、状态复核有效后删除？

**是。** 在退出和恢复路径上，删除 JS 意图的必要条件是：本次原生 `jwLogout` 没有失败，随后的 `getState` 成功，两个原生字段都存在、都是布尔值、都为 `false`。

理由：

- 只看成功回调不够。成功回调之后，同一进程内仍可能有后续事务改变状态；复读是对当前原生状态的再次确认。
- 只看复读也不够。两个字段都为 `false` 可能来自本次没有真正执行清理、而读取到的是其他状态；要求本次调用未失败，可以把「本次事务提交成功」作为前提。
- 复读失败、字段缺失、类型错误或任一字段为 `true`，都不能证明清理已提交，按 fail-closed 保留意图。

例外说明：新登录成功时删除意图（`index.html:2171`、`2221`）是现有行为，依据是原生登录成功返回。登录在 `persistenceUnconfirmed` 或原生 pending 存在时会被拒绝（`Bridge.kt:178`），所以登录成功本身已排除这两种原生未确认状态。r6 不改变这条路径。

这个必要条件**不是**「所有旧凭证均已确认清除」的证明。满足它只能说明原生持久化凭证清理已提交。

## 4. JS 意图的清除时点

### 4.1 正常退出

在 `index.html:2254` 的退出处理中，`finally` 已完成现有的 JS 侧清理和界面切换后：

1. 若 `logoutError` 非空：不复读用于删除，保留意图。
2. 若 `logoutError` 为空：重新 `getState`。可以复用 `index.html:2276-2279` 的这次复读，但必须记录读取是否成功，并按第 3 节条件判断。
3. 条件全部满足：调用 `store.del('jw_logout_pending')`。
4. 任一条件不满足：保留意图，保持现有门控和恢复入口规则。

同一进程内，正常退出后用户本来就可以重新登录；r6 不改变这一点。删除意图的作用体现在下次启动。

### 4.2 自动恢复与手动恢复

rev3 说明：本节描述的是**实际执行了 `jwLogout` 并确认成功**之后的 JS 意图删除。rev3 之后，手动恢复在两个原生字段都为 `false` 时不一定调用 `jwLogout`，而是按第 13 节分支处理；其中分支 2、分支 3 的保留和分支 4 的选项 1 只删除 JS 意图，不调用 `jwLogout`，删除前必须重新读取 `getState`。rev4：分支 1B（UNKNOWN）既不调用 `jwLogout`，也不删除 JS 意图。

`recoverJwLogout()` 在 `index.html:2341-2343` 解除门控的同一确认通过后，追加删除 JS 意图。

- 删除不是解锁条件。解锁仍只依据 r3/r5 的恢复确认。
- 如果删除丢失，本次进程内的解锁不受影响；下次重启若仍读到意图，按 r5「只有 JS 意图」一行处理，需要再次手动恢复。

### 4.3 删除的持久性限制

删除通过 `apply()` 异步落盘（1.6）。因此：

- 「已调用删除」不等于「删除已落盘」。
- 删除后、落盘前强停，重启可能重新看到 JS 意图。
- 结果是保持门控并显示手动恢复入口，属于保守误拦截。
- r6 不增加同步确认，因为授权范围不允许修改 Kotlin，也没有现成的同步 JS 删除接口。

### 4.4 Cookie 清理边界补充（rev2）

- r6 不把 CookieManager 清理纳入 JS 意图的删除条件。删除意图只依据第 3 节的原生持久化状态确认。
- 退出时的 Cookie 清理是 `COMMITTED` 之后通过 `runOnUiThread` 异步投递的（`Bridge.kt:378-382`），成功回调可能先到，且没有完成通知或回读。
- 后续网页登录打开前，`JwWebLogin.open()` 会在 UI 线程再次调用 `clearJwCookies()`（`JwWebLogin.kt:37`、`50`），早于创建 `WebView`（`JwWebLogin.kt:52`）和加载登录页（`JwWebLogin.kt:160`）。见 1.5。
- 这两次清理都是 best-effort。所以：正常退出成功复核只证明原生持久化凭证清理已提交；后续网页登录会再次尝试清理教务 Cookie；两者都不能证明所有 Cookie 已经彻底清除。

## 5. 状态转移

记号：`P` = 原生 `jwLogoutPending`，`U` = `persistenceUnconfirmed`，`J` = JS 意图 `jw_logout_pending`。

「重启后」指同一场景之后进程被强停或正常结束，再次冷启动，并按 r5 启动分类处理。

rev2 记号与约定：

- **「调用过 `store.set`」不等于「意图已经持久化」。** J 的写入和删除都走 `apply()`（1.6）。下文「J 已落盘」指这次写入已到达磁盘；「J 未落盘」指写入尚未到达磁盘时进程被杀，重启后磁盘上没有 J。
- 涉及强停的场景按 J 已落盘 / J 未落盘分别说明。J 未落盘且原生 pending 也未写入的组合见场景 H。

### 5.1 逐项场景

**A. 正常退出，原生清理成功，状态复核成功。**

- 过程：写入 J，原生 `jwLogout` 成功，复读成功且 `P=false`、`U=false`，删除 J。
- JS 意图是否保留：本进程内已删除。若删除已落盘，不保留；若删除未落盘且随后强停，重启后仍保留。
- 重启后是否允许登录：删除已落盘时允许（r5 行：两个字段 `false`，无 J）。删除丢失时不允许，等待手动恢复。
- 是否显示恢复入口：删除已落盘时不显示；删除丢失时显示。
- 是否允许自动清理：不允许，也不需要。两个字段都为 `false`。
- 是否可能展示旧数据：不会因本次改动展示。退出时已清 JS 缓存和归属（`index.html:2267-2271`）。WebView Cookie 是否残留未知，但不作为展示旧教务数据的来源。
- 新账号凭证被误删的风险：本路径不调用清理。若删除丢失导致重启后门控，rev3 之前用户手动恢复会调用 `jwLogout`；rev3 按第 13 节分支处理。见第 8 节风险 7：rev3 之前手动恢复可能清除新账号凭证；rev3 按第 13 节在顺序执行情况下关闭盲目误删窗口。rev5：P1 风险 7 的状态为「主要顺序时序已防护，跨层并发残余风险仍存在」。

**B. 原生清理成功，但 JS 删除意图前被强停。**

- 过程：原生 `commitClear` 已提交，JS 尚未执行删除，或已执行删除但尚未落盘。退出开始时调用过 `store.set('jw_logout_pending')`（`index.html:2257`），但这次写入走 `apply()`，不保证已落盘。
- JS 意图是否保留：
  - **J 已落盘**：保留在磁盘上。
  - **J 未落盘**：重启后磁盘上没有 J。强停后 J 不会继续存在。
- 重启后是否允许登录：
  - **J 已落盘**：不允许。`P=false`、`U=false`、J 存在，按 r5「只有 JS 意图」一行保持门控。
  - **J 未落盘**：允许。`P=false`、`U=false`、无 J，落入 r5「无 J」一行。本场景原生清理已提交，旧持久化凭证已删除，因此这里的放行不是旧凭证残留的放行；但 WebView Cookie 是否残留仍无法确认（1.5、4.4）。
- 是否显示恢复入口：J 已落盘时显示；J 未落盘时不显示。
- 是否允许自动清理：不允许。两个字段都为 `false`；JS 意图也不授权自动清理。
- 是否可能展示旧数据：不展示。原生持久化凭证已删除，JS 缓存的展示受启动门控约束。
- 新账号凭证被误删的风险：无自动删除。J 已落盘时，rev3 之前手动恢复会再次执行 `jwLogout`；若重启前同一进程已登录新账号而删除未落盘，rev3 之前手动恢复可能清掉新账号凭证，见第 8 节风险 7。rev3 的处理：重启后没有新登录、`jwLoggedIn=false` 时进入第 13 节分支 2，复读确认后只删除 J，不调用 `jwLogout`；已登录不同新账号 B（非 `web-unverified`）时进入分支 3，禁止清理并只提供保留 B；同一账号重登、`web-unverified` 或旧格式 `{ at }` 时进入分支 4，保持门控并要求用户显式二选一。

这是 r6 接受的保守边界：原生已清理完成，但 J 已落盘时重启仍要求手动恢复一次。rev3 中这一次手动恢复在分支 2 下只删除 J，不再调用 `jwLogout`。

**C. 原生清理失败。**

- 包括 `cleanup_failed`、`submit_failed`、`failed`、`superseded`，以及登录进行中被拒绝（`Bridge.kt:347-349`）。这些都以失败回调返回 JS，`logoutError` 非空。
- JS 意图是否保留：保留。
- 重启后是否允许登录：不允许。若磁盘 pending 仍在，`P=true`，保持门控；若 pending 未写入（例如 pending 落盘失败），重启后 `U` 从 `false` 开始（`CryptoStore.kt:384`），只剩 J，同样保持门控。
- 是否显示恢复入口：显示。
- 是否允许自动清理：重启后 `P=true` 时允许自动尝试一次；只剩 J 时不允许。
- JS 意图落盘情况（rev2）：
  - **J 已落盘**：上面的结论成立。`P=true` 时由原生 pending 保持门控并允许自动恢复；`P=false` 时由 J 保持门控，等待手动恢复。
  - **J 未落盘**：若磁盘 pending 仍在（`P=true`），门控和自动恢复仍由原生 pending 保证。若 pending 也未写入，重启后 `P=false`、`U=false`、无 J，而清理失败意味着旧凭证可能仍在；这属于场景 H 的 fail-closed 缺口。
- 是否可能展示旧数据：J 已落盘，或原生 pending 仍在时，不展示。J 未落盘且 pending 未写入时，启动分类按「无 J」允许登录，旧数据保护不能保证（场景 H）。
- 新账号凭证被误删的风险：`superseded` 表示退出已被新登录取代。r6 在失败时不删除意图，也不在本进程追加清理。重启后的自动清理只在原生 pending 存在时发生，沿用 A5/r5 既有事务规则，r6 不改变。

**D. 原生调用没有回调或回调丢失。**

- 过程：`await callNative('jwLogout')`（`index.html:2261`）一直不结束，`finally` 不执行，复读和删除都不发生。`callNative` 没有超时（`index.html:426-430`）。
- JS 意图是否保留：本进程内存中保留（`store.set` 先写入内存缓存）。磁盘上是否保留取决于 `apply()` 是否已落盘：
  - **J 已落盘**：重启后磁盘上有 J。
  - **J 未落盘**：重启后磁盘上没有 J。若此时原生 pending 也未写入，见场景 H。
- **当前进程**：
  - 点击退出时设置 `jwRefreshBlocked`（`index.html:2258`）并调用 `invalidateJwRequests()`（`index.html:2259`），但没有把 `jwSessionDataBlocked` 设为 `true`。退出处理函数（`index.html:2254-2283`）中没有任何 `jwSessionDataBlocked` 赋值。
  - 隐藏 `#jw-result` 和切回登录页的操作在 `finally` 中（`index.html:2263`、`2272-2273`）。清理 JS 缓存和归属也在 `finally` 中（`index.html:2267-2271`）。
  - 回调不返回时 `finally` 不执行，因此 `#jw-result` 保持显示（正常登录后它被设为 `block`，`index.html:2177`、`2226`），**退出前的旧教务数据可能继续显示在当前页面上**。`jwRefreshBlocked` 阻止刷新，但不隐藏已经显示的数据。`updateJwRecoverUi()` 也在 `finally` 中（`index.html:2280`），所以当前进程不会因这次退出切换到恢复入口。
  - r6 原稿在此处写「不展示」是错误的，rev2 予以更正。r6 不处理这一当前进程问题；B1 回调丢失问题本身不在本轮范围。
- **重启后**：
  - **J 已落盘**：启动门控阻止旧数据展示。是否允许登录、是否自动清理取决于原生字段：`P=true` 时自动尝试恢复，确认成功后才解除；`P=false`、`U=false` 时按「只有 JS 意图」保持门控并显示恢复入口。
  - **J 未落盘**：若原生 pending 已写入（`P=true`），仍由原生 pending 保持门控并允许自动恢复。若原生 pending 也未写入，重启后 `P=false`、`U=false`、无 J，r5 启动表允许登录，fail-closed 门控不能保证（场景 H，第 8 节风险 3）。原生侧实际停在哪一步未知。
- 是否显示恢复入口：当前进程不显示（见上）。重启后 J 已落盘或 `P=true` 时按 r5 显示；J 未落盘且 pending 未写入时不显示。
- 新账号凭证被误删的风险：无新增。若重启后因 J 进入门控并手动恢复，rev3 之前适用第 8 节风险 7；rev3 按第 13 节分支处理，不凭 JS 意图调用 `jwLogout`。
- 范围说明：B1 回调丢失问题本身不在本轮处理范围。r6 只规定：没有成功回调就不删除意图。

**E. 原生清理返回成功，但 `getState` 失败。**

- JS 意图是否保留：本进程内保留。若随后强停：J 已落盘时重启后保留；J 未落盘时重启后没有 J。后者原生清理已成功，旧持久化凭证已删除，按「无 J」允许登录，与场景 B 的 J 未落盘分支相同。
- 重启后是否允许登录：J 已落盘时不允许，`P=false`、`U=false`、J 存在，保持门控。J 未落盘且随后强停时允许，旧持久化凭证已删除。
- 是否显示恢复入口：J 已落盘时显示；J 未落盘且随后强停时不显示。
- 是否允许自动清理：不允许。
- 是否可能展示旧数据：不展示。
- 新账号凭证被误删的风险：无自动删除。

J 已落盘时这与 B 相同，是保守误拦截。

**F. `getState` 返回字段缺失、类型错误或 UNKNOWN。**

- JS 意图是否保留：本进程内保留。若随后强停：J 已落盘时重启后保留；J 未落盘时重启后没有 J，此时若原生 pending 也未写入，重启后是否仍有旧凭证取决于原生事务实际结果，无法由 J 判断（参照场景 H）。
- 重启后是否允许登录：J 已落盘时不允许。若重启时启动 `getState` 仍为 UNKNOWN，按 UNKNOWN 保持门控；若重启时字段有效且都为 `false`，但 J 保留，仍按「只有 JS 意图」保持门控。J 未落盘且原生 pending 未写入时，按场景 H 可能允许登录。
- 是否显示恢复入口：显示。
- 是否允许自动清理：UNKNOWN 时不允许；字段有效且至少一个为 `true` 时按 r5 允许。
- 是否可能展示旧数据：不展示。
- 新账号凭证被误删的风险：无自动删除。

**G. CookieManager 清理尚未实际执行时，原生成功回调已经到达。**

- 过程：`commitClear` 已 `COMMITTED`，`clearJwCookies()` 已投递到 UI 线程但尚未运行，JS 收到成功回调并复读 `P=false`、`U=false`，按 r6 删除 J。
- JS 意图是否保留：删除已落盘时不保留；删除丢失时保留。
- 重启后是否允许登录：删除已落盘时允许。
- 是否显示恢复入口：删除已落盘时不显示。
- 是否允许自动清理：不允许。
- 是否可能展示旧数据：教务结果和缓存来自原生持久化凭证和 JS 缓存，这两者已清理。WebView Cookie 残留不等于教务结果展示。若进程在 Cookie 清理运行前被杀，Cookie 可能残留；之后的网页登录是否受残留 Cookie 影响，本文没有代码证据，列为未解决风险。
- 新账号凭证被误删的风险：无。

- 后续网页登录（rev2）：`JwWebLogin.open()` 会在打开网页登录前再次 best-effort 调用 `clearJwCookies()`（`JwWebLogin.kt:37`、`50`）。这不构成 Cookie 已清除的证明。

G 说明：r6 的确认条件在 G 中同样成立，但它只确认第一层。r6 允许在这种情况下删除意图，与 r5「CookieManager 仍为 best-effort」一致；r6 不把删除意图描述为 Cookie 已清理。若审查认为在无法确认 Cookie 时不应删除意图，则正常退出后的重启仍会保留门控，B 项问题不会解决。这一点需要审查明确裁决。

**H. JS 意图未落盘，且进程在原生 pending 写入成功之前被杀（rev2 新增）。**

- 过程：退出开始时调用 `store.set('jw_logout_pending', ...)`（`index.html:2257`），写入经 `apply()` 异步落盘；随后调用原生 `jwLogout`，原生才同步写入事务 pending（`writePending` 用 `commit()`，`CryptoStore.kt:115-117`、`451`）。若进程在原生 pending 写入成功之前被杀，而 JS 写入又恰好没有落盘，两个信号都没有留下。
- 重启后状态：原生 pending = `false`，`persistenceUnconfirmed` = `false`（不落盘，`CryptoStore.kt:384`），JS 意图不存在，旧凭证可能仍存在。
- JS 意图是否保留：不保留。
- 重启后是否允许登录：允许。r5 启动表「两字段有效且都 `false`，无 J」一行放行登录。
- 是否显示恢复入口：不显示。
- 是否允许自动清理：不允许，也没有触发条件。
- 是否可能展示旧数据：可能。没有门控信号，启动后旧持久化凭证仍可能被用于读取或展示旧会话。
- 新账号凭证被误删的风险：不显示恢复入口，不涉及手动恢复。若旧会话仍可用，用户看到的可能是旧账号。

这是明确的 **fail-closed 缺口**，在 `60c5064` 已存在，r6 不引入也不解决。修复需要改变 JS 写入或原生 pending 的持久化方式，超出本轮允许范围（不修改 Kotlin、不新增 pending key）。它必须作为整个退出安全机制的**未解决验收限制**保留：r6 通过不代表退出中断场景已经全部安全。

### 5.2 完整状态转移表

矩阵中的「JS 意图」指磁盘状态。「当前进程」与「重启后」在 D 行分开写。

| 场景 | 本次原生结果 | 复读结果 | JS 意图 | 重启后允许登录 | 重启后显示恢复入口 | 重启后自动清理 | 可能展示旧数据 | 新账号凭证误删风险 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A 正常退出成功并复核成功，删除已落盘 | 成功 | 两字段有效且 `false` | 删除 | 是 | 否 | 否 | 否 | 无 |
| A′ 同 A，但删除未落盘即强停 | 成功 | 两字段有效且 `false` | 磁盘上保留 | 否，等待手动恢复 | 是 | 否 | 否 | 无自动删除 |
| B 清理成功，删除前强停，J 已落盘 | 成功 | 未完成或未删除 | 磁盘上保留 | 否，等待手动恢复 | 是 | 否 | 否 | 无自动删除；rev3 手动恢复按第 13 节分支 2/3/4，不凭 JS 意图调用 `jwLogout` |
| B′ 同 B，但 J 写入未落盘 | 成功 | 未完成 | 磁盘上不存在 | 是（旧持久化凭证已删除） | 否 | 否 | 否 | 无（无 J，不显示恢复入口，rev3 手动恢复分支不适用） |
| C1 清理失败，磁盘 pending 保留（J 是否落盘都不影响） | 失败 | 不用于删除 | 已落盘则保留；未落盘则不存在，但 `P=true` | 否，自动恢复确认前 | 是 | 是（`P=true`） | 否 | 沿用既有事务规则 |
| C2 清理失败，pending 未写入，J 已落盘 | 失败 | 不用于删除 | 保留 | 否，等待手动恢复 | 是 | 否（重启后 `U=false`，只剩 J） | 否 | 无自动删除 |
| C2′ 清理失败，pending 未写入，J 未落盘 | 失败 | 不用于删除 | 不存在 | 是（缺口，见 H） | 否 | 否 | 可能（旧凭证可能仍在） | 无 |
| C3 `superseded` | 失败 | 不用于删除 | 保留 | 否 | 是 | 取决于原生字段 | 否 | 沿用既有事务规则 |
| D 无回调或回调丢失（当前进程） | 未知 | 未执行 | 内存中保留 | 不适用（仍在退出前页面） | 否，`finally` 未执行 | 否 | **可能：`#jw-result` 旧数据可能仍显示** | 无新增 |
| D 无回调或回调丢失，重启后，J 已落盘 | 未知 | 未执行 | 保留 | 否，除非原生 pending 触发自动恢复并确认成功 | 是 | 取决于原生字段 | 否 | 无新增；rev3 手动恢复按第 13 节分支处理 |
| D′ 无回调或回调丢失，重启后，J 未落盘，原生 pending 已写入 | 未知 | 未执行 | 不存在 | 否，自动恢复确认前 | 是 | 是（`P=true`） | 否 | 沿用既有事务规则 |
| D″ 无回调或回调丢失，重启后，J 未落盘，原生 pending 未写入 | 未知 | 未执行 | 不存在 | 是（缺口，见 H） | 否 | 否 | 可能 | 无 |
| E 成功回调后 `getState` 失败（若随后强停，J 未落盘时见 5.1 E） | 成功 | 失败 | 本进程保留；强停后取决于是否已落盘 | 否，等待手动恢复 | 是 | 否 | 否 | 无自动删除 |
| F 复读字段缺失、类型错误（若随后强停，J 未落盘时见 5.1 F） | 成功 | 无效 | 本进程保留；强停后取决于是否已落盘 | 否 | 是 | 重启后 UNKNOWN 则否 | 否 | 无自动删除 |
| G 成功回调早于 Cookie 清理执行 | 成功 | 两字段有效且 `false` | 按 A 删除，不保证落盘 | 同 A / A′ | 同 A / A′ | 否 | 否（Cookie 残留影响未证实） | 无 |
| 恢复确认成功（自动或手动） | 成功 | 两字段有效且 `false` | 删除，不保证落盘 | 删除已落盘则是 | 删除已落盘则否 | 否 | 否 | 无 |
| 恢复失败或复读不通过 | 失败或不确定 | 失败或无效 | 保留 | 否 | 是 | 取决于原生字段 | 否 | 无新增 |
| 启动 UNKNOWN | — | — | 不变 | 否 | 是 | 否 | 否 | 无 |
| H JS 意图未落盘，且原生 pending 写入成功前被杀 | 未完成 | 未执行 | 不存在 | 是（fail-closed 缺口） | 否 | 否 | 可能（旧凭证可能仍在） | 无 |

### 5.3 启动分类（沿用 r5，不变）

| 启动时状态 | 自动清理 | 登录 | 旧数据展示和刷新 | 恢复入口 |
| --- | --- | --- | --- | --- |
| 分类未完成 | 尚未决定 | 阻止 | 阻止 | 不宣称已清理 |
| 两字段有效，至少一个 `true` | 自动尝试一次 | 阻止，直到恢复确认通过 | 阻止 | 显示 |
| 两字段有效且都 `false`，只有 J | 不自动清理 | 阻止，等待手动恢复 | 阻止 | 显示 |
| 启动 `getState` 失败，或字段缺失、非布尔 | 不自动清理 | 阻止 | 阻止 | 显示 |
| 两字段有效且都 `false`，无 J | 不清理 | 允许 | 按现有启动逻辑 | 隐藏 |

## 6. 关键时序图

### 6.1 正常退出成功（场景 A）

```mermaid
sequenceDiagram
    participant U as 用户
    participant JS as index.html
    participant B as Bridge.jwLogout
    participant S as CryptoStore/AuthSession
    participant UI as UI 线程 CookieManager
    U->>JS: 点击退出登录
    JS->>JS: store.set(jw_logout_pending)（apply，写入不保证已落盘）
    JS->>B: jwLogout
    B->>S: 同步写入原生 pending（commit）
    S->>S: commitClear 删除 jiaowu_* 凭证和 pending（commit）
    S->>UI: COMMITTED 后 runOnUiThread 投递 clearJwCookies（异步，无回读）
    S-->>B: success，persistenceUnconfirmed=false
    B-->>JS: 成功回调（可能早于 Cookie 清理实际执行）
    JS->>B: getState（复读）
    B-->>JS: jwLogoutPending=false，persistenceUnconfirmed=false（均为布尔）
    JS->>JS: store.del(jw_logout_pending)（apply，删除不保证已落盘）
    Note over JS: 只确认原生持久化凭证清理已提交，不确认 Cookie 已清理
```

### 6.2 清理成功后、删除意图前强停（场景 B）

```mermaid
sequenceDiagram
    participant JS as index.html
    participant S as 原生事务
    participant D as 磁盘
    JS->>D: 调用写入 JS 意图（apply，写入不保证已落盘）
    JS->>S: jwLogout
    S->>D: commitClear 提交，pending 清除
    S-->>JS: 成功回调
    Note over JS: 强停发生在复读或删除之前
    alt JS 意图写入已落盘
        Note over D: 重启后 P=false，U=false（内存标志重置），JS 意图仍在
        JS->>JS: 按 r5「只有 JS 意图」：不自动清理，保持门控，显示手动恢复入口
    else JS 意图写入未落盘
        Note over D: 重启后 P=false，U=false，无 JS 意图；旧持久化凭证已删除
        JS->>JS: 按 r5「无 JS 意图」允许登录
    end
```

### 6.3 删除已执行但未落盘即强停（场景 A′）

```mermaid
sequenceDiagram
    participant JS as index.html
    participant M as 内存缓存
    participant D as 磁盘
    JS->>JS: 成功回调且复读两字段有效并为 false
    JS->>M: store.del 删除内存中的意图
    JS->>D: apply() 异步删除
    Note over D: 强停可能发生在异步写入之前
    JS->>D: 重启读取
    alt 删除已落盘
        JS->>JS: 无 JS 意图，允许登录
    else 删除丢失
        JS->>JS: JS 意图仍在，保持门控，显示手动恢复入口（保守误拦截）
    end
```

### 6.4 失败、回调丢失、复读失败（场景 C、D、E、F）

场景 D 当前进程：回调不返回时 `finally`（`index.html:2263`）不执行，隐藏 `#jw-result` 的 `index.html:2272` 不执行，旧教务数据可能继续显示。下图中的「保留 JS 意图和门控」只描述意图不被删除，以及重启后的分类，不表示当前进程已经隐藏旧数据。

```mermaid
flowchart TD
    A[退出开始，调用写入 JS 意图，apply 不保证落盘] --> B{jwLogout 回调}
    B -- 没有回调或回调丢失 --> K[保留 JS 意图和门控]
    B -- 失败回调 --> K
    B -- 成功回调 --> C{重新 getState}
    C -- 读取失败 --> K
    C -- 字段缺失或非布尔 --> K
    C -- 任一字段为 true --> K
    C -- 两字段均为 false --> E[删除 JS 意图，删除不保证落盘]
    K --> R{重启时 JS 意图是否已落盘}
    R -- 已落盘或原生 pending 在 --> R1[按 r5 分类：不凭 JS 意图自动清理，保持门控]
    R -- 未落盘且原生 pending 未写入 --> H[场景 H：两字段 false、无意图，r5 允许登录，fail-closed 缺口]
    E --> S[重启后若删除已落盘且两字段为 false：允许登录；若删除丢失：保守门控]
```

## 7. 登录按钮被门控禁用时的说明

现状：

- `applyJwLoginHoldButtons()`（`index.html:1594-1603`）在保持阻止时只设置 `disabled = true`，不写文字。
- `keepJwHoldAndBlockOldSession()`（`index.html:1629-1635`）只显示恢复按钮。
- 登录点击在门控时直接返回（`index.html:2162`、`2209`），禁用按钮的点击也不会触发。
- 已有说明只在登录被原生拒绝后写入（`index.html:2182-2201`）。

r6 展示层规格（独立小项，不参与任何门控判断）：

1. 在登录卡片中 `#jw-error`（`index.html:185`）附近增加一个独立的提示元素，例如 `#jw-login-hold-hint`，不复用 `#jw-error`，避免被登录失败文案覆盖或清空。
2. 提示的显示只跟随 `jwLoginHold`：为 `true` 时显示，为 `false` 时隐藏。显示与隐藏放在 `applyJwLoginHoldButtons()` 内统一处理。
3. 按状态给出文字：
   - 启动分类尚未完成：「正在确认教务登录状态，请稍候。」
   - 自动恢复进行中（`jwRecoverCleaning` 为真）：「正在清理旧凭证，请稍候。」
   - 保持门控且恢复入口显示：原因加指引，例如「教务登录暂不可用：上次退出或旧凭证清理尚未确认完成。请点击下方『退出并清理旧凭证』，完成后再登录。」
   - UNKNOWN（rev5 修正）：「无法确认教务状态，教务登录暂不可用。点击下方『重新读取状态』只会重新读取教务状态，不会执行退出或清理。」
4. 文案不得宣称已清理，不得提示用户通过其他方式绕过登录阻止。
5. 恢复失败时已有的 `#jw-error` 文案（`index.html:2307`、`2321`、`2334`）保留，提示元素不替代它们。
   - rev5 说明：rev4 之前的 UNKNOWN 文案是「无法确认旧凭证清理状态，教务登录暂不可用。请点击下方『退出并清理旧凭证』重试。」，其中按钮名「退出并清理旧凭证」和「重试」会暗示点击会执行退出清理。rev4 只建议改为「请点击下方按钮重新确认状态」，没有替换原文。rev5 将原文替换为上面的文案：明确点击只重新读取 `getState`（重新检查状态），不执行退出或清理。
   - rev5 恢复入口按钮文字：`60c5064` 的恢复按钮 `#jw-recover-logout` 原文是「退出并清理旧凭证」（`index.html:189`），`showJwRecoverEntryExplicit()` 和 `updateJwRecoverUi()` 都会把它设为这句（`index.html:1610`、`1622`）。分支 1B（UNKNOWN）下，点击该按钮只重新读取 `getState` 并重新分类，不调用 `jwLogout`（13.4）。若以后实施，分支 1B 期间该按钮文字必须改为只表示重新读取状态的文字，例如「重新读取状态」，不得保留「退出并清理旧凭证」；状态重新分类为 1A 等会执行清理的分支后，才可以恢复与该分支行为一致的文字。按钮文字只是展示，不改变分支判断。
6. 提示只是展示，不读取或写入任何存储，不调用原生。

## 8. 未解决风险

1. **Cookie 清理无法确认。** `clearJwCookies()` 异步投递、best-effort、无回读（`Bridge.kt:27-36`、`381`）。r6 的确认不覆盖它。后续网页登录打开前，`JwWebLogin.open()` 会在 UI 线程再次 best-effort 调用 `clearJwCookies()`（`JwWebLogin.kt:37`、`50`），早于创建 `WebView`（`JwWebLogin.kt:52`）和加载登录页（`JwWebLogin.kt:160`）；该函数同样不回读、不报告结果（`JwWebLogin.kt:197-207`）。正常退出成功复核只证明原生持久化凭证清理已提交；后续网页登录会再次尝试清理教务 Cookie；两者都不能证明所有 Cookie 已经彻底清除。残留 WebView Cookie 对后续网页登录的影响没有代码证据，未验证。
2. **删除不持久。** JS 意图删除走 `apply()`，强停可能丢失，导致保守误拦截。
3. **写入也不持久（场景 H，未解决的验收限制）。** JS 意图写入同样走 `apply()`。如果退出开始后、意图落盘前强停，且原生 pending 尚未写入成功，重启后 `P=false`、`U=false`、无 JS 意图，而旧凭证可能仍在；r5 启动表此时允许登录。这是明确的 fail-closed 缺口。这是现有实现的限制，r6 不解决，也不能通过修改 Kotlin 解决（不在授权范围）。「调用过 `store.set`」不能当作「意图已经持久化」。r6 通过不代表退出中断场景已经全部安全。
4. **`persistenceUnconfirmed` 不落盘**（`CryptoStore.kt:384`）。重启后只能依靠磁盘 pending 和 JS 意图。
5. **pending 写入前被中断的退出**，重启后只剩 JS 意图，仍需手动恢复。r6 不扩大自动恢复覆盖范围。rev3：这次手动恢复按第 13 节处理；若旧账号凭证仍在且账号相同，进入分支 4，由用户显式二选一，不再盲目调用 `jwLogout`。rev4：若此时手动恢复的复读为 UNKNOWN，进入分支 1B，保持门控，不调用 `jwLogout`，只重新读取状态。
6. **C 项真机原因仍未知。** 真机报告没有记录原生字段。如果 C 项是原生 pending 仍在而自动恢复没有完成，r6 不处理这一类问题。
7. **P1 风险 7：手动恢复可能清除新账号凭证（rev5 状态：「主要顺序时序已防护，跨层并发残余风险仍存在」）。** rev2 记录的过程如下：
   1. 旧账号退出成功。
   2. JS 意图删除通过 `apply()`，但没有落盘。
   3. 用户在同一进程中成功登录新账号。
   4. 新登录成功时再次删除 JS 意图（`index.html:2171`、`2221`），这次删除也没有落盘。
   5. 强停重启，磁盘仍有旧 JS 意图，两个原生字段却都是 `false`。
   6. 用户点击恢复入口，`recoverJwLogout()` 再次调用 `jwLogout`（`index.html:2302`），可能清除新账号凭证。

   rev2 将其标为未解决的 P1 风险。rev3 的结论是「盲目误删窗口已关闭（不再仅凭 JS 意图调用 `jwLogout`）」，详见第 13 节。**rev5 更正：rev3 的结论只对顺序执行成立。P1 风险 7 的当前状态是「主要顺序时序已防护，跨层并发残余风险仍存在」，不得写成已完全关闭或已解决。**
   - **rev5 区分三点：**
     1. **顺序执行情况下，盲目误删窗口已经关闭**：没有其他原生认证事务与恢复流程交错时，手动恢复不再仅凭可能残留的 JS 意图调用 `jwLogout`，而是先复读 `getState` 并按分支 1A、1B、2、3、4 处理（第 13 节）。
     2. **UNKNOWN 不再授权清理**：rev4 分支 1B 保持门控，不调用 `jwLogout`，只重新读取 `getState`。
     3. **已开始的原生认证事务与恢复流程交错仍可能导致误删，尚未完全解决**：见下面的 rev5 残余时序和 13.9.6。
   - D2（已登录的是不同的新账号，且新旧账号都不是 `web-unverified`）：自动识别为残留旧意图，禁止清理，只提供「解除旧退出拦截并保留当前账号」。
   - D1/D3（同一账号重新登录，与旧账号在 `writePending` 前被杀）、`web-unverified` 和旧格式 `{ at }`：没有 Kotlin 持久化代际号，纯 JS 无法自动区分，改为保持门控并强制用户显式二选一。
   - 残留限制（明确记录）：如果用户自己在分支 4 中误选「确认退出并清理当前账号」，则按用户的显式指令执行退出。彻底免询问地区分 D1/D3 需要未来原生持久化登录代际号，不在本期范围。
   - 原生 pending 或 `persistenceUnconfirmed` 为 `true`（rev4 分支 1A）时，保持 r5/r6 权威清理行为，「保留当前账号」不显示也不允许。
   - **rev4 修正（P1）**：rev3 把 UNKNOWN（`getState` 失败、字段缺失或非布尔，或两字段为 `false` 但 `jwLoggedIn` 缺失或非布尔）也归入分支 1，并让手动恢复调用 `jwLogout`。这等于把 UNKNOWN 当成清理授权，与「UNKNOWN 不得授权清理」冲突。rev4 将其拆为**分支 1B**：保持 fail-closed 门控（`jwLoginHold = true`、`jwSessionDataBlocked = true`、隐藏 `#jw-result`、登录禁用），**不自动调用 `jwLogout`**，**不提供「保留当前账号并解除拦截」**，不删除 JS 意图；只允许重新读取 `getState`，读到有效状态后重新分类为 1A、2、3 或 4。**UNKNOWN 在任何情况下都不是原生清理授权。**
   - rev4 补充：分支 4 选项 2 在用户显式确认后、调用 `jwLogout` 前再次 `getState` 复核四项条件，不满足则中止并重新分类（13.4）。
   - 「手动恢复可用」仍不等于「手动恢复在所有状态下都无副作用」；验收须按第 13 节分支逐项核对。
   - rev4 并发限制：分支 2、3、4 的「复读 → 删除 J → 解除门控」之间没有跨层原子性保证，见风险 10 和 13.9。
   - **rev5 残余时序（跨层并发，尚未完全解决）：分支 4 选项 2 显式退出可能清理已开始登录写入的新账号 B。**
     1. 恢复流程开始前，已经发起的密码登录（`jwLogin`，`Bridge.kt:177`）或网页登录（`jwWebLogin` → `JwWebLogin.open()`，`Bridge.kt:282-284`、`JwWebLogin.kt:36`）尚未完成。密码登录在 `tryBeginJwAuth()` 成功后（`Bridge.kt:182`）先经网络登录（`Bridge.kt:192`），再写凭证（`Bridge.kt:193-197`），在 `finally` 中释放互斥（`Bridge.kt:217-218`）。网页登录在 UI 线程 `tryBeginJwAuth()` 成功后（`JwWebLogin.kt:44`）一直持有互斥到成功、失败或取消（`JwWebLogin.kt:43`、`48`、`190-192`），成功后把互斥转交 FIFO 任务（`JwWebLogin.kt:117`），在 `JwWebLogin.kt:124` 写入 `jiaowu_user="web-unverified"`，在 `JwWebLogin.kt:142` 释放。
     2. 用户点击恢复入口，前置 `getState` 读取到账号 A。`getState`（`Bridge.kt:39-76`）不检查 `jwAuthBusy`，所以此时读到的仍是登录完成前的 A。
     3. 进入分支 4，用户显式确认退出 A。
     4. 确认后复读仍为 A：已开始的登录事务尚未写入 B，复读的四项（`P=false`、`U=false`、`jwLoggedIn=true`、`jwUser === shown`）仍可能全部通过。
     5. 已开始的登录事务完成，写入 B（密码登录 `Bridge.kt:193-197`、`205-210`；网页登录 `JwWebLogin.kt:124-128`），然后释放认证互斥。
     6. 恢复流程的 `jwLogout` 随后调用 `tryBeginJwAuth()`（`Bridge.kt:347`）取得认证互斥，执行 `clearJwCredentials`（`Bridge.kt:377`），清理的是调用时的当前凭证，即 B。
     - 关于第 1 步能否发生：`jwLoginHold` 为 `true` 时登录按钮禁用、点击直接返回（`index.html:1594-1603`、`2162`、`2209`），所以恢复流程开始后由本次 JS 点击新发起的登录会被拦住；但这一保护只作用于之后的点击，不取消在门控生效前已经发起、仍在进行中的原生登录。本文没有证明这种「先发起、后门控」的登录不可能与恢复流程交错。
     - 如果登录事务在 `jwLogout` 准入时仍持有互斥，`jwLogout` 会被拒绝并返回失败（`Bridge.kt:347-349`），不会清理；残余风险发生在登录先完成并释放互斥、`jwLogout` 之后才准入的顺序。
     - 结论：确认后复读（rev4）只能排除复读时刻之前已经可见的变化，不能阻止复读之后、`jwLogout` 准入之前完成的已开始登录。要排除这一交错，需要原生把「复核账号」与「清理」合并为带条件的原子操作，须修改 Kotlin，不在本期范围。**rev5 不宣称这一残余风险已经解决。**

8. **学业进程刷新按钮缺少显式门控检查**：已记录为后续防御性改进项，不在 r6 范围。
9. **B1 测试与 r5 行为冲突**：不在本轮范围。
10. **rev4 新增：解除门控的跨层并发限制（未完全证明）。** 分支 2、3、4 在删除 J 之前复读 `getState`，但 `60c5064` 没有跨越「`getState` 复读 → `Native.secureDel` → JS 解除门控」的事务、锁或 CAS。`getState`（`Bridge.kt:39-76`）在 JS 桥线程上直接读取并同步回调；`secureDel`（`Bridge.kt:293-294`）经 `put` 用 `apply()`（`CryptoStore.kt:71-77`、`267`），不经过 `persistLock`；登录、退出事务由 `tryBeginJwAuth`、`admissionLock`、进程级 FIFO `io` 和 `persistLock` 各自保护，但这些保护都不覆盖 `getState` 与 `secureDel` 之间的间隔。JS 单飞（`jwRecoverCleaning`）和 `jwLoginHold` 下的登录按钮禁用只能阻止同一 WebView 内由 JS 点击发起的并发操作，不能阻止非 JS 触发或已在进行中的原生认证事务插入。详见 13.9。**本文不宣称跨层并发安全已经完全证明、无竞态。** 关闭这一窗口需要原生提供条件删除或跨调用锁，须改 Kotlin，不在本期范围。

## 9. 必要前提

1. 不修改 Kotlin、A5 冻结机制和任何 pending key，不新增 pending key。
2. 若以后实施，生产代码只改 `app/src/main/assets/index.html`，测试只改 `tests/jw-login-recover-ui.js`。
3. 启动分类、自动清理授权、UNKNOWN 规则保持 r5 原文。
4. 删除 JS 意图只发生在第 3 节条件全部满足之后，或现有的新登录成功路径。
5. 审查接受：确认条件只覆盖原生持久化凭证清理已提交，不覆盖 Cookie 清理。
6. rev3：手动恢复不得仅凭可能残留的 JS 意图对当前账号执行 `jwLogout`；JS 意图仍使用现有键 `jw_logout_pending`，只在同一键的载荷中增加 `user`。
7. rev4：手动恢复不得把 UNKNOWN 当作清理授权；UNKNOWN 时只保持门控并重新读取状态。分支 4 选项 2 在显式确认后、调用 `jwLogout` 前必须复核状态与账号。

## 10. 验收条件（若以后获批实施）

1. 正常退出，原生成功，复读两字段有效且为 `false`：JS 意图被删除；模拟重启后允许登录，不显示恢复入口，不调用原生 `jwLogout`。
2. 正常退出成功后，在删除意图前重启，或删除未落盘：重启后保持门控，显示恢复入口，不自动清理，不展示旧数据。
3. 原生清理失败：意图保留，重启后门控保持。
4. 原生无回调：意图保留。当前进程中 `#jw-result` 可能继续显示旧数据，这是 `60c5064` 的既有行为，r6 不修复，验收时如实记录，不得写成「不展示」。
5. 成功回调后 `getState` 失败：意图保留。
6. 复读字段缺失、非布尔或 UNKNOWN：意图保留。
7. 两个字段有效且至少一个为 `true`：启动自动恢复行为与 r5 相同。
8. 两个字段有效且都为 `false`，只有 JS 意图：不自动清理，保持门控，显示恢复入口。
9. 自动或手动恢复确认成功：解除门控，并删除 JS 意图；恢复失败：保留意图和门控。rev4：本条只适用于实际执行了 `jwLogout` 的路径（分支 1A，或分支 4 选项 2 复核通过后）。分支 1B（UNKNOWN）不调用 `jwLogout`，不删除意图，不解除门控。
10. 启动 UNKNOWN：不自动清理，保持门控，显示恢复入口，不展示旧数据。
11. 登录按钮因门控禁用时，显示原因和恢复指引；解除门控后提示隐藏。
12. 现有 `jw-login-recover-ui.js` 中断言「只有 JS 意图时保持门控」的用例（`tests/jw-login-recover-ui.js:279-288`）仍应通过，因为启动规则不变；断言正常退出后意图保留的用例若存在，需要按 r6 更新。
13. 真机回归：正常退出后强停重启，进入课表页登录，不应出现恢复入口（删除已落盘时）；中断退出只剩 JS 意图时，仍保持门控并显示恢复入口。
14. 验收限制：场景 H（JS 意图未落盘且原生 pending 未写入）是未解决的 fail-closed 缺口，不作为 r6 已覆盖的场景；验收结论必须注明这一限制。
15. 验收限制：P1 风险 7 的状态（rev5）是「主要顺序时序已防护，跨层并发残余风险仍存在」。验收不得把「手动恢复可用」写成无副作用；分支 4 中用户误选「确认退出并清理当前账号」时按用户显式指令执行，这一残留限制必须如实记录。rev5：验收结论必须写明风险 7 的上述状态，不得写成「已关闭」「已解决」或「已消除」。
16. Cookie：验收只能确认原生持久化凭证清理已提交；后续网页登录的 `clearJwCookies()` 重试是 best-effort，不能据此宣称所有 Cookie 已清除。
17. rev4 分支 1A / 1B（单元），取代 rev3 第 17 项：
    - 17a 分支 1A：手动恢复前置复读中 `jwLogoutPending === true` 或 `persistenceUnconfirmed === true`：调用 `jwLogout`，确认规则与 r5/r6 相同；界面不出现「保留当前账号」。
    - 17b 分支 1B：手动恢复前置复读 `getState` 失败、抛错或超时，`jwLogoutPending` 或 `persistenceUnconfirmed` 缺失或非布尔，或两字段为 `false` 但 `jwLoggedIn` 缺失或非布尔：**不调用 `jwLogout`**，不删除 JS 意图，保持 `jwLoginHold = true`、`jwSessionDataBlocked = true`、隐藏 `#jw-result`、登录禁用；界面不出现「保留当前账号并解除拦截」，也不出现「确认退出并清理当前账号」；只提供重新读取状态。
    - 17c 分支 1B 恢复：重新读取后若状态有效，按结果重新分类为 1A、2、3 或 4；若仍为 UNKNOWN，继续保持 17b 的状态。任何 UNKNOWN 结果都不得触发 `jwLogout`。
18. rev3 分支 2（单元）：两字段为 `false`、`jwLoggedIn=false`、只有 J：点击恢复入口不调用 `jwLogout`；再次复读确认后删除 J 并解除门控。
19. rev3 分支 3 / D2（单元与真机）：按时序 1 构造 A 退出、B 登录、两次删除未落盘、强停重启；点击恢复入口后不调用 `jwLogout`，显示当前账号 B，只提供保留 B；点击保留后复读并只删除 J，B 的凭证仍在。
20. rev3 分支 4 / D1 与 D3（单元与真机）：按时序 2 分别构造两种情形；两者都应保持门控、不盲目调用 `jwLogout`、显示当前账号 A，并要求显式二选一。选项 1 只删除 J；选项 2 只有显式确认后才调用 `jwLogout`，且确认文字写明账号 A。
21. rev3 `web-unverified` 与旧格式 `{ at }`（单元）：`jwUser="web-unverified"`、`jwUser=""`、意图无 `user` 或 `user=null` 时进入分支 4，不盲目调用 `jwLogout`，要求二选一。
22. rev3 防绕过（单元，rev4 修正转入目标）：在分支 2、3、4 的删除前复读中注入 `P=true`、`U=true`、读取失败或字段无效，必须拒绝删除 J、拒绝解除门控；分支 3 复读 `jwUser` 不再是 B 时同样拒绝。rev4：复读出现 `P=true` 或 `U=true` 时转入分支 1A；复读失败、字段缺失或非布尔、或 `jwLoggedIn` 缺失或非布尔时转入分支 1B，**不调用 `jwLogout`**。
23. rev3 重复 `apply()` 丢失（单元）：分支 2、3、4 删除 J 后模拟删除未落盘并重启，应再次进入同一非破坏性分支，期间不调用 `jwLogout`。
24. rev3 载荷兼容（单元）：旧格式 `{ at }` 意图在启动分类中仍按「存在」处理；恢复重写意图时保留 `user`。

25. rev4 分支 4 选项 2 确认后复核（单元）：记录确认界面展示的账号 `shown`。用户显式确认之后、调用 `jwLogout` 之前必须再次 `getState`。只有 `P === false`、`U === false`、`jwLoggedIn === true` 且 `st.jwUser` 与 `shown` 严格一致时才允许调用 `jwLogout`。分别注入：`P=true`；`U=true`；`getState` 失败或字段缺失、非布尔；`jwLoggedIn=false`；`jwLoggedIn` 缺失或非布尔；`jwUser` 变为另一学号；`shown` 为 `"web-unverified"` 而复读为学号或空；`shown` 为空而复读为学号或 `"web-unverified"`。每一种都必须**不调用 `jwLogout`**，不删除 J，保持门控，并按复读结果重新分类（`P=true` 或 `U=true` → 1A；UNKNOWN 或 `jwLoggedIn` 无效 → 1B；`jwLoggedIn=false` → 2；账号变化 → 按 3/4 重新判断并刷新确认界面）。
26. rev4 分支 1B 不重写意图（单元）：分支 1B 中点击恢复入口或重新读取状态，不得调用 `store.set('jw_logout_pending', ...)` 覆盖意图，原有 `user` 保持不变。
27. rev4 确认界面账号记录（单元）：分支 4 的确认界面展示的账号与之后复核所用的 `shown` 必须来自同一次前置复读；复核比较使用严格相等，不做大小写、空白或类型转换。
28. rev4 并发（单元）与限制（验收记录）：
    - 28a：恢复流程进行中（含前置复读、删除前复读、选项 2 确认后复核的 `await getState` 期间），重复点击恢复入口、分支 3/4 的保留按钮、分支 4 的选项按钮和确认按钮都不得再次进入流程；`jwLoginHold === true` 时密码登录和网页登录按钮禁用且点击直接返回。
    - 28b：验收报告必须写明：JS 单飞和按钮禁用只覆盖同一 WebView 内由 JS 点击发起的操作；`60c5064` 没有跨越「`getState` 复读 → `store.del` → 解除门控」的跨调用事务、原生锁或 CAS；跨层并发安全未被完全证明（第 8 节风险 10、13.9）。不得写成「无竞态」或「已证明并发安全」。
29. 验收限制（rev4）：分支 4 选项 2 的确认后复核缩小了确认界面展示与调用 `jwLogout` 之间的窗口，但复核返回到 `jwLogout` 准入之间仍有间隔，同样没有跨层原子性保证（13.9.4）。
30. rev5 跨层并发交错（单元）与限制（验收记录）：
    - 30a：单元测试至少模拟「恢复流程开始前已发起、尚未完成的登录事务与恢复流程交错」，即第 8 节风险 7 rev5 残余时序 / 13.9.6 时序 9：登录已开始但未完成 → 前置 `getState` 读到 A → 分支 4 显式确认退出 A → 确认后复读仍为 A → 已开始的登录完成并写入 B → `jwLogout` 被调用。密码登录（`jwLogin`）和网页登录（`jwWebLogin`）在测试框架可模拟的范围内都要覆盖；某一登录方式无法在测试框架中模拟时，须如实记录原因。测试应记录 `jwLogout` 是否被调用、被清理的是哪个账号。
    - 30b：同时模拟登录事务在 `jwLogout` 准入时仍持有互斥的情形，记录 `jwLogout` 被拒绝（`Bridge.kt:347-349`）后的分支处理，并确认不会因此解除门控或删除 J 后放行。
    - 30c：若现有架构不能保证这一交错下 B 不被清理，必须把它记录为**未解决限制**，并写明 P1 风险 7 的状态是「主要顺序时序已防护，跨层并发残余风险仍存在」。**模拟测试通过（例如测试桩按顺序返回预期结果）不得替代原生原子性保证**，也不得写成「无竞态」或「风险 7 已关闭」。

以上测试均未编写或执行。本文只是设计。

## 11. 保持不变的安全边界

- r5 的 UNKNOWN 保护规则不变。
- 自动清理授权仍只来自有效的原生 `jwLogoutPending` 或 `persistenceUnconfirmed` 为 `true`。
- JS-only 意图不单独授权自动清理。
- 不因正常退出的体验问题放宽登录门控：只有确认完成后删除意图，重启后才可能按 r5 原有的「无意图」行允许登录。
- 不恢复旧账号会话，不展示旧账号数据，不触发旧账号自动刷新。
- 不新增 pending key，不修改 Kotlin，不改变 A5 冻结机制。
- 不处理 B1 回调丢失，不扩展到其他业务。
- rev3：手动恢复不凭 JS 意图调用 `jwLogout`；原生 pending、`persistenceUnconfirmed` 的 fail-closed 门控和 r5 UNKNOWN 保护不变；只有 JS 意图时启动仍不自动清理。
- rev4：手动恢复中，UNKNOWN 不是清理授权。手动恢复调用 `jwLogout` 只发生在两种情况：复读到有效的 `P === true` 或 `U === true`（分支 1A）；或分支 4 中用户显式确认退出，且确认后的复核四项全部通过。UNKNOWN 时保持门控，不调用 `jwLogout`，不提供保留当前账号，不删除 JS 意图。
- rev4：解除门控的跨层并发安全未被完全证明（风险 10、13.9），不作为已保证的边界。
- rev5：P1 风险 7 的状态是「主要顺序时序已防护，跨层并发残余风险仍存在」。顺序执行情况下的盲目误删窗口已经关闭，UNKNOWN 不再授权清理；但已开始的原生认证事务与恢复流程交错仍可能导致误删，尚未完全解决，不作为已保证的边界。

## 12. 是否建议实施

本轮只修订设计，不实施，也不构成实施授权。

请 GPT 独立只读审查，重点核对：第 3 节确认条件、第 4.3 节删除持久性限制、第 5.1 节场景 G 的裁决，以及第 8 节风险 3（场景 H）和风险 7（手动恢复误删新账号凭证，P1；rev5 状态：「主要顺序时序已防护，跨层并发残余风险仍存在」）。rev2 另请核对场景 D 的当前进程与重启后区分、强停场景中 J 已落盘与未落盘的区分，以及 1.5、4.4 补充的 `JwWebLogin.open()` Cookie 清理事实。rev3 请重点核对第 13 节：代码证据行号、四分支判定、D1/D3 不可区分的论证、五个时序证明，以及风险 7 残留限制的表述。rev3 仍不构成实施授权。rev4 请重点核对：分支 1A/1B 拆分是否覆盖全文所有提及手动恢复分支 1 或 UNKNOWN 的位置；13.6 决策表；分支 4 选项 2 确认后复核的四项条件与中止后的重新分类；13.9 并发分析的代码行号，以及「跨层并发安全未完全证明」的限制表述；D1/D3 不可区分结论是否保持。rev4 仍不构成实施授权。rev5 请重点核对：第 7 节 UNKNOWN 提示与恢复入口按钮文字是否不再暗示点击会执行退出清理；风险 7 与 13.9.6 记录的已开始登录事务交错时序及其代码行号；三点区分；风险 7 状态是否全文统一为「主要顺序时序已防护，跨层并发残余风险仍存在」；验收第 30 项。rev5 仍不构成实施授权。在得到明确实施授权之前，不改生产代码和测试，不动 `60c5064`，不推 `main`，不合并，不创建 PR。

## 13. P1 风险 7 的解决方案与时序证明（rev3）

本节只针对风险 7。rev5：P1 风险 7 的状态是「主要顺序时序已防护，跨层并发残余风险仍存在」，本节不表示风险 7 已完全解决（见第 8 节风险 7、13.8、13.9.6）。r6 的正常退出确认条件（第 3 节）、删除时点（第 4 节）、启动分类（5.3）、场景 H 和 Cookie 边界均不改变。rev3 不改 Kotlin、A5 冻结文件和任何 pending key，JS 意图仍使用现有键 `jw_logout_pending`（原生键 `biz_jw_logout_pending`）。

### 13.1 已核对的 `60c5064` 代码证据

| 位置 | 事实 | 对 rev3 的意义 |
| --- | --- | --- |
| `Bridge.kt:39-76`（`getState`） | 返回 `jwLocal`（`jiaowu_user != null`，55）、`jwSessionReady`（`chaoxing.userName != null`，56）、`jwLoggedIn`（57）、`jwUser`（`chaoxing.userName ?: jiaowu_user ?: ""`，58）、`jwLogoutPending`（`store.hasPending()`，60）、`jwGen`（61）、`jwOwner`（62）、`authVersion`（63）、`persistenceUnconfirmed`（64） | 手动恢复可以在调用 `jwLogout` 前读到原生 pending、持久化未确认状态，以及当前原生账号 |
| `CryptoStore.kt:71-77` | `put` 与 `clear`（经 `remove`）都用 `apply()` | JS 意图的写入和删除都不保证落盘 |
| `CryptoStore.kt:115-149`、`190-205`、`224-228` | `writePending`、登录凭证提交 `commitLogin`（`persistJwLogin`）、退出清理 `commitClear`（`clearJwCredentials`）都用 `commit()` | 原生 pending、新账号凭证和退出清理的落盘是同步的，重启后可信 |
| `CryptoStore.kt:170-172` | `hasPending()` 读取异常时返回 `true` | 原生 pending 读取失败按 fail-closed 处理 |
| `CryptoStore.kt:379-385` | `gen`、`owner`、`stateVersion` 是 `AuthSession` 的内存字段，`persistenceUnconfirmed` 是内存字段，进程启动后从初值开始 | `jwGen`、`jwOwner`、`authVersion` 不能跨重启区分「退出前的旧账号」和「退出后重新登录的同一账号」 |
| `Bridge.kt:190-205` | 密码登录把 `jiaowu_user` 写为 `user.trim()`（无论是否记住密码） | 密码登录后 `jwUser` 是真实学号 |
| `JwWebLogin.kt:124`、`128` | 网页登录把 `jiaowu_user` 写为字面量 `"web-unverified"`；内存会话用用户输入的 `user` 发布 | 网页登录后，同一进程内 `jwUser` 可能是输入的学号，重启后若恢复则是 `"web-unverified"`；两种情况都不能据此确认网页登录者的真实身份 |
| `MainActivity.kt:55-75`、`CryptoStore.kt:364-372` | 冷启动只在 `remember` 且凭证齐全时恢复内存会话 | 重启后 `jwSessionReady` 可能为 `false` 而 `jwLocal` 为 `true`；判断「原生是否持有账号凭证」应以 `jwLoggedIn`（两者之一）为准 |
| `index.html:372-411` | `store.set` 经 `JSON.stringify` 写入 `Native.secureSet`（`Bridge.kt:291` 加前缀存为 `biz_jw_logout_pending`）；`store.get` 经 `JSON.parse` 读回（`index.html:388-395`） | 载荷可以是对象，增加 `user` 字段不需要新键 |
| `index.html:1465-1469`、`1617-1618` | `jwRecoverLogoutNeeded`：原生 pending 或 `persistenceUnconfirmed` 为 `true` 时显示；只有 JS 意图且 `jwLocal === true` 时显示；`updateJwRecoverUi` 在 `jwLoginHold` 时也显示 | 恢复入口的显示规则不变 |
| `index.html:2171`、`2221` | 密码登录成功、网页登录成功时 `store.del('jw_logout_pending')`（`apply()`） | 连续两次删除都可能未落盘，这是风险 7 的来源 |
| `index.html:2257` | 退出点击时写入 `{ at: Date.now() }`，不记录账号 | rev3 在此处改为 `{ at, user }` |
| `index.html:2284-2303` | `recoverJwLogout()` 在 `index.html:2291` 重写 `{ at: Date.now() }`，在 `index.html:2302` 无条件 `await callNative('jwLogout')`，之前没有读取 `getState` | 这是风险 7 的直接代码路径：只要用户点击恢复入口，就对当前账号执行清理 |
| `index.html:2361`、`2599-2601` | 恢复按钮点击调用 `recoverJwLogout()`；启动自动恢复也调用 `recoverJwLogout()`，但只在 `autoCleanup` 为真（原生字段有效且至少一个为 `true`）时 | 两者共用同一函数，rev3 必须区分「权威原生信号触发的清理」和「只剩 JS 意图时的手动恢复」 |
| `index.html:2585-2586` | 启动时 `autoCleanup` 只看原生字段；`allowLogin` 要求两字段有效且为 `false`、无 JS 意图 | 启动分类不变；JS 意图仍只按「存在 / 不存在」判断，不读取 `user` |

### 13.2 核心保证

1. **手动恢复不得仅凭可能残留的 JS `jw_logout_pending` 意图，就执行 `callNative('jwLogout')`。** 在两个原生字段都有效且都为 `false` 时，恢复入口的任何动作都先复读 `getState`，再按 13.4 分支处理。
2. 原生 `jwLogoutPending` 或 `persistenceUnconfirmed` 为 `true` 时（rev4 分支 1A），保持 r5/r6 权威清理行为不变；「保留当前账号」在这种状态下既不显示也不允许执行。
2a. **rev4：状态为 UNKNOWN 时（分支 1B），保持 fail-closed 门控，不自动调用 `jwLogout`，不提供「保留当前账号并解除拦截」，不删除 JS 意图，只允许重新读取 `getState`。UNKNOWN 不是原生清理授权。** rev3 第 2 条把 UNKNOWN 与原生权威信号并列、沿用调用 `jwLogout` 的处理，rev4 予以更正。
3. 只有 JS 意图时，启动仍不自动清理，仍保持门控，仍不展示旧数据。rev3 不放宽任何门控。
4. 任何「保留当前账号并解除拦截」的动作只删除 JS 意图，不调用 `jwLogout`，并且删除前必须重新读取 `getState`。

### 13.3 设计变更一：绑定账号的 JS 意图载荷（同一键）

- 退出点击（`index.html:2257`）写入 `{ at: Date.now(), user: <真实学号或 null> }`。
- `user` 的取值来源是点击退出时 JS 内存中的 `jwOwner`（同步读取，不在写入意图之前插入异步 `getState`，避免推迟意图写入、扩大场景 H 的窗口）：
  - 密码登录成功后 `setJwOwner(user)`（`index.html:2170`）；网页登录成功后 `setJwOwner('web-unverified')`（`index.html:2217`）；无退出意图的启动会用 `state.jwUser` 设置归属（`index.html:1674-1675`）。
  - 仅当 `jwOwner` 是非空字符串且不等于 `"web-unverified"` 时，`user` 取该值；否则（为空或 `"web-unverified"`）`user` 为 `null`。
  - 如果 `jwOwner` 与原生实际账号不一致，分支判断可能在分支 3 和分支 4 之间偏移。两个分支都不盲目调用 `jwLogout`：分支 3 只提供保留当前账号，分支 4 要求用户显式二选一。因此偏移最多改变是否需要询问，不会造成盲目删除凭证。
- 旧格式 `{ at }`（没有 `user` 字段）、`user` 不是字符串、或值无法解析为对象时，一律按 `user: null` 处理。`store.get` 只判断意图是否存在，因此启动分类不受载荷格式影响。
- 恢复流程在执行权威 `jwLogout`（rev4 分支 1A，或分支 4 中用户显式确认退出且确认后复核通过）之前重写意图时（`index.html:2291`），必须保留原有的 `user`，不得覆盖为只有 `{ at }`。rev4：分支 1B（UNKNOWN）不调用 `jwLogout`，因此也不重写意图；`60c5064` 的 `recoverJwLogout()` 在 `index.html:2291` 于读取任何状态之前就重写意图，若以后实施，重写必须移到分类之后，只在确定要调用 `jwLogout` 的分支执行。
- 新登录成功时删除意图的现有路径（`index.html:2171`、`2221`）不变。
- `user` 只用于手动恢复时的分支判断，不参与启动分类，不授权自动清理，也不作为「已清理」的证明。

### 13.4 设计变更二：手动恢复的强制前置复读与分支（rev3 四分支，rev4 拆为 1A、1B、2、3、4）

用户点击恢复入口（`index.html:2361`）后，先保持现有的门控（`keepJwHoldAndBlockOldSession()`），然后**重新调用 `getState`**，再按以下顺序判断。启动自动恢复（`index.html:2599-2601`）只在原生字段有效且至少一个为 `true` 时发生，进入后同样先复读。rev4：启动自动恢复发生时原生字段有效且至少一个为 `true`，因此复读若仍如此则属于分支 1A，行为与 r5/r6 相同；若复读变为 UNKNOWN，属于分支 1B，不调用 `jwLogout`，保持门控。启动分类本身（5.3）不变。

**分支 1A（rev4）：权威原生信号。** 条件：`getState` 成功，`jwLogoutPending` 和 `persistenceUnconfirmed` 都存在且都是布尔值，并且 `jwLogoutPending === true` 或 `persistenceUnconfirmed === true`。

- 行为与 r5/r6 相同：重写意图（保留 `user`），执行 `callNative('jwLogout')`，按现有恢复确认规则（`index.html:2304-2343`）处理；确认通过后按 r6 4.2 删除 JS 意图。
- 本分支不显示、也不允许「保留当前账号」。
- 清理授权来自有效的原生 `jwLogoutPending` 或 `persistenceUnconfirmed` 为 `true`，与 r5 自动清理授权条件一致。

**分支 1B（rev4）：UNKNOWN。** 条件：`getState` 失败、抛错或超时；或 `jwLogoutPending`、`persistenceUnconfirmed` 缺失或不是布尔值；或两个原生字段都有效且都为 `false`，但 `jwLoggedIn` 缺失或不是布尔值（无法判断原生是否持有账号）。

- **保持 fail-closed 门控**：`jwLoginHold = true`、`jwSessionDataBlocked = true`、隐藏 `#jw-result`、登录按钮禁用。
- **不自动调用 `jwLogout`。** **不得把 UNKNOWN 当作原生清理授权。**
- **不提供「保留当前账号并解除拦截」**，也不提供「确认退出并清理当前账号」。
- 不删除 JS 意图，不重写 JS 意图。
- 只允许重新读取 `getState`（用户再次点击恢复入口，或点击分支 1B 的「重新读取状态」按钮。rev5：该按钮只重新读取 `getState`，不执行退出或清理，文字不得使用「退出并清理旧凭证」）。读到有效状态后，按结果重新分类为分支 1A、2、3 或 4；仍为 UNKNOWN 时继续保持本分支。
- 界面提示只说明「无法确认教务状态，点击只会重新读取教务状态，不会执行退出或清理」（第 7 节 rev5 文案），不宣称已清理，不暗示点击会执行清理。

**分支 2：两个原生字段为 `false`，且原生没有账号。** 条件：两字段有效且都为 `false`，并且 `jwLoggedIn === false`（即 `jwLocal === false && jwSessionReady === false`）。

- 原生没有可被误删的账号凭证，也不需要清理。**不调用 `jwLogout`。**
- 再次读取 `getState()`，确认 `jwLogoutPending === false && persistenceUnconfirmed === false && jwLoggedIn === false` 后，调用 `store.del('jw_logout_pending')`，然后解除门控（沿用 `releaseJwHoldAfterConfirmedRecovery()` 的解除动作，回到登录页）。
- 复读不满足时不删除意图，保持门控。rev4：若复读出现有效的原生 pending 或 `persistenceUnconfirmed` 为 `true`，转入分支 1A；若复读为 UNKNOWN（读取失败、字段缺失或非布尔，或 `jwLoggedIn` 缺失或非布尔），转入分支 1B，不调用 `jwLogout`。

**分支 3：可证明是不同的新账号（子情形 D2）。** 条件：两字段有效且都为 `false`，`jwLoggedIn === true`，`intent.user` 与 `st.jwUser` 都是非空字符串且都不等于 `"web-unverified"`，并且 `intent.user !== st.jwUser`。

- 意图属于旧账号 A，而当前原生账号是 B，B 是在 A 退出之后登录的。因此这个意图是残留的旧意图。**恢复流程禁止调用 `jwLogout`。**
- 显示：当前登录账号为 B，与旧退出意图所属账号 A 不同。只提供「解除旧退出拦截并保留当前账号」。
- 用户点击后：重新读取 `getState()`，确认两字段仍有效且都为 `false`、`jwLoggedIn === true`、`st.jwUser === B`，然后只调用 `store.del('jw_logout_pending')` 并解除门控，**从不调用 `jwLogout`**。复读结果不同则不删除，按复读结果重新分支。
- 本分支不提供「确认退出并清理当前账号」。如果用户确实想退出 B，解除拦截后可以正常使用退出按钮；这不是恢复流程的职责。

**分支 4：无法区分的已登录状态（子情形 D1 与 D3、`web-unverified`、旧格式 `{ at }`）。** 条件：两字段有效且都为 `false`，`jwLoggedIn === true`，并且以下任一成立：`intent.user === st.jwUser`；`intent.user == null`；`st.jwUser === ""`；`st.jwUser === "web-unverified"`；`intent.user === "web-unverified"`。

- 保持 fail-closed：`jwLoginHold = true`、`jwSessionDataBlocked = true`、隐藏 `#jw-result`、不自动刷新。
- **禁止在点击恢复入口时盲目调用 `jwLogout`。**
- 显示当前原生账号：`st.jwUser` 为真实学号时显示该学号；为 `"web-unverified"` 时显示「网页登录账号（身份未核验）」；为空时显示「无法识别的账号」。
- 要求用户显式二选一：
  - **选项 1「保留当前账号并解除拦截」**：重新读取 `getState()`；若不满足删除条件，中止，不删除意图，不解除门控。rev4：复读出现有效的 `P === true` 或 `U === true` 时转入分支 1A；复读为 UNKNOWN 或 `jwLoggedIn` 缺失、非布尔时转入分支 1B，不调用 `jwLogout`；复读 `jwLoggedIn === false` 时转入分支 2。若仍为两字段 `false` 且 `jwLoggedIn === true`，只调用 `store.del('jw_logout_pending')`，解除门控，**从不调用 `jwLogout`**。
  - **选项 2「确认退出并清理当前账号」**：按钮和确认文字必须写明将被退出的当前账号。展示确认界面时，记录这次前置复读的账号 `shown = st.jwUser`（真实学号、`"web-unverified"` 或 `""`）。
    - **rev4 确认后复核**：用户显式确认之后、重写意图和调用 `callNative('jwLogout')` 之前，**再次调用 `getState`**，必须同时满足以下四项：
      1. `jwLogoutPending === false`（`P === false`）；
      2. `persistenceUnconfirmed === false`（`U === false`）；
      3. `jwLoggedIn === true`；
      4. 当前 `st.jwUser` 与确认界面展示的账号严格一致：`typeof st.jwUser === 'string'` 且 `st.jwUser === shown`，包括 `shown` 为真实学号、`"web-unverified"` 或 `""`（无法识别）的情况，均按展示时的原值精确比较，不做转换。
    - 四项全部满足：重写意图（保留 `user`），执行 `callNative('jwLogout')`，之后按 r6 正常退出与恢复的确认规则处理（成功且复读两字段有效并为 `false` 后删除意图）。
    - **任一不满足，或 `getState` 失败、字段无效（UNKNOWN）：立即中止，不执行 `jwLogout`，不重写意图**，按复读结果重新分类并刷新界面：有效的 `P === true` 或 `U === true` → 分支 1A；UNKNOWN 或 `jwLoggedIn` 缺失、非布尔 → 分支 1B；两字段 `false` 且 `jwLoggedIn === false` → 分支 2；`jwLoggedIn === true` 但账号变化 → 按新的 `jwUser` 重新判断分支 3 或分支 4，分支 4 时重新展示账号并要求用户重新确认。
    - 限制：复核通过到 `jwLogout` 准入之间仍有间隔，这一步缩小窗口但不构成跨层原子性保证（13.9.4）。
- 在用户作出选择之前，不删除意图，不解除门控，不调用 `jwLogout`。

#### 为什么纯 JS 无法区分 D1 和 D3

- **D1**：账号 A 点击退出，JS 意图已落盘，但进程在原生 `writePending` 成功之前被杀。重启后：`P=false`、`U=false`、JS 意图存在且 `user=A`，原生仍保存 A 的凭证，`jwLoggedIn=true`、`jwUser=A`。此时 A 的凭证是**应当清理的旧凭证**。
- **D3**：账号 A 退出成功，删除意图的 `apply()` 未落盘；同一进程中 A 再次登录成功（`commit()`），登录成功时再次删除意图，仍未落盘；强停重启。重启后：`P=false`、`U=false`、JS 意图存在且 `user=A`，原生保存 A 的新登录凭证，`jwLoggedIn=true`、`jwUser=A`。此时 A 的凭证是**不应被删除的当前账号凭证**。
- 两种情形在重启后 JS 能读到的全部持久化信号完全相同：原生 pending 相同、JS 意图内容和键相同、`jwUser` 相同。
- 能区分两者的只有「当前凭证是在退出意图之前还是之后写入的」。`jwGen`、`jwOwner`、`authVersion` 是内存字段，进程启动后重置（`CryptoStore.kt:379-385`），不记录跨重启的先后关系。网页登录写入的 `"web-unverified"`（`JwWebLogin.kt:124`）不含真实账号，无法比较。
- 因此，在不修改 Kotlin、不新增持久化字段的前提下，纯 JS 无法自动区分 D1 和 D3。rev3 不猜测，而是保持门控并交给用户显式决定。

### 13.5 设计变更三：防绕过复读与重复 `apply()` 丢失

- 每一处「保留当前账号并解除拦截」（分支 3 的解除、分支 4 的选项 1）以及分支 2 的删除，都必须在删除 `jw_logout_pending` 之前重新读取 `getState()`。
- 若复读失败，或 `jwLogoutPending !== false`，或 `persistenceUnconfirmed !== false`（包括字段缺失、非布尔），**拒绝删除意图，拒绝解除门控**。rev4：复读出现有效的 `P === true` 或 `U === true` 时转入分支 1A；复读失败、字段缺失或非布尔、或 `jwLoggedIn` 缺失或非布尔时转入分支 1B，不调用 `jwLogout`。
- rev4：本节的复读只能发现复读时刻之前发生的状态变化。复读返回之后到 `store.del` 和解除门控之间仍有窗口，其并发边界见 13.9。
- 分支 3 还要求复读的 `jwUser` 仍等于 B；分支 2 还要求 `jwLoggedIn === false`。
- 如果这次 `store.del('jw_logout_pending')`（`apply()`）之后立即强停且删除未落盘，下次重启磁盘上仍有旧意图，两个原生字段仍为 `false`，于是再次进入同一个分支 2、3 或 4。这些分支都不会盲目删除凭证，所以重复丢失删除只会重复出现同样的非破坏性处理。
- 「保留当前账号并解除拦截」解除的只是登录门控，返回登录页或当前账号的正常入口；它不宣称已清理任何凭证。

### 13.6 手动恢复决策表（rev3，rev4 修订）

前提：启动分类已完成，恢复入口可见。`P` = `jwLogoutPending`，`U` = `persistenceUnconfirmed`，`J` = JS 意图。rev4 按五个分支列出：1A、1B、2、3、4；R4′、R4″ 是分支 4 的子情形，R5、R6、R7 是后续动作中的复核结果。

| 编号 | 分支 | 复读 `getState` | 原生账号 | 意图 `user` 与 `st.jwUser` | 调用 `jwLogout` | 删除 J | 解除门控 | 用户选择 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| R1A | **1A** | 字段有效，`P=true` 或 `U=true` | 不判断 | 不判断 | 是（权威清理，沿用 r5/r6） | 仅确认通过后，按 r6 4.2 | 仅确认通过后 | 不提供「保留当前账号」 |
| R1B | **1B** | UNKNOWN：读取失败、抛错、超时，`P` 或 `U` 缺失或非布尔 | 不判断 | 不判断 | **否** | **否** | **否**，保持 fail-closed 门控 | 只允许重新读取 `getState`；不提供「保留当前账号并解除拦截」，不提供「确认退出并清理当前账号」 |
| R1B′ | **1B** | `P=false`、`U=false`，`jwLoggedIn` 缺失或非布尔 | 未知 | 不判断 | **否** | **否** | **否**，保持 fail-closed 门控 | 同 R1B |
| R1B″ | **1B** → 重新分类 | 重新读取后状态有效 | 按结果 | 按结果 | 按重新分类结果 | 按重新分类结果 | 按重新分类结果 | 按 1A、2、3、4 处理 |
| R2 | **2** | `P=false`、`U=false` | `jwLoggedIn=false` | 不判断 | **否** | 复读确认后删除 | 是，回到登录页 | 无需选择 |
| R3（D2） | **3** | `P=false`、`U=false` | `jwLoggedIn=true`，`jwUser=B` 为真实学号 | `user=A` 为真实学号，且 `A !== B` | **否** | 用户点击「解除旧退出拦截并保留当前账号」且复读仍为 B 后删除 | 同上 | 只提供保留 B |
| R4（D1/D3） | **4** | `P=false`、`U=false` | `jwLoggedIn=true`，`jwUser=A` | `user=A` | 仅选项 2 显式确认**且确认后复核四项全部通过**后 | 选项 1：复读后删除；选项 2：确认清理成功后按 r6 删除 | 选项 1 或选项 2 确认成功后 | **必须显式二选一** |
| R4′（`web-unverified`） | **4** | `P=false`、`U=false` | `jwLoggedIn=true`，`jwUser="web-unverified"` 或 `""` | 任意 | 同 R4 | 同 R4 | 同 R4 | **必须显式二选一** |
| R4″（旧格式 `{ at }` 或 `user=null`） | **4** | `P=false`、`U=false` | `jwLoggedIn=true` | `user=null` | 同 R4 | 同 R4 | 同 R4 | **必须显式二选一** |
| R5 | 2、3、4 的删除前复读 | 出现有效的 `P=true` 或 `U=true` | — | — | 不因「保留」而调用；转入 1A，由 1A 按权威路径处理 | 否 | 否 | 「保留」被拒绝 |
| R5′ | 2、3、4 的删除前复读 | UNKNOWN，或 `jwLoggedIn` 缺失、非布尔 | — | — | **否**，转入 1B | 否 | 否 | 「保留」被拒绝 |
| R6 | 4 选项 2 确认后复核（rev4） | `P=false`、`U=false`、`jwLoggedIn=true`、`jwUser === shown` | 与确认界面一致 | — | 是 | 确认清理成功后按 r6 删除 | 确认成功后 | 已显式确认 |
| R7 | 4 选项 2 确认后复核（rev4） | 任一条件不满足，或 UNKNOWN | — | — | **否，中止** | 否 | 否 | 按复读结果重新分类为 1A、1B、2、3 或 4，分支 4 时重新展示账号并要求重新确认 |

### 13.7 时序证明

#### 时序 1（D2）：旧账号 A 退出后，新账号 B 登录，两次删除都未落盘

1. A 点击退出，写入 `{ at, user: A }`，写入已落盘。
2. 原生 `jwLogout`：`writePending` 与 `commitClear` 都 `commit()` 成功，A 的持久化凭证已删除。
3. 成功复读后按 r6 删除 J，`apply()` 未落盘。
4. 同一进程中 B 用密码登录成功，`commitLogin` 以 `commit()` 写入 B 的凭证；登录成功时再次删除 J（`index.html:2171`），`apply()` 仍未落盘。
5. 强停重启。磁盘上：`P=false`，`U=false`（内存，重启为 `false`），J 存在且 `user=A`，`jiaowu_user=B`。
6. 启动分类：两字段 `false`、只有 J，不自动清理，保持门控，显示恢复入口。
7. 用户点击恢复入口，复读 `getState`：`P=false`、`U=false`、`jwLoggedIn=true`、`jwUser=B`。`intent.user=A`，A 与 B 都是真实学号且不同，进入分支 3。
8. 显示当前账号 B，只提供「解除旧退出拦截并保留当前账号」。**不调用 `jwLogout`，B 的凭证不被删除。**
9. 用户点击保留：复读确认仍为 `P=false`、`U=false`、`jwUser=B`，删除 J，解除门控。

```mermaid
sequenceDiagram
    participant U as 用户
    participant JS as index.html
    participant N as 原生 CryptoStore
    U->>JS: A 点击退出
    JS->>JS: store.set(J={at,user:A})（apply，已落盘）
    JS->>N: jwLogout
    N->>N: writePending + commitClear（commit）
    N-->>JS: success，复读 P=false U=false
    JS->>JS: store.del(J)（apply，未落盘）
    U->>JS: B 密码登录成功
    JS->>N: commitLogin 写入 B（commit）
    JS->>JS: store.del(J)（apply，未落盘）
    U->>N: 强停并重启
    N-->>JS: 启动 getState：P=false U=false，jwLoggedIn=true，jwUser=B
    JS->>JS: 磁盘 J 存在（user=A）：保持门控，显示恢复入口，不自动清理
    U->>JS: 点击恢复入口
    JS->>N: 前置复读 getState
    N-->>JS: P=false U=false，jwUser=B
    JS->>JS: 分支 3：A≠B，证明 J 是旧意图，禁止 jwLogout
    JS-->>U: 显示当前账号 B，只提供「解除旧退出拦截并保留当前账号」
    U->>JS: 点击保留
    JS->>N: 再次复读 getState
    N-->>JS: P=false U=false，jwUser=B
    JS->>JS: store.del(J)（不调用 jwLogout），解除门控
```

结论：D2 中 rev3 能自动识别残留旧意图，B 的凭证受到保护。`60c5064` 在第 7 步会直接调用 `jwLogout` 并删除 B 的凭证。

#### 时序 2（D3 与 D1）：同一账号 A 重新登录，与旧账号 A 在 `writePending` 前被杀

D3：
1. A 退出成功，删除 J 的 `apply()` 未落盘。
2. 同一进程中 A 再次密码登录成功（`commit()`），登录成功时删除 J，仍未落盘。
3. 强停重启：`P=false`、`U=false`、J 存在且 `user=A`、`jwLoggedIn=true`、`jwUser=A`。

D1：
1. A 点击退出，J `{ at, user: A }` 已落盘。
2. 进程在原生 `writePending` 成功前被杀；A 的凭证仍在。
3. 重启：`P=false`、`U=false`、J 存在且 `user=A`、`jwLoggedIn=true`、`jwUser=A`。

两者重启信号相同（13.4）。rev3 的处理：
4. 启动保持门控，显示恢复入口，不自动清理，不展示旧数据。
5. 用户点击恢复入口，前置复读进入分支 4。**不调用 `jwLogout`。**
6. 显示当前账号 A，要求二选一。
7. 选项 1：复读后只删除 J，解除门控，A 的凭证保留。D3 中这是正确结果；D1 中 A 的旧凭证保留，但用户是在看到当前账号 A 后明确选择保留的，之后仍可正常退出。
8. 选项 2：用户显式确认退出 A 后，rev4 先再次 `getState`，只有 `P=false`、`U=false`、`jwLoggedIn=true` 且 `jwUser` 仍为确认界面展示的 A 时才调用 `jwLogout`；否则中止并重新分类。D1 中这是正确结果；D3 中 A 会被退出，但这是用户看到账号 A 后的显式指令。

```mermaid
sequenceDiagram
    participant U as 用户
    participant JS as index.html
    participant N as 原生 CryptoStore
    Note over JS,N: D3：A 退出成功→删除 J 未落盘→A 重新登录→再次删除 J 未落盘→强停
    Note over JS,N: D1：A 点击退出→J 已落盘→writePending 成功前被杀
    N-->>JS: 重启 getState：P=false U=false，jwLoggedIn=true，jwUser=A；磁盘 J（user=A）
    JS->>JS: 保持门控，隐藏旧结果，显示恢复入口，不自动清理
    U->>JS: 点击恢复入口
    JS->>N: 前置复读 getState
    N-->>JS: P=false U=false，jwUser=A
    JS->>JS: 分支 4：无法区分 D1/D3，禁止盲目 jwLogout
    JS-->>U: 显示当前账号 A，要求二选一
    alt 保留当前账号并解除拦截
        U->>JS: 选择保留
        JS->>N: 再次复读 getState
        N-->>JS: 仍为 P=false U=false
        JS->>JS: store.del(J)，解除门控，不调用 jwLogout
    else 确认退出并清理当前账号 A
        U->>JS: 显式确认退出 A
        JS->>N: rev4 确认后复核 getState
        alt 复核 P=false U=false，jwLoggedIn=true，jwUser 仍为 A
            JS->>JS: 重写 J（保留 user=A）
            JS->>N: jwLogout
            N-->>JS: 成功后复读，按 r6 确认规则删除 J
        else 任一条件不满足或 UNKNOWN
            JS->>JS: 中止，不调用 jwLogout，按复读结果重新分类
        end
    end
```

#### 时序 3（网页登录 `web-unverified`）

1. A 退出成功，删除 J 未落盘（J 的 `user` 为 A 或 `null`）。
2. 同一进程中 B 通过网页登录成功，`jiaowu_user` 写为 `"web-unverified"`（`JwWebLogin.kt:124`），登录成功时删除 J（`index.html:2221`），未落盘。
3. 强停重启：`P=false`、`U=false`、J 存在、`jwLoggedIn=true`、`jwUser="web-unverified"`（冷启动按存储值恢复或保持本地凭证）。
4. 用户点击恢复入口，前置复读进入分支 4：`st.jwUser === "web-unverified"`，无法比较真实账号，**不盲目调用 `jwLogout`**。
5. 显示「网页登录账号（身份未核验）」，要求二选一，处理与时序 2 相同。

```mermaid
sequenceDiagram
    participant U as 用户
    participant JS as index.html
    participant N as 原生 CryptoStore
    Note over JS,N: A 退出成功→删除 J 未落盘→B 网页登录（jiaowu_user="web-unverified"）→删除 J 未落盘→强停
    N-->>JS: 重启：P=false U=false，jwLoggedIn=true，jwUser="web-unverified"；磁盘 J 存在
    U->>JS: 点击恢复入口
    JS->>N: 前置复读 getState
    N-->>JS: P=false U=false，jwUser="web-unverified"
    JS->>JS: 分支 4：无法比较账号，禁止盲目 jwLogout
    JS-->>U: 显示「网页登录账号（身份未核验）」，要求二选一
```

#### 时序 4（场景 B / 情形 C）：正常退出成功，删除 J 前被杀，没有新登录

1. A 退出成功，原生凭证已删除；JS 尚未删除 J，或删除未落盘。
2. 重启：`P=false`、`U=false`、J 存在、`jwLoggedIn=false`。
3. 启动保持门控，显示恢复入口。
4. 用户点击恢复入口，前置复读进入分支 2：再次复读确认 `P=false`、`U=false`、`jwLoggedIn=false`，删除 J，解除门控，回到登录页。**不调用 `jwLogout`。**
5. 如果这次删除又未落盘并强停，下次重启仍是分支 2，重复同样的非破坏性处理。

```mermaid
sequenceDiagram
    participant U as 用户
    participant JS as index.html
    participant N as 原生 CryptoStore
    Note over JS,N: A 退出成功，删除 J 前被杀或删除未落盘，没有新登录
    N-->>JS: 重启：P=false U=false，jwLoggedIn=false；磁盘 J 存在
    JS->>JS: 保持门控，显示恢复入口
    U->>JS: 点击恢复入口
    JS->>N: 前置复读 getState
    N-->>JS: P=false U=false，jwLoggedIn=false
    JS->>JS: 分支 2：不调用 jwLogout
    JS->>N: 再次复读确认
    JS->>JS: store.del(J)，解除门控，回到登录页
```

#### 时序 5（防绕过 / 原生 pending；rev4 修订）

1. 重启后 `P=true`，或 `U=true`，或启动 `getState` 为 UNKNOWN：启动按 r5 保持门控；`P=true` 或 `U=true` 且字段有效时自动恢复一次（启动分类不变）。
2. 用户点击恢复入口，前置复读为有效的 `P=true` 或 `U=true`：进入分支 1A，执行 `callNative('jwLogout')`，按现有确认规则处理。「保留当前账号」不显示。
3. 用户点击恢复入口，前置复读为 UNKNOWN：rev4 进入分支 1B，**不调用 `jwLogout`**，保持门控，见时序 6。rev3 在此调用 `jwLogout`，rev4 予以更正。
4. 如果用户在分支 2、3 或分支 4 的界面上选择「保留」，但在删除前的复读中出现有效的 `P=true` 或 `U=true`：拒绝删除 J，拒绝解除门控，转入分支 1A。
5. 如果删除前复读为 UNKNOWN：拒绝删除 J，拒绝解除门控，转入分支 1B，**不调用 `jwLogout`**。

```mermaid
sequenceDiagram
    participant U as 用户
    participant JS as index.html
    participant N as 原生 CryptoStore
    U->>JS: 点击恢复入口
    JS->>N: 前置复读 getState
    alt 有效的 P=true 或 U=true
        N-->>JS: P=true 或 U=true
        JS->>JS: 分支 1A：不提供「保留当前账号」
        JS->>N: jwLogout（沿用 r5/r6）
        N-->>JS: 按现有恢复确认规则处理
    else UNKNOWN
        N-->>JS: 读取失败或字段无效
        JS->>JS: 分支 1B：保持门控，不调用 jwLogout，不提供保留（见时序 6）
    end
    Note over JS: 分支 2/3/4 删除前复读：原生信号为 true 转 1A；UNKNOWN 转 1B，均拒绝删除 J
```

#### 时序 6（rev4 新增，分支 1B）：手动恢复时状态 UNKNOWN

1. 重启后只有 J（或启动 `getState` 为 UNKNOWN），启动保持门控，显示恢复入口。
2. 用户点击恢复入口，前置复读 `getState` 失败、抛错、超时，或 `P`/`U` 缺失或非布尔，或 `P=false`、`U=false` 但 `jwLoggedIn` 缺失或非布尔。
3. 进入分支 1B：`jwLoginHold = true`、`jwSessionDataBlocked = true`、`#jw-result` 隐藏、登录禁用。**不调用 `jwLogout`，不删除 J，不重写 J，不提供「保留当前账号并解除拦截」。**
4. 用户点击「重新读取状态」（或再次点击恢复入口，此时按钮文字同样只表示重新读取状态），只重新读取 `getState`，不执行退出或清理。
5. 仍为 UNKNOWN：继续保持分支 1B。
6. 状态有效：重新分类。有效的 `P=true` 或 `U=true` → 1A；`jwLoggedIn=false` → 2；`jwLoggedIn=true` 且账号可证明不同 → 3；其余已登录 → 4。

```mermaid
sequenceDiagram
    participant U as 用户
    participant JS as index.html
    participant N as 原生 CryptoStore
    U->>JS: 点击恢复入口
    JS->>N: 前置复读 getState
    N-->>JS: 失败/超时，或 P、U 缺失或非布尔，或 jwLoggedIn 无效
    JS->>JS: 分支 1B：jwLoginHold=true，jwSessionDataBlocked=true，隐藏旧结果，登录禁用
    JS->>JS: 不调用 jwLogout，不删除 J，不重写 J
    JS-->>U: 只提供「重新读取状态」，不提供保留当前账号；按钮文字不使用「退出并清理旧凭证」
    loop 直到读到有效状态
        U->>JS: 点击重新读取状态（只重新读取，不执行退出或清理）
        JS->>N: 重新读取 getState
        alt 仍为 UNKNOWN
            N-->>JS: 仍无效
            JS->>JS: 继续分支 1B，保持门控
        else 状态有效
            N-->>JS: 字段有效
            JS->>JS: 重新分类为 1A / 2 / 3 / 4
        end
    end
```

#### 时序 7（rev4 新增，分支 4 选项 2）：显式确认后、调用 `jwLogout` 前的复核

1. 前置复读进入分支 4，确认界面展示账号 `shown`（真实学号、`"web-unverified"` 或「无法识别的账号」对应 `""`）。
2. 用户选择「确认退出并清理当前账号」并显式确认。
3. 调用 `jwLogout` 之前再次 `getState`。
4. 四项全部满足（`P=false`、`U=false`、`jwLoggedIn=true`、`jwUser === shown`）：重写 J（保留 `user`），调用 `jwLogout`，按 r6 确认规则处理。
5. 任一不满足或 UNKNOWN：中止，不调用 `jwLogout`，不重写 J，保持门控，按复读结果重新分类；若仍属分支 4，重新展示账号并要求重新确认。

```mermaid
sequenceDiagram
    participant U as 用户
    participant JS as index.html
    participant N as 原生 CryptoStore
    JS->>N: 前置复读 getState
    N-->>JS: P=false U=false，jwLoggedIn=true，jwUser=shown
    JS-->>U: 分支 4：展示账号 shown，要求二选一
    U->>JS: 选择「确认退出并清理当前账号」并显式确认
    JS->>N: 确认后复核 getState
    alt 四项全部满足
        N-->>JS: P=false U=false，jwLoggedIn=true，jwUser===shown
        JS->>JS: 重写 J（保留 user）
        JS->>N: jwLogout
        N-->>JS: 成功后复读，按 r6 确认规则删除 J
    else 状态变化或账号不一致或 UNKNOWN
        N-->>JS: P=true / U=true / UNKNOWN / jwLoggedIn=false / jwUser!==shown
        JS->>JS: 中止，不调用 jwLogout，不重写 J，保持门控
        JS->>JS: 重新分类为 1A / 1B / 2 / 3 / 4
        JS-->>U: 刷新界面；仍为分支 4 时重新展示账号并要求重新确认
    end
```

### 13.8 rev3 后仍然保留的限制

1. **D1/D3 与 `web-unverified`、旧格式 `{ at }` 仍需用户判断。** 顺序执行情况下，盲目误删窗口已经关闭，但如果用户在分支 4 中自己误选「确认退出并清理当前账号」，会按用户的显式指令执行退出。要做到完全不询问就能区分 D1 和 D3，需要原生提供跨重启持久化的登录代际号，不在本期范围。
2. **场景 H 不变。** JS 意图未落盘且原生 pending 未写入时，重启后没有任何门控信号，rev3 不改变这一点。
3. **Cookie 边界不变。** 退出复核只证明原生持久化凭证清理已提交；Cookie 清理是 best-effort，不能证明所有 Cookie 已清除。
4. **删除仍不持久。** 分支 2、3、4 中的 `store.del` 仍走 `apply()`，丢失后只会再次进入同样的非破坏性分支。
5. 分支 4 的选项 1 在 D1 中会保留本应清理的旧账号 A 凭证。这是用户在看到账号 A 后的显式选择；门控在用户选择前一直保持，旧数据不展示。
6. **rev4：分支 1B 可能长期停留。** 如果 `getState` 持续失败或字段持续无效，手动恢复会一直保持门控并只允许重新读取状态，不会通过调用 `jwLogout` 尝试恢复。这是 fail-closed 的代价，与 r5「UNKNOWN 不自动清理」一致。
7. **rev4：解除门控的跨层并发安全未被完全证明。** 见 13.9 和第 8 节风险 10。
8. **rev5：P1 风险 7 的状态是「主要顺序时序已防护，跨层并发残余风险仍存在」。** 顺序执行情况下的盲目误删窗口已经关闭；UNKNOWN 不再授权清理；已开始的原生认证事务与恢复流程交错仍可能导致误删，尚未完全解决（第 8 节风险 7 rev5 残余时序、13.9.6）。

### 13.9 解除门控操作的并发安全分析（rev4 新增）

分析对象：分支 2 的自动删除、分支 3 的「解除旧退出拦截并保留当前账号」、分支 4 选项 1 的「保留当前账号并解除拦截」。三者都是：**再次 `await callNative('getState')` 复读 → 判断通过 → `store.del('jw_logout_pending')` → 解除 `jwLoginHold` / `jwSessionDataBlocked`**。问题是：复读返回之后，到删除 J 和解除门控之间，是否可能有其他原生认证事务插入。行号按 `60c5064`。

#### 13.9.1 `60c5064` 代码事实

| 位置 | 事实 | 含义 |
| --- | --- | --- |
| `Bridge.kt:39-76` | `getState` 是同步 `@JavascriptInterface`，在调用线程（JS 桥线程）直接读取内存与存储并调用 `reply`，不使用 `runAsync`，不加 `persistLock`，不检查 `jwAuthBusy` | 读到的是读取时刻的快照；读取本身不与登录、退出事务互斥 |
| `MainActivity.kt:168-176` | `reply` 通过 `runOnUiThread` 投递 `window.__nativeCb` | `getState` 的结果经 UI 线程回到 JS，JS 在 `await` 期间让出事件循环 |
| `Bridge.kt:293-294`、`CryptoStore.kt:267`、`71-77` | `secureDel` 同步调用 `store.clear` → `put(name, null)` → `apply()`；`put` 不获取 `persistLock` | 删除 J 与原生凭证写入不在同一把锁下 |
| `Bridge.kt:286-291` | `secureGet`、`secureSet` 同样同步、不经 `persistLock` | JS 业务键读写与认证事务之间没有共同锁 |
| `index.html:397-410` | `store.set` / `store.del` 同步调用 `Native.secureSet` / `Native.secureDel`，没有回调 | JS 侧删除是同步的，但落盘是异步 `apply()` |
| `Bridge.kt:176-227` | `jwLogin` 在桥线程先检查 `persistenceUnconfirmed` 和 `hasPending()`（178），再 `tryBeginJwAuth()`（182），然后 `jwAcceptTx`（187） | 密码登录由 JS 调用发起 |
| `Bridge.kt:282-284`、`JwWebLogin.kt:36-47` | `jwWebLogin` 转交 `JwWebLogin.open()`，在 UI 线程检查 pending 与 `persistenceUnconfirmed`，再 `tryBeginJwAuth()` | 网页登录由 JS 调用发起 |
| `Bridge.kt:346-350` | `jwLogout` 先 `tryBeginJwAuth()` | 退出由 JS 调用发起（退出按钮或恢复流程） |
| `CryptoStore.kt:38-42`、`284-285` | `tryBeginJwAuth` 是进程级 `AtomicBoolean` CAS，忙时直接失败 | 只让登录与退出彼此互斥；不涉及 `getState` 和 `secureDel` |
| `CryptoStore.kt:281-282`、`414-426` | 认证事务在进程级单线程 FIFO `io` 上执行；`accept` 在 `admissionLock` 内写 pending、推进 gen、入队 | 串行化的是认证事务彼此之间，不是跨桥调用 |
| `CryptoStore.kt:115-163`、`287-288` | `writePending`、`commitLogin`、`commitClear`、`writeAuthIfNoPending` 在 `persistLock` 内执行 | `persistLock` 只保护单次持久化操作，调用结束后即释放 |
| `CryptoStore.kt:170-172` | `hasPending()` 不持 `persistLock` | `getState` 中的 pending 读取也不是事务的一部分 |
| `MainActivity.kt:102-121` | 认证状态变化通过 `__onAuthState` 通知 JS | JS 会收到状态变化通知 |
| `index.html:366` | `__onAuthState` 只更新 `window.__lastAuthVersion`，不触发登录、退出或门控变化 | 该通知本身不会在窗口内发起认证操作 |
| `KbSync.kt:91-99`、`129-131` | 后台课表同步在 pending 或 `persistenceUnconfirmed` 时直接返回；写回只经 `enqueueJwIfCurrent` 写 `jiaowu_cookies` 等，不改 `jiaowu_user`，不调用登录或退出事务 | 后台同步不是新的登录或退出事务，但说明原生侧存在不经 JS 的后台任务 |
| `index.html:2284-2290`、`2345-2347` | `recoverJwLogout()` 用 `jwRecoverCleaning` 防止重复进入，进行中禁用恢复按钮，`finally` 中复位 | 现有的 JS 单飞只保护恢复入口自身 |
| `index.html:1594-1603`、`2162`、`2209` | `jwLoginHold` 为 `true` 时密码登录和网页登录按钮 `disabled`，点击处理函数开头直接返回 | 门控期间 JS 登录点击不会发起原生登录 |
| `index.html:206`、`1625-1628`、`2254-2255` | 退出按钮 `#jw-logout` 位于 `#jw-result` 内；门控时 `hideJwResultKeepLogin()` 隐藏结果区；退出处理只检查 `jwRefreshBlocked`，不检查 `jwLoginHold` | 门控期间退出按钮不可见；但它没有基于 `jwLoginHold` 的显式检查 |

#### 13.9.2 JS 单飞能阻止什么

在同一 WebView 的 JS 事件循环内，如果以后实施时满足以下条件，可以阻止由 JS 点击发起的并发操作：

1. 恢复流程（包括分支 2、3、4 的保留操作和分支 4 选项 2）共用一个进行中标志（沿用 `jwRecoverCleaning` 或等价标志）。标志在第一次 `await` 之前同步置位，在流程结束的 `finally` 中复位。进行中时，恢复入口、保留按钮、选项按钮和确认按钮的点击直接返回，并且这些按钮被禁用。
2. 从复读开始到解除门控之前，`jwLoginHold` 一直保持 `true`。因此密码登录和网页登录按钮保持禁用，点击处理函数在 `index.html:2162`、`2209` 直接返回，即使 `await getState` 期间事件循环可以处理点击，也不会发起原生登录。
3. 解除门控（`jwLoginHold = false`）是流程的最后一步，并且在 `store.del` 之后同步执行，中间不再 `await`。这样 `store.del` 到解除门控之间不会让出事件循环。
4. 退出按钮在门控期间位于被隐藏的 `#jw-result` 内。若以后实施，建议在退出处理函数开头增加 `jwLoginHold` 检查，作为显式保护；这只是 JS 层加固，不改变上述结论。

因此，JS 单飞和按钮禁用能够阻止：**同一 WebView 内**，在窗口期间由用户点击发起的重复恢复、密码登录、网页登录，以及（在按钮可见性或显式检查成立时）退出。

#### 13.9.3 现有机制不能保证什么

1. **没有跨调用事务。** `getState`、`secureDel` 和 JS 解除门控是三次独立操作。`getState` 返回后，原生不保留任何与这次读取绑定的凭据、版本号或锁，后续 `secureDel` 也不校验读取时的状态。
2. **没有跨调用的原生锁或 CAS。** `tryBeginJwAuth` 只互斥登录与退出；`admissionLock` 只串行事务准入；FIFO `io` 只串行事务执行；`persistLock` 只保护单次持久化操作。`getState` 和 `secureDel` 都不进入这些保护范围。
3. **删除不带条件。** `secureDel` 无条件删除 `biz_jw_logout_pending`，并且用 `apply()` 异步落盘。
4. **无法排除非 JS 触发的交错。** 如果在复读返回之后、删除 J 或解除门控之前，有不由本次 JS 点击发起的原生认证事务改变状态（例如已经在进行中的原生事务完成，或未来新增的原生入口），JS 的复读结果会过期，而 JS 单飞无法阻止它。`60c5064` 中教务登录和退出都由本 WebView 的 JS 调用发起，后台 `KbSync` 不发起登录或退出事务；但这是对当前代码路径的观察，不是原生层提供的保证。
5. **后果的边界。** 窗口内若插入一次新的登录，J 会被这次流程删除，门控被解除；新登录本身会写入新账号凭证，因此这一交错本身不直接删除凭证。窗口内若插入一次退出或清理失败，可能出现 J 已删除、但原生 pending 或 `persistenceUnconfirmed` 为 `true` 的状态；此时原生登录仍会被 `Bridge.kt:178` 和 `JwWebLogin.kt:38` 拒绝，重启后原生 pending 仍会触发 r5 的门控，但本进程内 JS 门控是否仍保持，取决于解除时是否再次读取状态。本文没有证明这些交错不可能发生，也没有证明它们在所有情况下都无害。

**结论：现有机制不能保证「`getState` 复读 → `store.del` → 解除门控」的原子性或跨层串行化。本文不宣称跨层并发安全已经完全证明、无竞态。** 要关闭这一窗口，需要原生提供带条件的删除（例如仅当 pending 不存在且账号状态与复读一致时才删除），或提供跨越读取与删除的锁；这需要修改 Kotlin，不在本期范围。

#### 13.9.4 分支 4 选项 2 确认后复核的同类窗口

选项 2 的确认后复核（13.4）同样是「`getState` → 判断 → 调用 `jwLogout`」。复核可以排除复核时刻之前发生的变化，但复核返回到 `jwLogout` 通过 `tryBeginJwAuth` 准入（`Bridge.kt:347`）之间仍有间隔，同样没有跨层原子性保证。`jwLogout` 会清理调用时的当前凭证；如果在这一间隔内账号发生变化，清理对象可能不是确认界面展示的账号。本文同样不宣称这一窗口无竞态。

#### 13.9.5 时序 8（rev4 新增）：复读、删除 J 与解除门控之间的窗口

```mermaid
sequenceDiagram
    participant U as 用户
    participant JS as index.html（同一事件循环）
    participant B as Bridge / CryptoStore
    participant X as 其他原生认证事务
    U->>JS: 分支 2/3/4：保留或解除
    JS->>JS: 置进行中标志，保持 jwLoginHold=true
    JS->>B: await getState（复读）
    B-->>JS: P=false U=false，账号符合分支条件
    Note over JS,B: 窗口开始：没有跨调用事务、锁或 CAS
    U--xJS: 重复点击恢复/保留/登录：被单飞标志和禁用按钮拦截
    X-->>B: 可能的非 JS 触发或进行中事务完成（无法由 JS 排除）
    JS->>B: store.del(J) → secureDel → apply()
    JS->>JS: 同步解除 jwLoginHold / jwSessionDataBlocked（中间不 await）
    Note over JS,B: 窗口结束。跨层原子性未证明
```

#### 13.9.6 rev5：已开始的登录事务与恢复流程交错（跨层并发残余竞态，不是顺序执行证明）

rev4 的 13.9.4 指出分支 4 选项 2 在确认后复核返回到 `jwLogout` 准入之间仍有间隔。rev5 在此明确记录一种具体交错：**恢复流程开始前已经发起、尚未完成的登录事务**。以下时序是跨层并发残余竞态的描述，**不是**顺序执行证明，也**不**表示该竞态已被排除。

**代码依据（`60c5064`）：**

| 位置 | 事实 | 与本交错的关系 |
| --- | --- | --- |
| `CryptoStore.kt:30-42`、`284-285` | 认证互斥是进程级 `AtomicBoolean`；`tryBeginJwAuth()` 为 CAS，忙时新请求直接失败，不排队 | 登录持有互斥期间 `jwLogout` 被拒绝；登录释放后 `jwLogout` 可以取得互斥并清理当时的凭证 |
| `Bridge.kt:177-185` | `jwLogin` 先检查 `persistenceUnconfirmed` 和 `hasPending()`，再 `tryBeginJwAuth()` | 密码登录在准入时占用互斥 |
| `Bridge.kt:187-197`、`205-210`、`217-218` | 准入后经网络 `snap.login`，再 `persistJwLogin` 以 `commit()` 写入凭证，`COMMITTED` 后恢复内存会话；`finally` 中 `endJwAuth()` | 登录从准入到写入 B 之间有网络耗时，期间原生账号仍是 A |
| `Bridge.kt:282-284`、`JwWebLogin.kt:36-48` | `jwWebLogin` 转交 `JwWebLogin.open()`，在 UI 线程检查 pending 后 `tryBeginJwAuth()`，`gateHeld = true`；注释写明互斥「覆盖到成功/失败/取消为止」 | 网页登录可以长时间处于未完成状态并持有互斥 |
| `JwWebLogin.kt:117-128`、`142` | 网页登录成功后互斥转交 FIFO 任务，`persistJwLogin(tx, "web-unverified", ...)` 写入凭证并发布内存会话，`finally` 中 `endJwAuth()` | 网页登录完成时写入 B |
| `JwWebLogin.kt:190-192` | `close()` 只释放自己持有的门控 | 取消或失败时释放互斥，不写入新凭证 |
| `Bridge.kt:39-76` | `getState` 不检查 `jwAuthBusy`，不加锁 | 前置复读和确认后复读都可以在登录进行中读到登录前的账号 A |
| `Bridge.kt:346-350` | `jwLogout` 先 `tryBeginJwAuth()`，失败时返回「教务登录进行中，稍后再退出」 | `jwLogout` 在登录释放互斥之后才能准入 |
| `Bridge.kt:374-377` | `jwLogout` 经 `jwLogoutTx` 调用 `clearJwCredentials(tx)`，清理调用时的当前凭证，不校验账号 | 准入时当前凭证若已是 B，就会清理 B |
| `index.html:1594-1603`、`2162`、`2209` | `jwLoginHold` 为 `true` 时登录按钮禁用，点击处理开头直接返回 | 只阻止门控生效之后的新点击，不取消之前已发起的原生登录 |

**交错步骤：**

1. 恢复流程开始前，已经发起的密码登录（`jwLogin`）或网页登录（`jwWebLogin`）尚未完成。
2. 用户点击恢复入口，前置 `getState` 读取到账号 A。
3. 进入分支 4，用户显式确认退出 A。
4. 确认后复读仍为 A，四项复核条件可能全部通过。
5. 已开始的登录事务完成，写入 B，并释放认证互斥。
6. 恢复流程的 `jwLogout` 随后取得认证互斥，清理 B。

如果第 6 步发生在登录释放互斥之前，`jwLogout` 会被拒绝（`Bridge.kt:347-349`），不会清理 B；这只是准入失败，不是对账号的校验，也不构成原子性保证。

**rev5 区分三点：**

1. 顺序执行情况下（没有其他原生认证事务与恢复流程交错），盲目误删窗口已经关闭。
2. UNKNOWN 不再授权清理（rev4 分支 1B）。
3. 已开始的原生认证事务与恢复流程交错仍可能导致误删，尚未完全解决。

**P1 风险 7 的状态：「主要顺序时序已防护，跨层并发残余风险仍存在」。** 分支 2、3、4 的解除门控窗口（13.9.1–13.9.5）的 rev4 结论保持不变。

##### 时序 9（rev5 新增）：已开始的登录事务与分支 4 选项 2 交错——跨层并发残余竞态，不是顺序执行证明

```mermaid
sequenceDiagram
    participant U as 用户
    participant JS as index.html 恢复流程
    participant L as 已开始的登录事务（jwLogin / jwWebLogin）
    participant M as 认证互斥 jwAuthBusy
    participant N as 原生凭证
    Note over L,N: 跨层并发残余竞态示意，不是顺序执行证明
    L->>M: 恢复流程开始前 tryBeginJwAuth 成功（Bridge.kt:182 / JwWebLogin.kt:44）
    Note over L: 登录尚未完成，尚未写入 B
    U->>JS: 点击恢复入口
    JS->>N: 前置 getState（不检查 jwAuthBusy）
    N-->>JS: P=false U=false，jwLoggedIn=true，jwUser=A
    JS-->>U: 分支 4：展示账号 A，要求二选一
    U->>JS: 显式确认退出 A
    JS->>N: 确认后复核 getState
    N-->>JS: 仍为 A，四项复核可能全部通过
    L->>N: 登录完成，写入 B（Bridge.kt:193-197 / JwWebLogin.kt:124）
    L->>M: endJwAuth 释放互斥（Bridge.kt:218 / JwWebLogin.kt:142）
    JS->>M: jwLogout → tryBeginJwAuth（Bridge.kt:347）取得互斥
    JS->>N: clearJwCredentials（Bridge.kt:377）清理调用时的当前凭证 B
    Note over JS,N: B 可能被清理。残余风险未解决；风险 7 状态：主要顺序时序已防护，跨层并发残余风险仍存在
```
