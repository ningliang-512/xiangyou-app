# B1（审计 I-02）：教务网页登录后旧账号数据残留

- 基线：`0df536d`（`review/sd-concurrency-20261224`，尚未合入 `main`）
- 修复提交：`6b53e81b7794b935ae6be9198a3965078b1c6a44`，只改 `index.html`，新增 `tests/b1-jw-web-login.js`
- 状态：实施者自测。独立复审、真机验证均未做。未推送，未合并。

## 根因

网页登录无法核验身份，owner 固定写 `web-unverified`。`setJwOwner` 只在字符串变化时清理，所以连续两次网页登录（或旧缓存没有 owner）不会清理，也不会让在途请求失效。

## 时序

| 时刻 | 事件 | 旧账号数据 |
|---|---|---|
| T0 | A 的缓存在盘上，可能有 A 的请求在途 | 存在 |
| T1 | 调用 `jwWebLogin`；失败则到此为止 | 失败时原样保留 |
| T2 | 成功回调，同步执行：序号与代次递增，删缓存和状态，清小组件 | 已删 |
| T3 | 同一同步段内设 owner、重绘当前分页和首页 | DOM 已清 |
| T4 | `refreshJw` 拉新账号数据；失败或空数据时没有旧缓存可回退 | 无 |
| T5 | A 的迟到响应到达，序号或代次不匹配，丢弃 | 不回写 |

T2 到 T3 之间没有 `await`，新账号数据不可能插在清理之前。

## 结果

- `logs/red-0df536d.txt`：新测试在未修复代码上失败；`logs/green.txt`：修复后全部通过。
- `logs/mutations.txt`：逐项去掉清理调用、重绘、请求失效、小组件清空，或把清理提前到登录结果之前，测试都失败。复跑：`python3 docs/b1-jw-web-login/mutate.py`。
- 冻结的 B5 探针（`f28b458`）regression 模式：P4-b、P4-d 由失败变通过；P3-a、P3-b 仍失败（不在本批），总退出码仍为 1。
- `tests/run-tests.js` 614 通过；`tests/a5-race-test.js` 通过。`CryptoStore.kt`、`JwWebLogin.kt`、`a5-race-test.js` blob 与 `d91a409` 一致。

## 边界与遗留

1. **正常界面下的触发路径未证实。** 登录成功后表单是隐藏的，测试靠“启动 getState 失败”让表单带着 A 缓存可见；迟到响应用例是直接触发按钮处理函数。
2. 原生已提交网页会话、JS 回调丢失（如进程被杀）时，本修复不会执行。下次启动 owner 仍是 `web-unverified`，旧缓存可能继续显示。
3. owner 字符串不变时，旧的 `refreshJw` 循环不会 `break`，可能继续发出后续分区请求；结果按序号丢弃，不写缓存。旧循环结束时可能提前恢复“刷新”按钮状态。
4. 同一账号再次网页登录也会清缓存，需要重新同步。这是“身份未核验”下的取舍。
5. Node 模拟桥测试，不代表真实 WebView、Keystore、小组件行为。未跑 Android 构建和 Kotlin 单测（本批未改 Kotlin）。
6. 未处理 B2、B3、B4、I-10 等其他缺陷。
