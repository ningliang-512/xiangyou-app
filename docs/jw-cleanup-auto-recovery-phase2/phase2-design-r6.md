# 湘邮助手「旧凭证清理自动恢复」第二期 — 设计修订 r6：JS 退出意图生命周期（只做设计）

- 代码基线：实施分支 `feat/jw-cleanup-auto-recovery-3890022` 的 `60c5064f4bbd657d37753dcbdedc789fcf6ae8ca`
- 设计基线：r5，提交 `36aa2e542b9c7436cbf5d2e750dcfa41eeeaa64f`，文件 `docs/jw-cleanup-auto-recovery-phase2/phase2-design-r5.md`
- 定位依据：`review/jw-cleanup-auto-recovery-diagnosis-60c5064` 的 `d07c651b888339eef7be27c2c8544b490a13e1f8`，文件 `docs/jw-cleanup-auto-recovery-60c5064/diagnosis.md`
- 修订原因：Muse 真机回归中，B 项（正常退出后重启出现恢复入口并阻止登录）和 C 项（中断退出后自动恢复未观察到接管）不通过。只读定位确认 B 项是实现按 r5 执行的必然结果。
- 本轮性质：**只做设计修订，不是实施授权。** 本文没有修改生产代码或测试，没有提交、推送、合并，也没有创建 PR。任何代码改动都要等 GPT 独立只读审查和负责人的明确实施授权。

代码行号按 `60c5064` 计。`index.html` 指 `app/src/main/assets/index.html`。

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

`recoverJwLogout()` 在 `index.html:2341-2343` 解除门控的同一确认通过后，追加删除 JS 意图。

- 删除不是解锁条件。解锁仍只依据 r3/r5 的恢复确认。
- 如果删除丢失，本次进程内的解锁不受影响；下次重启若仍读到意图，按 r5「只有 JS 意图」一行处理，需要再次手动恢复。

### 4.3 删除的持久性限制

删除通过 `apply()` 异步落盘（1.6）。因此：

- 「已调用删除」不等于「删除已落盘」。
- 删除后、落盘前强停，重启可能重新看到 JS 意图。
- 结果是保持门控并显示手动恢复入口，属于保守误拦截。
- r6 不增加同步确认，因为授权范围不允许修改 Kotlin，也没有现成的同步 JS 删除接口。

## 5. 状态转移

记号：`P` = 原生 `jwLogoutPending`，`U` = `persistenceUnconfirmed`，`J` = JS 意图 `jw_logout_pending`。

「重启后」指同一场景之后进程被强停或正常结束，再次冷启动，并按 r5 启动分类处理。

### 5.1 逐项场景

**A. 正常退出，原生清理成功，状态复核成功。**

- 过程：写入 J，原生 `jwLogout` 成功，复读成功且 `P=false`、`U=false`，删除 J。
- JS 意图是否保留：本进程内已删除。若删除已落盘，不保留；若删除未落盘且随后强停，重启后仍保留。
- 重启后是否允许登录：删除已落盘时允许（r5 行：两个字段 `false`，无 J）。删除丢失时不允许，等待手动恢复。
- 是否显示恢复入口：删除已落盘时不显示；删除丢失时显示。
- 是否允许自动清理：不允许，也不需要。两个字段都为 `false`。
- 是否可能展示旧数据：不会因本次改动展示。退出时已清 JS 缓存和归属（`index.html:2267-2271`）。WebView Cookie 是否残留未知，但不作为展示旧教务数据的来源。
- 新账号凭证被误删的风险：本路径不调用清理。若删除丢失导致重启后门控，用户手动恢复会调用 `jwLogout`；此时若用户尚未重新登录，没有新凭证可删。见 8.3 关于手动恢复的一般风险。

**B. 原生清理成功，但 JS 删除意图前被强停。**

- 过程：原生 `commitClear` 已提交，JS 尚未执行删除，或已执行删除但尚未落盘。
- JS 意图是否保留：保留。
- 重启后是否允许登录：不允许。`P=false`、`U=false`、J 存在，按 r5「只有 JS 意图」一行保持门控。
- 是否显示恢复入口：显示。
- 是否允许自动清理：不允许。JS 意图不授权自动清理。
- 是否可能展示旧数据：不展示，数据门控保持。
- 新账号凭证被误删的风险：无自动删除。用户手动恢复会再次执行 `jwLogout`，清理的是已退出的旧状态。

这是 r6 接受的保守边界：原生已清理完成，但重启仍要求手动恢复一次。

**C. 原生清理失败。**

- 包括 `cleanup_failed`、`submit_failed`、`failed`、`superseded`，以及登录进行中被拒绝（`Bridge.kt:347-349`）。这些都以失败回调返回 JS，`logoutError` 非空。
- JS 意图是否保留：保留。
- 重启后是否允许登录：不允许。若磁盘 pending 仍在，`P=true`，保持门控；若 pending 未写入（例如 pending 落盘失败），重启后 `U` 从 `false` 开始（`CryptoStore.kt:384`），只剩 J，同样保持门控。
- 是否显示恢复入口：显示。
- 是否允许自动清理：重启后 `P=true` 时允许自动尝试一次；只剩 J 时不允许。
- 是否可能展示旧数据：不展示。
- 新账号凭证被误删的风险：`superseded` 表示退出已被新登录取代。r6 在失败时不删除意图，也不在本进程追加清理。重启后的自动清理只在原生 pending 存在时发生，沿用 A5/r5 既有事务规则，r6 不改变。

**D. 原生调用没有回调或回调丢失。**

- 过程：`await callNative('jwLogout')`（`index.html:2261`）一直不结束，`finally` 不执行，复读和删除都不发生。`callNative` 没有超时（`index.html:426-430`）。
- JS 意图是否保留：保留。
- 重启后是否允许登录：不允许，除非原生 pending 存在并在启动自动恢复中确认成功。
- 是否显示恢复入口：重启后显示。本进程内界面停在退出前的状态，退出后的界面切换在 `finally` 中。
- 是否允许自动清理：只取决于重启后的原生字段。
- 是否可能展示旧数据：本进程内 `index.html:2259` 已使在途请求失效，刷新门控已关闭（`index.html:2258`）；重启后由启动门控阻止。
- 新账号凭证被误删的风险：无新增。
- 范围说明：B1 回调丢失问题本身不在本轮处理范围。r6 只规定：没有成功回调就不删除意图。

**E. 原生清理返回成功，但 `getState` 失败。**

- JS 意图是否保留：保留。
- 重启后是否允许登录：不允许。`P=false`、`U=false`、J 存在，保持门控。
- 是否显示恢复入口：显示。
- 是否允许自动清理：不允许。
- 是否可能展示旧数据：不展示。
- 新账号凭证被误删的风险：无自动删除。

这与 B 相同，是保守误拦截。

**F. `getState` 返回字段缺失、类型错误或 UNKNOWN。**

- JS 意图是否保留：保留。
- 重启后是否允许登录：不允许。若重启时启动 `getState` 仍为 UNKNOWN，按 UNKNOWN 保持门控；若重启时字段有效且都为 `false`，但 J 保留，仍按「只有 JS 意图」保持门控。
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

G 说明：r6 的确认条件在 G 中同样成立，但它只确认第一层。r6 允许在这种情况下删除意图，与 r5「CookieManager 仍为 best-effort」一致；r6 不把删除意图描述为 Cookie 已清理。若审查认为在无法确认 Cookie 时不应删除意图，则正常退出后的重启仍会保留门控，B 项问题不会解决。这一点需要审查明确裁决。

### 5.2 完整状态转移表

| 场景 | 本次原生结果 | 复读结果 | JS 意图 | 重启后允许登录 | 重启后显示恢复入口 | 重启后自动清理 | 可能展示旧数据 | 新账号凭证误删风险 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A 正常退出成功并复核成功，删除已落盘 | 成功 | 两字段有效且 `false` | 删除 | 是 | 否 | 否 | 否 | 无 |
| A′ 同 A，但删除未落盘即强停 | 成功 | 两字段有效且 `false` | 磁盘上保留 | 否，等待手动恢复 | 是 | 否 | 否 | 无自动删除 |
| B 清理成功，删除前强停 | 成功 | 未完成或未删除 | 保留 | 否，等待手动恢复 | 是 | 否 | 否 | 无自动删除 |
| C1 清理失败，磁盘 pending 保留 | 失败 | 不用于删除 | 保留 | 否，自动恢复确认前 | 是 | 是（`P=true`） | 否 | 沿用既有事务规则 |
| C2 清理失败，pending 未写入 | 失败 | 不用于删除 | 保留 | 否，等待手动恢复 | 是 | 否（重启后 `U=false`，只剩 J） | 否 | 无自动删除 |
| C3 `superseded` | 失败 | 不用于删除 | 保留 | 否 | 是 | 取决于原生字段 | 否 | 沿用既有事务规则 |
| D 无回调或回调丢失 | 未知 | 未执行 | 保留 | 否，除非原生 pending 触发自动恢复并确认成功 | 是 | 取决于原生字段 | 否 | 无新增 |
| E 成功回调后 `getState` 失败 | 成功 | 失败 | 保留 | 否，等待手动恢复 | 是 | 否 | 否 | 无自动删除 |
| F 复读字段缺失、类型错误 | 成功 | 无效 | 保留 | 否 | 是 | 重启后 UNKNOWN 则否 | 否 | 无自动删除 |
| G 成功回调早于 Cookie 清理执行 | 成功 | 两字段有效且 `false` | 按 A 删除，不保证落盘 | 同 A / A′ | 同 A / A′ | 否 | 否（Cookie 残留影响未证实） | 无 |
| 恢复确认成功（自动或手动） | 成功 | 两字段有效且 `false` | 删除，不保证落盘 | 删除已落盘则是 | 删除已落盘则否 | 否 | 否 | 无 |
| 恢复失败或复读不通过 | 失败或不确定 | 失败或无效 | 保留 | 否 | 是 | 取决于原生字段 | 否 | 无新增 |
| 启动 UNKNOWN | — | — | 不变 | 否 | 是 | 否 | 否 | 无 |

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
    JS->>D: 写入 JS 意图
    JS->>S: jwLogout
    S->>D: commitClear 提交，pending 清除
    S-->>JS: 成功回调
    Note over JS: 强停发生在复读或删除之前
    Note over D: 重启后 P=false，U=false（内存标志重置），JS 意图仍在
    JS->>S: 重启 getState
    JS->>JS: 按 r5「只有 JS 意图」：不自动清理，保持门控，显示手动恢复入口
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

```mermaid
flowchart TD
    A[退出开始，写入 JS 意图] --> B{jwLogout 回调}
    B -- 没有回调或回调丢失 --> K[保留 JS 意图和门控]
    B -- 失败回调 --> K
    B -- 成功回调 --> C{重新 getState}
    C -- 读取失败 --> K
    C -- 字段缺失或非布尔 --> K
    C -- 任一字段为 true --> K
    C -- 两字段均为 false --> E[删除 JS 意图，删除不保证落盘]
    K --> R[重启后按 r5 分类：不凭 JS 意图自动清理]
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
   - UNKNOWN：「无法确认旧凭证清理状态，教务登录暂不可用。请点击下方『退出并清理旧凭证』重试。」
4. 文案不得宣称已清理，不得提示用户通过其他方式绕过登录阻止。
5. 恢复失败时已有的 `#jw-error` 文案（`index.html:2307`、`2321`、`2334`）保留，提示元素不替代它们。
6. 提示只是展示，不读取或写入任何存储，不调用原生。

## 8. 未解决风险

1. **Cookie 清理无法确认。** `clearJwCookies()` 异步投递、best-effort、无回读（`Bridge.kt:27-36`、`381`）。r6 的确认不覆盖它。残留 WebView Cookie 对后续网页登录的影响没有代码证据，未验证。
2. **删除不持久。** JS 意图删除走 `apply()`，强停可能丢失，导致保守误拦截。
3. **写入也不持久。** JS 意图写入同样走 `apply()`。如果退出开始后、意图落盘前强停，且原生 pending 尚未写入，重启后可能既没有 JS 意图，也没有原生 pending，而旧凭证仍在。这是现有实现的限制，r6 不解决，也不能通过修改 Kotlin 解决（不在授权范围）。列为前提风险，需要审查知悉。
4. **`persistenceUnconfirmed` 不落盘**（`CryptoStore.kt:384`）。重启后只能依靠磁盘 pending 和 JS 意图。
5. **pending 写入前被中断的退出**，重启后只剩 JS 意图，仍需手动恢复。r6 不扩大自动恢复覆盖范围。
6. **C 项真机原因仍未知。** 真机报告没有记录原生字段。如果 C 项是原生 pending 仍在而自动恢复没有完成，r6 不处理这一类问题。
7. **保守误拦截后的手动恢复。** 手动恢复会调用 `jwLogout` 清理当前教务凭证。若误拦截发生时本机已经有之后新登录的凭证，手动恢复会清掉它。这种情况要求：删除丢失后重启，且重启前已完成新登录。现有登录成功删除意图（`index.html:2171`、`2221`）同样走 `apply()`，所以这一风险在 `60c5064` 已存在，r6 没有消除它。r6 新增的删除点是否增加该风险的发生机会，需要审查评估。
8. **学业进程刷新按钮缺少显式门控检查**：已记录为后续防御性改进项，不在 r6 范围。
9. **B1 测试与 r5 行为冲突**：不在本轮范围。

## 9. 必要前提

1. 不修改 Kotlin、A5 冻结机制和任何 pending key，不新增 pending key。
2. 若以后实施，生产代码只改 `app/src/main/assets/index.html`，测试只改 `tests/jw-login-recover-ui.js`。
3. 启动分类、自动清理授权、UNKNOWN 规则保持 r5 原文。
4. 删除 JS 意图只发生在第 3 节条件全部满足之后，或现有的新登录成功路径。
5. 审查接受：确认条件只覆盖原生持久化凭证清理已提交，不覆盖 Cookie 清理。

## 10. 验收条件（若以后获批实施）

1. 正常退出，原生成功，复读两字段有效且为 `false`：JS 意图被删除；模拟重启后允许登录，不显示恢复入口，不调用原生 `jwLogout`。
2. 正常退出成功后，在删除意图前重启，或删除未落盘：重启后保持门控，显示恢复入口，不自动清理，不展示旧数据。
3. 原生清理失败：意图保留，重启后门控保持。
4. 原生无回调：意图保留。
5. 成功回调后 `getState` 失败：意图保留。
6. 复读字段缺失、非布尔或 UNKNOWN：意图保留。
7. 两个字段有效且至少一个为 `true`：启动自动恢复行为与 r5 相同。
8. 两个字段有效且都为 `false`，只有 JS 意图：不自动清理，保持门控，显示恢复入口。
9. 自动或手动恢复确认成功：解除门控，并删除 JS 意图；恢复失败：保留意图和门控。
10. 启动 UNKNOWN：不自动清理，保持门控，显示恢复入口，不展示旧数据。
11. 登录按钮因门控禁用时，显示原因和恢复指引；解除门控后提示隐藏。
12. 现有 `jw-login-recover-ui.js` 中断言「只有 JS 意图时保持门控」的用例（`tests/jw-login-recover-ui.js:279-288`）仍应通过，因为启动规则不变；断言正常退出后意图保留的用例若存在，需要按 r6 更新。
13. 真机回归：正常退出后强停重启，进入课表页登录，不应出现恢复入口（删除已落盘时）；中断退出只剩 JS 意图时，仍保持门控并显示恢复入口。

以上测试均未编写或执行。本文只是设计。

## 11. 保持不变的安全边界

- r5 的 UNKNOWN 保护规则不变。
- 自动清理授权仍只来自有效的原生 `jwLogoutPending` 或 `persistenceUnconfirmed` 为 `true`。
- JS-only 意图不单独授权自动清理。
- 不因正常退出的体验问题放宽登录门控：只有确认完成后删除意图，重启后才可能按 r5 原有的「无意图」行允许登录。
- 不恢复旧账号会话，不展示旧账号数据，不触发旧账号自动刷新。
- 不新增 pending key，不修改 Kotlin，不改变 A5 冻结机制。
- 不处理 B1 回调丢失，不扩展到其他业务。

## 12. 是否建议实施

本轮只修订设计，不实施，也不构成实施授权。

请 GPT 独立只读审查，重点核对：第 3 节确认条件、第 4.3 节删除持久性限制、第 5.1 节场景 G 的裁决，以及第 8 节风险 3 和风险 7。在得到明确实施授权之前，不改生产代码和测试，不动 `60c5064`，不推 `main`，不合并，不创建 PR。
