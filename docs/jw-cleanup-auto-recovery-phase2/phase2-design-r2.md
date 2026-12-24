# 湘邮助手「旧凭证清理自动恢复」第二期 — 设计修订 r2（只读）

- 代码基线：`38900226e07d074f026e14fe130e45a31c162b2c`
- 上一版设计：`review/jw-cleanup-auto-recovery-design-3890022` 的 `2a4e64fa33d6f6c74efda6b82611f7be7068d0a3`
- 本轮性质：只修订方案。未修改生产代码，未改动 `3890022`，未提交、未推送。
- 修订原因：GPT 独立审查结论为「B2 暂不批准实施」。

## 0. 对审查意见的代码核对

以下均在 `3890022` 工作树核对。

### P0 成立：JS 退出意图的删除不是同步落盘

- 新登录成功后，原生登录和网页登录都会执行 `store.del('jw_logout_pending')`（`app/src/main/assets/index.html:2111`、`2157`）。
- `store.del` 先删内存 `mem[k]`，再调用 `native.secureDel(k)`（`index.html:404-409`）。
- `secureDel` 调用 `store.clear("biz_$key")`（`Bridge.kt:294`）。
- `clear` 就是 `put(name, null)`（`CryptoStore.kt:267`）。
- `put(name, null)` 使用 `prefs.edit().remove(name).apply()`（`CryptoStore.kt:71-74`）。
- 同一文件注释写明：`apply()` 只保证内存更新、磁盘异步，进程被杀可能丢失删除（`CryptoStore.kt:81-82`）。

因此存在这个时序：旧的 `biz_jw_logout_pending` 仍在磁盘上；新账号登录成功，原生用 `commit()` 写入新凭证；JS 删除退出意图，但 `apply()` 尚未落盘；进程被强停；重启后磁盘上仍有 JS 退出意图，且 `jwLocal === true`。

`jwRecoverLogoutNeeded` 在原生 pending 和 `persistenceUnconfirmed` 都不是 true 时，若 `jsIntent && nativeState.jwLocal === true` 则返回 true（`index.html:1453-1457`）。上一版 B2 会据此自动调用 `recoverJwLogout()`，从而可能清掉刚登录成功的新账号凭证。

结论：JS 退出意图不能单独作为自动清理的授权。显示恢复入口和允许自动清理必须分开判断。

补充：`store.set('jw_logout_pending', ...)` 经 `secureSet` 走到 `put`，同样是 `apply()`（`Bridge.kt:291`，`CryptoStore.kt:76`）。意图的写入也可能在强停后丢失。丢失意图不会让自动清理误删，但会使「仅有 JS 意图」这一信号不可靠。

### P1 成立：自动恢复开始前，登录处理函数不检查恢复状态

- `jwRecoverCleaning` 只在 `recoverJwLogout` 内用于防止重复恢复（`index.html:1570`、`2222-2223`、`2275`）。
- 原生登录处理函数从 `index.html:2102` 开始，网页登录处理函数从 `index.html:2145` 开始。两处都没有检查 `jwRecoverCleaning`。
- 原生登录门控是 `CryptoStore.persistenceUnconfirmed || store.hasPending()`（`Bridge.kt:178`），网页登录同样（`JwWebLogin.kt:38`）。两者随后用 `tryBeginJwAuth()` 互斥（`Bridge.kt:182`，`JwWebLogin.kt:44`，`CryptoStore.kt:38`）。

`tryBeginJwAuth` 只能挡住已经进入原生的登录或退出，挡不住「JS 已决定自动恢复、但 `jwLogout` 尚未写入 pending」这段窗口。若此时登录先进入原生，且当时没有 pending、也没有 `persistenceUnconfirmed`，登录事务可以被接受。

### P1 成立：CookieManager 清理不等待、不读回

- `commitClear` 成功后，`chaoxing.restore(null, null)` 同步执行，`clearJwCookies()` 通过 `activity.runOnUiThread` 投递（`Bridge.kt:378-381`）。
- `clearJwCookies` 对已有 cookie 名设置 `Max-Age=0`，然后 `flush()`，之后不再 `getCookie` 读回（`Bridge.kt:26-36`）。
- 因此 `jwLogout` 返回成功，只说明磁盘事务已 `COMMITTED`，不说明 CookieManager 已经清完。

上一版 T7 允许 `jwLocal === false` 时不再自动清理。若进程在磁盘已清、CookieManager 尚未清时退出，下次启动不会补清 CookieManager。

### P2 成立：`jwLocal === false` 不能单独证明键不存在

- `jwLocal` 为 `store.get("jiaowu_user") != null`（`Bridge.kt:55`）。
- `get()` 在键不存在时返回 null；解密或其他异常时也返回 null（`CryptoStore.kt:252-264`）。
- `getResult()` 区分 `FOUND`、`NOT_FOUND`、`ERROR`（`CryptoStore.kt:244-249`）。`getState` 没有把这个三态暴露给 JS。

所以 `jwLocal === false` 可能是键不存在，也可能是读取或解密失败。它可以辅助显示，不能作为「凭证已不存在」的证明。

`jwLogout` 返回 `ok: true` 对应终态 `success`（`Bridge.kt:358-359`）。清理回调返回的是 `clearJwCredentials` 的提交结果（`Bridge.kt:377-385`）。成功返回表示这次磁盘清理提交成功，不应再用有歧义的 `jwLocal` 去充当更强的证据。

## A. 修订后的判断：显示与自动清理分开

保留现有 `jwRecoverLogoutNeeded` 作为「是否显示手动恢复入口」的规则，不把它改成自动清理授权。`3890022` 的手动入口行为保持不变。

新增一个只用于自动清理的判断。它只在启动时、并且本次 `getState` 成功且关键字段类型正确时使用。

| 启动时读到的状态 | 自动清理 | 登录 | 手动恢复入口 |
| --- | --- | --- | --- |
| `jwLogoutPending === true` | 可以自动尝试一次现有 `recoverJwLogout` | JS 先阻止，原生门控也拒绝 | 显示 |
| `persistenceUnconfirmed === true` | 可以自动尝试一次 | JS 先阻止，原生门控也拒绝 | 显示 |
| 只有 JS 退出意图，且 `jwLocal === true`，原生 pending 与 unconfirmed 都是 false | 不自动清理 | JS 阻止，并显示恢复入口 | 显示，由用户决定 |
| 只有 JS 退出意图，且 `jwLocal === false`，原生两项都是 false | 不自动清理 | 不因这条意图阻止登录 | 按现有规则隐藏 |
| 本次启动 `getState` 失败，或 `jwLogoutPending` / `persistenceUnconfirmed` 缺失或不是布尔值 | 不自动清理 | JS 暂停两个登录入口，保留恢复入口 | 显示 |
| 原生两项都是 false，且没有需要恢复的 JS 意图 | 不清理 | 允许 | 隐藏 |

说明：

- 自动清理只授权给原生已经明确处于未完成清理的状态：`jwLogoutPending === true` 或 `persistenceUnconfirmed === true`。这两种状态下，新登录本来就会被原生门控拒绝，因此不会把「刚登录成功的新账号」当成待清理对象。
- 「只有 JS 意图且 `jwLocal === true`」保持手动。用户点击后仍走现有 `recoverJwLogout`。这样即使 JS 意图是删除未落盘后的残留，也不会由应用自动删除当前凭证。
- `jwLocal` 在这里只用于决定是否把歧义状态交给用户，不用于证明凭证已经清除。
- 状态未知时不自动清理，也不把未知当成无需恢复。

## B. 自动恢复与登录的 JS 互斥

仅靠原生 pending 不够，因为 pending 是在 `jwLogout` 进入原生之后才写入的。

设计要求，全部在 `index.html`，不改冻结文件：

1. 启动读取状态后，如果将要自动恢复，或状态未知，或处于「仅 JS 意图且 `jwLocal === true`」，在任何 `await` 之前同步设置一个 JS 标志，例如 `jwLoginHold`，并禁用 `#jw-login-btn` 和 `#jw-web-login-btn`。
2. 两个登录处理函数在调用原生之前先检查该标志。标志为真时直接返回，不调用 `jwLogin` 或 `jwWebLogin`。
3. 自动恢复只调用一次现有 `recoverJwLogout`。结束後重新 `getState`。
4. 只有重新读到的 `jwLogoutPending` 和 `persistenceUnconfirmed` 都存在、都是布尔值、都为 false，并且本次 `jwLogout` 没有失败时，才解除 `jwLoginHold`。否则保持阻止登录，并保留手动恢复入口。
5. 原生 fail-closed 门控保持不变。JS 阻止是额外的一层，不能替代原生门控，也不能在原生仍拒绝时放行。

「仅 JS 意图且 `jwLocal === true`」时阻止登录，是为了不让新账号在这个歧义状态下登录成功，然后再碰上意图删除未落盘。这会让用户必须先手动清理或确认。这是有意收紧，不是取消 fail-closed。

## C. CookieManager 边界

本期若实施，成功保证只覆盖原生持久化的教务凭证：`jiaowu_user`、`jiaowu_pass`、`jiaowu_cookies`，以及与它们同一次 `commitClear` 删除的 `jw_remember`。

CookieManager 中教务域 Cookie 标为 best-effort：

- 不把 CookieManager 已清空作为自动恢复成功条件。
- 不把 CookieManager 残留单独当作放行或拒绝登录的依据。登录门控仍只看现有原生 pending 与 `persistenceUnconfirmed`。
- 不通过扩大「JS 意图触发自动清理」来补清 Cookie。那会重新引入 P0。

如果以后要求完整保证 CookieManager 清理完成并可在中断后恢复，需要另开范围，评估非 A5 冻结文件中的 Kotlin，例如 `Bridge.clearJwCookies` 的完成通知或读回。本修订不把这项纳入本期，也不改 `CryptoStore.kt`。

内存会话 `ChaoxingClient` 在 `COMMITTED` 后由 `chaoxing.restore(null, null)` 清除（`Bridge.kt:378-380`）。进程退出后内存会话不保留。它不是跨重启残留的磁盘凭证。

## D. 修改文件清单（若以后获批实施；本轮不改）

| 文件 | 变更 |
| --- | --- |
| `app/src/main/assets/index.html` | 启动时区分「显示恢复入口」和「允许自动清理」；仅在原生 pending 或 `persistenceUnconfirmed` 为 true 时自动调用现有 `recoverJwLogout`；增加 JS 登录阻止标志；两个登录处理函数检查该标志；状态未知时不自动清理并暂停登录 |
| `tests/jw-login-recover-ui.js` | 增加下面四项及原有恢复入口回归 |

不改：`CryptoStore.kt`、`AuthSession`、`PrefsTxPersistence`、pending key、事务队列、`A5SessionGuardTest.kt`、`tests/a5-race-test.js`、`tests/run-tests.js`。不改 `3890022` 已通过的手动恢复语义。不扩展水电、乐校通、一网通办。不处理 B1 回调丢失。

本期不需要为了自动恢复去改 Kotlin。CookieManager 的完成确认若被要求，才另议 Kotlin，且不在本期默认范围。

## E. 下一轮测试

1. 新账号凭证保护：新账号登录成功后，模拟 `biz_jw_logout_pending` 的删除尚未落盘就强停；重启后 JS 意图仍在且 `jwLocal === true`，原生 pending 为 false。期望：不自动调用清理，新账号凭证仍在，显示手动恢复入口，JS 阻止登录。
2. 自动恢复与登录并发：原生 `jwLogoutPending === true`，自动恢复刚开始、原生 pending 写入前，分别触发原生登录和网页登录。期望：两个登录处理函数因 JS 标志返回，不发起会成功的登录，也不写入新凭证。
3. Cookie 清理中断：`commitClear` 完成后、CookieManager 清理执行前强停。期望：下次启动不因 CookieManager 去扩大自动清理条件；原生磁盘凭证已不在时，不把 Cookie 残留当成必须自动 `jwLogout` 的理由。记录 CookieManager 为 best-effort。
4. 状态读取异常：没有 JS 意图时，启动 `getState` 失败，或缺少 `jwLogoutPending` / `persistenceUnconfirmed`，或字段不是布尔值。期望：不自动清理，不认为无需恢复，JS 暂停登录，显示恢复入口。

回归仍包括 `3890022` 的手动恢复入口和文案，不重做 B1、A5、B5 全量审查。

## F. 是否建议实施

修订后的方向可以继续审查，但本轮不实施。

建议 GPT 审查的收缩点是：自动清理只在原生明确未完成时执行；JS 退出意图只影响手动入口和登录阻止，不授权自动删除。这样避免应用在用户不知情时删掉可能属于新账号的凭证。

在 GPT 再次独立审查并得到明确实施授权之前，不改生产代码，不动 `3890022`。

## 能力分层

现有代码已具备：

- 教务磁盘凭证与 pending 的同一次 `commitClear`
- 登录 fail-closed 门控
- 手动 `recoverJwLogout` 和 `jwRecoverLogoutNeeded`
- `jwAuthBusy` 互斥

本修订新增、尚未实施：

- 自动清理授权与恢复入口显示分离
- 仅 JS 意图加 `jwLocal === true` 时不自动清理
- 启动状态未知时不自动清理，并由 JS 暂停登录
- 自动恢复前同步阻止两个登录入口

尚缺证据：

- `apply()` 删除在真机强停后实际残留的频率。代码只能证明删除不是同步 `commit()`，不能给出频率。
- CookieManager 在 `flush` 之后、以及清理被中断之后的真机残留。
- `getState` 没有暴露 `getResult` 的三态，因此 JS 无法区分 `jiaowu_user` 不存在和解密失败。

本轮停止，等待 GPT 独立审查。不实施。
