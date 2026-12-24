# 6. N30 盘点：`jwAuthBusy` 从入队前后保持到 FIFO 清理终态

**结论：N30 未验证。**

用户任务对 N30 的概括：`jwAuthBusy` 从入队前后开始持有，直到 FIFO 清理任务到达终态，并在那时释放。设计原文还要求：此期间发起的登录、网页登录和退出被拒绝。

## 6.1 设计定义与验收条件

来源：`0024327`，设计文档。

第 9.2 节表格 N30（设计文档第 600 行）原文：

> | N30 | jwAuthBusy 在入队成功后保持到 FIFO 清理任务终态；期间发起的登录、网页登录和退出被拒绝 | Bridge.kt:182、347、355-371；JwWebLogin.kt:44 | 仪器测试 |

第 5.2 节步骤 8（设计文档第 254 行）：

> 入队成功后释放 persistLock 与 admissionLock。**jwAuthBusy 继续保持**，直到 FIFO 清理任务经终态回调返回 success、superseded 或 cleanup_failed，再按 Bridge.kt:355-371 的「恰好一次」模式释放。

第 5.2 节三种机制的职责（设计文档第 261 行）：

> **jwAuthBusy：** 排除密码登录、网页登录和其他退出在整个条件清理期间开始。它从第 2 步保持到终态。

第 6.1 节表格（设计文档第 336 行）条件清理一行：

> 拒绝、pending 写入失败或入队失败时，返回结果后释放；入队成功后保持到 FIFO 清理任务的终态回调，恰好一次

设计所引 Bridge 行号属于 `60c5064` 的登录与无条件退出。`95f14fc` 条件清理桥接见第 6.2 节。

N29 覆盖入队**失败**时释放互斥；N30 覆盖入队**成功**后保持到 FIFO 终态。

## 6.2 生产代码路径（95f14fc）

证据类别：`STATIC`。

条件清理上 `jwAuthBusy` 的静态生命周期：

| 时刻 | 位置 | 静态阅读 |
| --- | --- | --- |
| 获取 | `Bridge.kt:410` `tryBeginJwAuth()` | 发生在调用 `store.jwConditionalLogout` 之前，因此也在 pending 写入与 FIFO 入队之前 |
| 存储层假定已持有 | `CryptoStore.kt:197` | 注释：调用方须已持有 `jwAuthBusy` |
| 入队成功 | `CryptoStore.kt:215`、`673` 返回 `null` | Bridge 不调用同步 `finish`（`Bridge.kt:442` 仅在 `sync != null` 时 `finish`） |
| 准入锁释放 | `CryptoStore.kt:209-216` `withAdmission` / `persistLock.withLock` 结束 | 入队成功后 `persistLock` 与 `admissionLock` 释放，`jwAuthBusy` 仍为 true |
| FIFO 终态 | `CryptoStore.kt:649-665` 调用 `onResult` → Bridge cleanup 回调 `{ result -> finish(result) }`（`Bridge.kt:441`） | |
| 释放 | `Bridge.kt:415-428` `finish` 的 `finally`：`store.endJwAuth()` | `finished` 保证恰好一次 |
| 同步拒绝或准入失败 | `Bridge.kt:442` `finish(sync)` | 包括 `state_changed`、`failed`、`submit_failed` 等；释放互斥。这与 N30「入队成功后保持」互补 |
| 抛异常 | `Bridge.kt:443-444` | `finish("submit_failed")` 并释放 |

期间其他入口的静态拒绝：

| 入口 | 位置 | 静态阅读 |
| --- | --- | --- |
| 密码登录 | `Bridge.kt:190-192` | `tryBeginJwAuth()` 失败则返回「教务登录或退出进行中」 |
| 网页登录 | `JwWebLogin.kt:44-46` | 同样 CAS 失败则拒绝 |
| 无条件退出 | `Bridge.kt:355-357` | 失败返回「教务登录进行中，稍后再退出」 |
| 另一次条件清理 | `Bridge.kt:410-412` | 失败返回 `busy` |

登录入口还在取互斥之前检查 pending（`Bridge.kt:186-188`；`JwWebLogin.kt:38-40`）。条件清理在 pending 已写、FIFO 尚未终态的窗口内，即使互斥实现有误，pending 检查仍可能拒绝新登录。这是第二道静态门，不能代替 N30 对 `jwAuthBusy` 本身的观察。无条件退出 `jwLogout` 在取互斥前**不**检查 pending（`Bridge.kt:354-358`），因此「清理进行中再次退出被拒绝」在静态上更直接依赖 `jwAuthBusy`。

静态阅读**不能**建立：

- 入队成功后、FIFO 任务尚未回调前，`jwAuthBusy` 在真实进程中仍为 true。
- 该窗口内真实 `jwLogin` / `jwWebLogin` / `jwLogout` 被拒绝。
- FIFO 终态回调之后互斥被释放，且只释放一次。
- `finish` 与 FIFO 回调的线程切换在 Android 主线程/`reply` 路径上的实际时序。

`Bridge.reply` 经 `MainActivity.reply` 投递到 UI 线程（`MainActivity.kt:168-175`）。`finish` 在调用 `reply` 的 `finally` 里释放互斥（`Bridge.kt:417-427`）。静态上，释放发生在 `reply` 调用返回之后，而不是 JS 收到回调之后。本盘点不把这一线程细节写成已用仪器测试确认。

## 6.3 现有测试入口

### 6.3.1 JVM 测试

证据类别：`JVM_FAKE`。

- `JwConditionalCleanupTest` 不触及 `jwAuthBusy`。`jwConditionalDecide` 不包含 C0 `busy`（`CryptoStore.kt:506`）。
- `A5SessionGuardTest` 使用 `AuthSession` 与 `FakePersistence`，不构造 `CryptoStore`，不调用 `tryBeginJwAuth` / `endJwAuth`。
- `CryptoStore` 依赖 Android `Context` 与 Keystore（`CryptoStore.kt:26-27`、`44-58`），现有 JVM 测试没有实例化它。

因此现有 JVM 测试不能建立 N30 的互斥生命周期。

### 6.3.2 Node：`tests/jw-login-recover-ui.js`

证据类别：`NODE_MOCK`。

与 `busy` 相关的用例：

- 第 414–426 行：假桥返回 `busy`，断言不降级 `jwLogout`；`N11 busy keeps hold and does not retry cleanup`。
- 第 451–458 行：`branch 4 busy` 四条断言，检查不调用无条件退出、JS 意图保留、登录门控保持、条件清理不重试。

假桥（第 65–82 行）在收到调用时立即按预设返回，不持有原生 `jwAuthBusy`，也不在「FIFO 清理尚未完成」的窗口内拒绝随后的 `jwLogin`。

该测试能建立的：JS 在 mock 返回 `busy` 后的界面与门控处理。  
该测试不能建立的：原生互斥从入队成功保持到 FIFO 终态；期间登录/网页登录/退出被原生拒绝。

设计 N11（设计文档第 579 行）是「条件清理期间认证互斥被占用：返回 busy」。N11 的 Node 部分只验证 JS 处理。N30 要求的是清理**自己持有**互斥直到 FIFO 终态。二者相关，但现有 Node 测试对 N30 同样不能作为原生证据。

### 6.3.3 Node：其他

`tests/run-tests.js` 不断言 `jwAuthBusy`。  
`tests/b1-jw-web-login.js` 的假桥没有实现互斥。

### 6.3.4 真实原生路径测试

证据类别：`REAL_NATIVE`。  
不存在。设计规定 N30 的验证方法是仪器测试。

## 6.4 现有测试能建立与不能建立的并发时序

| 问题 | 现有测试能否建立 |
| --- | --- |
| 条件清理在入队前已获取 `jwAuthBusy` | 不能。无测试读取该标志。静态代码显示获取点在 `Bridge.kt:410`。 |
| 入队成功后、FIFO 终态前，互斥仍被持有 | 不能。 |
| 该窗口内密码登录被拒绝 | 不能。 |
| 该窗口内网页登录被拒绝 | 不能。 |
| 该窗口内无条件退出被拒绝 | 不能。 |
| FIFO 返回 success / superseded / cleanup_failed 后互斥释放 | 不能。 |
| JS 收到 mock `busy` 后保持门控 | Node 能建立 JS 处理，不能建立原生持有窗口。 |

## 6.5 本环境实际运行结果

这些结果是既有测试的执行证据，不是 N30 验证。

| 命令 | 结果 | 与 N30 的关系 |
| --- | --- | --- |
| `./gradlew :app:testDebugUnitTest` | 33 个 JVM 用例通过 | 未触及 `jwAuthBusy`。 |
| `node tests/jw-login-recover-ui.js` | 含 `busy` / N11 的 JS 断言通过 | mock bridge。 |
| 仪器测试 | **未运行** | 设计规定的 N30 验证方法。 |

## 6.6 若要将 N30 称为已验证，仍缺什么

1. 仪器测试：启动真实 `jwConditionalLogout`，在 FIFO 清理任务尚未终态时，分别发起 `jwLogin`、`jwWebLogin`、`jwLogout`，断言均被拒绝。
2. 用可控延迟卡住 FIFO cleanup，确认卡住期间 `tryBeginJwAuth()` 失败。
3. 终态回调之后，确认互斥已释放，随后登录可以获取。
4. 覆盖终态 `success`，并视需要覆盖 `superseded`、`cleanup_failed`。
5. 不得用 Node 收到 `busy` 后的 JS 断言代替上述原生观察。

在上述证据出现之前，N30 保持**未验证**。
