# 湘邮助手「旧凭证清理自动恢复」第二期 — 设计修订 r4（只读）

- 代码基线：`38900226e07d074f026e14fe130e45a31c162b2c`
- 上一版修订：`review/jw-cleanup-auto-recovery-design-3890022` 的 `6cfd514d39b9e437cabafe34e659b4a3ba89498f`（`phase2-design-r3.md`）
- 本轮性质：只修订设计文档。未修改生产代码、测试、Kotlin、pending key 或其他文件。未改动 `3890022`，未推送 `main`，未合并，未创建 PR。
- 修订原因：GPT 对 r3 的审查结论为「核心设计通过，暂不批准实施」，仅剩一个 P1 状态判断矛盾。
- 本轮范围：只收紧自动恢复的授权前提，并写明启动 `getState` 失败或字段无效时必须显式显示恢复入口。r3 已通过的其余部分保持不变。不重开 A5、B1、B5。

## 0. 对本次意见的核对

以下均在 `3890022` 工作树核对。

### P1 成立：r3 的自动恢复授权没有先要求两个原生字段都有效

r3 第 56 行写：「只有本次启动 `getState` 成功，且 `jwLogoutPending === true` 或 `persistenceUnconfirmed === true`，才自动尝试一次」。这句话要求了 `getState` 成功，但没有要求另一个字段也存在且为布尔值。

r3 第 62-63 行的两行授权写成「`jwLogoutPending === true`」和「`persistenceUnconfirmed === true`」，同样没有写另一个字段必须有效。

r3 第 67 行又规定：`jwLogoutPending` / `persistenceUnconfirmed` 缺失或不是布尔值时，不自动清理。

因此下面这些组合会同时落入「一个字段为 true，可以自动尝试」和「另一字段缺失或类型错误，不自动清理」：

| `jwLogoutPending` | `persistenceUnconfirmed` | 冲突 |
| --- | --- | --- |
| `true` | 缺失 | 第 62 行允许，第 67 行禁止 |
| 缺失 | `true` | 第 63 行允许，第 67 行禁止 |
| `true` | `"false"` | 第 62 行允许，第 67 行禁止 |

结论：自动恢复必须先确认两个字段都有效，再判断是否至少一个为 true。任一字段无效时，一律按 UNKNOWN 处理，不能因为另一个字段为 true 就自动清理。

### 启动读取失败时，现有显示函数可能隐藏恢复入口

`updateJwRecoverUi` 用 `jwRecoverLogoutNeeded(store.get('jw_logout_pending', null), jwLastNativeState)` 决定是否显示入口（`index.html:1574-1579`）。

`jwRecoverLogoutNeeded` 在 `nativeState` 为空，或没有 `jwLogoutPending` 时，返回 `!!jsIntent`（`index.html:1453-1454`）。

`bootApp` 在 `getState` 失败时吞掉异常，`jwNativeStateKnown` 保持 false，并且不调用 `rememberJwNativeState`（`index.html:2491-2492`）。随后仍调用 `applyJwStartupAuth(state)`（`index.html:2499`）。此时 `state` 是不含 `jwLogoutPending` 的默认对象（`index.html:2489`）。`rememberJwNativeState` 只在状态含有 `jwLogoutPending` 时才记录（`index.html:1571-1572`），所以 `jwLastNativeState` 仍为 null。`applyJwStartupAuth` 末尾会调用 `updateJwRecoverUi`（`index.html:1629`）。

因此，启动 `getState` 失败且没有 JS 退出意图时，只调用现有 `updateJwRecoverUi` 会隐藏恢复入口。r3 第 67 行要求这种状态显示入口，实施时必须显式显示，不能只依赖 `jwRecoverLogoutNeeded`。

### 登录按钮的重新启用

原生登录处理函数的 `finally` 无条件执行 `btn.disabled = false`（`index.html:2143`）。网页登录处理函数没有这段重新启用（`index.html:2145` 起），但仍会直接调用 `jwWebLogin`（`index.html:2150`）。r3 第 76 行已经要求：`jwLoginHold` 为真时，重新启用按钮的路径不得把按钮恢复为可点，并且两个处理函数都要在调用原生之前检查该标志。本轮把它列为实施验收项，不改设计方向。

## A. 自动恢复的授权前提

自动恢复只在下面四个条件同时成立时，才允许尝试一次现有 `recoverJwLogout`：

1. 本次启动 `getState` 成功；
2. `jwLogoutPending` 存在，且是布尔值；
3. `persistenceUnconfirmed` 存在，且是布尔值；
4. 然后才判断：`jwLogoutPending === true` 或 `persistenceUnconfirmed === true`。

写成条件就是：

```
getState 成功
&& typeof jwLogoutPending === 'boolean'
&& typeof persistenceUnconfirmed === 'boolean'
&& (jwLogoutPending === true || persistenceUnconfirmed === true)
```

任一字段缺失或不是布尔值，一律归为 UNKNOWN：不自动清理，保持 `jwLoginHold`，显式显示手动恢复入口。即使另一个字段是 `true`，也不自动清理。

JS 退出意图仍然不授权自动清理。

| 启动分类完成后的状态 | 自动清理 | 登录 | 手动恢复入口 |
| --- | --- | --- | --- |
| 两个字段都是布尔值，且至少一个为 `true` | 可以自动尝试一次 | 保持 `jwLoginHold`，直到自动恢复后的确认通过 | 显示 |
| 两个字段都是布尔值且都是 `false`，只有 JS 退出意图，且 `jwLocal === true` | 不自动清理 | 保持 `jwLoginHold`，等待用户手动恢复 | 显示 |
| 两个字段都是布尔值且都是 `false`，只有 JS 退出意图，且 `jwLocal === false` | 不自动清理 | 保持 `jwLoginHold`。不把 `jwLocal === false` 当成凭证已不存在 | 显示。即使现有 `jwRecoverLogoutNeeded` 会隐藏，这一组合也要显示 |
| 两个字段都是布尔值且都是 `false`，只有 JS 退出意图，且 `jwLocal` 缺失或不是布尔值 | 不自动清理 | 保持 `jwLoginHold` | 显示 |
| 本次启动 `getState` 失败，或两个字段中任一缺失或不是布尔值 | 不自动清理 | 保持 `jwLoginHold` | 显式显示。不能只调用现有 `updateJwRecoverUi` |
| 两个字段都是布尔值且都是 `false`，且没有 JS 退出意图 | 不清理 | 解除 `jwLoginHold`，允许登录 | 隐藏 |

「两个字段都是布尔值且都是 false，且没有 JS 退出意图」仍按 r3 允许登录。它受 r3 第 D 节覆盖范围限制，本轮不改变该边界。

## B. 恢复入口的显式显示

凡是本设计要求显示恢复入口的状态，实施时必须显式显示 `#jw-recover-wrap`，不能只调用现有 `updateJwRecoverUi`。

这包括：

- 启动 `getState` 失败；
- `jwLogoutPending` 或 `persistenceUnconfirmed` 任一缺失或不是布尔值；
- 只有 JS 退出意图，且两个原生字段都是有效的 `false`，无论 `jwLocal` 是 `true`、`false`，还是缺失或不是布尔值。

现有函数在没有 JS 意图、原生状态又不可读时会返回 false。UNKNOWN 状态的展示必须以本节的显式显示为准。

恢复失败后也要保留入口。现有 `recoverJwLogout` 在清理失败或随后 `getState` 失败时会返回，但 `finally` 仍会调用 `updateJwRecoverUi`（`index.html:2240-2257`、`2274-2277`）。若失败后原生状态不可读，且显示只依赖该函数，入口可能被隐藏。因此恢复失败、读取失败或确认未通过时，也要显式保留恢复入口，并继续保持 `jwLoginHold`。

## C. 实施验收必须落实的两点

这两点不改变 r3 的设计方向。

1. 启动读取失败，或任一原生关键字段无效时，必须显式显示恢复入口，不能仅依赖现有 `jwRecoverLogoutNeeded`。
2. 两个登录处理函数都必须在调用原生之前检查 `jwLoginHold`。为真时直接返回，不调用 `jwLogin` 或 `jwWebLogin`。原生登录的 `finally` 在 `jwLoginHold` 仍为真时，不得把 `#jw-login-btn` 重新设为可点。按钮状态必须服从 `jwLoginHold`。

## D. 保持不变

- `jwLoginHold` 仍在注册两个登录监听之前、启动 `getState` 之前同步初始化为 `true`。
- 手动恢复和自动恢复仍共用 r3 第 C 节的解除条件：本次 `jwLogout` 没有失败，重新 `getState` 成功，且 `jwLogoutPending` 和 `persistenceUnconfirmed` 都存在、都是布尔值、都为 false。解除不要求 JS 退出意图消失，也不看 `jwLocal`。
- CookieManager 仍为 best-effort，不纳入本期成功保证。
- 本期自动恢复仍只覆盖原生退出事务已经留下可靠 pending 的场景。用户已发起退出，但 JS 意图和原生 pending 都没留下就被强停的情况，本期仍不承诺覆盖。这里的「读到 pending」同样以两个字段都有效为前提；字段无效时是 UNKNOWN，不是自动恢复。
- 若以后获批实施，仍只计划改 `app/src/main/assets/index.html` 和 `tests/jw-login-recover-ui.js`。不改 Kotlin、A5 冻结文件、pending key，不处理 B1，不扩展其他业务。

## E. 建议补充的验收

本轮不写测试、不运行测试。若以后实施，在 r3 已列用例之外补充：

1. `jwLogoutPending === true` 且 `persistenceUnconfirmed` 缺失：不自动清理，保持登录阻止，显式显示恢复入口。
2. `jwLogoutPending` 缺失且 `persistenceUnconfirmed === true`：同上。
3. `jwLogoutPending === true` 且 `persistenceUnconfirmed` 为 `"false"`：同上。
4. 启动 `getState` 失败且没有 JS 退出意图：不自动清理，保持登录阻止，显式显示恢复入口。
5. `jwLoginHold` 仍为真时，原生登录结束后按钮不得恢复为可点；两个处理函数都不得调用原生登录。

## F. 是否建议实施

本轮只修订设计，不实施。

请 GPT 做最终核对。在得到明确实施授权之前，不改生产代码，不动 `3890022`，不推 `main`，不合并，不创建 PR。

本轮停止，等待 GPT 最终核对。
