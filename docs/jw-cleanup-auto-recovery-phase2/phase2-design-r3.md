# 湘邮助手「旧凭证清理自动恢复」第二期 — 设计修订 r3（只读）

- 代码基线：`38900226e07d074f026e14fe130e45a31c162b2c`
- 上一版修订：`review/jw-cleanup-auto-recovery-design-3890022` 的 `e6e098ee6ae96e2a266d22cbc946274fff901d4f`（`phase2-design-r2.md`）
- 本轮性质：只修订方案。未修改生产代码，未改动 `3890022`，未推送 `main`，未合并，未创建 PR。
- 修订原因：GPT 对 r2 的审查结论为「核心方向通过，暂不批准实施」。
- 本轮范围：只补三个状态边界，并明确 JS 退出意图写入丢失时的覆盖范围。不推翻 r2 已接受的方向，不重开 A5、B1、B5。

r2 中 GPT 已接受、本轮保持不变的部分：

- JS 退出意图不授权自动清理。自动清理只在原生 `jwLogoutPending === true` 或 `persistenceUnconfirmed === true` 时尝试。
- 恢复入口的显示与自动清理分开判断。
- CookieManager 为 best-effort，不纳入本期成功保证。
- 若以后获批实施，仍只计划改 `app/src/main/assets/index.html` 和 `tests/jw-login-recover-ui.js`。不动 Kotlin、A5 冻结文件、pending key，不处理 B1 回调丢失，不扩展水电、乐校通、一网通办。

## 0. 对本次三点意见的核对

以下均在 `3890022` 工作树核对。

### 1. 成立：r2 在 `jwLocal === false` 上前后不一致

r2 第 45-51 行写明：`jwLocal` 为 `store.get("jiaowu_user") != null`（`Bridge.kt:55`）；`get()` 在键不存在时返回 null，解密或其他异常时也返回 null（`CryptoStore.kt:252-264`）；`getResult()` 的 `FOUND` / `NOT_FOUND` / `ERROR` 没有经 `getState` 暴露给 JS（`CryptoStore.kt:244-249`）。

但 r2 判断表把「只有 JS 退出意图，且 `jwLocal === false`，原生两项都是 false」写成「不因这条意图阻止登录」，并按现有规则隐藏恢复入口。这等于把不能证明凭证不存在的 `jwLocal === false` 当成了允许登录的依据。该组合应改为状态不确定。

补充一点现有显示规则：`jwRecoverLogoutNeeded` 在原生两项都不是 true 时，只有 `jsIntent && nativeState.jwLocal === true` 才返回 true（`index.html:1453-1457`）。因此这一组合按 `3890022` 的现有规则会隐藏恢复入口。若要「保留恢复入口」，启动分类必须在这一组合上额外显示入口，不能只沿用现有显示函数。这只改变这一不确定组合的启动展示，不改 `3890022` 在其他组合上的手动恢复语义。

### 2. 成立：r2 的 `jwLoginHold` 建立得太晚

r2 第 83 行写的是「启动读取状态后」才设置 `jwLoginHold`。

`bootApp` 在启动时先 `await callNative('getState')`（`index.html:2487-2491`），然后才调用 `bootApp()`（`index.html:2508`）。两个登录按钮在页面里（`index.html:186-187`），点击监听在 `index.html:2102` 和 `index.html:2145` 注册，均早于 `bootApp()` 的异步读取结束。脚本位于 `index.html:365`，在按钮之后。

因此，从监听注册完成到启动 `getState` 返回之间，用户可以点击登录。若此时 `jwLoginHold` 尚未设置，两个处理函数会直接调用 `jwLogin` 或 `jwWebLogin`。r2 把标志放在读取之后，堵不住这段窗口。

### 3. 成立：r2 没有写手动恢复成功后如何解除 `jwLoginHold`

r2 第 83-86 行只规定了自动恢复结束后的解除条件。

「只有 JS 意图且 `jwLocal === true`」不自动清理，由用户点击手动恢复。现有 `recoverJwLogout` 在开始时写入 JS 意图（`index.html:2226`），成功路径会重新 `getState`，并用 `jwNativeCleanupConfirmed` 判断两个字段是否都存在且都为 false（`index.html:2250-2270`、`1446-1449`）。它不会删除 JS 意图。JS 意图要到新登录成功才清除（`index.html:2111`、`2157`）。

所以，手动恢复成功后如果仍用「是否还有 JS 意图」或「`jwLocal` 是否为 false」来决定是否解除阻止，用户会在清理已经成功后继续被挡住。解除条件必须与自动恢复相同，只看本次清理没有失败，以及重新读到的两个原生字段。

### 4. 覆盖范围需要写明

退出点击先执行 `store.set('jw_logout_pending', { at: Date.now() })`（`index.html:2193`），再 `await callNative('jwLogout')`（`index.html:2197`）。`store.set` 经 `secureSet` 进入 `put`，使用 `apply()`（`Bridge.kt:291`，`CryptoStore.kt:76`）。

原生 `jwLogout` 进入 `jwLogoutTx` 后，才由 `writePending` 用 `commit()` 写入事务 pending（`Bridge.kt:346-374`，`CryptoStore.kt:445-451`、`115-118`）。

因此存在这段窗口：用户已经点了退出，JS 意图的 `apply()` 尚未落盘，原生退出事务还没有写入同步 pending，进程被强停。重启后可能既没有原生 pending，也没有 JS 意图。启动分类无法知道上次发起过退出。

r2 第 27 行提到意图写入可能丢失，但没有把本期自动恢复的覆盖上界写清楚。

## A. 修订后的启动判断

自动清理的授权不变：只有本次启动 `getState` 成功，且 `jwLogoutPending === true` 或 `persistenceUnconfirmed === true`，才自动尝试一次现有 `recoverJwLogout`。JS 退出意图不授权自动清理。

登录是否继续阻止，与是否自动清理分开。`jwLocal` 不用于证明凭证不存在，也不单独作为允许登录的依据。

| 启动分类完成后的状态 | 自动清理 | 登录 | 手动恢复入口 |
| --- | --- | --- | --- |
| `jwLogoutPending === true` | 可以自动尝试一次 | 保持 `jwLoginHold`，直到自动恢复后的确认通过 | 显示 |
| `persistenceUnconfirmed === true` | 可以自动尝试一次 | 保持 `jwLoginHold`，直到自动恢复后的确认通过 | 显示 |
| 只有 JS 退出意图，且 `jwLocal === true`，原生两项都是 false | 不自动清理 | 保持 `jwLoginHold`，等待用户手动恢复 | 显示 |
| 只有 JS 退出意图，且 `jwLocal === false`，原生两项都是 false | 不自动清理 | 保持 `jwLoginHold`。不把 `jwLocal === false` 当成凭证已不存在 | 显示。即使现有 `jwRecoverLogoutNeeded` 会隐藏，这一组合也要显示 |
| 只有 JS 退出意图，且 `jwLocal` 缺失或不是布尔值，原生两项都是 false | 不自动清理 | 保持 `jwLoginHold` | 显示 |
| 本次启动 `getState` 失败，或 `jwLogoutPending` / `persistenceUnconfirmed` 缺失或不是布尔值 | 不自动清理 | 保持 `jwLoginHold` | 显示 |
| 原生两项都是 false，且没有 JS 退出意图 | 不清理 | 解除 `jwLoginHold`，允许登录 | 隐藏 |

「原生两项都是 false，且没有 JS 退出意图」仍允许登录。这不是用 `jwLocal === false` 证明凭证不存在，而是这次启动没有读到任何退出未完成的信号。它受第 D 节覆盖范围限制：若退出已经发起，但 JS 意图和原生 pending 都没能留下，启动时会落入这一行。本期不承诺识别这种情况。

## B. 启动前就建立登录阻止

`jwLoginHold` 在脚本执行时同步初始化为 `true`，位置在注册两个登录点击监听之前，也在 `bootApp()` 发出 `getState` 之前。同时禁用 `#jw-login-btn` 和 `#jw-web-login-btn`。

两个登录处理函数在调用原生之前检查 `jwLoginHold`。为真时直接返回，不调用 `jwLogin` 或 `jwWebLogin`。按钮禁用只是展示，处理函数里的检查才是阻止本身。登录失败后的 `finally` 会把原生登录按钮重新设为可用（`index.html:2143`），因此任何重新启用按钮的路径，在 `jwLoginHold` 仍为真时都不得把按钮恢复为可点，并且处理函数仍要先看标志。

在启动状态读取和分类完成之前，两个登录入口保持阻止。分类结果属于第 A 节中需要保持阻止的行时，继续保持。只有分类确认允许登录，或者随后的恢复确认通过，才解除。读取失败或状态不确定时，不解除。

解除 `jwLoginHold` 不是登录成功，也不清除 JS 退出意图，不改变原生 fail-closed 门控。原生仍按 `persistenceUnconfirmed || hasPending()` 拒绝登录（`Bridge.kt:178`，`JwWebLogin.kt:38`）。

## C. 恢复成功后的解除路径

自动恢复和手动恢复使用同一套解除条件。

1. 调用现有 `recoverJwLogout`。自动恢复只在第 A 节授权的两种原生状态下由启动流程调用一次。手动恢复由用户点击现有入口触发。
2. 清理结束后重新读取原生状态。现有成功路径已经这样做（`index.html:2250-2260`）。
3. 只有同时满足以下条件，才解除 `jwLoginHold`：
   - 本次 `jwLogout` 没有失败；
   - 重新读取 `getState` 成功；
   - `jwLogoutPending` 和 `persistenceUnconfirmed` 都存在、都是布尔值、都为 false，即 `jwNativeCleanupConfirmed` 为真。
4. 清理失败、`getState` 失败、字段缺失或不是布尔值、或任一字段仍为 true：继续保持 `jwLoginHold`，并保留手动恢复入口。
5. 解除时不要求 JS 退出意图已经消失，也不看 `jwLocal`。恢复流程会再次写入 JS 意图（`index.html:2226`），成功清理也不会删除它。若把残留 JS 意图或 `jwLocal === false` 当成继续阻止的理由，手动恢复成功后用户将无法登录。
6. 本进程内，一旦某次恢复已经按上面的条件确认并解除了 `jwLoginHold`，不得因为仍留在磁盘上的 JS 退出意图，再次把这次启动的登录阻止加回去。该意图仍只在新登录成功后清除。

若恢复确认通过后进程重启，且磁盘上仍有 JS 退出意图，下一次启动会重新从 `jwLoginHold = true` 开始，并按第 A 节把「只有 JS 意图」视为需要手动恢复的状态。这是下一次启动的重新分类，不是同一次恢复成功后没有解锁。用户仍可再次点击手动恢复；再次确认通过后，按本节解除。

## D. 本期自动恢复的覆盖范围

本期自动恢复只覆盖：原生退出事务已经用 `commit()` 留下可靠 pending，重启后 `getState` 能读到 `jwLogoutPending === true`，或读到 `persistenceUnconfirmed === true`。

本期不承诺覆盖下面这种情况：

- 用户已经发起退出；
- JS 退出意图经 `apply()` 写入，尚未可靠落盘；
- 原生退出事务还没有写入同步 pending；
- 进程被强停。

重启后如果两个信号都没有留下，应用无法知道上次曾经发起过退出，也就不会自动清理，也不会因为这次退出而阻止登录。这不是把未知状态默认成清理成功，而是启动时没有任何可读的退出信号。要覆盖这段窗口，需要让退出发起本身留下同步、可在重启后读到的标记。那会改动当前的意图写入或 pending 机制，不在本期范围，本修订不提出实施。

JS 意图残留但原生两项为 false 的情况，仍按第 A 节处理：不自动清理，阻止登录，显示手动恢复入口。这与「两个信号都丢失」不是同一件事。

## E. 修改文件清单（若以后获批实施；本轮不改）

| 文件 | 变更 |
| --- | --- |
| `app/src/main/assets/index.html` | 在注册登录监听和启动 `getState` 之前同步设置 `jwLoginHold = true`；启动分类完成前阻止两个登录入口；只有 JS 意图且 `jwLocal === false` 或 `jwLocal` 非布尔值时，不自动清理，保持阻止并显示恢复入口；自动恢复和手动恢复都只在重新读到两个原生字段均为 false、且本次清理未失败时解除阻止；解除不依赖 JS 意图消失，也不依赖 `jwLocal` |
| `tests/jw-login-recover-ui.js` | 增加第 F 节用例，并保留 `3890022` 的手动恢复入口回归 |

不改：`CryptoStore.kt`、`AuthSession`、`PrefsTxPersistence`、pending key、事务队列、`A5SessionGuardTest.kt`、`tests/a5-race-test.js`、`tests/run-tests.js`。不改 `3890022` 已通过的、除第 A 节这一不确定组合的启动展示以外的手动恢复语义。不扩展其他业务。不处理 B1。

## F. 下一轮测试

在 r2 已列的四项之外，补下面几项。本轮不写测试、不运行实施。

1. `jwLocal === false` 的歧义组合：只有 JS 退出意图，`jwLocal === false`，原生两项都是 false。期望：不自动清理，登录保持阻止，恢复入口显示。
2. 启动读取完成前点击登录：在启动 `getState` 返回之前，分别触发原生登录和网页登录。期望：两个处理函数因 `jwLoginHold` 返回，不调用原生登录。
3. 手动恢复成功后解锁：从「只有 JS 意图」进入手动恢复，清理成功且重新读到两个原生字段均为 false。期望：即使 JS 意图仍在，也解除 `jwLoginHold`，用户可以登录。
4. 手动恢复失败后不解锁：清理失败、随后 `getState` 失败、或字段异常。期望：继续阻止登录，保留恢复入口。
5. 覆盖范围记录：模拟退出发起后、JS 意图未落盘且原生 pending 尚未写入时强停，重启后两个信号都没有。期望：不把该场景记为本期自动恢复已覆盖。不要求本期识别它。

## G. 是否建议实施

本轮只修订设计，不实施。

请 GPT 做最后一次独立审查。在再次独立审查并得到明确实施授权之前，不改生产代码，不动 `3890022`，不推 `main`，不合并，不创建 PR。

本轮停止，等待 GPT 独立审查。
