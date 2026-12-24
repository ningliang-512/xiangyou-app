# 给 Claude 的现状报告：原生条件清理修复 `4b76a0a`

请结合同目录的 `PROJECT.md` 阅读。本报告记录实施与评审现状，请你据此做下一步判断。它不是验收结论，也不是补测授权。

核对时间：2026-12-24 22:27（UTC+8）。下列 SHA 已对照远端。

## 1. 请判断的问题

1. 修复后的 `4b76a0a` 是否可以作为后续测试补充的代码基线。
2. GPT 提出的三项分支 4 测试缺口是否成立。现有 `tests/jw-login-recover-ui.js` 已经覆盖其中一部分，见第 5 节。
3. 如果要补测，是否同意拟议边界：只改测试文件，不改 `index.html`、Kotlin 和设计文档；若测试暴露生产缺陷，停止并报告。
4. 在 N23、N27、N29、N30 仍未验证时，整体实施是否继续保持未验收。

## 2. 提交关系

- 设计：`0024327c9501d8f609c48b353f5ef9ae667c514d`。GPT 复审结论是设计层有条件通过。设计通过不是实施授权。
- 首次实施：`b23c5a44e3c3816d0f2e52a11cc038e0a5370c94`，父提交 `60c5064f4bbd657d37753dcbdedc789fcf6ae8ca`。
  - 分支 `cursor/jw-native-conditional-cleanup-7d2a`
  - 相对 `60c5064` 改了 5 个文件，+919 / -75：`index.html`、`Bridge.kt`、`CryptoStore.kt`、新增 `JwConditionalCleanupTest.kt`、`tests/jw-login-recover-ui.js`
  - diff sha256 `5606c585c1b81365b2f5380476301cc6ef077eb62960f66be65fa537a059c5d0`
  - 项目负责人当时授权的文件是 `CryptoStore.kt`、`Bridge.kt`、`index.html` 和测试，并允许新增 `jw_auth_epoch`
- 修复：`4b76a0abb3387e0af2082e79642c60f02a274076`，父提交 `b23c5a44e3c3816d0f2e52a11cc038e0a5370c94`，单个提交。
  - 分支 `review/jw-native-conditional-cleanup-fix-b23c5a4`
  - 只改 `app/src/main/assets/index.html` 和 `tests/run-tests.js`，合计 +72 / -95
  - `index.html` +1 / -77，`tests/run-tests.js` +71 / -18
  - diff sha256 `f363051072d904d0d6a4a1dea0a08219846b409c5c7e5870ceb7094585864529`
  - `Bridge.kt`、`CryptoStore.kt` 未进入这次修复
- 从 `60c5064` 到 `4b76a0a` 共 6 个文件，+915 / -94，diff sha256 `918b6d5c3ff806fd75ca1c8c6ed622089ee3ebb8d4063081fb088e822181f09f`

证据分支 `review/jw-native-conditional-cleanup-fix-b23c5a4-evidence` 在 `a26f92de9ed8e36734fd57ed0ded9f24dc232333`，父提交 `4b76a0a`。目录：

https://github.com/ningliang-512/xiangyou-app/tree/review/jw-native-conditional-cleanup-fix-b23c5a4-evidence/docs/jw-native-conditional-cleanup-fix-b23c5a4

`main` 仍是 `d91a409cc1e4b35e67a76d3c26e8b611eb95dee9`。没有新的 PR。仓库里只有已关闭的 PR #1。

## 3. 首次实施为什么后来要修

`60c5064` 的 `recoverJwLogout()` 仍直接调用无条件 `jwLogout`。rev5 的分支 1A、1B、2、3、4 当时不在这份代码里。`b23c5a4` 加入了这些分支，并让分支 4 选项 2 调用 `jwConditionalLogout`。

同时，`recoverJwLogout` 内部放了一份备用分支逻辑，供 `tests/run-tests.js` 单独提取该函数时使用。这份副本不完整，没有分支 4 选项 2 的条件清理。页面完整加载时走外层函数，提取路径走副本，两条路径不一致。

`b23c5a4` 上 `node tests/run-tests.js` 为 609 通过、5 失败。`60c5064` 上同一测试为 614 通过、0 失败。5 个失败是：

- P1-3 门控关闭时恢复退出仍调用jwLogout
- P1-6 清理中重复点击尚未完成首次调用
- P1-6 清理期间重复点击只一次jwLogout
- P1-9 凭证残留时恢复退出调用原生jwLogout
- P1-9 恢复成功后JS退出意图仍保留到下次登录成功

## 4. 修复做了什么

- 删除 `recoverJwLogout` 内的备用分支副本。
- `recoverJwLogout` 读取状态、调用 `classifyJwRecovery`，再调用 `applyJwRecoveryBranch`。
- 分支 1A 经 `runJwAuthoritativeLogout` 调用权威 `jwLogout`。
- 分支 1B 只重新读取，不清理。
- 分支 4 由用户显式选择。选项 2 在 `jwRecoverConfirmLogoutCurrent` 中调用 `jwConditionalLogout`，期望身份和代际号取确认界面依据的那次快照。
- `tests/run-tests.js` 改为提取这些外层生产函数，不再依赖函数内副本。

GPT 认为删除备用副本、让页面路径和测试提取路径共用生产函数，是实质性修复。GPT 同时指出：这只证明组织方式已修正，不等于分支 4 的拒绝、失败和状态变化都已覆盖。

## 5. 测试结果

2026-12-24 22:27（UTC+8）在 `4b76a0a` 上重新运行了 Node 测试。

| 命令 | 结果 |
| --- | --- |
| `node tests/run-tests.js`，`b23c5a4` | 609 pass, 5 fail |
| `node tests/run-tests.js`，`4b76a0a` | 622 pass, 0 fail |
| `node tests/jw-login-recover-ui.js`，`4b76a0a` | 361 pass, 0 fail |
| `node tests/a5-race-test.js`，`4b76a0a` | race test pass |
| `node tests/b1-jw-web-login.js`，`4b76a0a` | 9 pass, 14 fail，与 `b23c5a4`、`60c5064` 相同 |
| `./gradlew testDebugUnitTest assembleDebug` | 证据分支日志为 BUILD SUCCESSFUL。本次没有在本机重跑 Gradle |

GPT 说明：622 / 0 是报告记录的通过，不是 GPT 独立执行。`b1-jw-web-login.js` 的 14 个失败不是这次修复新增的回归，但也不能写成全部测试无问题。

Node 测试不能证明原生锁顺序、pending 栅栏、FIFO 入队或 `jwAuthBusy` 终态。

## 6. 测试改动与 GPT 裁决

GPT 裁决：暂不验收，但不能仅因 P1-9 修改了旧断言就判定为放宽测试。

- P1-3、P1-6：接受。原断言仍要求恢复调用一次 `jwLogout`，重复点击不产生第二次原生调用。修改的是模拟时序：退出前 `getState` 返回 pending，`jwLogout` 之后才变为干净状态。P1-6 等到第一次原生调用发出后再重复点击。
- P1-9：GPT 接受预期改写。旧断言要求凭证残留时立即调用无条件 `jwLogout`，与已通过的 rev5 分支 4 冲突。新断言检查首次点击只展示确认、选项 2 调用一次 `jwConditionalLogout`、传入快照 `2026001` / `epoch-a`、不调用无条件 `jwLogout`、成功后删除 JS 退出意图。
- P1-5：接受。新增「清理失败后登录阻止仍为 true」。随后测试把 `jwLoginHold` 设为 false，用来模拟门控被绕过后原生仍拒绝登录。GPT 认为这是纵深防御测试，两条断言应一起保留。
- 静态断言「恢复入口调用原生jwLogout」改为检查 `runJwAuthoritativeLogout` 含 `callNative('jwLogout')`，且 `recoverJwLogout` 调用 `applyJwRecoveryBranch`。

## 7. GPT 列出的测试缺口，以及现有覆盖

GPT 建议后续补充，而不是重新设计：

1. 分支 4 用户取消确认：取消后不调用 `jwConditionalLogout`，不删除 JS 退出意图，登录门控保持。
2. 条件清理失败：分别覆盖 `state_changed`、`busy`、`state_unknown`、`native_pending`。失败后不回退到无条件 `jwLogout`，不误删退出意图，门控保持。
3. 确认期间状态变化：确认时使用原始快照；后续 `getState` 不得替换确认快照，最终由原生条件清理裁决。

现有代码里已经有部分相关检查，位置在 `4b76a0a` 的 `tests/jw-login-recover-ui.js`：

- 取消：`branch 4 option 2 without explicit confirm does not call conditional logout`。该断言检查条件清理调用次数为 0，且登录门控保持。它没有断言 JS 退出意图仍然保留。
- 失败：循环覆盖 `state_changed`、`state_unknown`、`busy`、`native_pending`、`no_credentials`、`cleanup_failed`、`submit_failed`、`superseded`、`failed`。除 `native_pending` 外，检查拒绝后不调用无条件 `jwLogout`。`native_pending` 的期望是转入分支 1A 并调用一次权威 `jwLogout`，这与设计 5.3 一致，不是普通拒绝回退。门控断言是 `loginHeld || code === 'no_credentials' || code === 'native_pending'`。这些用例没有断言 JS 退出意图未被误删。
- 快照：`N12/N25 option 2 passes identity and epoch from the confirmation getState, not a later read`。确认前把状态中的 epoch 改成 `epoch-later`，断言传入的仍是 `2026001` / `epoch-a`。

因此，三项缺口是否仍然成立，取决于「不误删 JS 退出意图」和取消路径是否必须被单独断言。请 Claude 对照上述现有断言判断，不要只按缺口标题认定完全没有覆盖。

`tests/run-tests.js` 的 P1-9 覆盖的是确认成功路径，不覆盖取消和上述失败结果。

## 8. 拟议补测边界，尚未授权

评审文字提出的范围是：

- 只修改测试文件。
- 不改 `index.html`、Kotlin 原生代码和设计文档。
- 不删除、跳过或放宽现有断言。
- 不合并、不创建 PR、不修改 `main`。
- 报告新增测试数量、完整测试结果、父提交、提交 SHA、diff 和 SHA256。
- 若测试暴露生产代码缺陷，停止并报告，不得自行扩大修改范围。

项目负责人还没有明确授权这轮补测。在授权之前，没有新增测试提交。

## 9. 仍未关闭的事项

- 整体实施尚未验收。
- N23、N27、N29、N30 未验证，尤其是原生并发和 FIFO 入队失败路径。
- 风险 7 未关闭。三项补测即使通过，也不代表风险 7 关闭。
- 不合并。

## 10. 本目录文件

- `PROJECT.md`：项目说明
- `CLAUDE-REPORT.md`：本报告
- `b23c5a4-vs-60c5064.diff`：首次实施相对基线的完整 diff
- `b23c5a4-vs-4b76a0a.diff`：修复相对首次实施的完整 diff
- `60c5064-vs-4b76a0a.diff`：修复后代码相对实施基线 `60c5064` 的完整 diff，sha256 `918b6d5c3ff806fd75ca1c8c6ed622089ee3ebb8d4063081fb088e822181f09f`
- `run-tests-b23c5a4.log`
- `run-tests-4b76a0a.log`
- `jw-login-recover-ui-4b76a0a.log`
- `a5-race-test-4b76a0a.log`
- `b1-jw-web-login-4b76a0a.log`
- `gradle-4b76a0a.log`：来自修复证据分支，不是本次重跑
