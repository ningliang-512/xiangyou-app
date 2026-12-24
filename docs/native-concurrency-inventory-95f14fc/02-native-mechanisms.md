# 2. 原生机制盘点（行号均取自 95f14fc）

本节只做机制定位与静态阅读记录。证据类别：除特别标明外，均为 `STATIC`。

## 2.1 认证互斥 `jwAuthBusy`

| 项目 | 位置 | 阅读记录 |
| --- | --- | --- |
| 进程级标志 | `CryptoStore.kt:440-441` | `companion object` 内 `val jwAuthBusy = AtomicBoolean(false)` |
| 获取 | `CryptoStore.kt:38` | `tryBeginJwAuth()`：`compareAndSet(false, true)`，失败立即返回 false，不排队 |
| 释放 | `CryptoStore.kt:40-42` | `endJwAuth()`：`jwAuthBusy.set(false)` |
| 实例方法转发 | `CryptoStore.kt:38-42` 调用 companion 上的同一 `AtomicBoolean` | Bridge 与 JwWebLogin 共用 `MainActivity` 传入的同一 `CryptoStore` 实例（`MainActivity.kt:46`、`97`、`99`） |

获取点：

| 操作 | 获取 | 失败返回 |
| --- | --- | --- |
| 密码登录 `jwLogin` | `Bridge.kt:190` | `Bridge.kt:191-192` |
| 网页登录 `JwWebLogin.open` | `JwWebLogin.kt:44` | `JwWebLogin.kt:45-46` |
| 无条件退出 `jwLogout` | `Bridge.kt:355` | `Bridge.kt:356-357` |
| 条件清理 `jwConditionalLogout` | `Bridge.kt:410` | `Bridge.kt:411-412` 返回 `busy` |

释放点：

| 操作 | 释放 |
| --- | --- |
| 密码登录任务 `finally` | `Bridge.kt:225-226` |
| 密码登录准入异常 | `Bridge.kt:232` |
| 网页登录 FIFO 任务 `finally` | `JwWebLogin.kt:141-142` |
| 网页登录 `jwAcceptTx` 抛错 | `JwWebLogin.kt:147` |
| 网页登录 `close()` 且本实例仍持有 | `JwWebLogin.kt:190-192` |
| 无条件退出 `finish` 的 `finally` | `Bridge.kt:376-377` |
| 条件清理 `finish` 的 `finally` | `Bridge.kt:426-427` |

`getState`（`Bridge.kt:40-84`）不读取、不检查 `jwAuthBusy`。

`MainActivity.onDestroy`（`MainActivity.kt:139-147`）没有释放 `jwAuthBusy` 的代码。

Cookie 写回路径（`Bridge.jwFetch`、`KbSync.runOnce`）不调用 `tryBeginJwAuth()`。

## 2.2 锁：`admissionLock`、`persistLock`、`guard`

| 锁 | 位置 | 用途（静态阅读） |
| --- | --- | --- |
| `admissionLock` | `CryptoStore.kt:588`，`ReentrantLock` | 登录 `accept`、无条件 `logout`、条件清理 `withAdmission` 串行 |
| `persistLock` | `CryptoStore.kt:444`，进程级 `private val persistLock = ReentrantLock()` | pending 写入、登录提交、清理提交、Cookie 写回、代际号快照与迁移 |
| `guard` | `CryptoStore.kt:587`，`private val guard = Any()` | `gen` / `owner` / `stateVersion`；注释写明 guard 内禁止磁盘 I/O（`CryptoStore.kt:443`） |

设计要求的锁顺序是 `admissionLock` → `persistLock`（设计第 5.2 节步骤 3）。`95f14fc` 上对应实现：

- 条件清理：`CryptoStore.jwConditionalLogout` 先 `jwSession.withAdmission`（`CryptoStore.kt:209`、`626`），再 `persistLock.withLock`（`CryptoStore.kt:210`）。
- 登录 `accept`：`admissionLock.withLock`（`CryptoStore.kt:677`），内部 `writePending` 再取 `persistLock`（`CryptoStore.kt:115`、`679`）。
- 无条件 `logout`：`admissionLock.withLock`（`CryptoStore.kt:711`），内部 `writePending` 再取 `persistLock`（`CryptoStore.kt:115`、`713`）。

条件清理在仍持有 `persistLock` 时调用 `enqueueLogoutAfterPending`（`CryptoStore.kt:214-215`），该方法内部 `synchronized(guard)`（`CryptoStore.kt:645`）。静态阅读：`CryptoStore.kt` 中持有 `guard` 的路径（`state`、`accept`、`logout`、`enqueueLogoutAfterPending`、`setOwner`、`enqueueIfCurrent` 等）没有再获取 `persistLock`。这是代码结构观察，不是仪器测试证明。

`persistLock` 是 `ReentrantLock`。条件清理写 pending 时直接 `prefs.edit()...commit()`（`CryptoStore.kt:247-248`），没有再调用会再次申请 `persistLock` 的 `writePending()`。这与 `CryptoStore.kt:200` 注释一致。

## 2.3 `getState` 字段 `jwAuthIdentity` / `jwAuthEpoch`

`Bridge.getState`（`Bridge.kt:40-84`）：

- 先调用 `store.jwAuthSnapshot()`（`Bridge.kt:46-50`）。异常时构造失败快照：`identity=null`，`identityReadFailed=true`，`epoch=null`，`epochTrusted=false`。
- 返回 `jwAuthIdentity`（`Bridge.kt:71`）、`jwAuthEpoch`（`Bridge.kt:72`）。
- 同时仍返回 `jwUser`（`Bridge.kt:63`，`chaoxing.userName ?: jiaowu_user ?: ""`）、`jwLogoutPending`（`Bridge.kt:65`，`store.hasPending()`）、`persistenceUnconfirmed`（`Bridge.kt:69`）。

`jwAuthSnapshot()`（`CryptoStore.kt:194`）在 `persistLock` 内调用 `readJwAuthSnapshotLocked(migrate = true)`。

`readJwAuthSnapshotLocked`（`CryptoStore.kt:260-274`）：

- 身份来自磁盘 `jiaowu_user`（`readJwIdentityLocked`，`CryptoStore.kt:276-286`）。
- 若 `migrate=true`，先走 `migrateJwEpochLocked`（`CryptoStore.kt:262`、`305-322`）。
- `epochTrusted` 要求：迁移失败标记未置位，且 epoch 读取状态为 `FOUND`，且值非空（`CryptoStore.kt:264-265`）。
- 不可信时返回的 `epoch` 为 `null`（`CryptoStore.kt:269`），即使 `epochPresent` 可能仍为 true。

## 2.4 代际号键与迁移

| 项目 | 位置 |
| --- | --- |
| 键名 `jw_auth_epoch` | `CryptoStore.kt:435` |
| 登录提交时与凭证、pending 删除同一 editor、同一次 `commit()` 写入新 UUID | `CryptoStore.kt:131-135` |
| 退出清理时与凭证删除、pending 删除同一 editor、同一次 `commit()` 写入新 UUID | `CryptoStore.kt:153-156` |
| Cookie 写回 `writeAuthIfNoPending` | `CryptoStore.kt:166-178`：只写传入 entries，不写 `jw_auth_epoch` |
| 迁移失败标记 | `CryptoStore.kt:457-463`，内存 `AtomicBoolean`，不落盘 |
| 迁移逻辑 | `CryptoStore.kt:305-322`：缺键且身份存在，或标记已置位时重试；`commit()` 成功才清标记，失败则置标记 |
| 登录/清理 `commit()` 成功也可清迁移失败标记 | `CryptoStore.kt:136-137`、`157-158` |

`hasPending()`（`CryptoStore.kt:185-187`）只检查 `jw_tx_pending` 与旧键 `jw_logout_pending`，不读取 `jw_auth_epoch`。

单次 `commit()` 多键是否一起生效，设计第 3.2、7.3、N28 将其标为平台假设。本盘点不把它写成已由应用代码证明。

## 2.5 pending 栅栏

| 机制 | 位置 | 阅读记录 |
| --- | --- | --- |
| 教务 pending 键 | `CryptoStore.kt:423` `jw_tx_pending` | 明文 txId |
| `writePending` | `CryptoStore.kt:115-119` | `persistLock` 内 `commit()` |
| 条件清理写 pending | `CryptoStore.kt:247-248` | 已持有 `persistLock`，直接 `putString(KEY_JW_TX_PENDING, txId).commit()` |
| `hasPending` | `CryptoStore.kt:185-187` | `contains`；异常返回 true |
| `readPendingTxId` | `CryptoStore.kt:103-113` | 不可读返回 `""`，fail-closed |
| Cookie 写回门控 | `CryptoStore.kt:166-168` | `writeAuthIfNoPending`：`readPendingTxId() != null` 则返回 false，不写 |
| 登录入口拒绝 | `Bridge.kt:186-188`；`JwWebLogin.kt:38-40` | `persistenceUnconfirmed` 或 `hasPending()` 时拒绝 |

条件清理判定使用 `hasPending()`（`CryptoStore.kt:226-227`），不是 `readPendingTxId()`。`hasPending()` 本身不取 `persistLock`；条件清理调用它时，外层已经持有 `persistLock`（`CryptoStore.kt:210`）。

## 2.6 FIFO

| 项目 | 位置 |
| --- | --- |
| 进程级单线程执行器 | `CryptoStore.kt:437-438` `Executors.newSingleThreadExecutor()` |
| `AuthSession` 使用同一 `io` | `CryptoStore.kt:446-447`；`MainActivity.kt:38` |
| 登录任务入队 | `CryptoStore.kt:687-688` |
| 无条件退出清理入队 | `CryptoStore.kt:729-747` |
| 条件清理在 pending 已写之后入队 | `CryptoStore.kt:634-673` `enqueueLogoutAfterPending` |
| 写回授权入队 | `CryptoStore.kt:788-796` `enqueueIfCurrent`：`guard` 内校验 `gen` 与 `owner` |

`enqueueLogoutAfterPending` 静态顺序（`CryptoStore.kt:645-673`）：

1. `guard` 内 `gen++`、`owner=null`、`stateVersion++`。
2. `io.execute { ... cleanup ... terminal(...) }`。
3. `io.execute` 抛异常：`persistenceUnconfirmed=true`，**不**在此处调用 `onResult`，返回 `"submit_failed"`；注释写明 pending 保留（`CryptoStore.kt:667-670`）。
4. 入队成功返回 `null`（`CryptoStore.kt:673`）。

FIFO 任务体（`CryptoStore.kt:649-665`）：若执行时 `state().gen != tx.gen` 则 `superseded`；否则调用 `cleanup`，按 `COMMITTED` / `SUPERSEDED` / 其他分别终态 `success` / `superseded` / `cleanup_failed`。

实际凭证删除不在准入的 `persistLock` 临界区内完成。Bridge 传入的 cleanup 调用 `store.clearJwCredentials(tx)`（`Bridge.kt:432-433`），后者进入 `commitClear`（`CryptoStore.kt:145-164`、`374-378`），由 FIFO 线程再次获取 `persistLock`。

## 2.7 `jwConditionalLogout` 生产路径

### 桥接层 `Bridge.jwConditionalLogout`（`Bridge.kt:405-446`）

1. `expectedIdentity` 或 `expectedEpoch` 为空：直接 `state_unknown`，不获取 `jwAuthBusy`（`Bridge.kt:406-408`）。
2. `tryBeginJwAuth()` 失败：`busy`（`Bridge.kt:410-412`）。
3. 调用 `store.jwConditionalLogout(...)`（`Bridge.kt:432-441`）。
4. 返回值 `sync != null`：同步终态，调用 `finish(sync)`（`Bridge.kt:442`）。`finish` 回复 JS 并在 `finally` 释放 `jwAuthBusy`（`Bridge.kt:415-428`）。
5. 返回值 `sync == null`：已入队，等待 cleanup 回调里的 `finish(result)`；此时桥接层不在返回前释放互斥。
6. 抛异常：`finish("submit_failed")`（`Bridge.kt:443-444`）。

cleanup 闭包（`Bridge.kt:432-440`）：`clearJwCredentials`；若 `COMMITTED`，在 `runIfCurrent` 内清内存会话，并在 UI 线程 best-effort 清 Cookie。

`finish` 把内部 `"success"` 映射为 JS 可见 `result: "cleared"`（`Bridge.kt:419`）。

### 存储层 `CryptoStore.jwConditionalLogout`（`CryptoStore.kt:204-217`）

注释（`CryptoStore.kt:196-202`）写明：调用方须已持有 `jwAuthBusy`；锁顺序 `admissionLock` → `persistLock`；同一 `persistLock` 临界区内复核并写退出 pending，释放 `persistLock` 前确认 FIFO 已入队；返回 `null` 表示已入队，调用方须保持 `jwAuthBusy` 直到 `onResult`。

实现：

```
jwSession.withAdmission {
  persistLock.withLock {
    checkAndWriteConditionalPendingLocked(...)
    若拒绝：返回拒绝码
    否则 enqueueLogoutAfterPending(...)
  }
}
```

### 复核与写 pending `checkAndWriteConditionalPendingLocked`（`CryptoStore.kt:220-255`）

1. `readJwAuthSnapshotLocked(migrate = true)`（可能触发迁移）。
2. 读取 `hasPending()`。
3. 调用纯函数 `jwConditionalDecide`（`CryptoStore.kt:231-245`、`509-534`）。
4. 判定不是 `"match"`：返回该判定字符串，**此时尚未写 pending**。
5. 判定为 `"match"`：`commit()` 写入 `jw_tx_pending`；失败则 `markPersistenceUnconfirmed()` 并返回 `"failed"`。

`jwConditionalDecide` 覆盖 C1–C9、C12、C13，不覆盖 C0 `busy`，也不覆盖匹配后的 C10 / C11（`CryptoStore.kt:504-507`）。

## 2.8 Cookie 写回路径

| 路径 | 入队 | 写盘 |
| --- | --- | --- |
| `jwFetch` 自动重登成功后 | `Bridge.kt:263-266` `enqueueJwIfCurrent(st0.gen, st0.owner)` | 任务内 `store.putJwAuth(mapOf("jiaowu_cookies" to ...))`（`Bridge.kt:265`） |
| `jwFetch` 页面未掉登录且记住密码 | `Bridge.kt:272-276` | `Bridge.kt:275` `putJwAuth` 只写 `jiaowu_cookies` |
| `KbSync.runOnce` | `KbSync.kt:129` `enqueueJwIfCurrent` | 任务内先 `hasPending()` / `persistenceUnconfirmed` / `jwRemember()`（`KbSync.kt:130`），再 `putJwAuth`（`KbSync.kt:131`） |
| `putJwAuth` | — | `CryptoStore.kt:387-388` → `writeAuthIfNoPending`（`CryptoStore.kt:166-178`），`persistLock` 内检查 pending 后 `commit()` |

这些路径不获取 `jwAuthBusy`。与条件清理的串行，静态上依赖 `persistLock` 与 pending / gen 检查。

网页登录成功提交走 `persistJwLogin`（`JwWebLogin.kt:124`），写入身份 `"web-unverified"`，这是建立新认证状态的路径，不是 Cookie 写回。

## 2.9 JS 侧与本盘点相关的调用

`index.html` 分支 4 选项 2：

- 确认快照保存 `jwAuthIdentity` / `jwAuthEpoch`（`index.html:2458-2466`）。
- 确认后复读 `getState`，但期望值仍取确认快照（`index.html:2549-2562`）。
- 调用 `callNative('jwConditionalLogout', expectedIdentity, expectedEpoch)`（`index.html:2570`）。
- `submit_failed` 等失败落入 `index.html:2605-2608`：保留意图和门控，不改调无条件 `jwLogout`。

正常退出按钮仍调用无条件 `jwLogout`（`index.html:2266-2272`）。

## 2.10 与设计 60c5064 行号的差异说明

设计撰写时条件清理尚未实施，第 9.2 节引用的是当时无条件退出与旧 `writePending` 行号。`95f14fc` 已包含条件清理实现。复审 N23 / N27 / N29 / N30 时，应使用本节及后续专节给出的 `95f14fc` 行号，同时用设计原文核对验收条件本身。
