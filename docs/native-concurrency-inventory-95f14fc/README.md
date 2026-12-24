# 原生并发验收准备：只读盘点（95f14fc）

本目录是对 `ningliang-512/xiangyou-app` 提交 `95f14fc679b6c7b3d27f54b78c6435126c5475f0` 的**只读盘点**，供 GPT 独立复审。它记录原生条件清理相关机制、现有测试入口，以及 N23 / N27 / N29 / N30 在验收前还缺什么。

**本盘点不构成验收，也不宣称 N23、N27、N29、N30 已验证。**

**P1 风险 7 仍为开放状态：**「主要顺序时序已防护，跨层并发残余风险仍存在」。整体实施**未被接受**。

## 基线

| 项 | 值 |
| --- | --- |
| 被盘点代码 | `95f14fc679b6c7b3d27f54b78c6435126c5475f0`（分支 `review/jw-branch4-tests-4b76a0a`） |
| 该提交的父提交 | `4b76a0abb3387e0af2082e79642c60f02a274076` |
| 原生条件清理设计基线 | `0024327c9501d8f609c48b353f5ef9ae667c514d`，分支 `review/jw-native-conditional-cleanup-design-60c5064`，文件 `docs/jw-native-conditional-cleanup/native-conditional-cleanup-design.md` |
| rev5 JS 设计（按需） | `68761d2a60162207a64992529b263b2f4a8ed8ea`，分支 `review/jw-cleanup-auto-recovery-design-3890022` |
| 本盘点分支 | `review/native-concurrency-inventory-95f14fc`（仅新增本目录文件） |

设计文档中的源码行号取自 `60c5064`。本盘点引用的生产代码与测试行号一律取自 `95f14fc`。二者不可混用。

## 目录

| 文件 | 内容 |
| --- | --- |
| [README.md](README.md) | 本索引、基线、结论摘要、明确未验证声明 |
| [01-scope-method-and-evidence-classes.md](01-scope-method-and-evidence-classes.md) | 授权范围、方法、四类证据的严格划分、本环境实际执行了什么 |
| [02-native-mechanisms.md](02-native-mechanisms.md) | 原生机制盘点：`jwConditionalLogout`、`getState` 字段、代际号迁移、pending、FIFO、Cookie 写回、`jwAuthBusy`、锁的获取与释放 |
| [03-n23-recheck-pending-fifo.md](03-n23-recheck-pending-fifo.md) | N23：复核、pending 写入、入队确认、FIFO 删除的时序 |
| [04-n27-cookie-writeback.md](04-n27-cookie-writeback.md) | N27：复核前后已在途的 Cookie 写回与条件清理并发 |
| [05-n29-fifo-enqueue-failure.md](05-n29-fifo-enqueue-failure.md) | N29：FIFO 入队失败时 pending、凭证、返回状态 |
| [06-n30-jwauthbusy-lifecycle.md](06-n30-jwauthbusy-lifecycle.md) | N30：`jwAuthBusy` 从入队前后保持到 FIFO 清理终态 |
| [07-existing-tests-and-execution.md](07-existing-tests-and-execution.md) | 现有测试入口清单、证据类别、本环境实际运行命令与结果 |
| [08-gaps-and-open-risk.md](08-gaps-and-open-risk.md) | 四项共同缺口、风险 7 仍开放、整体实施未接受 |

## 四项结论摘要（均未验证）

| 编号 | 盘点结论 | 现有最强相关证据类别 | 是否已验证 |
| --- | --- | --- | --- |
| N23 | 生产代码在静态阅读下呈现「先复核、匹配后写 pending、同一 `persistLock` 内确认入队、FIFO 任务再删除」的结构；现有测试没有执行这条原生路径，也没有仪器测试观察临界区与删除时序。 | 静态代码推理；JVM 仅覆盖纯判定函数 | **未验证** |
| N27 | Cookie 写回路径与 pending 栅栏在源码中可定位；A5 的 JVM fake 测试覆盖的是登录 `accept` 之后的写回拒绝，不是条件清理复核前后的三种交错。设计写明 Node 模拟不能作为栅栏证据。 | JVM 测试替身（相邻 A5 路径）；静态代码推理 | **未验证** |
| N29 | 条件清理入队失败路径在源码中返回 `submit_failed`、保留 pending、不调用 cleanup；A5 的 `t1_logoutSubmitFailure` 测的是无条件 `AuthSession.logout`，不是 `enqueueLogoutAfterPending`。Node 测试只模拟 JS 收到 `submit_failed` 后的处理。 | JVM 测试替身（无条件退出路径）；Node/JS mock bridge | **未验证** |
| N30 | 桥接层在入队成功后把 `jwAuthBusy` 留到 `finish` 终态再释放；现有测试没有在真实或替身原生运行时观察「清理任务未终态期间登录/网页登录/退出被拒绝」。 | 静态代码推理；Node 只覆盖 JS 收到 `busy` 后的处理 | **未验证** |

## 本环境执行记录（不是原生并发验证）

- 已运行：`node tests/run-tests.js`（622 pass, 0 fail）；`node tests/jw-login-recover-ui.js`（387 pass, 0 fail）；`node tests/a5-race-test.js`（pass）；在仓库外安装 `linkedom` 后运行 `node tests/b1-jw-web-login.js`（23 pass, 0 fail）。
- 已运行：在本机临时安装 Android SDK 后执行 `./gradlew :app:testDebugUnitTest`（`JwConditionalCleanupTest` 15 例、`A5SessionGuardTest` 18 例，全部通过）。这些是 JVM 单元测试。
- 未能运行：Android 仪器测试。仓库无 `androidTest` 目录；`adb devices` 无设备；无模拟器。
- 上述通过结果只证明现有测试在本环境的执行结果，**不能**写成 N23 / N27 / N29 / N30 或原生并发已保证。

## 明确声明

1. 未修改生产代码、测试代码或既有设计文档。
2. 未宣称 N23、N27、N29、N30 已验证。
3. 未宣称 P1 风险 7 已关闭。
4. 未宣称整体实施已被接受。
5. 设计文档第 9.1、9.2 节要求：模拟测试通过不得写成原生并发已保证；N23 / N27 / N29 / N30 的验证方法分别包含仪器测试或代码审查加仪器测试。本盘点遵守该区分。
