# S1 辅助验证报告（方案 D：仅源码检查 + 编译期检查；不是运行时行为测试）

依据：主人第 219 条正式选择方案 D；Grok 第 220 条派活。
对象：提交 `4ead879bc5ece2d7e26f913b4885b558df0c45dc`，父 `60c5064f4bbd657d37753dcbdedc789fcf6ae8ca`，分支 `impl/jw-conditional-cleanup-rev8`，仅 `CryptoStore.kt` 1 文件变更。
执行方式：只读脚本检查源文件结构 + 既有 Android 编译结果；未修改生产代码、未修改 A5 冻结测试、未修改测试依赖、未引入 Robolectric、未提交/推送。

## 明确限制（重要）
以下结果全部是**静态源码结构检查**和**编译期检查**，**不是 JVM/仪器运行时行为测试**。它们不能证明：
- `SharedPreferences.commit()` 的真实磁盘写入、原子性、失败时内存/磁盘差异；
- `AndroidKeyStore` 加密/解密在真实设备的成功与异常行为；
- JVM 运行时调用 `commitLogin/commitClear` 后 epoch 实际写入、成功清标记、失败不清、水电隔离行为；
- 并发/锁/FIFO/强停时序。
因此不能据此把 S1 验收项（“验证教务代际号写入、成功提交清除标记、失败提交不错误清除标记、水电路径不受影响”）写成运行时已验证；S1 仍待复核/未验收。

## 通过的源码/编译期契约检查（脚本输出见附件 s1-source-checks.log）
1. 变更范围：仅 `app/src/main/java/com/ning/xiangyou/CryptoStore.kt` 变更；`app/build.gradle.kts`、A5SessionGuardTest.kt、tests/a5-race-test.js 未变更。
2. `PrefsTxPersistence` 构造参数 `writesJwEpoch` 默认 `false`；仅 `jwPersistence` 实例化设置 `writesJwEpoch = true`；`sdPersistence = PrefsTxPersistence(KEY_SD_TX_PENDING)` 保持默认 false。
3. `commitLogin`：先执行 `txCommitAllowed(readPendingTxId(), txId)` 且 SUPERSEDED 返回位于 editor 写入前；只有 `if (writesJwEpoch)` 时在同一 editor 写入 `ed.putString(KEY_JW_AUTH_EPOCH, encrypt(UUID.randomUUID().toString()))`；只有一次 `ed.commit()`；仅 `ed.commit()` 返回 true 的分支内执行 `if (writesJwEpoch) epochMigrationFailed = false`，随后返回 COMMITTED，否则 FAILED。
4. `commitClear`：同样的 pending 归属先行校验、单一 `ed.commit()`、writesJwEpoch 保护的 epoch 写入、仅 commit true 时清 `epochMigrationFailed`。
5. `KEY_JW_AUTH_EPOCH` 在 CryptoStore.kt 出现：声明 1 处、写入 2 处（commitLogin/commitClear）、读取 0 处（符合 S1 尚无读取侧）。
6. `epochMigrationFailed` 赋值检查：仅有 2 处赋 `false`（两个成功提交分支内），无 `= true`；无读取/迁移逻辑（与 S1 待 S2 补齐一致）。
7. diff hunk 行号检查：最大新增 hunk 起始行 296，未触及 `class AuthSession`（约 395 行起）；未改变 AuthSession/TxPersistence 方法签名/事务守卫路径。
8. Android 编译（先前已在同一提交执行）：`:app:compileDebugKotlin` BUILD SUCCESSFUL（日志见第 216 条附件 compile-result.log）。
9. A5 冻结回归（先前已执行）：`:app:testDebugUnitTest --tests "com.ning.xiangyou.A5SessionGuardTest"` BUILD SUCCESSFUL（日志见第 216 条附件 a5-regression.log）；该回归未测试 S1 epoch 运行时行为。

## 未完成/不能宣称完成
- 方案 D 下未新增运行时 JUnit 测试；未执行 S1 epoch 行为的运行时测试（受授权不修改生产代码/构建依赖限制，见第 216 条阻塞说明）。
- 源码检查脚本和日志见附件 `s1-source-checks.ps1`、`s1-source-checks.log`。
