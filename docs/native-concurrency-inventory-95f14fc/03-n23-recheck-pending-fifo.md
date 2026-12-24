# 3. N23 盘点：条件清理的并发时序（复核、pending、入队、FIFO 删除）

**结论：N23 未验证。** 下文只盘点设计定义、`95f14fc` 代码路径、现有测试实际执行了什么，以及还缺什么。

## 3.1 设计定义与验收条件

来源：`0024327`，`docs/jw-native-conditional-cleanup/native-conditional-cleanup-design.md`。

第 9.2 节表格 N23（设计文档第 593 行）原文：

> | N23 | 复核在写入退出 pending 之前完成：拒绝时 pending 不被写入；复核、pending 写入和入队确认位于同一 persistLock 临界区；实际删除在 FIFO 任务中执行 | CryptoStore.kt:115-119、137-149、449-489 | 代码审查加仪器测试 |

第 5.2 节方案 B 步骤 4–9（设计文档第 247–256 行）把同一要求展开为：

- 步骤 4：在 `persistLock` 内读取迁移失败标记、`hasPending()`、`persistenceUnconfirmed`、磁盘身份、磁盘代际号并判定。
- 步骤 5：拒绝则不写 pending。
- 步骤 6–7：全部匹配后，在**同一 persistLock 临界区内**写入退出 pending，推进 gen/owner，把清理任务放入 FIFO，并在释放 `persistLock` 之前确认入队成功。
- 步骤 8：入队成功后释放两把锁；`jwAuthBusy` 保持到 FIFO 终态（该项与 N30 重叠，N23 本身不把互斥生命周期列为验收句）。
- 步骤 9：实际凭证删除发生在之后的 FIFO 清理任务中，该任务自行获取 `persistLock` 执行 `commitClear`。

第 5.2 节还写明：条件清理必须在写入 pending 之前完成复核，不能直接复用先写 pending 的 `jwLogoutTx`（设计文档第 263 行）。

设计表格中的源码行号属于 `60c5064`。`95f14fc` 的对应实现见第 3.2 节。

## 3.2 生产代码路径（95f14fc）

证据类别：`STATIC`。

| 步骤 | 位置 | 静态阅读 |
| --- | --- | --- |
| JS 调用 | `index.html:2570` | `callNative('jwConditionalLogout', expectedIdentity, expectedEpoch)` |
| 空参数 | `Bridge.kt:406-408` | 不取互斥，返回 `state_unknown` |
| 取 `jwAuthBusy` | `Bridge.kt:410` | 失败返回 `busy` |
| 进入存储层 | `Bridge.kt:432` → `CryptoStore.kt:204-217` | |
| 锁顺序 | `CryptoStore.kt:209-210`、`626` | `withAdmission`（`admissionLock`）然后 `persistLock` |
| 复核 | `CryptoStore.kt:225-246` | 读快照、读 pending、`jwConditionalDecide`；非 `match` 立即返回 |
| 拒绝时不写 pending | `CryptoStore.kt:246` 在 `247-248` 之前 | 非 match 时 `return decision`，尚未执行 `putString(KEY_JW_TX_PENDING)` |
| 匹配后写 pending | `CryptoStore.kt:247-253` | 仍在 `persistLock` 内 `commit()`；失败返回 `failed` |
| 入队确认 | `CryptoStore.kt:214-215`、`634-673` | 仍持有 `persistLock` 时调用 `enqueueLogoutAfterPending`；`io.execute` 正常返回则该方法返回 `null` |
| 释放 `persistLock` / `admissionLock` | `CryptoStore.kt:210`、`209` 的 `withLock` 结束 | 入队确认发生在释放之前 |
| 实际删除 | `Bridge.kt:432-433` → `CryptoStore.kt:374-378` → `commitClear` `145-164` | FIFO 任务内再次获取 `persistLock`，条件删除凭证与本事务 pending，并写新代际号 |
| 无条件退出对照 | `CryptoStore.kt:366-367`、`707-713` | `jwLogoutTx` / `logout` 仍是先 `writePending` 再推进 gen 再入队；条件清理没有走这条路径（`CryptoStore.kt:200`） |

静态阅读可以记录：源码把复核放在写 pending 之前，把复核、写 pending、入队放进同一个 `persistLock.withLock` 块，把 `clearJwCredentials` 放进 FIFO cleanup 闭包。

静态阅读**不能**建立的内容：

- 真实线程交错下，另一线程是否可能在复核与写 pending 之间插入凭证或 pending 变化。
- `SharedPreferences.commit()` 在 Android 运行时的实际可见顺序。
- 仪器测试能否在拒绝路径上观察到 pending 键确实未被写入。
- FIFO 任务是否确实在准入临界区结束之后才执行删除。

`hasPending()`（`CryptoStore.kt:185-187`）自身不取 `persistLock`。条件清理在已持有 `persistLock` 时调用它（`CryptoStore.kt:227`）。其他只读调用方（如 `getState` 的 `jwLogoutPending`，`Bridge.kt:65`）可以在不持有 `persistLock` 的情况下读 pending。这是并发可见性上的静态观察点，不是 N23 已验证或已失败的结论。

## 3.3 现有测试入口

### 3.3.1 JVM：`JwConditionalCleanupTest`

文件：`app/src/test/java/com/ning/xiangyou/JwConditionalCleanupTest.kt`  
证据类别：`JVM_FAKE`（纯函数单元测试；本文件甚至不使用存储替身）。

文件头注释（第 8–11 行）原文：

> 条件清理状态表的纯判定测试。  
> 只覆盖 jwConditionalDecide 的分支，不证明原生锁顺序、commit 原子性或真实并发。

实际执行：构造判定输入，调用 `jwConditionalDecide`，断言返回字符串。相关用例包括 `c1_*`、`c2_*`、`c7_*`、`c8_*`、`c9_fullMatchProceeds` 等（第 35–104 行）。`c9_fullMatchProceeds` 只断言判定结果为 `"match"`（第 75–76 行），不调用 `CryptoStore.jwConditionalLogout`，不写 pending，不入队，不删除凭证。

该测试能建立的：纯判定表在给定输入下的返回值。  
该测试不能建立的：复核是否发生在写 pending 之前；拒绝时 pending 是否未被写入；三者是否位于同一 `persistLock` 临界区；删除是否在 FIFO 任务中执行。

本环境执行结果：见第 3.5 节。通过只说明这 15 个判定用例在 JVM 上通过。

### 3.3.2 JVM：`A5SessionGuardTest`

文件：`app/src/test/java/com/ning/xiangyou/A5SessionGuardTest.kt`  
证据类别：`JVM_FAKE`。

与 N23 相邻、但不是 N23 的用例：

| 测试名 | 行号 | 实际执行 |
| --- | --- | --- |
| `admission_pendingBeforeGenVisible` | 358–365 | 调用生产 `AuthSession.accept` + `FakePersistence`；断言 `accept` 返回时 pending 已是本 tx。这是**登录**准入「先写 pending 再让调用方看见 gen」，与条件清理「先复核再写 pending」相反。 |
| `t1_logoutSubmitFailure` | 72–81 | 调用生产 `AuthSession.logout`，执行器已关停。这是**无条件退出**先写 pending 再入队。 |
| `p01_logoutPendingWriteFailure` | 310–327 | 无条件 `logout` 在 pending 写失败时不清理。 |

这些测试不调用 `CryptoStore.jwConditionalLogout`、`checkAndWriteConditionalPendingLocked` 或 `enqueueLogoutAfterPending`。

### 3.3.3 Node：`tests/jw-login-recover-ui.js`

证据类别：`NODE_MOCK`。

文件第 386–387 行注释原文：

> native conditional cleanup: JS result handling and argument passing only.  
> These Node checks do not prove native lock ordering, persistLock serialisation, or commit atomicity.

与条件清理相关的用例（例如第 330、396–398、414–426 行）通过假 `Native.jwConditionalLogout` 返回预设 `result`，断言 JS 传递的身份/代际号，以及拒绝后不降级为 `jwLogout`。假实现（第 65–82 行）在 `match-current` 时只比较内存里的 `opt.state`，不运行 Kotlin，不持有 `persistLock`，不写真实 pending。

该测试能建立的：生产 `index.html` 在 Node vm 中对条件清理结果码的 JS 处理与参数传递。  
该测试不能建立的：N23 的任何原生时序。

### 3.3.4 Node：`tests/run-tests.js`

证据类别：`NODE_MOCK`。

- 第 1673 行：源码字符串包含 `callNative('jwConditionalLogout'`。
- 第 1993–2008 行：抽出的恢复函数在 mock `jwConditionalLogout` 返回 `cleared` 后，断言调用了一次条件清理并传递快照身份与代际号。

不执行原生复核、pending 或 FIFO。

### 3.3.5 真实原生路径测试

证据类别：`REAL_NATIVE`。  
`95f14fc` 无 `androidTest`。本环境无设备。没有任何 N23 仪器测试或真机记录。

## 3.4 现有测试能建立与不能建立的并发时序

| 问题 | 现有测试能否建立 |
| --- | --- |
| 判定函数在拒绝条件下返回非 match | JVM 判定测试能建立返回值；不能建立「因此 pending 未被写入」 |
| 拒绝路径上磁盘 pending 键未被写入 | 不能。没有测试调用真实或替身的 `checkAndWriteConditionalPendingLocked` |
| 复核、写 pending、入队确认位于同一 `persistLock` 临界区 | 不能。没有锁顺序或临界区仪器测试 |
| 实际删除发生在 FIFO 任务、且发生在准入临界区之后 | 不能。没有线程时序测试 |
| JS 在用户确认后调用了 `jwConditionalLogout` | Node mock 能建立 JS 调用发生；不能建立原生临界区 |

## 3.5 本环境实际运行结果

仅当本节列出的命令在本环境执行过，才记录结果。这些结果是既有测试的执行证据，不是 N23 验证。

| 命令 | 结果 | 与 N23 的关系 |
| --- | --- | --- |
| `ANDROID_HOME=/tmp/android-sdk ./gradlew :app:testDebugUnitTest` | `JwConditionalCleanupTest` 15 tests, 0 failures；`A5SessionGuardTest` 18 tests, 0 failures | JVM 判定与 A5 fake 测试通过。未执行条件清理存储路径。 |
| `node tests/jw-login-recover-ui.js` | 387 pass, 0 fail | Node mock。注释已声明不证明锁顺序。 |
| `node tests/run-tests.js` | 622 pass, 0 fail | Node mock / 源码字符串断言。 |
| 仪器测试 | **未运行**（环境不可用） | 设计规定的 N23 验证方法包含仪器测试。 |

## 3.6 若要将 N23 称为已验证，仍缺什么

设计规定的验证方法是「代码审查加仪器测试」。即使把本次静态阅读当作代码审查草稿，仍缺：

1. 仪器测试或真机：在真实 `CryptoStore` / `SharedPreferences` 上走 `jwConditionalLogout`。
2. 拒绝用例：身份不匹配、代际号不匹配、pending 已存在等，断言拒绝后 `jw_tx_pending` 未被本次调用写入。
3. 匹配用例：在可控延迟下观察 pending 写入与 FIFO 入队发生在同一准入临界区，且 `commitClear` 发生在之后的 FIFO 线程。
4. 锁顺序观察：`admissionLock` 先于 `persistLock`；没有反向加锁。
5. 明确区分 JVM 判定测试通过与 N23 通过。

在上述证据出现之前，N23 保持**未验证**。
