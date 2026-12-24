# 交付时补充核对（对照 3890022）

`phase2-design.md` 是第二期只读设计原文。下面四点是交付时对照 `38900226e07d074f026e14fe130e45a31c162b2c` 代码后补充的核对结果，供 GPT 独立审查一并阅读。本分支只新增文档，不改代码。

1. 现有 `recoverJwLogout` 在 `jwLogout` 未抛错后，用 `jwNativeCleanupConfirmed(st)` 判断成功（`app/src/main/assets/index.html:2260`）。`jwNativeCleanupConfirmed` 只要求 `jwLogoutPending` 和 `persistenceUnconfirmed` 都存在、都是布尔值且都为 false（`index.html:1446-1449`），不检查 `jwLocal`。若自动恢复原样复用 `recoverJwLogout`，设计中「成功确认显式要求 `jwLocal === false`」不会自动生效，需要另外加上。

2. `getState` 的 `jwLocal` 是 `store.get("jiaowu_user") != null`（`app/src/main/java/com/ning/xiangyou/Bridge.kt:55`）。它不单独读取 `jiaowu_pass` 或 `jiaowu_cookies`。`jwLocal === false` 能代表这三项磁盘凭证都已清除，依据是 `persistJwLogin` 始终写入 `jiaowu_user`（`CryptoStore.kt:187-199`），且 `clearJwCredentials` 在同一次 commit 中删除 `jiaowu_user`、`jiaowu_pass`、`jiaowu_cookies`、`jw_remember`（`CryptoStore.kt:224-228`）。这是间接依据，不是逐键读回。

3. `Bridge.jwLogout` 在 `COMMITTED` 后通过 `activity.runOnUiThread { clearJwCookies() }` 清理教务域 CookieManager（`Bridge.kt:378-381`）。`clearJwCookies` 按现有 cookie 名设置 `Max-Age=0` 后 `flush()`，清理后没有再 `getCookie` 读回（`Bridge.kt:26-36`）。因此 `jwLogout` 返回成功，不能证明 WebView Cookie 已经清除。

4. 启动 `getState` 失败时，`bootApp` 不会写入 `jwLastNativeState`（`index.html:2491-2492`）。`jwRecoverLogoutNeeded` 在原生状态缺失或没有 `jwLogoutPending` 字段时返回 `!!jsIntent`（`index.html:1454`）。因此启动读取失败且没有 JS 退出意图时，手动恢复按钮不显示，按同一判断触发的自动恢复也不会执行。这是现有缺口。

实施范围补充：若以后实施，新增用例放在独立测试文件 `tests/jw-login-recover-ui.js`。不要改现有测试入口 `tests/run-tests.js`。

本轮不实施。等待 GPT 独立审查。
