# S1 A5 触点说明（DeepSeek，只读说明，不修改生产代码）

基线：60c5064f4bbd657d37753dcbdedc789fcf6ae8ca
S1 提交：4ead879bc5ece2d7e26f913b4885b558df0c45dc（仅改 app/src/main/java/com/ning/xiangyou/CryptoStore.kt，25 插入/4 删除）

## 改动触点
1. `PrefsTxPersistence` 构造新增可选参数 `writesJwEpoch: Boolean = false`；只有 `jwPersistence = PrefsTxPersistence(KEY_JW_TX_PENDING, KEY_JW_LOGOUT_PENDING, writesJwEpoch = true)` 开启；`sdPersistence = PrefsTxPersistence(KEY_SD_TX_PENDING)` 保持 false。
2. `commitLogin(txId, entries)`：保持原有 `txCommitAllowed(pending, txId)`（SUPERSEDED 先返回）、entries 写入/删除逻辑不变；仅在 `writesJwEpoch` 时在同一个 `SharedPreferences.Editor` 中写入加密的新随机 UUID 到 `jw_auth_epoch`，然后删除 pending/legacy；仍为一次 `ed.commit()`；仅在 `commit()` 返回 true 时把 `epochMigrationFailed` 置 false，返回 COMMITTED，否则 FAILED。
3. `commitClear(txId, keys)`：同样先做 pending 归属检查；删除 keys 后，仅 `writesJwEpoch` 时在同一 editor 写新 UUID epoch、删 pending/legacy、单次 commit；仅成功清 `epochMigrationFailed`；返回码语义不变。
4. 新增 companion `KEY_JW_AUTH_EPOCH = "jw_auth_epoch"` 与 `@Volatile var epochMigrationFailed: Boolean = false`（进程级，与 A5 `jwSession.persistenceUnconfirmed` 独立）；本轮 S1 只有初始化和成功清除路径，尚无置 true/读取/迁移逻辑（按计划由 S2 补齐）。
5. 未修改：`AuthSession.accept/logout`、`admissionLock`/`persistLock` 获取顺序、guard/gen/owner/通知机制、`persistenceUnconfirmed` 的置位与终态路径、`writeAuthIfNoPending`、`clearJwCredentials` 删除键集合、`TxPersistence` 接口签名、A5 的 `jw_tx_pending`/`jw_logout_pending`/`sd_tx_pending` 语义、`A5SessionGuardTest.kt`、`tests/a5-race-test.js`。
6. 水电路径隔离：`persistSdLogin`/`clearSdCredentials` 走 `sdPersistence`（writesJwEpoch=false），不写 `jw_auth_epoch`、不清不置 `epochMigrationFailed`；putJwAuth 写 Cookie 仍走 `writeAuthIfNoPending`，不写 epoch。

## 对 A5 事务语义的结论
S1 只在教务 commitLogin/commitClear 的同一 editor 增加一个附加键写入；pending 归属校验、单次 commit 多键原子性假设、commit 失败不误清迁移标记、返回码与 A5 守卫路径保持原语义。没有修改 A5 冻结测试，也不能替代 A5SessionGuardTest 回归执行。
