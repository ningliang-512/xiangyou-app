# 4. N27 盘点：复核前后已在途的 Cookie 写回与条件清理并发

**结论：N27 未验证。** 设计将 N27 列为实施前条件，并写明 Node 模拟不能作为栅栏证据。

## 4.1 设计定义与验收条件

来源：`0024327`，设计文档。

第 9.2 节表格 N27（设计文档第 597 行）原文：

> | N27 | **实施前条件：** 复核前后已有 Cookie 写回任务的并发测试：复核前入队并在 pending 写入前执行的写回只改 Cookie；复核前入队但在 pending 写入后执行的写回被 pending 栅栏拒绝；pending 写入后旧 gen 的写回被拒绝入队 | CryptoStore.kt:151-153、236-238、465、526-528；Bridge.kt:255-258、264-268；KbSync.kt:129-131 | 仪器测试，用可控延迟安排写回任务执行时机；Node 模拟不能作为栅栏证据 |

第 6.4 节「Cookie 写回」（设计文档第 374–380 行）把交错分成三种：

1. 复核之前已经入队、并在复核取得 `persistLock` 之前执行的写回：只更新同一账号的 Cookie，不改 `jiaowu_user`，也不改代际号。
2. 复核之前已经入队、但在 pending 写入之后才执行的写回：`putJwAuth` → `writeAuthIfNoPending`，在 `persistLock` 内发现 pending 存在即返回 false，不写入。
3. pending 写入之后才尝试入队的写回：条件清理推进 gen 后，`enqueueIfCurrent` 要求 gen 与 owner 匹配，旧 gen 的写回被拒绝入队。

用户任务对 N27 的概括是：Cookie 写回已经在途，并与条件清理并发，覆盖复核之前与复核之后。上列三种情况是设计给出的验收分解。

设计表格中的行号属于 `60c5064`。`95f14fc` 对照：

| 设计所引 60c5064 位置 | 95f14fc 对应位置（静态阅读） |
| --- | --- |
| `writeAuthIfNoPending` 见 pending 即拒绝 | `CryptoStore.kt:166-168` |
| `putJwAuth` | `CryptoStore.kt:387-388` |
| 条件清理推进 gen | `CryptoStore.kt:645-646`（`enqueueLogoutAfterPending`） |
| `enqueueIfCurrent` | `CryptoStore.kt:788-796` |
| `jwFetch` 写回 | `Bridge.kt:263-266`、`272-276` |
| `KbSync` 写回 | `KbSync.kt:129-131` |

## 4.2 生产代码路径（95f14fc）

证据类别：`STATIC`。

Cookie 写回不获取 `jwAuthBusy`（第 2.1、2.8 节）。条件清理在持有 `jwAuthBusy` 之后，仍须在 `persistLock` 内与写回串行。

写回执行时的两道静态门：

1. 入队门：`enqueueJwIfCurrent` → `enqueueIfCurrent`（`CryptoStore.kt:788-791`）。`owner0 == null` 或 gen/owner 不匹配则拒绝入队。条件清理在 pending 写成功后把 `owner` 置 `null` 并推进 `gen`（`CryptoStore.kt:646`）。
2. 执行门：任务体调用 `putJwAuth` → `writeAuthIfNoPending`（`CryptoStore.kt:166-168`）。`readPendingTxId() != null` 则返回 false。`KbSync` 任务体还先检查 `store.hasPending()`（`KbSync.kt:130`）。`Bridge.jwFetch` 的写回任务体（`Bridge.kt:263-266`、`274-276`）没有再写一遍 `hasPending()`，只依赖 `putJwAuth` 内部检查。

条件清理复核发生在 `checkAndWriteConditionalPendingLocked`（`CryptoStore.kt:225-246`），写 pending 发生在判定 match 之后（`CryptoStore.kt:247-248`）。二者都在 `persistLock` 内。`writeAuthIfNoPending` 也在 `persistLock` 内。静态上，写回与「复核 + 写 pending」不能同时进入该锁。

静态阅读**不能**建立：

- 真实调度下，写回任务是否确实能被安排到「复核取得锁之前」或「pending 写入之后、写回任务执行之前」。
- 写回在 pending 写入前完成时，是否只改了 Cookie、身份与代际号保持不变。
- pending 写入后，已入队但尚未执行的写回是否在真实 `SharedPreferences` 上被拒绝。
- pending 写入后，旧 gen 写回是否在真实 `enqueueIfCurrent` 上被拒绝。

## 4.3 现有测试入口

### 4.3.1 JVM：`A5SessionGuardTest.p02_authorizedWritebackBlockedByPending`

文件：`A5SessionGuardTest.kt:332-355`  
证据类别：`JVM_FAKE`。

实际执行：

- 使用生产 `AuthSession` 与 `FakePersistence`。
- 先 `accept` 登录事务 A 并 `commitLogin`，再 `setOwner`。
- 无 pending 时调用 `writeAuthIfNoPending`，断言 Cookie 被写成 `ca2`。
- 占住 FIFO，再 `enqueueIfCurrent` 排入旧写回；然后 `accept` 新事务 B（fake 上 pending 变为 B）。
- 释放 FIFO 后，断言旧写回的 `writeAuthIfNoPending` 返回 false，磁盘 Cookie 仍为 `ca2`。

该测试能建立的：在 **fake 存储** 上，**登录 accept 写出 pending 之后**，已授权入队的写回执行 `writeAuthIfNoPending` 会被拒绝。  
该测试不能建立的：

- 没有调用 `jwConditionalLogout`。
- 没有「条件清理复核」这一步。
- 没有区分复核前 / 复核后。
- fake 的原子性不代表 Android `SharedPreferences`。
- 没有覆盖 `Bridge.jwFetch` 或 `KbSync` 的真实任务体。

### 4.3.2 JVM：`A5SessionGuardTest.t14_writebackAfterAcceptRejected`

文件：`A5SessionGuardTest.kt:275-286`  
证据类别：`JVM_FAKE`。

实际执行：`accept` 之后 `enqueueIfCurrent(tx.gen, null)` 被拒绝；`setOwner` 后再 `accept` 新事务，旧 gen/owner 的 `enqueueIfCurrent` 被拒绝。

该测试能建立的：生产 `AuthSession.enqueueIfCurrent` 在 fake 会话上对过期 gen / null owner 拒绝入队。  
该测试不能建立的：条件清理路径上「pending 写入并推进 gen 之后，旧写回被拒绝入队」。条件清理走的是 `enqueueLogoutAfterPending`，不是本测试调用的 `accept`。

### 4.3.3 JVM：`JwConditionalCleanupTest`

证据类别：`JVM_FAKE`。  
只测 `jwConditionalDecide`。不涉及 Cookie 写回。

### 4.3.4 Node 测试

证据类别：`NODE_MOCK`。

- `tests/jw-login-recover-ui.js` 的假桥没有 `jwFetch` 写回与条件清理的交错。
- `tests/b1-jw-web-login.js` 覆盖网页登录后的 JS 缓存隔离，假 `getState` 返回固定字段，不运行原生 Cookie 写回。
- `tests/a5-race-test.js` 是水电退出与登录的 JS 顺序模拟，与教务 Cookie 写回无关。
- `tests/run-tests.js` 不安排原生写回任务时机。

设计原文：Node 模拟不能作为栅栏证据。

### 4.3.5 真实原生路径测试

证据类别：`REAL_NATIVE`。  
不存在。设计要求的「仪器测试，用可控延迟安排写回任务执行时机」在 `95f14fc` 中没有对应测试。

## 4.4 现有测试能建立与不能建立的并发时序

| 设计中的三种交错 | 现有测试 |
| --- | --- |
| 复核前入队，并在 pending 写入前执行：只改 Cookie | 无条件清理路径测试。A5 `p02` 只证明无 pending 时 fake 写回可落盘，且写的是 Cookie 键。 |
| 复核前入队，但在 pending 写入后执行：被 pending 栅栏拒绝 | A5 `p02` 在 **accept 新登录** 之后观察到 fake 拒绝。这不是条件清理复核之后。 |
| pending 写入后，旧 gen 写回被拒绝入队 | A5 `t14` 在 **accept 新登录** 之后观察到 `enqueueIfCurrent` 拒绝。这不是条件清理推进 gen 之后。 |
| 写回与条件清理在真实 `persistLock` 上的先后 | 无仪器测试。 |

## 4.5 本环境实际运行结果

这些结果是既有测试的执行证据，不是 N27 验证。

| 命令 | 结果 | 与 N27 的关系 |
| --- | --- | --- |
| `./gradlew :app:testDebugUnitTest` | `p02_authorizedWritebackBlockedByPending`、`t14_writebackAfterAcceptRejected` 通过 | JVM fake，且针对登录 `accept`，不是条件清理。 |
| Node 各套件 | 见 `07-existing-tests-and-execution.md` | 不能作为栅栏证据。 |
| 仪器测试 | **未运行** | 设计规定的 N27 验证方法。 |

## 4.6 若要将 N27 称为已验证，仍缺什么

1. 仪器测试：真实 `jwFetch` 或 `KbSync` 写回任务，与真实 `jwConditionalLogout` 并发。
2. 可控延迟，分别排出设计第 6.4 节的三种时机。
3. 断言：第一种只改变 Cookie，身份与代际号不变；第二种 `writeAuthIfNoPending` 拒绝且 Cookie 不被旧写回覆盖；第三种旧 gen 入队失败。
4. 使用真实 Android `SharedPreferences` 与真实 `persistLock`，而不是只使用 `FakePersistence`。
5. 不得用 Node mock 通过来代替上述栅栏证据。

在上述证据出现之前，N27 保持**未验证**。
