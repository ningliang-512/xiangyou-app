# 7. 现有测试入口与本环境执行记录

本节把 `95f14fc` 上与教务清理相关的测试入口列全，并记录本环境实际跑过的命令。执行通过只证明这些既有测试在本环境的结果，**不是** N23 / N27 / N29 / N30 的原生并发验证。

## 7.1 仓库内测试入口一览

| 入口 | 证据类别 | 实际执行什么 |
| --- | --- | --- |
| `app/src/test/java/com/ning/xiangyou/JwConditionalCleanupTest.kt` | `JVM_FAKE` | 只调用 `jwConditionalDecide`。15 个 `@Test`。文件注释写明不证明锁顺序、commit 原子性或真实并发。 |
| `app/src/test/java/com/ning/xiangyou/A5SessionGuardTest.kt` | `JVM_FAKE` | 生产 `AuthSession` + `FakePersistence`。18 个 `@Test`。覆盖登录/无条件退出/写回栅栏的 A5 行为，不调用条件清理 API。 |
| `tests/jw-login-recover-ui.js` | `NODE_MOCK` | 在 Node vm 中运行生产 `index.html` 脚本，假 `Native` 桥。覆盖恢复分支与条件清理的 JS 结果处理。 |
| `tests/run-tests.js` | `NODE_MOCK` | 从 `index.html` 抽函数做断言，并有 mock 恢复流程。 |
| `tests/b1-jw-web-login.js` | `NODE_MOCK` | 网页登录后的 JS 缓存隔离。需要 `linkedom`。 |
| `tests/a5-race-test.js` | `NODE_MOCK` | 水电退出/登录顺序的 JS 模拟。 |
| `app/src/androidTest` | `REAL_NATIVE` | **目录不存在。** |
| 仪器测试 / 真机脚本 | `REAL_NATIVE` | **不存在。** |

`app/build.gradle.kts:51-54`：JVM 测试依赖仅为 JUnit 4 与测试用 `org.json`。没有 Robolectric，没有 AndroidX Test。

## 7.2 与 N23 / N27 / N29 / N30 直接相关的测试映射

| 验收项 | 相关现有测试 | 类别 | 实际碰到的路径 |
| --- | --- | --- | --- |
| N23 | `JwConditionalCleanupTest` 全部 | `JVM_FAKE` | 纯判定，不含 pending 写入与 FIFO |
| N23 | `jw-login-recover-ui.js` 条件清理段 | `NODE_MOCK` | JS 调 mock `jwConditionalLogout` |
| N23 | `run-tests.js` P1 / P1-9 | `NODE_MOCK` | 源码字符串与 mock 调用 |
| N27 | `A5SessionGuardTest.p02_authorizedWritebackBlockedByPending` | `JVM_FAKE` | 登录 `accept` 之后 fake 写回被 pending 拒绝 |
| N27 | `A5SessionGuardTest.t14_writebackAfterAcceptRejected` | `JVM_FAKE` | 登录 `accept` 之后 `enqueueIfCurrent` 拒绝旧 gen |
| N29 | `A5SessionGuardTest.t1_logoutSubmitFailure` | `JVM_FAKE` | **无条件** `AuthSession.logout` 入队失败 |
| N29 | `jw-login-recover-ui.js` 循环中的 `submit_failed` | `NODE_MOCK` | JS 收到 mock `submit_failed` |
| N30 | `jw-login-recover-ui.js` 的 `busy` / N11 | `NODE_MOCK` | JS 收到 mock `busy` |
| N30 | （无） | — | 无测试持有或观察原生 `jwAuthBusy` 直到 FIFO 终态 |

没有一条现有测试的类别是 `REAL_NATIVE`。

## 7.3 本环境实际运行的命令与结果

工作目录：`/agent/repos/xiangyou-app`，当时 `HEAD` 为 `95f14fc679b6c7b3d27f54b78c6435126c5475f0`。未修改任何仓库内文件。

### 7.3.1 Node

```
node tests/run-tests.js
```

结果：`tests2: 622 pass, 0 fail`，退出码 0。  
类别：`NODE_MOCK`。

```
node tests/jw-login-recover-ui.js
```

结果：`jw-login-recover-ui: 387 pass, 0 fail`，退出码 0。  
类别：`NODE_MOCK`。

```
node tests/a5-race-test.js
```

结果：`race test pass`，退出码 0。  
类别：`NODE_MOCK`。与教务条件清理无直接关系。

```
node tests/b1-jw-web-login.js
```

第一次结果：失败，`Cannot find module 'linkedom'`。仓库未声明该依赖，也未改仓库去安装。  
随后在仓库外目录 `/tmp/linkedom-run` 安装 `linkedom@0.18.9`，再执行：

```
NODE_PATH=/tmp/linkedom-run/node_modules node tests/b1-jw-web-login.js
```

结果：`b1: 23 pass, 0 fail`，退出码 0。  
类别：`NODE_MOCK`。与 N23 / N27 / N29 / N30 无直接关系。

### 7.3.2 Gradle / JVM

第一次（无 SDK、且 `--offline`）：

```
./gradlew :app:testDebugUnitTest --offline --info
```

结果：失败。插件 `com.android.application` 8.7.3 无法在离线缓存中解析。

第二次（允许联网，仍无 SDK）：

```
./gradlew :app:testDebugUnitTest --stacktrace
```

结果：失败。`SDK location not found. Define a valid SDK location with an ANDROID_HOME environment variable or by setting the sdk.dir path in .../local.properties`。

为运行既有 JVM 单元测试，在 `/tmp/android-sdk` 安装了 command-line tools、`platforms;android-35`、`platform-tools`。未写入仓库，未创建 `local.properties`。

第三次：

```
ANDROID_HOME=/tmp/android-sdk ANDROID_SDK_ROOT=/tmp/android-sdk ./gradlew :app:testDebugUnitTest --stacktrace
```

结果：`BUILD SUCCESSFUL`。报告：

- `TEST-com.ning.xiangyou.JwConditionalCleanupTest.xml`：tests=15，failures=0，errors=0，skipped=0
- `TEST-com.ning.xiangyou.A5SessionGuardTest.xml`：tests=18，failures=0，errors=0，skipped=0

通过的 JVM 用例名：

`JwConditionalCleanupTest`：`c1_emptyExpectedIdentityIsUnknown`，`c1_emptyExpectedEpochIsUnknown`，`c2_pendingOrUnconfirmedIsNativePending`，`c3_pendingReadFailureIsUnknown`，`c4_identityReadFailureIsUnknown`，`c5_missingOrUntrustedEpochIsUnknown`，`c6_noIdentityWithValidEpochIsNoCredentials`，`c7_identityMismatchIsStateChanged`，`c8_sameIdentityDifferentEpochIsStateChanged`，`c9_fullMatchProceeds`，`c9_webUnverifiedIsComparedExactly`，`c12_migrationFailedBeatsPendingAndUnconfirmed`，`c13_migrationFailureIsUnknownEvenIfEpochWouldMatch`，`comparisonIsStrictAndDoesNotTrim`，`c12_priorityDocumentedAgainstNativePending`。

`A5SessionGuardTest`：`t1_logoutSubmitFailure`，`t1b_acceptPendingAndSubmitFailure`，`t2_logoutCleanupFailure`，`t3_oldTxCannotCommitAfterNewAccept`，`t3b_committedOldTxBlockedByNewPending`，`t5_oldTxCannotClearNewPending`，`t6_onlyLatestTxWins`，`t7_killedMidTxFailClosed`，`t8_rememberFalseColdStart`，`t9_shuidianSnapshotIsolation`，`t10_t11_rollbackNotifiesObservers`，`t12_logoutSupersededByNewLogin`，`t13_concurrentAcceptsSerialized`，`t14_writebackAfterAcceptRejected`，`legacy_taskGenAndLogoutThenLogin`，`p01_logoutPendingWriteFailure`，`p02_authorizedWritebackBlockedByPending`，`admission_pendingBeforeGenVisible`。

类别：`JVM_FAKE`。

Gradle 在仓库内生成了 `app/build/` 等输出。`.gitignore` 忽略 `/build/` 与 `app/build/`。盘点提交不包含这些生成物。

### 7.3.3 仪器测试 / 真机

```
/tmp/android-sdk/platform-tools/adb devices
```

结果：`List of devices attached` 之后无设备。  
仓库无 `androidTest`。  
仪器测试：**未运行**。原因：本环境没有可用的 Android 仪器测试运行时，仓库也没有仪器测试入口。

## 7.4 执行记录的使用限制

1. Node 通过不能证明原生互斥、`persistLock` 串行或 `commit()` 原子性（设计第 9.1 节）。
2. JVM 通过不能把 fake 存储的行为写成 Android 平台行为。
3. A5 测试通过不能外推为条件清理路径已测。
4. 本环境没有任何 `REAL_NATIVE` 执行结果。
5. 因此第 7.3 节全部记录都不得被引用为 N23、N27、N29 或 N30 已验证。
