# 1. 范围、方法与证据类别

## 1.1 授权范围

所有者授权：基于 `95f14fc` 对原生机制与测试入口做只读盘点，为后续原生并发验收做准备。

本盘点做了这些事：

- 阅读设计基线 `0024327` 中 `docs/jw-native-conditional-cleanup/native-conditional-cleanup-design.md`。
- 按需阅读 rev5 文档 `68761d2` 中与风险 7 相关的表述。
- 阅读 `95f14fc` 上的生产代码与现有测试。
- 在不修改仓库文件的前提下，运行现有 Node 测试与 JVM 单元测试，并记录命令与结果。
- 把盘点结果写成新文件，发布到独立审查分支。

本盘点没有做这些事：

- 没有实现修复。
- 没有新增或修改测试以使某项通过。
- 没有把 N23、N27、N29、N30 写成已验证。
- 没有关闭风险 7，也没有接受整体实施。

## 1.2 行号规则

- 设计定义、验收条件：引用 `0024327` 上设计文档的章节与行号。
- 生产代码与现有测试：引用 `95f14fc` 工作树行号。
- 设计第 9.2 节表格中的「源码位置」仍写着 `60c5064` 行号。盘点时以 `95f14fc` 实际代码为准，并在各验收项中给出对照。

## 1.3 证据类别（每条证据只归一类）

后续各节对每条证据只使用下面四类之一，不混写：

| 类别代码 | 含义 | 本仓库中的典型来源 |
| --- | --- | --- |
| `REAL_NATIVE` | 真实原生路径测试：仪器测试、真机、或真实 Android 运行时上的观察 | 当前仓库没有 `androidTest`；本环境也没有设备。本盘点没有任何一条 `REAL_NATIVE` 证据。 |
| `JVM_FAKE` | JVM 测试替身，或带 fake 的单元测试 | `app/src/test/java/com/ning/xiangyou/JwConditionalCleanupTest.kt`；`A5SessionGuardTest.kt`（`FakePersistence` 替代 SharedPreferences） |
| `NODE_MOCK` | Node/JS mock bridge，或从 `index.html` 抽出函数后的 Node 断言 | `tests/jw-login-recover-ui.js`；`tests/run-tests.js`；`tests/b1-jw-web-login.js`；`tests/a5-race-test.js` |
| `STATIC` | 静态代码推理：阅读源码、对照设计，不执行原生并发 | `Bridge.kt`、`CryptoStore.kt`、`JwWebLogin.kt`、`KbSync.kt`、`MainActivity.kt`、`index.html` |

设计第 9.1 节（`0024327` 设计文档第 557–561 行）原文要点：

> Node 模拟测试只能验证 JS 分支、参数传递和结果处理。即使在 Node 中模拟锁或按顺序返回结果，也**不能**证明原生互斥、persistLock 串行或 commit() 原子性。  
> JVM 单元测试可以测试纯判定逻辑。SharedPreferences 在 JVM 上需要替身，替身的原子性不代表 Android 平台行为。  
> 真实原生保证需要 Android 仪器测试或真机。

因此：`NODE_MOCK` 与 `JVM_FAKE` 的通过，最多说明对应层的既有断言成立；它们不能单独把 N23 / N27 / N29 / N30 标为已验证。

## 1.4 本环境能力

| 能力 | 结果 |
| --- | --- |
| Node 22 | 可用 |
| JDK 21 | 可用 |
| 仓库内 Android SDK / `ANDROID_HOME` | 初始不可用；为运行既有 JVM 单元测试，在 `/tmp/android-sdk` 临时安装了 SDK，未写入仓库 |
| `./gradlew :app:testDebugUnitTest` | 在临时 SDK 就绪后成功 |
| Android 仪器测试 / 真机 / 模拟器 | 不可用。无 `androidTest`；`adb devices` 列表为空 |
| 修改测试以注入延迟或入队失败 | 未做，也不在授权范围内 |

## 1.5 阅读顺序建议

独立复审可按：本文件 → `02-native-mechanisms.md` → N23 / N27 / N29 / N30 四份专节 → `07-existing-tests-and-execution.md` → `08-gaps-and-open-risk.md`。
