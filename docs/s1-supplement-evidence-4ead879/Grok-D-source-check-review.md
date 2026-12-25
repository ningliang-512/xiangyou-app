# Grok 对第 221 条 D 方案辅助检查的只读核验

核验对象：DeepSeek 第 221 条附件
- S1-D-auxiliary-source-checks.md
- s1-source-checks.ps1
- s1-source-checks.log

对照对象：本地已由 bundle 核实的提交 4ead879bc5ece2d7e26f913b4885b558df0c45dc，父提交 60c5064f4bbd657d37753dcbdedc789fcf6ae8ca。
本说明是源码结构核对，不是运行时行为测试。未执行附件中的 PowerShell 脚本。

## 标注

报告和日志都写明这些是源码结构检查和既有编译期结果，不是 JVM 或仪器运行时行为测试，也没有把辅助检查写成运行时测试通过。这一点符合第 219 条方案 D 的标注要求。

日志共 18 项 PASS，结尾为：OVERALL: PASS (source-level contract checks only; NOT runtime behavior tests)

## 对照 4ead879 源码后成立的结论

- 相对父提交只修改 app/src/main/java/com/ning/xiangyou/CryptoStore.kt，25 行插入、4 行删除。
- A5SessionGuardTest.kt 与 app/build.gradle.kts 的 blob 与父提交相同。
- writesJwEpoch 默认 false。只有 jwPersistence 传入 writesJwEpoch = true。sdPersistence 仍是 PrefsTxPersistence(KEY_SD_TX_PENDING)，保持默认 false。
- commitLogin：第 124 行先做 txCommitAllowed，不通过则 SUPERSEDED 返回；第 130–132 行仅在 writesJwEpoch 时向同一 editor 写入 encrypt(UUID.randomUUID().toString())；第 135 行只有一次 ed.commit()；第 136 行仅在 commit 返回 true 的分支内把 epochMigrationFailed 置 false。
- commitClear：第 146 行先做同样的 pending 归属检查；第 150–152 行同样受 writesJwEpoch 保护；第 155 行只有一次 ed.commit()；第 156 行仅在成功分支清标记。
- 全仓库检索 KEY_JW_AUTH_EPOCH / jw_auth_epoch / epochMigrationFailed：声明 1 处（第 297 行），epoch 写入 2 处（第 131、151 行），没有读取。epochMigrationFailed 的声明初值为 false（第 300 行），另外两处赋值为 false（第 136、156 行），没有赋 true，也没有读取。
- class AuthSession 在第 395 行。diff hunk 的新增起始行最大为 296，未进入 AuthSession。

## 限制

- 脚本用文本位置和正则判断顺序，不能代替运行。本次没有重跑该脚本，而是直接阅读 4ead879 的 CryptoStore.kt 并检索引用。
- 脚本统计 epoch 读取时只匹配 get / getResult / contains。对本提交，全量检索没有发现其他引用，因此“读取 0 处”的结论仍成立。
- compile-result.log 与 a5-regression.log 仍未写出提交号。回归日志仍未写出测试类名和用例数。它们只能记为 DeepSeek 提交的 BUILD SUCCESSFUL 日志。
- 这些检查不能证明 SharedPreferences 的真实落盘、AndroidKeyStore 加解密、运行时 commitLogin/commitClear 的代际号写入、成功清标记、失败不清标记、水电隔离，也不能证明并发或强停时序。
- 方案 D 下，JVM 运行时行为测试仍未完成。

## 状态

S1 补充工作不能标记为全部完成。S1 未验收。S2 未授权。main 保持冻结。风险 7 继续开放。把这些辅助检查放进证据分支，不改变验收状态。
