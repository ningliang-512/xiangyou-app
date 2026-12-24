# 60c5064 真机失败的只读定位

只读定位，没有改代码、测试或提交。代码行号按实施提交 `60c5064f4bbd657d37753dcbdedc789fcf6ae8ca`。r5 指 `36aa2e542b9c7436cbf5d2e750dcfa41eeeaa64f` 的 `docs/jw-cleanup-auto-recovery-phase2/phase2-design-r5.md`。

真机依据是 Muse 的报告。报告记录的是页面 dump，没有记录 `jwLogoutPending`、`persistenceUnconfirmed` 或 JS 退出意图的实际值。凡是依赖这些值的判断，下文标为未知或代码推断。

## 1. 正常退出后，重启为什么显示恢复入口

正常退出成功后，按代码推断，原生状态应为 `jwLogoutPending=false`、`persistenceUnconfirmed=false`。

- 退出点击在 `app/src/main/assets/index.html:2257` 写入 JS 意图 `store.set('jw_logout_pending', ...)`，随后在 `index.html:2261` 调用原生 `jwLogout`。
- `Bridge.jwLogout` 在 `Bridge.kt:346-389` 执行退出事务。成功时 `commitClear` 删除凭证和原生 pending（`CryptoStore.kt:137-145`），并把 `persistenceUnconfirmed` 置为 false（`CryptoStore.kt:475-477`）。
- `getState` 的 `jwLogoutPending` 来自 `store.hasPending()`（`Bridge.kt:60`）。`persistenceUnconfirmed` 是进程内标志，默认 false（`CryptoStore.kt:384`，`Bridge.kt:64`）。

JS 意图在正常退出成功后不会删除。

- `index.html:2264` 的注释写明“JS 意图保留到新登录成功才清除”，`finally` 没有删除它。
- 删除 `jw_logout_pending` 的位置只有 `index.html:2171` 和 `index.html:2221`，都是新登录成功。

重启后的启动分类：

- `index.html:2583` 读取 JS 意图。
- `index.html:2585` 的 `autoCleanup` 要求两个原生字段有效，且至少一个为 true。
- `index.html:2586-2587` 的 `allowLogin` 要求两个字段都是 false，并且没有 JS 意图。
- 两个字段都是 false、但 JS 意图还在时，两个条件都不成立，进入 `index.html:2598` 的 `keepJwHoldAndBlockOldSession()`。该函数禁用登录按钮并显示恢复入口（`index.html:1629-1634`）。
- `index.html:2599` 只有 `autoCleanup` 为 true 才调用 `recoverJwLogout()`，所以这条路径不会自动清理。

这与 r5 第 69 行一致：两个字段都是布尔值且都是 false，只有 JS 退出意图时，不自动清理，保持登录阻止，等待用户手动恢复，并显示恢复入口。`tests/jw-login-recover-ui.js:279-288` 也断言了这一行为。

因此，B 项是实现按 r5 执行的结果，不是实现偏离 r5。冲突在于 r5 把正常退出完成后留下的 JS 意图，和中断退出留下的 JS 意图，放在了同一行。

Muse 看到的是恢复按钮显示、登录不可用。这与上述分支一致，但页面本身不能证明当时两个原生字段的值。

## 2. 中断退出后，启动分类是否识别出 persistenceUnconfirmed=true

`persistenceUnconfirmed` 不落盘。强停后的新进程从 false 开始，只有新进程里的写入或清理失败才会把它设为 true。重启后能留下来的原生证据只有磁盘上的 pending。

中断退出在代码里有三种落点：

1. JS 意图已写入（`index.html:2257`），原生 pending 尚未写入（`CryptoStore.kt:451`）。没有原生 pending，只剩 JS 意图。
2. 原生 pending 已写入，`commitClear` 尚未完成。磁盘上留有 pending。
3. 原生清理已经完成。pending 已清除，JS 意图仍在，和正常退出相同。

情况 2 会使 `jwLogoutPending=true`，启动分类会把它当作至少一个原生字段为 true。情况 1 和情况 3 是两个原生字段都为 false，只剩 JS 意图。

C 项实际落在哪一种：未知。报告没有记录原生字段，也没有记录强停时退出进行到哪一步。

## 3. 自动恢复是否启动

- 若原生 pending 仍在，`autoCleanup` 为 true，`index.html:2599-2601` 会调用 `recoverJwLogout()`（`index.html:2284`），再调用原生 `jwLogout`。
- 若只剩 JS 意图，`autoCleanup` 为 false。r5 规定 JS 退出意图不授权自动清理，自动恢复不会启动。

C 项中自动恢复是否启动：未知。

## 4. 如果自动恢复启动了，可能停在哪一步

若已启动，下面几条失败路径都会保持门控，并且都会在 `#jw-error` 写入文案：

- 原生清理失败：`index.html:2305-2314`
- 重新读取状态失败：`index.html:2318-2324`
- 重新读到的字段不是两个 false：`index.html:2327-2337`

Muse 在 C 项记录的是页面无错误文案。这偏向于自动恢复没有启动，也就是只剩 JS 意图。这只是间接证据，不能证明原生 pending 的值。原生清理、状态复读和启动时序在真机上的实际表现：未知。

## 5. 登录按钮禁用时为什么没有说明

- `applyJwLoginHoldButtons()`（`index.html:1594-1603`）在保持阻止时只设置 `disabled = true`，不写文字。
- `keepJwHoldAndBlockOldSession()`（`index.html:1629-1635`）只显示恢复按钮，不写 `#jw-error`。
- 登录点击在 `index.html:2162` 遇到 `jwLoginHold` 直接返回。按钮已禁用，点击也不会触发。
- 已有说明文案只在原生拒绝登录之后写入（`index.html:2182-2201`）。按钮禁用时走不到这一步。

## 两个失败场景是否同一原因

如果 C 项强停时原生 pending 已经清除，或尚未写入，那么 B 和 C 重启后都是两个原生字段为 false、只剩 JS 意图，进入同一个分支（`index.html:2586-2598`）。这种情况下两者是同一个原因。

如果 C 项强停时原生 pending 仍在，按代码自动恢复应当启动。那样 C 是另一类问题，需要应用内部状态才能定位。

现有证据更符合第一种：C 没有失败文案，B 和 C 的界面相同。这不能证明 C 当时原生 pending 的值。

## 结论

- 正常退出后出现恢复入口：可以由代码确定。正常退出成功后 JS 意图保留到下次登录成功。重启时，启动分类仅凭这个意图保持阻止并显示恢复入口，且不自动清理。这与 r5 第 69 行一致。
- 中断退出后自动恢复没有接管：原生字段没有记录，不能确定。只剩 JS 意图时，与正常退出同因，自动恢复不启动。原生 pending 仍在时，自动恢复应当启动，实际是否启动未知。
- 禁用登录按钮没有说明：禁用路径不写提示，已有说明只在登录被原生拒绝后出现。

若要让正常退出后的重启直接允许登录，需要改变 r5 对“只有 JS 退出意图”这一行的处理。这是设计决定。本轮没有改任何代码。
