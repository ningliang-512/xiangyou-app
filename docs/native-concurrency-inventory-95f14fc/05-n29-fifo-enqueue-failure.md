# 5. N29 盘点：FIFO 入队失败

**结论：N29 未验证。**

用户任务对 N29 的概括：FIFO 入队失败时，pending 保留，凭证不被清除，返回状态正确。设计原文还要求：不清理，保留意图和门控，并释放 `jwAuthBusy`。

## 5.1 设计定义与验收条件

来源：`0024327`，设计文档。

第 9.2 节表格 N29（设计文档第 599 行）原文：

> | N29 | FIFO 入队失败：pending 保留，终态 submit_failed，不清理，保留意图和门控；jwAuthBusy 被释放 | CryptoStore.kt:441、486-488；Bridge.kt:361-362、368-370 | 仪器测试（注入入队失败）加代码审查 |

第 5.2 节步骤 7（设计文档第 252 行）：

> 入队失败：沿用 486-488，pending 保留，persistenceUnconfirmed=true，终态 submit_failed，不清理；释放锁后释放 jwAuthBusy。

第 5.3 节（设计文档第 276 行）：清理失败、入队失败或被取代时，JS 与现有 `jwLogout` 失败相同：保留意图和门控；pending 保留时按 rev5 的 pending 规则处理。

第 5.4 节 C10（设计文档第 295 行）：全部匹配后，若清理 `commit()` 失败、退出 pending 写入失败或 FIFO 入队失败，则「尝试过或未开始，未确认成功」，JS 保留意图和门控。

设计所引行号属于 `60c5064` 的无条件退出路径。`95f14fc` 条件清理的对应实现见第 5.2 节。

## 5.2 生产代码路径（95f14fc）

证据类别：`STATIC`。

条件清理入队失败的静态路径：

1. 匹配成功后，`checkAndWriteConditionalPendingLocked` 已 `commit()` 写入 `jw_tx_pending`（`CryptoStore.kt:247-248`）。
2. 仍持有 `admissionLock` 与 `persistLock` 时调用 `enqueueLogoutAfterPending`（`CryptoStore.kt:214-215`、`634-673`）。
3. `guard` 内先推进 `gen`、将 `owner` 置 `null`（`CryptoStore.kt:645-646`），再 `io.execute`（`CryptoStore.kt:649`）。
4. `io.execute` 抛异常：`persistenceUnconfirmed = true`，返回 `"submit_failed"`（`CryptoStore.kt:667-670`）。注释写明：pending 保留；终态由调用方交付，避免与 `onResult` 重复。因此失败路径**不会**调用 cleanup 闭包，也就不会调用 `clearJwCredentials`。
5. `CryptoStore.jwConditionalLogout` 把该返回值交给 Bridge（`CryptoStore.kt:215`）。
6. Bridge 见 `sync != null`，调用 `finish("submit_failed")`（`Bridge.kt:442`）。
7. `finish` 向 JS 回复 `ok: false, result: "submit_failed"`（`Bridge.kt:421`），并在 `finally` 中 `store.endJwAuth()`（`Bridge.kt:426-427`）。
8. 若 `store.jwConditionalLogout` 抛异常，Bridge 同样 `finish("submit_failed")`（`Bridge.kt:443-444`）。

对照：无条件 `AuthSession.logout` 在入队失败时于方法内部 `terminal("submit_failed")`（`CryptoStore.kt:748-750`），pending 同样保留。条件清理把终态交给调用方，是为了避免与 `onResult` 重复（`CryptoStore.kt:669`）。

JS 侧：`index.html:2605-2608` 对清理失败、入队失败或被取代，保留意图和门控，不改调无条件 `jwLogout`。`submit_failed` 不在 `cleared` / `state_unknown` / `native_pending` / `no_credentials` / `state_changed` / `busy` 的专门分支中，因此落入该段。

静态阅读可以记录：按源码控制流，入队失败时 cleanup 不会被执行，Bridge 会返回 `submit_failed` 并释放互斥。

静态阅读**不能**建立：

- 在真实已关停或拒绝的执行器上，条件清理是否确实返回 `submit_failed`。
- 失败后磁盘上 `jw_tx_pending` 是否仍在，凭证键是否仍在。
- `jwAuthBusy` 是否确实被释放，随后登录能否再次获取。
- JS 意图与门控在真实 WebView 回调后是否保持。

另外，入队失败发生在 `gen` 已推进、`owner` 已置空之后（`CryptoStore.kt:646-649`）。设计 N29 验收句没有要求 gen 回滚。本盘点只记录这一静态顺序，不把它写成缺陷结论，也不把它写成已验证行为。

## 5.3 现有测试入口

### 5.3.1 JVM：`A5SessionGuardTest.t1_logoutSubmitFailure`

文件：`A5SessionGuardTest.kt:70-81`  
证据类别：`JVM_FAKE`。

注释原文：

> T1 jwLogout 队列提交异常：AuthSession.logout；执行器已关停；  
> 终态 submit_failed 恰好一次、pending 保留、未确认置位（冷启动 fail-closed）

实际执行：

- `Executors.newSingleThreadExecutor(); io.shutdown()`。
- 调用生产 `AuthSession.logout(p, { TxCommitResult.COMMITTED }, ...)`，存储为 `FakePersistence`。
- 断言 `results == ["submit_failed"]`，`p.pending != null`，`persistenceUnconfirmed` 为 true，冷启动恢复被拒绝。
- cleanup 闭包返回 `COMMITTED`，但因入队失败，该闭包不应被执行；测试断言的是 pending 与终态，没有单独断言 fake 磁盘凭证键。

该测试能建立的：生产 **`AuthSession.logout`**（无条件退出）在执行器拒绝时，fake 存储上 pending 保留，终态 `submit_failed`。  
该测试不能建立的：

- 没有调用 `enqueueLogoutAfterPending`。
- 没有调用 `CryptoStore.jwConditionalLogout` 或 `Bridge.jwConditionalLogout`。
- 没有断言条件清理路径上凭证未被清除。
- 没有断言 `jwAuthBusy` 被释放（`AuthSession.logout` 本身不操作 `jwAuthBusy`）。
- 没有覆盖 JS 意图和门控。
- fake 存储不是 Android `SharedPreferences`。

### 5.3.2 JVM：`A5SessionGuardTest.t1b_acceptPendingAndSubmitFailure`

文件：`A5SessionGuardTest.kt:83-96`  
证据类别：`JVM_FAKE`。

实际执行：登录 `accept` 在 pending 写失败或入队失败时抛 `TxSubmitException`。这是登录准入，不是条件清理入队失败。

### 5.3.3 JVM：`JwConditionalCleanupTest`

证据类别：`JVM_FAKE`。  
文件注释写明不覆盖匹配后的清理终态 C10/C11（与 `CryptoStore.kt:506` 一致）。没有入队失败用例。

### 5.3.4 Node：`tests/jw-login-recover-ui.js`

证据类别：`NODE_MOCK`。

第 414–423 行循环包含 `'submit_failed'`：假桥直接返回 `{ ok: false, result: 'submit_failed' }`。断言：

- `N16 submit_failed: rejection does not fall back to unconditional jwLogout`
- `N16 submit_failed: hold kept or reclassified without claiming cleanup`

该测试能建立的：生产 JS 在 **mock 返回** `submit_failed` 时，不调用 `jwLogout`，并保持登录门控（按该断言的条件）。  
该测试不能建立的：原生 pending 是否保留、凭证是否仍在、原生是否真的入队失败、`jwAuthBusy` 是否释放。假桥不写 pending，也不持有原生互斥。

循环没有单独断言「JS 意图 `jw_logout_pending` 仍在」。第 439–448 行对 `state_changed` 有意图保留断言，对 `submit_failed` 没有对等的专门块。

### 5.3.5 Node：其他

`tests/run-tests.js` 没有 `submit_failed` 条件清理用例。  
`tests/a5-race-test.js`、`tests/b1-jw-web-login.js` 不覆盖 N29。

### 5.3.6 真实原生路径测试

证据类别：`REAL_NATIVE`。  
不存在。设计要求「仪器测试（注入入队失败）加代码审查」。仓库没有可注入 FIFO 拒绝的仪器测试，本环境也不能跑仪器测试。

## 5.4 现有测试能建立与不能建立的并发时序

N29 的核心不是长时间交错，而是「入队失败这一终态」上的存储与返回值。现有测试仍不能建立该终态在条件清理路径上的真实结果。

| 验收点 | 现有测试 |
| --- | --- |
| 条件清理 FIFO 入队失败 | 无。A5 T1 测的是 `logout`，不是 `enqueueLogoutAfterPending`。 |
| pending 保留 | A5 T1 在 fake 上对无条件退出建立了这一点。条件清理路径未测。 |
| 凭证不被清除 | 条件清理路径未测。T1 的 cleanup 闭包在入队失败时不应运行，但测试对象不是条件清理。 |
| 终态 / 返回 `submit_failed` | A5 T1 建立无条件退出的内部终态字符串。Bridge 映射到 JS `result: "submit_failed"` 无 JVM/仪器测试。Node 只 mock 该字符串。 |
| 保留 JS 意图和门控 | Node 对 mock `submit_failed` 断言了不降级 `jwLogout` 与门控条件；未在真机 WebView 验证。 |
| `jwAuthBusy` 被释放 | 无测试读取该标志或在失败后再次 `tryBeginJwAuth`。 |

## 5.5 本环境实际运行结果

这些结果是既有测试的执行证据，不是 N29 验证。

| 命令 | 结果 | 与 N29 的关系 |
| --- | --- | --- |
| `./gradlew :app:testDebugUnitTest` | `t1_logoutSubmitFailure` 通过 | 无条件 `logout` + fake 存储。 |
| `node tests/jw-login-recover-ui.js` | 含 `submit_failed` 的 N16 断言通过 | mock 结果码，不是原生入队失败。 |
| 仪器测试（注入入队失败） | **未运行** | 设计规定的验证方法。 |

## 5.6 若要将 N29 称为已验证，仍缺什么

1. 仪器测试：对条件清理路径注入 FIFO 入队失败（例如拒绝执行的执行器，或等价故障注入）。
2. 断言：返回 `submit_failed`；`jw_tx_pending` 仍在；`jiaowu_user` 等凭证键仍在；cleanup 未执行。
3. 断言：失败后 `jwAuthBusy` 已释放。
4. 仪器或真机：JS 意图与门控仍在。
5. 代码审查记录可以辅助，但不能替代设计要求的仪器测试。
6. 不得把 A5 T1 或 Node mock 通过写成 N29 已通过。

在上述证据出现之前，N29 保持**未验证**。
