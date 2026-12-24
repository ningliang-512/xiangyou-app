# 湘邮助手 P0 账号隔离定向修复实施方案（零代码）

- **唯一基线**：`main` = `d91a409cc1e4b35e67a76d3c26e8b611eb95dee9`
- **日期**：2026-12-24（UTC+8）
- **本轮范围**：P0（I-01~I-04）+ 核心 P1（I-05~I-11）；P2（I-12~I-14）暂缓。
- **冻结约束**：不动 `CryptoStore.kt` 的 A5 核心事务机制（`persistLock`、`AuthSession`、`PrefsTxPersistence`、`sd_tx_pending`、`jw_tx_pending`），不重开 SessionGuard，不动 `A5SessionGuardTest.kt` 和 `tests/a5-race-test.js`。
- **产品口径**：接受单槽缓存切号后清除旧缓存；首要保证绝不串号、绝不错误恢复、绝不跨账号展示。

**先行结论与两处核对修正：**
- **`Bridge.kt` 默认无需修改**：I-01~I-11 均可仅改 `index.html`、`ConductFetcher.kt`、`RenderFetcher.kt` 解决。但有**两处可选增强需单独批准**（已于 2026-12-24 获项目负责人批准纳入）：
  1. `Bridge.kt:406–411`（`conductLogout` 加进程内一网通办代次，代次检查与凭证持久化具备原子性，彻底关闭 I-03 退出并发时旧查询回写窗口）。
  2. `MainActivity.kt:48–51`（修复 `remember=false` 时冷启动仍恢复旧水电用户名并产生已登录状态的问题）。
- **两处复核修正**：
  - I-07 水电冷启动：`MainActivity.kt:49–50` 在 `openid=null` 时仍调 `shuidian.restore(null, sdUser, null)`，`ShuidianClient.restore`（L29–31）直接写入 `userName`，导致冷启动时 `sdSessionReady` 和 `shuidianLoggedIn` 均为 `true`。
  - I-08：`RenderFetcher` 隐藏 WebView 虽在响应 `Set-Cookie` 时会覆盖同名 Cookie、实际串号路径较窄，但无锁遍历 `chaoxing.cookies` 及未清教务域 Cookie 仍需按纵深防御修复。

---

## 一、逐项修复方案（I-01 至 I-11）

### I-01（P0，R1）：水电登录与静默刷新交错导致跨账号缓存错标
- **根因**：`loginShuidian`（`index.html:785–818`）在 L795 主动调 `releaseSdRefresh()` 打开刷新锁，且与 `refreshWater`（L769）共用 `reqSeq.sd`（L1268）。登录在途时 `sessCapture`（L1212–1217）保持 `sdSess.owner="A"`；期间 `__networkOnline`（L845–847）或自动刷新触发 `refreshWater` 推进 `reqSeq.sd`，令登录续体在 L800 失效跳过 `establishSd("B")`，而刷新在 `CryptoStore.io` FIFO（`CryptoStore.kt:282`）排在登录 B 之后拉回 B 余额，最终以 `owner:"A"` 写入 `cache_water`（L699）并永久污染 `history_water`（L704–705）。
- **修复机制**：
  1. 在 JS 侧增加内存态「水电登录在途」标记与登录代次，仅在本次登录调用期间为真，并在 `finally`（含所有提前返回与异常分支）强制清除。
  2. 登录在途期间，`refreshWater` 入口直接返回，不推进 `reqSeq.sd`、不占刷新锁。
  3. 登录开始时推进 `reqSeq.sd` 并释放旧刷新锁，使此前已在途的旧刷新回调在 `sessValid`（L1218–1223）/ `onWaterFresh`（L684）被丢弃。
  4. 登录成功并清除标记后，按现有 60 秒节流规则恢复正常刷新；不改动 `sessCapture`/`sessValid` 原语义。
- **涉及文件与函数**：仅 `index.html`（`loginShuidian`、`refreshWater` 及新增内存标记）。
- **依赖关系**：与 I-05 共用登录在途标记，**必须同一提交**；与 I-06 同作用于 `refreshWater` 入口。
- **回滚方案**：与 I-05 作为单个原子提交一起 revert。

### I-02（P0）：连续两次教务网页登录导致跨账号数据暴露
- **根因**：`index.html:1798` 固定写 `setJwOwner('web-unverified')`（原生 `JwWebLogin.kt:124` 同理）；`setJwOwner`（L1294–1303）仅在 `user !== jwOwner` 时清理缓存、失效旧请求与清小组件，A→B 连续网页登录跳过全部清理，空数据防护（L1706–1710）还会保留 A 缓存。
- **修复机制**：每次网页登录成功一律视为新教务会话——无论 owner 字符串是否相同，强制执行 `invalidateJwRequests()`（L1320–1323）、删除 `cache_jw_kb/exam/grades`、`cache_academic`、`jw_status`、`status_jw` 并调 `clearWidgetData()`，再设置 owner 并触发重新渲染/同步。同账号重登仅需重新同步，符合单槽缓存口径。
- **涉及文件与函数**：仅 `index.html`（网页登录成功回调 L1792–1805，复用 `setJwOwner` 清理步骤）。
- **依赖关系**：依赖 I-04 隐藏无 `owner` 旧缓存；与 I-11 状态键清理配合。
- **回滚方案**：单独 revert 网页登录成功分支，不影响常规 `jwLogin`。

### I-03（P0）：一网通办 `remember=false` 残留旧凭证及退出后写回
- **根因**：`ConductFetcher.kt:105–109` 仅在 `remember=true` 写入 `ywtb_user`/`ywtb_pass`/`ywtb_refresh`，`remember=false` 时不清除旧账号 A 凭证；`getState`（`Bridge.kt:67`）返回 A 后 `syncLoginStates`（`index.html:457–475`）与启动（L2044）将 `ywtbSess.owner` 切回 A 并删 B 缓存。此外 `Bridge.conductLogout`（L406–411）与在途查询无互斥，退出后旧回调可能把凭证写回磁盘。
- **修复机制**：
  1. `ConductFetcher` 登录成功分支在 `remember=false` 时显式用现有 `store.clear` 清除三个 `ywtb_*` 键（不触碰 A5 事务）。
  2. 在 `Bridge.kt:406–411` 与 `ConductFetcher.kt` 引入共享锁保护的进程内一网通办退出代次机制，使「代次检查 + 凭证写入/清除」与 `conductLogout` 具备原子性，彻底防止退出后旧查询把凭证写回磁盘；同时在 JS 回调失效分支保留兜底保护。
- **涉及文件与函数**：`ConductFetcher.kt`（L105–109）、`Bridge.kt`（L406–411，仅 I-03 代次机制）、`index.html`（`btn-conduct-logout` L2018–2034 及操行分/卫生回调失效分支）。
- **依赖关系**：与 I-09 同在 `ConductFetcher.kt`，同阶段实施、分提交回滚。
- **回滚方案**：独立提交，支持按提交 revert。

### I-04（P0）：教务缓存读取门控放行无 `owner` 旧缓存
- **根因**：`jwCacheVisible`（`index.html:1166–1170`）对无 `owner` 缓存直接 `return true`（无视 `owner` 为空或已退出），经 `jwCache`（L1286–1289）被概览、考试提醒、小组件（L1449）及恢复回调（L841/848/863/903/2072）读取。
- **修复机制**：将 `jwCacheVisible` 收紧为与 `cacheVisible`（L1196）一致的严格判定（缓存存在、当前 `owner` 非空、且两者 `owner` 相等），无 `owner` 旧缓存一律隐藏且不写小组件。
- **涉及文件与函数**：仅 `index.html`（`jwCacheVisible`）。
- **依赖关系**：为 I-02 与 I-07 教务部分提供读取兜底。
- **回滚方案**：单独 revert `jwCacheVisible`。

### I-05（P1，R2）：登录期间 `sdAuthPending` 导致界面永久卡死阻断态
- **根因**：水电登录期间 `sd_tx_pending` 存在，`getState`（`Bridge.kt:65`）返回 `sdAuthPending:true`；切页触发 `applySyncResult`（`index.html:477–483`）失效会话、推进 `reqSeq.sd` 并置 `sdDisplayBlocked=true`，导致登录续体在 L800–801 被丢弃，而 L504–508 禁止同步解除阻断。此外 `bindSettings`（L978–979）重绘水电漏检 `sdDisplayBlocked`。
- **修复机制**：
  1. 本端「水电登录在途」为真时，`applySyncResult` 遇到 `st.sdAuthPending=true` 按预期本端事务跳过水电通道，不失效会话、不推进 `reqSeq.sd`、不置阻断；非本端在途（含冷启动）维持现有 fail-closed。
  2. 登录结束时推进 `sdSyncGen`，使登录期间发出的过期 `getState` 在登录结束后返回时因代次过期被判为 stale，不再反写阻断态。
  3. `bindSettings`（L979）补齐 `!sdDisplayBlocked` 校验。
- **涉及文件与函数**：仅 `index.html`（`coordinateSync`、`applySyncResult`、`loginShuidian` 结束处、`bindSettings`）。
- **依赖关系**：与 I-01 强绑定，同提交交付。
- **回滚方案**：与 I-01 一并 revert。

### I-06（P1）：水电在 pending / 未确认态冷启动仍自动刷新
- **根因**：启动自动刷新（`index.html:2070`）仅判 `sdSessionReady || sdLocal`，未判 `sdAuthPending` 和 `sdPersistenceUnconfirmed`；`shuidianBalance`（`Bridge.kt:154–156`）失败后可能用旧凭证重登。JS 全程未消费 `sdPersistenceUnconfirmed` 与 `persistenceUnconfirmed`。
- **修复机制**：
  1. 启动及同步时读取 `sdAuthPending` 与 `sdPersistenceUnconfirmed`，维护 JS 内存态「水电原生状态未确认」标记；任一为真时不初始化 `sdSess.owner` 并进入阻断。
  2. 启动自动刷新（L2070）及 `__networkOnline`（L847）经 `refreshWater` 入口统一受该标记和 I-07 登录态约束。
- **涉及文件与函数**：仅 `index.html`（启动段 L2037–2072、`refreshWater` 入口、`__networkOnline`）。
- **依赖关系**：依赖 I-07 对水电「可显示登录态」的定义。
- **回滚方案**：单独 revert 启动门控与刷新入口检查。

### I-07（P1）：`remember=false` 冷启动后仍展示旧账号
- **根因**：① 水电 `remember=false` 仍留 `shuidian_user`（`Bridge.kt:115–119`），冷启动 `MainActivity.kt:49–50` 在 `openid=null` 时仍恢复 `sdUser` 进 `ShuidianClient.userName`，使 `shuidianLoggedIn/sdSessionReady` 为真，L2043/2046 与 `renderHome`（L880–885）据此展示 A 余额。② 教务 `remember=false` 留 `jiaowu_user` 使 `jwLocal=true`、`jwSessionReady=false`，L2064/L552 判 `jwSessionReady || jwLocal` 导致隐藏登录框、展示旧缓存并触发无效刷新（L2071）。
- **修复机制**：
  1. **水电（已批准 `MainActivity.kt:48–51` + JS）**：`MainActivity.kt:48–51` 仅在 `openid` 有效时恢复水电会话，不再在 `openid=null` 时写入 `userName`；JS 侧 `renderHome`（L880–885）与启动渲染补齐登录态校验。
  2. **教务（仅 JS）**：将冷启动可显示态收紧为 `jwSessionReady` 或本页面周期内已登录成功；`jwLocal && !jwSessionReady` 时显示登录框、不渲染缓存、不写小组件、不自动刷新。
- **涉及文件与函数**：`MainActivity.kt`（L48–51，仅 I-07 恢复修正）；`index.html`（启动段、`syncLoginStates` L550–554、`renderHome`）。
- **依赖关系**：I-06 依赖本项水电判定；教务部分依赖 I-04。
- **回滚方案**：`MainActivity.kt` 与 `index.html` 分别可独立 revert。

### I-08（P1）：`RenderFetcher` 教务 Cookie 并发与残留防护
- **根因**：`RenderFetcher.kt:29–33` 直接无锁遍历 `chaoxing.cookies`（未用 `ChaoxingClient.kt:53` 的 `snapshotCookies()`），注入前与结束后均未清教务域 Cookie，且无串行互斥。
- **修复机制**：在 `RenderFetcher` 内加进程级串行队列；每次执行前按 `Bridge.clearJwCookies`（L27–36）口径仅清教务域 Cookie，用 `snapshotCookies()` 副本注入，并在成功/失败/超时全部 `finish` 路径后再清一次教务域 Cookie（不调 `removeAllCookies`）。
- **涉及文件与函数**：仅 `RenderFetcher.kt`。
- **依赖关系**：无。
- **回滚方案**：单独 revert `RenderFetcher.kt`。

### I-09（P1）：操行分与卫生并发共享 `localStorage('uisAccessToken')`
- **根因**：`ConductFetcher.kt:51–54, 119` 读写共享源 `https://xg.eduzhyx.cn` 的 `localStorage('uisAccessToken')` 并在 `finish()` 删除；每次查询新建实例（`Bridge.kt:394, 399`）且 JS 侧序号分离，并发会互相覆盖或提前清空令牌。
- **修复机制**：在 `ConductFetcher` companion 内增加进程级串行队列，所有操行分/卫生取数严格串行（前一个 `finish` 后才启动下一个），且每次加载前先清一次该源下两个令牌键。
- **涉及文件与函数**：仅 `ConductFetcher.kt`。
- **依赖关系**：与 I-03 同文件，分提交实施。
- **回滚方案**：单独 revert 串行队列提交。

### I-10（P1）：「清除历史」误删所有账号水电历史
- **根因**：`index.html:1002–1005` 直接 `store.del('history_water')` 删光所有账号记录，且 L705 全局 180 条上限会让高频账号挤出其他账号历史。
- **修复机制**：清除历史改为仅过滤移除 `owner === sdSess.owner` 的条目（当前 owner 为空不删，保留其他账号及旧条目）；追加历史时按账号分别实施上限与最旧淘汰，不挤出其他账号记录。
- **涉及文件与函数**：仅 `index.html`（`btn-clear-history`、`onWaterFresh` L705）。
- **依赖关系**：无。
- **回滚方案**：单独 revert 这两处。

### I-11（P1）：状态缓存无 `owner` 且读取缺归属校验
- **根因**：`status_water`（L610–613）、`status_jw`、`jw_status` 均无 `owner`，被 `renderHome`（L882/900/952）、`renderWater`（L640）、`jwMeta`（L1305）直接读取。
- **修复机制**：写入状态对象时附加当前 `owner`；读取时仅接受与当前会话 `owner` 一致的条目（无 `owner` 旧状态不显示），并在水电阻断/退出中或教务 `owner` 为空时隐藏。
- **涉及文件与函数**：仅 `index.html`（`setWaterStatus`、`waterStatus`、`refreshJw` L1749–1761、`renderHome`、`renderWater`、`jwMeta`）。
- **依赖关系**：与 I-02、I-07 清理和显示条件配合。
- **回滚方案**：单独 revert 状态读写改动。

---

## 二、授权文件清单与冻结边界

| 类别 | 文件 |
|---|---|
| **授权修改（5 个生产文件）** | `app/src/main/assets/index.html`、`ConductFetcher.kt`、`RenderFetcher.kt`、`Bridge.kt`（仅 I-03 退出代次原子机制）、`MainActivity.kt`（仅 I-07 冷启动恢复修正） |
| **新增测试文件** | `tests/` 下新增生产函数测试文件；`app/src/test/` 下新增独立 Kotlin 单元测试 |
| **严格冻结不动** | `CryptoStore.kt`、`A5SessionGuardTest.kt`、`tests/a5-race-test.js`、`JwWebLogin.kt`、`ChaoxingClient.kt`、`ShuidianClient.kt` |

---

## 三、关键不变量证明

### 1. 旧请求无法覆盖新账号数据
- **水电**：所有写入经 `onWaterFresh`（先查 `sessValid(seq/owner/epoch)` 再查阻断）。I-01 保证登录在途不发起新刷新、登录开始前已在途的刷新因 `reqSeq.sd` 推进失效、登录续体不被顶掉必走 `establishSd(B)`；退出与同步失效同样推进序号。
- **教务**：`refreshJw` 用 `jwRequestStale`（L1172–1174）比对分区序号与 owner；学业进程比对 owner、`acctGen.jw` 与 seq（L1622）；I-02 每次网页登录推进序号并清缓存与小组件；I-04 读取强校验 `owner` 相等。
- **操行分与卫生**：JS 侧 `sessValid` + 独立 seq；I-09 强制原生取数串行；I-03 原子代次校验防止退出后旧查询写回。
- **Cookie 边界**：I-08 渲染前后清教务域 Cookie 并使用快照；`JwWebLogin`（L50）打开前已清 Cookie。

### 2. `remember=false` 不会恢复旧账号凭证
- **水电**：原生 `remember=false` 清密码/openid/cookies（`Bridge.kt:115–119`）；I-07 修正 `MainActivity.kt:48–51` 不在 `openid=null` 时恢复旧 `sdUser` 进内存，冷启动 `sdSessionReady`/`shuidianLoggedIn` 均为 `false`。
- **教务**：原生写 `jw_remember=0` 并清密码/cookies，冷启动恢复要求 `remember=true`（`MainActivity.kt:60–66`），网页登录固定 `remember=false`（`JwWebLogin.kt:124`）；I-07 令 `jwLocal && !jwSessionReady` 退回登录框。
- **一网通办**：I-03 在 `remember=false` 显式清除 `ywtb_user`/`ywtb_pass`/`ywtb_refresh`，并由原子代次防止退出后旧回调回写。

---

## 四、真实生产函数测试设计与 A/B 测试矩阵

1. **Node 生产函数整段执行测试**：将 `index.html` 真实 `<script>` 载入 Node `vm` 执行真实状态机与持久化读写，仅替换外部桥接/DOM，复现 R1/R2 及 I-02/I-04/I-06/I-07/I-10/I-11。
2. **Kotlin JVM 单元测试**：新增独立测试文件验证 `ConductFetcher` `remember=false` 清除、串行队列与退出代次原子校验。
3. **真机验收边界**：`CryptoStore.io` 真实调度、`ConnectivityManager` 断网重连、WebView `localStorage`/`CookieManager`、强停冷启动与 Activity 重建、`TodayWidget`、双真实账号 A/B 实测。

| 场景 | 操作 | 预期 UI | 预期缓存 | 预期 `history_water` | 预期小组件 | 预期原生凭证 |
|---|---|---|---|---|---|---|
| A→B 切号+登录窗断网重连 | A 在线登 B，期间断网重连 | 显示 B，无 A 标签下 B 数据 | `cache_water.owner=B` | 无 `owner:A` 的 B 记录 | 不变 | B（按 remember） |
| B→A 切号 | 同上反向 | 显示 A | `owner=A` | 仅追加 A 记录 | 不变 | A |
| 同账号重登 | A 退出再登 A | 显示 A | `owner=A` | A 历史保留 | 不变 | A |
| 教务连续网页登录 A→B | A 网页登录后 B 网页登录 | 不显 A 数据 | 先清空，后写 B | — | 先清空，后写 B | `web-unverified` |
| 登录 `remember=true` | 正常登录 | 显示本账号 | 本账号 | 本账号 | 本账号 | 保存 |
| 登录 `remember=false`+强停冷启动 | 水电/教务/一网通办分测 | 均显登录框，不显旧数据 | 旧缓存隐藏 | 隐藏 | 不显旧课表 | 无密码/令牌；`ywtb_*` 为空 |
| 切号登录失败（B 错密） | A 在线登 B 失败 | 提示失败，不冒充 B | A 缓存按规则处理 | 不变 | 不变 | A 不变 |
| 水电登录中切页（R2） | 登 B 耗时期间切一级页 | 登完正常显 B，不卡阻断 | `owner=B` | B | — | B |
| 正常退出 | 分别退出三类账号 | 显示登录框 | 对应缓存删除 | 保留但隐藏 | 教务小组件清空 | 已清除 |
| 退出中切页/并发查询 | 操行分查询中点退出 | 不显旧数据 | 已删除 | — | — | 原子阻断回写，最终为空 |
| 退出失败 | 模拟原生退出失败 | 保持阻断，不回显旧数据 | 不显示 | 隐藏 | 清空 | 按 A5 pending |
| 退出后断网重连 | 退出后触发网络恢复 | 不自动刷新、不恢复旧号 | 不写入 | 不追加 | 不变 | 不变 |
| 冷启动：正常已记住态 | 冷启动 | 显本账号缓存 | 本账号 | 本账号 | 本账号 | 已恢复 |
| 冷启动：`sd_tx_pending`/`jw_tx_pending` | 事务中途杀进程 | 阻断/登录框，不自动刷新 | 不显示 | 隐藏 | 不显旧号 | 不恢复 |
| 冷启动：`sdPersistenceUnconfirmed` | 同上 | 阻断，不自动刷新 | 不显示 | 隐藏 | — | 不恢复 |
| 冷启动：升级无 `owner` 旧缓存 | 覆盖安装 | 旧缓存隐藏 | 隐藏 | 无 owner 条目隐藏 | 不写旧课表 | 不变 |
| 清除历史 | A 在线点清除历史 | 仅清 A 历史 | — | B 条目保留 | — | — |

---

## 五、分阶段实施顺序与回滚策略

- **前置门禁**：先完成 R1/R2 基线失败复现原始证据 + 4 项细化设计，提交核对后再写代码。
- **阶段 1**：I-01 + I-05（同提交）→ I-04 → I-02。
- **阶段 2**：I-03（含 `Bridge.kt:406–411` 原子代次）→ I-09。
- **阶段 3**：I-06 → I-07（含 `MainActivity.kt:48–51`）→ I-08 → I-10 → I-11。
- **回滚与冻结校验**：非 `main` 分支按单问题/绑定问题分提交推进，每笔提交提供完整 SHA、完整 diff、测试原始输出；每阶段核对 `CryptoStore.kt`、`A5SessionGuardTest.kt`、`tests/a5-race-test.js` 的 blob 哈希与 `d91a409` 一致。
