# 湘邮助手「旧凭证清理自动恢复」第二期 — 设计修订 r5（只读）

- 代码基线：`38900226e07d074f026e14fe130e45a31c162b2c`
- 上一版修订：`review/jw-cleanup-auto-recovery-design-3890022` 的 `8e41522809df04bcb79820fc0797e3b49dfd118f`（`phase2-design-r4.md`）
- 本轮性质：只修订设计文档。未修改生产代码、测试、Kotlin、pending key 或其他文件。未改动 `3890022`，未推送 `main`，未合并，未创建 PR。
- 修订原因：GPT 对 r4 的审查结论为「核心修订通过，暂不批准实施」，剩余一个 P1：UNKNOWN 没有明确阻止教务旧会话恢复和自动刷新。
- 本轮范围：只补 UNKNOWN 的数据访问边界。r4 已接受的自动恢复授权、登录阻止和恢复入口显示保持不变。不重开 A5、B1、B5。

## 0. 对照 `3890022` 的调用路径

### P1 成立

`jwLoginHold` 在 r4 中只约束两个登录入口。现有启动恢复教务数据和自动刷新，不看这个标志。

启动路径：

1. `bootApp` 先 `await callNative('getState')`（`index.html:2491`）。读取失败时异常被吞掉，`state` 保持默认对象（`index.html:2489`），然后仍执行 `applyJwStartupAuth(state)`（`index.html:2499`）。
2. `applyJwStartupAuth` 计算 `jwPending` 时，只看 JS 退出意图和 `state.jwLogoutPending`（`index.html:1610`）。`jwLogoutPending(jsIntent, nativePending)` 返回 `!!(jsIntent || nativePending)`（`index.html:1443`）。它不检查 `persistenceUnconfirmed`，也不检查两个原生字段是否都存在且为布尔值。
3. `jwPending` 为 false，且 `state.jwSessionReady` 或 `state.jwLocal` 为真时，会隐藏登录区、显示教务结果并渲染当前页（`index.html:1622-1625`）。
4. `bootApp` 随后在 `!jwPending && (state.jwSessionReady || state.jwLocal) && settings.autoRefresh` 时调用 `refreshJw(true)`（`index.html:2505`）。
5. `refreshJw` 只在入口检查 `jwCanRefresh(jwRefreshBlocked)`（`index.html:2011-2012`）。`jwRefreshBlocked` 启动时只根据 JS 退出意图初始化（`index.html:1567-1568`）。没有 JS 意图时，它为 false。

因此存在这个组合：

| 状态 | 现有代码可能做的事 |
| --- | --- |
| `getState` 成功，但 `persistenceUnconfirmed` 缺失 | r4 分类为 UNKNOWN，保持 `jwLoginHold` |
| 没有 JS 退出意图，且 `state.jwLogoutPending` 不是 true | `jwPending` 为 false |
| `jwSessionReady` 或 `jwLocal` 为 true | `applyJwStartupAuth` 可能展示已有教务结果；`bootApp` 可能调用 `refreshJw(true)` |

登录被阻止时，UNKNOWN 状态下仍可能继续使用旧会话。

启动 `getState` 失败时，默认 `state` 不含 `jwSessionReady` 和 `jwLocal`，所以上面第 3、4 步不一定展示结果页或启动自动刷新。但这不能当成已经阻止旧数据。`jwOwner` 启动时从 `store.get('jw_owner', '')` 读出（`index.html:1566`）。`jwPending` 为 false 时，`applyJwStartupAuth` 不会清掉这个归属。`bootApp` 之后调用 `renderHome()`（`index.html:2503`），首页用 `jwCache('kb')` 显示教务课表（`index.html:1167`）。`jwCache` 按 `jwOwner` 判断缓存是否可见（`index.html:1589-1591`）。所以读取失败时，首页仍可能显示旧教务缓存。

还有几条启动之后的教务刷新或展示路径，同样只看现有 `jwPending` 或 `jwRefreshBlocked`，不看两个原生字段是否完整：

- 回到前台时，课表缓存超过 30 分钟会调用 `refreshJw(true, ['kb'])`（`index.html:1102-1105`）。
- 网络恢复时，若有课表缓存或 `status_jw`，会调用 `refreshJw(true)`（`index.html:1108-1111`）。
- 用户点击刷新会调用 `refreshJw(false)`（`index.html:2189`），分区刷新按钮也会调用 `refreshJw`（`index.html:1670`）。
- 进入首页、课表等主页面时会调用 `syncLoginStates()`（`index.html:600-609`）。它再次用 JS 意图和 `st.jwLogoutPending` 计算 `jwPending`，并据此切换教务登录区和结果区（`index.html:586-590`）。

UNKNOWN 的数据门控必须覆盖这些路径，不能只挡住 `bootApp` 里的那一次 `refreshJw(true)`。

### 相邻路径：有效的 `persistenceUnconfirmed === true`

`persistenceUnconfirmed === true` 且 `jwLogoutPending === false`、两个字段都是布尔值时，r4 允许自动恢复，这不是 UNKNOWN。但现有 `jwPending` 不看 `persistenceUnconfirmed`。若没有 JS 意图，启动仍可能展示旧教务数据并自动刷新，而自动清理尚未确认完成。

本轮把数据门控写成：在恢复确认成功之前，凡是保持 `jwLoginHold` 的启动状态，都不恢复旧教务会话，也不刷新教务数据。这包括 UNKNOWN，也包括两个字段有效、且至少一个为 true、因而将自动恢复的状态。不改变自动恢复的授权条件。

## A. UNKNOWN 与恢复完成前的教务数据门控

启动分类完成前，以及分类结果仍要求保持 `jwLoginHold` 时，同时做到：

1. 保持 `jwLoginHold`，两个登录入口不调用原生登录。
2. 需要显示恢复入口的状态，显式显示恢复入口。
3. 不恢复、不展示教务旧会话数据。包括教务结果区，以及首页等处按 `jwOwner` 显示的教务缓存。
4. 不启动教务刷新。包括启动自动刷新、回到前台的静默同步、网络恢复同步、用户点击刷新和分区刷新。

UNKNOWN 指：本次启动 `getState` 失败，或 `jwLogoutPending` / `persistenceUnconfirmed` 任一缺失或不是布尔值。UNKNOWN 不自动清理。

这条数据门控不删除缓存，也不改 pending key。它只阻止展示和刷新。删除仍只发生在现有退出或恢复清理路径里。

`jwRefreshBlocked` 继续保留现有退出门控语义。本设计不把它改成 UNKNOWN 的唯一依据，因为启动时它只根据 JS 退出意图初始化，而且 `syncLoginStates`、前台恢复和网络恢复都不会按两个原生字段是否完整来设置它。实施时，上述教务展示和刷新入口必须另外服从这条数据门控。

| 启动分类完成后的状态 | 自动清理 | 登录 | 教务旧数据展示和刷新 | 手动恢复入口 |
| --- | --- | --- | --- | --- |
| 启动分类尚未完成 | 尚未决定 | 保持 `jwLoginHold` | 阻止 | 不因尚未分类而宣称已清理 |
| 两个字段都是布尔值，且至少一个为 `true` | 可以自动尝试一次 | 保持 `jwLoginHold`，直到自动恢复后的确认通过 | 阻止，直到同一次恢复确认通过 | 显示 |
| 两个字段都是布尔值且都是 `false`，只有 JS 退出意图 | 不自动清理 | 保持 `jwLoginHold`，等待用户手动恢复 | 阻止，直到手动恢复确认通过 | 显示 |
| 启动 `getState` 失败，或两个字段中任一缺失或不是布尔值 | 不自动清理 | 保持 `jwLoginHold` | 阻止 | 显式显示 |
| 两个字段都是布尔值且都是 `false`，且没有 JS 退出意图 | 不清理 | 解除 `jwLoginHold`，允许登录 | 允许按现有启动逻辑恢复 | 隐藏 |

「只有 JS 退出意图」时，现有 `jwPending` 已经为 true，启动会关闭刷新并隐藏结果区。本轮不改变这一现有行为，只要求数据门控在恢复确认通过前继续有效，避免之后的 `syncLoginStates` 或刷新路径重新展示、重新刷新。

## B. 何时才允许教务数据恢复

只有下面两种情况之一成立，才允许相应的教务旧会话展示或刷新：

1. 启动分类已经完成，并且结果是：两个原生字段都存在、都是布尔值、都为 false，且没有 JS 退出意图。此时可以解除 `jwLoginHold`，并允许按现有启动逻辑恢复教务数据。
2. 自动恢复或手动恢复结束后，重新读取原生状态，并满足 r3 的确认条件：本次 `jwLogout` 没有失败；重新 `getState` 成功；`jwLogoutPending` 和 `persistenceUnconfirmed` 都存在、都是布尔值、都为 false。

恢复确认通过后，解除的是「因 UNKNOWN 或未完成清理而加上的数据门控」。解除不等于登录成功，也不清除 JS 退出意图。现有刷新门控若仍因退出意图保持关闭，不因这次确认被改写成登录成功。新登录成功后的刷新，仍走现有登录成功路径。

清理失败、重新读取失败、字段缺失或类型异常、或任一原生字段仍为 true：继续保持 `jwLoginHold`，继续阻止教务旧数据展示和刷新，并显式保留恢复入口。

不能因为 `jwLocal === true`、`jwSessionReady === true`、或 `jwPending` 为 false，就在 UNKNOWN 下恢复旧数据。`jwLocal === false` 也不能单独作为允许恢复的依据。

## C. 实施验收补充

本轮不写测试、不改测试。若以后实施，在 r4 已列验收之外补充：

1. 启动 `getState` 成功，`persistenceUnconfirmed` 缺失，没有 JS 退出意图，且 `jwSessionReady` 或 `jwLocal` 为 true：不自动清理，保持登录阻止，显式显示恢复入口，不展示教务旧结果，不调用启动自动刷新。
2. 启动 `getState` 失败：不展示首页或其他位置的旧教务缓存，不刷新教务数据。
3. UNKNOWN 期间，回到前台、网络恢复、点击刷新、分区刷新，以及进入主页面触发的 `syncLoginStates`，都不得展示或刷新教务旧数据。
4. 两个字段有效，且 `persistenceUnconfirmed === true`、`jwLogoutPending === false`、没有 JS 退出意图：自动恢复确认通过前，不展示、不刷新教务旧数据。
5. 恢复确认通过后，才允许解除这条数据门控。确认失败则继续阻止。

## D. 保持不变

- 自动恢复仍须先确认 `getState` 成功，且两个原生字段都存在并为布尔值，然后才按 OR 条件授权。任一字段无效都是 UNKNOWN，不自动清理。
- JS 退出意图不授权自动清理。
- `jwLoginHold` 仍在注册登录监听和启动 `getState` 之前同步初始化为 `true`。
- 手动恢复和自动恢复仍共用 r3 的解除条件，不要求 JS 意图消失，也不看 `jwLocal`。
- CookieManager 仍为 best-effort。
- 本期自动恢复仍只覆盖原生退出事务已经留下可靠 pending 的场景。
- 若以后获批实施，仍只计划改 `app/src/main/assets/index.html` 和 `tests/jw-login-recover-ui.js`。不改 Kotlin、A5 冻结文件、pending key，不处理 B1，不扩展其他业务。

## E. 是否建议实施

本轮只修订设计，不实施。

请 GPT 核对这一处数据边界。在得到明确实施授权之前，不改生产代码，不动 `3890022`，不推 `main`，不合并，不创建 PR。

本轮停止，等待 GPT 核对。
