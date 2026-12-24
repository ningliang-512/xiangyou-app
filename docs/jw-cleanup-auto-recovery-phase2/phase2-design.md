# 湘邮助手「旧凭证清理自动恢复」第二期 — 只读设计方案

- 仓库工作树：`/workspace/jw-recover-fix/wt`
- 分支：`fix/jw-login-recover-ui-6b53e81`
- 核对提交：`38900226e07d074f026e14fe130e45a31c162b2c`（`git rev-parse HEAD` 一致；工作树干净）
- 远端 `fix/jw-login-recover-ui-6b53e81`：`38900226e07d074f026e14fe130e45a31c162b2c`
- 远端 `main`（只记录、未改动）：`d91a409cc1e4b35e67a76d3c26e8b611eb95dee9`
- 性质：只读方案设计；**未修改任何仓库文件，未 commit / push / merge / 建 PR**
- 核心对象（按 t47u）：**旧账号凭证**（密码、Cookie、Token、会话），不是单纯的退出状态标记或恢复按钮

---

## 旧凭证清单表

说明：

- 原生加密存储统一走 `CryptoStore` → SharedPreferences 名 `secure_store`，值经 Android Keystore AES-256-GCM 加密（`CryptoStore.kt` 类注释与 `put`/`encrypt`）。
- JS `store.set/get/del('k')` 经 `Native.secureSet/Get/Del` 实际落在 **`biz_k`** 键（`Bridge.kt:288-294`），与原生认证键（无 `biz_` 前缀）**不是同一键**。
- 「认证凭证」= 可凭此访问业务系统的秘密；「账号标识」= 学号/手机号等身份；「缓存」= 业务数据投影；「清理标记」= pending / JS 退出意图，**本身不是凭证**。

| 业务 | 凭证类型 | 分类 | 实际存储位置 | 写入位置 | 清理位置 | 清理确认依据 | 残留风险 | 自动恢复方案（本期） |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 教务（超星） | 密码 `jiaowu_pass` | 认证凭证 | 原生 `secure_store` 密文 | `CryptoStore.persistJwLogin` → `commitLogin`（`CryptoStore.kt:190-205`）；remember=false 时写 null 同步清除 | `CryptoStore.clearJwCredentials` → `commitClear` 键列表含 `jiaowu_pass`（`CryptoStore.kt:224-228`）；由 `Bridge.jwLogout` 调用（`Bridge.kt:346-389`） | **不得**仅凭标记。应以 `getState.jwLocal === false`（`jwLocal = store.get("jiaowu_user") != null`，`Bridge.kt:55`）且 `jwLogoutPending === false` 且 `persistenceUnconfirmed === false` 为组合确认；现有 `jwNativeCleanupConfirmed` **只查后两项**（`index.html:1447-1449`），`jwLocal` 由 `jwRecoverLogoutNeeded` 另判 | `put`/`clear` 走 `apply()` 异步（`CryptoStore.kt:71-77`），但退出路径用 `commit()` 原子清除；进程在 `commit` 前被杀则 pending 仍在 → fail-closed。旧请求 `putJwAuth` 在 pending 存在时拒绝（`writeAuthIfNoPending`，`CryptoStore.kt:237-239,62-74` 段） | 启动发现需恢复时复用现有 `recoverJwLogout` → `jwLogout`；确认须同时看 `jwLocal` |
| 教务 | Cookie JSON `jiaowu_cookies` | 认证凭证 | 原生 `secure_store` 密文 | 同上 `persistJwLogin`；刷新路径 `putJwAuth(mapOf("jiaowu_cookies" to …))`（`Bridge.kt:257,267`；`KbSync.kt:131`） | `clearJwCredentials` 键列表含 `jiaowu_cookies` | 同上（磁盘侧随 `jiaowu_user` 一并清除）；内存侧见下行 | 同上；KbSync 写回前二次检查 `hasPending`/`persistenceUnconfirmed`（`KbSync.kt:94,130`） | 同左 |
| 教务 | 内存 Cookie 映射 | 认证凭证 | `ChaoxingClient.cookies`（进程内） | `ChaoxingClient.login` / `restore`（`ChaoxingClient.kt`）；网页登录成功后 `chaoxing.restore`（`JwWebLogin.kt`） | `Bridge.jwLogout` 在 `COMMITTED` 后 `chaoxing.restore(null, null)`（`Bridge.kt:378-381`）；冷启动失败路径 `MainActivity.onCreate` 亦 `restore(null,null)`（`MainActivity.kt:67-78`） | 无独立对外确认 API；`getState.jwSessionReady` 反映内存会话（`Bridge.kt` getState 段注释 A7） | 仅 `COMMITTED` 后才清内存；若 `commitClear` 失败则内存可能仍有旧会话，但 pending 保留禁止新登录 | 随 `jwLogout` 自动清理 |
| 教务 | WebView `CookieManager`（域 `ChaoxingClient.BASE`） | 认证凭证 | 系统 Cookie 存储 | `JwWebLogin` / `RenderFetcher` `setCookie`；原生 HTTP 客户端**不**写 CookieManager（`ChaoxingClient` 自管 map） | `Bridge.clearJwCookies` / `JwWebLogin.clearJwCookies`：按现有 cookie 名设 `Max-Age=0`，`flush()`；**禁止** `removeAllCookies`（`Bridge.kt:26-36`，`JwWebLogin.kt:197+`） | **无读回校验**（代码未在 clear 后再 `getCookie` 断言为空）。标注为 best-effort | 强停可能使 flush 未完成；仅清 `BASE` 域；其它域若曾写入 → **未确认**是否存在（本仓库可见写入点均针对 `ChaoxingClient.BASE`） | 随 `jwLogout` 调用；自动恢复**不**把 CookieManager 单独成功当作磁盘凭证已清 |
| 教务 | 账号 `jiaowu_user` | 账号标识 | 原生 `secure_store` | `persistJwLogin` 始终写入新 user（`CryptoStore.kt:196-199` 注释） | `clearJwCredentials` | `getState.jwLocal` / `jwUser` | 同密码行 | 同左 |
| 教务 | 记住开关 `jw_remember` | 配置（非凭证） | 原生 `secure_store` | `persistJwLogin` | `clearJwCredentials` | 随清理提交 | 低 | 随清理 |
| 教务 | 事务 pending `jw_tx_pending` | **清理标记**（非凭证） | 原生 `secure_store` **明文** txId | `AuthSession.accept` / `logout` → `writePending`（`CryptoStore.kt`） | `commitLogin` / `commitClear` 同 editor `remove(pendingKey)` | `hasPending()` / `getState.jwLogoutPending`（`Bridge.kt:60`：`store.hasPending()`） | 删除标记 ≠ 凭证已清；`commitClear` 把键与 pending **同一 commit**，避免「标记没了凭证还在」窗口（`CryptoStore.kt:49-60` 段注释） | **禁止**单独删 pending；自动恢复必须走 `jwLogoutTx`+`clearJwCredentials` |
| 教务 | 旧版 `jw_logout_pending`（无 biz_） | **清理标记**（legacy） | 原生 `secure_store` | 历史布尔标记 | `PrefsTxPersistence` 的 `legacyKey`，commit 时 `remove`（`CryptoStore.kt:11-20,42-43,55-56`） | `hasPending()` 亦 `contains(KEY_JW_LOGOUT_PENDING)`（`CryptoStore.kt:170-172`） | 未知归属时任何 commit 被拒（fail-closed），退出准入会覆盖 | 随退出事务清理 |
| 教务 | JS 退出意图 `jw_logout_pending` → 实际键 `biz_jw_logout_pending` | **清理标记**（非凭证） | 原生 `biz_*` 加密层 | JS `store.set('jw_logout_pending', {at})`（`index.html:2193,2226`） | **仅新登录成功** `store.del('jw_logout_pending')`（`index.html:2111`）；`recoverJwLogout` **成功也不删**该 JS 键 | **不能**证明原生已清（注释 `index.html:1444-1446`）。按钮显示规则：`jwRecoverLogoutNeeded`（`index.html:1453-1458`） | 仅 JS 意图 + 原生已干净且 `jwLocal=false` 时按钮隐藏，但 JS 键仍在直到新登录 | 自动恢复可保留该键；**不得**把删 JS 键当清理成功 |
| 教务 | JS 归属/缓存 `jw_owner`、`cache_jw_*`、`cache_academic`、`jw_status`、`widget_today` | 缓存 / 标识 | `biz_*`；小组件 `widget_today` 经 `Bridge.setWidgetData` | 各刷新路径；`setJwOwner` | `clearJwSessionData` / 退出与 `recoverJwLogout` 内删除（`index.html:1597-1602,2203-2207,2230-2234`） | 缓存有 owner 门控 `jwCacheVisible`；清缓存 ≠ 清认证凭证 | 在途请求回写：`invalidateJwRequests` 递增序号（`index.html:1648-1650`） | 自动恢复沿用现有 JS 清理；**不得**据此宣称原生凭证已清 |
| 智慧水电 | 密码 `shuidian_pass`、Cookie `shuidian_cookies`、`shuidian_openid` | 认证凭证 | 原生 `secure_store` | `Bridge.shuidianLogin` → `persistSdLogin`（remember 分支，`Bridge.kt:101+`） | `clearSdCredentials`（`CryptoStore.kt:230-234`）via `shuidianLogout`（`Bridge.kt:414+`） | 水电有独立 pending `sd_tx_pending` / `sdPersistenceUnconfirmed`；**不在**教务 `hasPending` 内 | 与教务同事务模型；`put` 异步风险同前，退出走 commit | **本期不扩展**到水电自动恢复（任务边界：当前手动入口是教务「退出并清理旧凭证」） |
| 智慧水电 | 账号 `shuidian_user` | 账号标识 | 原生 | 同上 | `clearSdCredentials` | `getState.sdLocal` 等 | — | 本期不做 |
| 智慧水电 | 内存 openId/cookies | 认证凭证 | `ShuidianClient` | `login`/`restore` | logout `COMMITTED` 后 `shuidian.restore(null,null,null)` | — | — | 本期不做 |
| 乐校通 | Token `lxt_token`、host `lxt_host`、student `lxt_student` | 认证凭证 | 原生 `secure_store`（`put`/`apply`） | `Bridge.lxtLogin`（`Bridge.kt:309-316`） | `Bridge.lxtLogout`：`lextong.logout()` + `store.clear` 三键（`Bridge.kt:325-328`） | `lxtState.loggedIn`（token != null）；**无** pending/fail-closed 事务 | `clear` 用 `apply()`，强停可能残留；**无**与教务门控联动 | **本期不做**；清单记录：与教务隔离模型不同 |
| 乐校通 | 密码 | 认证凭证 | **不落盘**（注释「只存 token，不存密码」，`LextongClient.kt:12`） | 仅登录请求参数 | N/A | N/A | N/A | — |
| 乐校通 | 内存 token/studentId | 认证凭证 | `LextongClient` 字段 | `login`/`restore`；冷启动 `MainActivity.kt:80` | `logout()` 置 null（`LextongClient.kt:232`） | — | — | 本期不做 |
| 一网通办/学工（操行·卫生） | 密码 `ywtb_pass`、refresh `ywtb_refresh`、账号 `ywtb_user` | 认证凭证 / 标识 | 原生 `secure_store`（`put`/`apply`） | `ConductFetcher` remember 时写入（`ConductFetcher.kt:105-108`） | `Bridge.conductLogout`：`clear` 三键（`Bridge.kt:406-410`） | 无事务 pending；`conductLogout` 直接 `reply ok` | `apply()` 强停残留；隐藏 WebView 内曾写 `localStorage.uisAccessToken` 等，取数结束会 `removeItem`（`ConductFetcher.kt:52-53,119`），但 **SSO/学工域 CookieManager 是否全清 → 未确认**（未见对 `xg.eduzhyx.cn` 的对称 clear） | **本期不做** |
| 一网通办 | 隐藏 WebView 内 token | 认证凭证（临时） | WebView localStorage | fetch 脚本 `setItem` | 同文件 `removeItem` | 用完即清（注释） | 异常路径是否总清 → **未确认** | 本期不做 |
| （跨业务） | Keystore 密钥 `xiangyou_store_key` | 密钥材料 | Android Keystore | `CryptoStore.key()` | **退出不删除** Keystore 别名（设计如此：只清业务密文） | N/A | 密钥仍在则新密文可加解密；旧密文删除后不可恢复明文 | 不要求删 Keystore |

**代码中实际存在的业务（以 UI/Bridge 为准，非假设）：** 教务（超星 jw）、智慧水电（shuidian）、乐校通（lxt）、一网通办/学工操行卫生（ywtb/conduct/hygiene）。未见其它独立「登录业务」模块。

---

## A. 当前机制与调用链

### A1. 教务退出与清理（主路径）

```
用户点击「退出登录」(index.html:2190)
  → store.set('jw_logout_pending')          // JS 意图，实为 biz_jw_logout_pending
  → jwGateAfter('logout-start')             // 刷新门控关闭
  → invalidateJwRequests()
  → callNative('jwLogout')
       Bridge.jwLogout (Bridge.kt:346)
         → tryBeginJwAuth()                 // 与登录互斥
         → jwLogoutTx(cleanup, onResult)    // AuthSession.logout
              1) writePending(新 txId) 到 jw_tx_pending（commit）
                 失败 → persistenceUnconfirmed=true，终态 "failed"，不宣称成功
              2) gen++ / owner=null / 通知观察者
              3) FIFO: clearJwCredentials(tx)
                    commitClear: 同一 editor.remove
                      jiaowu_user, jiaowu_pass, jiaowu_cookies, jw_remember,
                      jw_tx_pending, legacy jw_logout_pending
                    成功 COMMITTED → chaoxing.restore(null,null)
                                   → UI 线程 clearJwCookies()
              4) 终态 success | superseded | cleanup_failed | …
         → endJwAuth()
  → JS finally: 清缓存/owner/小组件；门控保持关闭；getState → updateJwRecoverUi
  → JS 意图保留到「新登录成功」才 del
```

手动恢复入口 `recoverJwLogout`（`index.html:2220-2281`）与上类似，但：

- 不受 `jwRefreshBlocked` 阻挡，用 `jwRecoverCleaning` 防重复点击；
- 成功后用 `jwNativeCleanupConfirmed(st)` 判断；失败/未确认则保留按钮与错误文案。

### A2. 登录 fail-closed 门控

- `Bridge.jwLogin` / `JwWebLogin.open`：若 `persistenceUnconfirmed || hasPending()` → 直接拒绝，文案「旧凭证清理未确认，请先退出后重试」（`Bridge.kt:178-180`，`JwWebLogin.kt:38+`）。
- JS 在收到含「旧凭证清理未确认」的错误后 `getState`，按 `jwRecoverLogoutNeeded` 更新恢复入口与文案（`index.html:2119-2141`，3890022 已修）。

### A3. 冷启动

`MainActivity.onCreate`（`MainActivity.kt:44-80`）：

1. 水电：无 sd pending 且未 unconfirmed 才 `shuidian.restore`。
2. 教务：`coldRestoreAllowed(pending, unconfirmed, remember, user, cookies)`（`CryptoStore.kt:364-372`）为真才 `jwInitFromDisk`+`chaoxing.restore`；否则 rollback + 空会话。**注意：冷启动不自动执行清理，只是不恢复会话。**
3. 乐校通：无条件 `lextong.restore(token,host,student)`（无 pending 门控）。
4. 再加载 `index.html` → `bootApp` → `applyJwStartupAuth`：若 JS 意图或原生 pending，关刷新门控、清 JS 缓存；`updateJwRecoverUi` 显示手动按钮。**当前不会自动点清理。**

### A4. 幂等性（教务清理）

| 场景 | 行为 | 是否安全重复 |
| --- | --- | --- |
| 凭证与 pending 皆无，再调 `jwLogout` | 新 pending → `commitClear` 对已不存在的键 `remove` → COMMITTED → 再清内存/Cookie | **是**（空清仍成功） |
| 上次清理中途被杀，`jw_tx_pending` 仍在 | 新退出写入**新** txId 覆盖 pending，再 clear | **是**（现有退出准入语义） |
| legacy 布尔 `jw_logout_pending` | 读作未知归属 `""`，退出准入覆盖后清理移除 | **是** |
| 与登录并发 | 登录见 pending 直接拒绝；`jwAuthBusy` 互斥 | 门控保持 fail-closed |
| CookieManager 重复 clear | 无 cookie 则 `getCookie` null 直接 return | **是**（best-effort） |

### A5. 现有已具备 vs 本问题缺口

**已具备：**

- 原子磁盘清理（凭证键 + pending 同 commit）
- fail-closed 登录门控
- 手动 `recoverJwLogout` + UI
- 冷启动不恢复未确认会话
- 写回侧 pending 门控（`putJwAuth` / KbSync）
- JS 缓存与在途请求失效

**缺口（第二期目标）：**

- 启动时**不会**自动再次执行清理；用户必须手动点「退出并清理旧凭证」
- `jwNativeCleanupConfirmed` **不**包含 `jwLocal === false`（依赖 `commitClear` 原子性；自动恢复设计应显式加上，避免误判）
- CookieManager 无读回确认

---

## B. 自动恢复方案及状态机

### B1. 目标与边界

- **只解决**：教务旧凭证清理未完成时，启动后自动重试清理；失败则保留现有手动入口。
- **不取消** fail-closed；**不改** A5 冻结机制（`CryptoStore.kt` / AuthSession / PrefsTxPersistence / pending key / 事务队列 / SessionGuard 测试）。
- **不处理** B1 网页登录回调丢失；**不扩展**水电/乐校通/一网通办自动恢复（清单已记录差异）。

### B2. 推荐方案：JS 启动自动调用现有 `recoverJwLogout`（优先，默认不改 Kotlin）

**发现（启动）：** `bootApp` → `getState` → `applyJwStartupAuth` 之后：

```
need = jwRecoverLogoutNeeded(store.get('jw_logout_pending'), jwLastNativeState)
// 与手动按钮同一谓词（index.html:1453-1458），避免两套规则
```

**动作：** 若 `need`，在首屏渲染后 **自动调用一次** `recoverJwLogout()`（已有防重入 `jwRecoverCleaning`）。

**确认（成功条件，建议在自动路径显式加强，仍只读设计阶段）：**

1. `callNative('jwLogout')` 未抛错；且
2. 再次 `getState`：`jwLogoutPending === false` 且 `persistenceUnconfirmed === false`；且
3. **新增确认要求（设计层）**：`jwLocal === false`（证明 `jiaowu_user` 已不在磁盘，而不仅是标记消失）。

若不满足：保留错误文案 + `updateJwRecoverUi()` 手动按钮；**不得**删 JS 意图；**不得**放行登录（原生门控仍会拒绝，若 pending/unconfirmed 仍在）。

**失败保留手动入口：** 完全复用现有 `updateJwRecoverUi` / 按钮绑定（`index.html:1574-1583,2281`）。

### B3. 状态机（教务）

```
                     ┌─────────────────────────────────────────┐
                     │              GATE_CLOSED                 │
                     │  (hasPending ∨ persistenceUnconfirmed    │
                     │   ∨ 登录仍拒)                             │
                     └─────────────────────────────────────────┘
启动 getState              │
    │                      │ need=jwRecoverLogoutNeeded
    ▼                      ▼
 CLEAN_IDLE ──need──► AUTO_RECOVERING ──success+jwLocal=false──► CLEAN_IDLE
    │                      │                         （门控可接受新登录*）
    │                      └─fail/未确认──► WAIT_MANUAL ──用户点按钮──► AUTO_RECOVERING
    │                                            │
    └──用户正常退出──► GATE_CLOSED ───────────────┘

* 「可接受新登录」指原生 hasPending/unconfirmed 均为假；
  JS 意图键可仍存在，直至新登录成功才 del（现有语义）。
```

### B4. 可选增强（非必须）：MainActivity 早期原生清理

在 `onCreate` 冷启动判定之后、`loadUrl(index.html)` 之前，若 `hasPending() || persistenceUnconfirmed`，于 FIFO 上调用与 `Bridge.jwLogout` **相同**的 `jwLogoutTx`+`clearJwCredentials`（**调用**现有 API，**不修改** `CryptoStore.kt` 内部）。

| 利 | 弊 |
| --- | --- |
| WebView 未起也能清磁盘；JS 挂了仍有机会 | 需 `MainActivity`/`Bridge` 新胶水代码；Cookie 清仍要 UI 线程；易与稍后 JS `recoverJwLogout` **双触发**（虽幂等，需 `jwAuthBusy` 协调） |
| | 仍解决不了「仅 JS 意图 + jwLocal」除非也读磁盘用户键 |

**建议：** 第一刀只用 B2（JS）；若真机证明 WebView 未就绪导致无法恢复，再评估 B4。B4 **不**需要改冻结的 AuthSession/pending 实现。

### B5. 是否需要改 Kotlin？

| 能力 | 是否必须改 Kotlin | 说明 |
| --- | --- | --- |
| 启动自动触发清理 | **否** | JS 调现有 `jwLogout` 即可 |
| 磁盘凭证清除 | **否** | 已有 `clearJwCredentials` |
| 保持 fail-closed | **否** | 已有门控 |
| CookieManager 读回断言 | 可选 | 可在 `Bridge.clearJwCookies` 旁加校验——会改 `Bridge.kt`，**不**改 `CryptoStore.kt`；非第二期必达 |
| 修改 AuthSession / pending 语义 | **禁止** | 冻结；若有人认为必须改才能做自动恢复 → 应标为**阻塞**，本约束下不可实施 |

**结论：第二期推荐零 Kotlin 变更（或仅非冻结文件的可选观测性增强）。**

---

## C. 竞态与安全风险

| 风险 | 现有代码证据 | 自动恢复下的处置 |
| --- | --- | --- |
| 自动清理与用户立刻点登录并发 | 登录先查 `hasPending`/`unconfirmed`；`jwAuthBusy` | 清理中 pending 已写入 → 登录被拒；busy 时互斥失败 |
| 与 KbSync / 刷新写回 Cookie | `putJwAuth` / KbSync 在 pending 时不写（`KbSync.kt:94,130-131`） | 自动恢复先 `writePending`，写回被拒 |
| 重复启动 / 重复自动恢复 | `recoverJwLogout` 的 `jwRecoverCleaning`；清理幂等 | 单次启动一次自动触发；按钮仍可手动再试 |
| 进程强停在 `commitClear` 前 | pending 保留；冷启动不恢复会话 | 下次启动再次 AUTO_RECOVERING |
| 进程强停在 `commitClear` 后、JS 未跑 | 磁盘已净；JS 意图可能仍在 | `jwRecoverLogoutNeeded`：`jwLocal=false` 且无 native pending → **不**自动清、按钮隐藏；新登录成功后删 JS 键 |
| 仅删标记冒充成功 | `commitClear` 原子性；设计禁止单独 `clear(jw_tx_pending)` | 方案只允许走 `jwLogoutTx` |
| 仅清 JS 缓存冒充原生已清 | 注释与 `jwNativeCleanupConfirmed` 明确不认 JS 键 | 确认以 `getState` 原生字段 + 建议 `jwLocal` |
| CookieManager best-effort 失败 | 无读回 | 不单独作为放行条件；磁盘+pending 为准 |
| 超时/吞异常当成功 | `AuthSession.logout` 失败置 `persistenceUnconfirmed` 并 `cleanup_failed` | JS 必须 `getState` 复核；`recoverJwLogout` 已如此 |
| 双路径 B2+B4 | — | 若启用 B4，必须共用 `jwAuthBusy`，避免并行两个 logout 事务（后者可能 superseded） |
| 误伤 A5 | — | 方案禁止编辑 `CryptoStore.kt` 等冻结面；只**调用** |

---

## D. 修改文件清单（实施阶段预估；本轮不改）

**推荐最小集（B2）：**

| 文件 | 变更性质 | 原因 |
| --- | --- | --- |
| `app/src/main/assets/index.html` | 新增启动调度：`bootApp`/`applyJwStartupAuth` 后按 `jwRecoverLogoutNeeded` 调用 `recoverJwLogout`；可选：成功确认增加 `jwLocal === false` | 自动恢复主逻辑 |
| `tests/jw-login-recover-ui.js`（及必要时 `tests/run-tests.js` 钩子） | 新增启动自动恢复用例 | 覆盖强停后重启、幂等、失败保留按钮、与登录并发 |

**明确不改（冻结 / 越界）：**

- `CryptoStore.kt`、`A5SessionGuardTest.kt`、`tests/a5-race-test.js`
- AuthSession / PrefsTxPersistence / `persistLock` / `jw_tx_pending` / `sd_tx_pending` 语义
- 水电/乐校通/一网通办退出模型（本期）
- B1 网页登录回调

**可选（非必须）：**

| 文件 | 变更 |
| --- | --- |
| `Bridge.kt` | Cookie 清后读回日志/返回值（不改变门控） |
| `MainActivity.kt` | 仅当 B4 被批准时增加早期清理胶水 |

---

## E. 测试矩阵

| ID | 场景 | 前置 | 期望 |
| --- | --- | --- | --- |
| T1 | 启动自动恢复成功 | 磁盘有 `jiaowu_*` + `jw_tx_pending`（模拟强停） | 自动调用清理；结束后 pending 无、`jwLocal` 假；按钮隐藏；此后登录可成功 |
| T2 | 启动自动恢复成功（仅 JS 意图 + jwLocal） | 无 native pending，`jwLocal=true`，有 `biz_jw_logout_pending` | 自动清理去掉磁盘凭证；按钮按规则隐藏 |
| T3 | 自动恢复失败保留手动入口 | mock `jwLogout` 失败或 getState 缺字段 | 按钮仍显示；登录仍被原生拒绝（若 pending/unconfirmed）；无「清理成功」文案 |
| T4 | 重复清理幂等 | 已干净后再调 `recoverJwLogout` | 成功或空清；不破坏门控；不引入 pending 泄漏 |
| T5 | 清理中并发登录 | 自动恢复未完成时点登录 | 登录失败「旧凭证清理未确认」或 busy；不写入新凭证 |
| T6 | 强停在 writePending 后、commitClear 前 | 杀进程再启动 | 仍 GATE_CLOSED；再次自动恢复 |
| T7 | 强停在 commitClear 后、JS 未清意图 | 再启动 | 不恢复旧会话；可不自动清（jwLocal 已假）；手动/登录路径正常 |
| T8 | KbSync 写回窗口 | pending 存在时后台同步 | 不写 `jiaowu_cookies` |
| T9 | 回归 3890022 文案 | 拒绝登录组合 | 按钮显示时文案指向恢复入口（现有测试） |
| T10 | A5 竞态回归 | — | `a5-race-test.js` / `A5SessionGuardTest` 全过（证明未改冻结语义） |
| T11 | 真机限定 | 登录被拒 →（自动）清理 → 再登录成功 | Muse 回归；不重做 B1/A5/B5 全量 |
| T12 | CookieManager | 网页登录后退出/自动恢复 | 磁盘确认优先；Cookie 残留不作为放行条件（记录 best-effort 结果） |

自动化以 JS 单测模拟 `getState`/`jwLogout` 为主；真机补 T11/T12。

---

## F. 是否建议实施及理由

**建议实施（在 GPT 独立审查通过后），采用 B2（JS 启动自动 `recoverJwLogout`）。**

理由：

1. **问题闭环小**：现状已具备原子清理、门控、手动恢复；缺的只是启动触发。
2. **不碰 A5 冻结面**：只编排现有 `jwLogout` / `getState` / `jwRecoverLogoutNeeded`。
3. **幂等且 fail-closed**：重复执行安全；失败不删标记、不放行。
4. **确认口径可加强**：设计要求成功路径显式检查 `jwLocal === false`，避免「只清标记」的认知偏差（尽管 `commitClear` 已原子）。
5. **Kotlin 非必须**：降低审查与回归面。

**不建议在本约束下**为自动恢复去改 `AuthSession`/`pending` 语义；若审查认为「必须改冻结机制才能确认凭证」——应判 **阻塞 / 不可实施**，而不是绕过。

**不建议**本期把水电/乐校通/一网通办纳入同一自动恢复状态机：乐校通与一网通办清理走 `apply()`、无 pending 门控，与教务模型不同，扩大范围会违反「不扩展到其他账号隔离问题」。

---

## 能力分层（收尾）

### 现有代码已具备

- 教务凭证键清单与原子 `commitClear`（`clearJwCredentials`）
- `jwLogout` / `jwLogoutTx` 终态模型与 `jwAuthBusy`
- fail-closed 登录门控与冷启动 `coldRestoreAllowed`
- 手动 `recoverJwLogout` + `jwRecoverLogoutNeeded`（含 3890022 文案）
- 写回防护（`writeAuthIfNoPending`、KbSync 二次检查）
- JS 缓存清理与在途失效

### 本方案新增设计（尚未实施）

- 启动时按同一谓词 **自动**调用 `recoverJwLogout`
- 成功确认 **显式**要求 `jwLocal === false`（设计加强）
- 对应自动化测试矩阵（T1–T10）与真机 T11

### 尚缺证据 / 未确认

- CookieManager `flush` 后是否在所有机型上立即不可见（无读回断言）
- 一网通办隐藏 WebView 对 `xg.eduzhyx.cn` 等域的 Cookie 是否在 `conductLogout` 时清除（仓库未见对称 clear）
- 乐校通/一网通办 `apply()` 强停残留的真机频率（模型已知，量化数据无）
- 是否存在未在本仓库出现的其它 SharedPreferences 文件名或 Keystore 别名（当前仅见 `secure_store` + `xiangyou_store_key`）
- B4 早期原生清理与 JS 双触发在真机上的时序（仅当批准 B4 后才需测）

---

## 关键代码锚点（便于 GPT 核对 3890022 树）

| 主题 | 位置 |
| --- | --- |
| 加密存储与 `put`/`putSync`/`clearSync` | `CryptoStore.kt:25-88` |
| `PrefsTxPersistence.commitClear` | `CryptoStore.kt` 内 `commitClear`（约 49-60 行段） |
| `clearJwCredentials` 键列表 | `CryptoStore.kt:224-228` |
| `AuthSession.logout` | `CryptoStore.kt:445-510` |
| `coldRestoreAllowed` | `CryptoStore.kt:364-372` |
| `hasPending` | `CryptoStore.kt:170-172` |
| `clearJwCookies` / `getState` / `jwLogin` 门控 / `jwLogout` | `Bridge.kt:26-36,40-75,177-180,346-389` |
| 冷启动恢复 | `MainActivity.kt:44-80` |
| JS store `biz_` 前缀 | `Bridge.kt:288-294`；`index.html:371-408` |
| `jwNativeCleanupConfirmed` / `jwRecoverLogoutNeeded` | `index.html:1447-1458` |
| `recoverJwLogout` / 按钮绑定 | `index.html:2220-2281` |
| `bootApp` | `index.html:2487-2508` |

---

**本轮停止。等待 GPT 独立审查；不实施任何修复。**
