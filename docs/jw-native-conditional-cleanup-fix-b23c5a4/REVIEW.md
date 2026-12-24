# 原生条件清理实现修复评审证据

- 修复分支：`review/jw-native-conditional-cleanup-fix-b23c5a4`
- 修复提交：`4b76a0abb3387e0af2082e79642c60f02a274076`
- 父提交：`b23c5a44e3c3816d0f2e52a11cc038e0a5370c94`
- 证据分支：`review/jw-native-conditional-cleanup-fix-b23c5a4-evidence`
- 完整 diff：`b23c5a4-vs-4b76a0a.diff`
- diff SHA256：`f363051072d904d0d6a4a1dea0a08219846b409c5c7e5870ceb7094585864529`

本证据分支只保存 diff 与测试日志。代码修复提交本身只改了 `app/src/main/assets/index.html` 和 `tests/run-tests.js`。未改 `CryptoStore.kt`、`Bridge.kt`。未合并，未改 `main`，未创建 PR。

## 修复前后 `node tests/run-tests.js`

修复前 `b23c5a4`：609 pass, 5 fail

- P1-3 门控关闭时恢复退出仍调用jwLogout got 0 want 1
- P1-6 清理中重复点击尚未完成首次调用 got 0 want 1
- P1-6 清理期间重复点击只一次jwLogout got 0 want 1
- P1-9 凭证残留时恢复退出调用原生jwLogout got 0 want 1
- P1-9 恢复成功后JS退出意图仍保留到下次登录成功 got false want true

修复后 `4b76a0a`：622 pass, 0 fail

原先 5 个失败均消失。P1-9 凭证残留路径按 rev5 改为分支 4：首次点击不调用无条件 `jwLogout`，选项 2 调用 `jwConditionalLogout`，并传入确认快照 identity/epoch。确认清理成功后删除 JS 退出意图。未删除、跳过或放宽既有 pending 路径上的 `jwLogout` 次数断言。

## 其他测试

- `node tests/jw-login-recover-ui.js`：修复前后均为 361 pass, 0 fail
- `node tests/a5-race-test.js`：修复前后均为 pass
- `node tests/b1-jw-web-login.js`：修复前后均为 9 pass, 14 fail。失败在 `b23c5a4` 与 `60c5064` 已存在：该测试启动 `getState` 失败后，rev5 `jwLoginHold` 阻止网页登录。本轮未改该测试。
- `./gradlew testDebugUnitTest assembleDebug`：BUILD SUCCESSFUL

## 未验证项

N23、N27、N29、N30 仍为未验证。Node 模拟测试不能证明原生锁顺序、pending 栅栏、FIFO 入队或 `jwAuthBusy` 终态。P1 风险 7 仍为「主要顺序时序已防护，跨层并发残余风险仍存在」，本轮不宣称风险 7 已关闭。
