# 湘邮助手：教务原生条件清理机制设计（针对 rev5 P1 风险 7 的跨层并发残余）

> **本文只是设计，不构成实施授权。** 授权范围（所有者，2026-12-24 21:07 UTC+8）：只编写设计文档，放在独立审查分支供后续只读复审。未授权修改 CryptoStore.kt、Bridge.kt、JwWebLogin.kt、index.html 或任何测试；未授权修改 main（d91a409）、60c5064 或 A5 冻结内容；未授权创建实施 PR、合并或构建、安装 APK。设计通过不等于代码实施授权。

- 代码基线（引用行号均取自 git show 60c5064:...）：60c5064f4bbd657d37753dcbdedc789fcf6ae8ca（feat/jw-cleanup-auto-recovery-3890022）。
- 设计基线：rev5 68761d2a60162207a64992529b263b2f4a8ed8ea，文件 docs/jw-cleanup-auto-recovery-phase2/phase2-design-r6.md（下文称「rev5 文档」）。本文不修改 rev5 文档。
- 本分支：review/jw-native-conditional-cleanup-design-60c5064，从 68761d2 新建，只新增本文一个文件。
- 本文没有编写、编译或运行任何代码和测试，没有真机验证。只能在运行时观察的行为标注为「未知」。

> **修订说明（rev2，基于 befacd8）：** 本次修订只处理 befacd8 复审提出的两个 P1 问题，并记录四项实施前条件，只改本文，不构成实施授权。
> - **P1-1（epoch 迁移失败可能错误触发凭证清理）：** 区分认证事务的 persistenceUnconfirmed 与进程内迁移失败标记；迁移失败不设置 persistenceUnconfirmed、不写 pending，只进入 state_unknown（rev5 分支 1B）；迁移重试成功前，不凭内存中的键存在与否把代际号当作可信；进程重启后按实际持久化状态重新判断。见第 4.5、4.6、5.3、5.4、7.2、7.4、8.6 节。
> - **P1-2（persistLock 与异步 FIFO 清理的锁边界）：** 采用方案 B：在同一 persistLock 临界区内完成复核和 pending 写入，释放 persistLock 之前确认 FIFO 清理任务已成功入队，jwAuthBusy 保持到清理任务返回终态；实际凭证删除发生在之后的 FIFO 任务中，该任务自行获取 persistLock。见第 3.1、5.2、6.1、6.3、6.4、8.2 节。
> - **实施前条件：** expectedIdentity 与 expectedEpoch 来自同一次 getState 并由 JS 原样传递；web-unverified 时区分展示身份与磁盘身份；复核前后已有 Cookie 写回任务的并发测试；单次 commit() 多键一致性仍是平台假设。见第 9.2 节 N25–N28。
> - **保持不变：** UUID 代际号；凭证与代际号同一次 commit() 更新；原生复核；任何拒绝不降级为无条件 jwLogout；只有 rev5 分支 4 选项 2 改为条件清理；D1/D3 仍由用户显式选择；P1 风险 7 状态仍为「主要顺序时序已防护，跨层并发残余风险仍存在」。

> **修订说明（rev6 候选审查版本，基于 0024327）：** 本次修订只处理 DeepSeek 独立复审（Pachat 第 36 条）经逐项裁决（第 41 条）确认的两项：P0-1（getState 快照非原子、展示身份与比较身份来源不一致，可确认 A 却清理 B）与 P1-2（升级迁移与 getState 未闭环）。P2-3、P2-4 尚未裁决，本文不认定其成立或误报，不据此扩大修改范围。只改本文，不构成实施授权；本版本为候选审查版本，不代表最终通过。风险 7 保持开放，状态仍为「主要顺序时序已防护，跨层并发残余风险仍存在」，设计修订不等于风险 7 已解决，设计通过不等于真机验证通过。
>
> - **P0-1：** 新增 persistLock 内一致性快照；分支判定、确认展示与 expectedIdentity 统一使用快照的权威身份；期望值绑定生成确认展示的那次快照，确认后复读本身也必须是一次一致性快照并同时校验身份与代际号。见第 4.4、5.1、5.5、6.3（新增前提 P7）、8.7–8.10 节与验收 N31–N35。
> - **P1-2：** 迁移触发点定死在一致性快照内，补齐迁移状态机、强制重试、进程级迁移失败标记、缺失与不可读的区分，以及迁移与登录/清理的并发规则。见第 4.5、8.11 节与验收 N36–N38。
> - **保持不变：** 方案 B 锁边界、UUID 代际号、任何拒绝不降级为无条件 jwLogout、只有分支 4 选项 2 改为条件清理、D1/D3 处理、未解决风险与所有者决定事项。

---

## 0. 结论摘要

1. **可行性结论：在现有架构下可实现，但前提是允许修改当前冻结的 CryptoStore.kt，并由所有者决定是否允许新增一个持久化键。** 现有代码已经具备三个条件：
   - 进程级教务认证互斥 jwAuthBusy。密码登录、网页登录、退出都在获取它之后才开始，并在各自结束时释放（CryptoStore.kt:38-42、284-285；Bridge.kt:182、347；JwWebLogin.kt:44）。
   - 同一个 SharedPreferences.Editor 可以在一次 commit() 中写入或删除多个键。现有 A5 事务提交已经依赖这一点：凭证条目与 pending 清除在同一个 editor 中单次 commit()（CryptoStore.kt:125-131、141-145，注释 93-95）。
   - 所有认证凭证写入、pending 写入和条件清除都在同一把 persistLock 下串行（CryptoStore.kt:115-163、287-288）。

   因此可以把「原生认证代际号」与凭证放进同一次 commit()，并在持有认证互斥期间，于同一 persistLock 临界区内完成「复核账号与代际号，然后写入退出 pending 并确认清理任务已入队」；实际删除由之后的 FIFO 清理任务完成（第 5.2 节方案 B）。这不需要跨进程锁，也不需要 SharedPreferences 单个 editor 一次 commit() 之外的事务能力。
2. **现有内存 authVersion 不能复用。** 它来自 AuthSession.stateVersion，是内存字段，进程启动后从 0 开始（CryptoStore.kt:379-381、389；Bridge.kt:61-63）。
3. **推荐新增一个持久化键（建议名 jw_auth_epoch），需要所有者单独授权。** 它是持久化状态键，不是 pending 键，不改变现有 jw_tx_pending、sd_tx_pending 和旧键 jw_logout_pending（CryptoStore.kt:272-279）的语义。第 3.6 节说明不新增键的替代方案及其代价。
4. **代际号使用随机 UUID，不使用单调计数器。** 计数器需要读取旧值再加一。旧值一旦因写入失败、迁移或键丢失而不可信，就可能回到旧代际号（ABA）。UUID 每次提交生成新值，不依赖旧值。
5. **原子条件清理只用于「由残留 JS 退出意图触发、目标是当前已登录账号」的恢复清理**，即 rev5 分支 4 选项 2。不匹配时拒绝并返回 state_changed；不可读或不完整时拒绝并返回 state_unknown；认证互斥被占用时返回 busy。**任何拒绝都不得降级为无条件 jwLogout。**
6. **保留边界：** 正常退出按钮（index.html:2254-2283）和 rev5 分支 1A（原生 pending 或 persistenceUnconfirmed 为 true）仍走现有权威 jwLogout。这两条路径的语义是清理当前状态，不是清理用户确认过的某个账号，本文不改变它们。
7. **可证明的范围有限。** 在第 6.3 节列出的前提成立时，可以证明：登录 B 已提交后，携带旧账号 A 旧代际号的条件清理不会删除 B。前提包括单进程、单次 editor commit() 的多键原子性、所有建立新认证状态的路径都更新代际号。本文**不**宣称场景 H、Cookie best-effort、JS 意图 apply() 不持久等问题已解决。
8. **在本设计被实施并通过真实原生并发验证之前，P1 风险 7 的状态不变**，仍为 rev5 的「主要顺序时序已防护，跨层并发残余风险仍存在」。

---

## 1. 问题与 rev5 的关系

rev5 被 GPT 独立复审接受为设计基线，但 P1 风险 7 未关闭，状态为「主要顺序时序已防护，跨层并发残余风险仍存在」（rev5 文档第 8 节风险 7、13.9.6）。rev5 记录的残余时序（rev5 文档第 8 节风险 7、13.9.6 时序 9）：

1. 恢复流程开始前已经发起的密码登录（Bridge.kt:177）或网页登录（Bridge.kt:282-284、JwWebLogin.kt:36）正在登录 B，尚未完成。
2. 恢复流程前置 getState 读到账号 A。getState 不检查 jwAuthBusy（Bridge.kt:39-76）。
3. 进入分支 4，用户显式确认退出 A。
4. 确认后复读仍为 A。
5. 已开始的登录完成，写入 B（密码登录 Bridge.kt:193-197、205-210；网页登录 JwWebLogin.kt:124-128），然后释放互斥（Bridge.kt:217-218；JwWebLogin.kt:141-142）。
6. 恢复流程的 jwLogout 取得互斥（Bridge.kt:347），clearJwCredentials（Bridge.kt:377）清理调用时的当前凭证，即 B。

rev5 的判断是：确认后复读只能排除复读时刻之前已经可见的变化；要排除这一交错，需要原生把「复核账号」与「清理」合并为带条件的原子操作（rev5 文档第 8 节风险 7）。

**关系：** rev5 仍是恢复流程的设计基础，包括启动分类、正常退出成功后删除 JS 意图的条件、分支 1A/1B/2/3/4、确认后复读、D1/D3 不可区分结论、UNKNOWN 不授权清理。本文只处理风险 7 的原生残余部分，即「复核之后、清理之前账号被替换」的窗口，以及相关的同账号重新登录问题。本文不改写 rev5 的其他结论。

---

## 2. 现有架构事实（60c5064）

| 编号 | 位置 | 事实 | 对本设计的意义 |
| --- | --- | --- | --- |
| F1 | CryptoStore.kt:27 | 凭证、pending、业务键都在同一个 SharedPreferences 文件 secure_store 中 | 同一 editor 可以同时操作凭证键和新增的代际号键 |
| F2 | CryptoStore.kt:71-77、267 | put 与 clear 使用 apply() | JS 业务键（含 biz_jw_logout_pending）的写入和删除不保证落盘 |
| F3 | CryptoStore.kt:79-88 | putSync、clearSync 使用 commit()；注释说明 apply() 只保证内存更新、磁盘异步，进程被杀可能丢失 | commit() 是现有代码认定的同步落盘方式 |
| F4 | CryptoStore.kt:115-119 | writePending 在 persistLock 内 commit() | pending 同步落盘 |
| F5 | CryptoStore.kt:121-135 | commitLogin 先核 pending 归属，再在同一 editor 中写入凭证条目并删除 pending，单次 commit()；失败返回 FAILED | 多键单次 commit() 是现有事务的基础；代际号可加入这一 editor |
| F6 | CryptoStore.kt:137-149 | commitClear 在同一 editor 中删除凭证键和 pending，单次 commit() | 退出清理也可在同一 commit() 中更新代际号 |
| F7 | CryptoStore.kt:151-163 | writeAuthIfNoPending 在无 pending 时 commit() 写入认证键，用于 Cookie 写回 | Cookie 写回不改变账号身份，但会改变凭证内容；它不经认证互斥，只经 persistLock |
| F8 | CryptoStore.kt:190-205 | persistJwLogin 写入 jw_remember、jiaowu_user、jiaowu_pass、jiaowu_cookies；COMMITTED 后 onTxCommitted，FAILED 后置 persistenceUnconfirmed | 密码登录和网页登录共用这一提交点 |
| F9 | CryptoStore.kt:223-228 | clearJwCredentials 删除 jiaowu_user、jiaowu_pass、jiaowu_cookies、jw_remember | 条件清理可复用同一组删除键 |
| F10 | CryptoStore.kt:281-282 | 进程级单线程 FIFO io | 认证事务按提交顺序执行 |
| F11 | CryptoStore.kt:29-42、284-285 | jwAuthBusy 是进程级 AtomicBoolean，CAS 获取；忙时新请求直接失败，不排队；用状态门控而非线程锁，因为网页登录跨异步回调持有 | 互斥是「忙则拒绝」，不是等待锁；条件清理获取失败时返回 busy |
| F12 | CryptoStore.kt:287-288 | persistLock 串行化所有认证凭证写、pending 设置、条件清除；它是 private | 条件清理的复核与 pending 写入应在同一 persistLock 临界区内完成，才能与 Cookie 写回串行；外部文件无法直接取得该锁 |
| F13 | CryptoStore.kt:170-172 | hasPending() 读取异常返回 true | pending 不可读按 fail-closed |
| F14 | CryptoStore.kt:379-385 | gen、owner、stateVersion、persistenceUnconfirmed 都是内存字段 | 不能作为跨重启的持久化证据 |
| F15 | CryptoStore.kt:414-431 | accept：pending 同步落盘失败则不接受、不推进 gen；成功后 gen++、owner=null，入队 | 登录事务开始时 pending 已落盘 |
| F16 | CryptoStore.kt:445-491 | logout：pending 落盘失败则终态 failed，不清理；执行时 gen 已被取代则 superseded；清理 COMMITTED 后 persistenceUnconfirmed=false；FAILED 时置 persistenceUnconfirmed=true（480） | 退出事务的终态模型 |
| F17 | Bridge.kt:39-76 | getState 返回 jwLocal（55）、jwSessionReady（56）、jwLoggedIn（57）、jwUser（58，chaoxing.userName ?: jiaowu_user ?: ""）、jwLogoutPending（60）、jwGen（61）、jwOwner（62）、authVersion（63）、persistenceUnconfirmed（64）；不检查 jwAuthBusy | 可新增返回字段；读取本身与登录不互斥，快照只在读取时刻有效 |
| F18 | Bridge.kt:176-227 | jwLogin：pending 或 persistenceUnconfirmed 时拒绝（178-181）；tryBeginJwAuth() 失败则拒绝（182-185）；jwAcceptTx 后网络登录（192），persistJwLogin（193-197），成功后 jwSetOwner 并 chaoxing.restore（206-210）；finally 释放（217-218）；准入异常时释放（221-226） | 密码登录在整个过程中持有互斥 |
| F19 | Bridge.kt:241-269 | jwFetch 自动重登：网络登录后 enqueueJwIfCurrent，只在 jwRemember() 时 putJwAuth 写回 jiaowu_cookies（255-258、264-268） | 不改 jiaowu_user，但会更新同一账号的 Cookie |
| F20 | Bridge.kt:280-284、JwWebLogin.kt:36-48 | 网页登录在 UI 线程检查 pending 与 persistenceUnconfirmed，close() 上一个网页登录，再 tryBeginJwAuth() | 网页登录参与同一互斥 |
| F21 | JwWebLogin.kt:117-144 | 成功后 gateHeld=false 把门控转交 FIFO 任务，persistJwLogin(tx, "web-unverified", null, null, false)（124），runIfCurrent 发布内存会话（127-128），finally 释放（141-142）；jwAcceptTx 抛错时释放（145-148） | 网页登录提交的持久化账号固定为 "web-unverified" |
| F22 | JwWebLogin.kt:175-194、MainActivity.kt:127-133 | failCurrent、close 释放本实例持有的门控；返回键取消网页登录并 close() | 网页登录失败、取消时释放互斥 |
| F23 | Bridge.kt:346-389 | jwLogout：tryBeginJwAuth() 失败返回「教务登录进行中，稍后再退出」（347-349）；jwLogoutTx 中 clearJwCredentials，COMMITTED 后清内存会话并在 UI 线程清 Cookie（377-382）；finish 在 finally 释放互斥（368-370） | 现有退出无条件清理调用时的当前凭证 |
| F24 | MainActivity.kt:38、139-147 | FIFO 是进程级，不随 Activity 销毁；onDestroy 只注销网络回调和观察者，没有释放 jwAuthBusy 或关闭网页登录的代码 | Activity 销毁时若网页登录仍持有互斥，同一进程内互斥是否被释放：代码中没有释放路径，属于既有行为，见第 6.2 节 |
| F25 | MainActivity.kt:54-79、CryptoStore.kt:363-372 | 冷启动在 pending 存在、persistenceUnconfirmed、未记住或凭证不全时不恢复会话 | 重启后的恢复规则 |
| F26 | KbSync.kt:91-99、129-131 | 后台同步不获取 jwAuthBusy，写回经 enqueueJwIfCurrent 和 putJwAuth，只写 Cookie 等，不改 jiaowu_user | 后台写回与条件清理只通过 persistLock 串行 |
| F27 | AndroidManifest.xml:9-41 | allowBackup="false"；没有声明 android:process | 应用为单进程；备份恢复不会带回旧的 secure_store |
| F28 | index.html:397-410、Bridge.kt:286-294 | JS store.set/store.del 经 secureSet/secureDel 调用 put/clear（apply()） | JS 意图不持久 |
| F29 | index.html:2254-2262 | 正常退出：先写 JS 意图，再 callNative('jwLogout') | 正常退出是用户对当前账号的直接操作 |
| F30 | index.html:2284-2303 | recoverJwLogout() 重写 JS 意图后 callNative('jwLogout') | 60c5064 的恢复入口是无条件 jwLogout；rev5 设计改为分支处理，尚未实施 |
| F31 | index.html:2171、2221 | 登录成功后删除 JS 意图（apply()） | 风险 7 的残留意图来源 |

---

## 3. 可行性论证（先于方案）

### 3.1 原子性是否可实现

要求：在原生认证互斥内完成账号与代际号校验，校验和删除处于同一受保护区间。

- **互斥存在且覆盖三类操作。** 密码登录在 Bridge.kt:182 获取，在 218 或 224 释放；网页登录在 JwWebLogin.kt:44 获取，在 142、147、192 释放；退出在 Bridge.kt:347 获取，在 369 释放。条件清理可以作为第四类操作，使用同一个 tryBeginJwAuth()。
- **互斥是「忙则拒绝」。** tryBeginJwAuth() 失败时不等待（CryptoStore.kt:34、38）。这不影响正确性：获取失败时不执行任何清理，返回 busy，由 JS 保持门控。
- **需要排除的其他写入者。** 持有认证互斥可以排除密码登录、网页登录和退出事务。但 Cookie 写回（F7、F19、F26）不获取认证互斥，只在 persistLock 内写入。因此条件清理在持有认证互斥之后，还必须在 persistLock 内完成「读取、比较、写入退出 pending」，与 Cookie 写回串行。persistLock 是 ReentrantLock（CryptoStore.kt:288），现有持久化方法都在其中执行（115-163）。
- **现有退出是异步的。** AuthSession.logout() 在准入时同步写 pending（CryptoStore.kt:451），然后把清理任务放入 FIFO io（468），实际删除在 FIFO 线程中由 cleanup 执行（469-483；Bridge.kt:374-385）。因此不能把「复核」到「FIFO 最终删除」描述为同一个 persistLock 临界区；persistLock 是 ReentrantLock（288），由获取它的线程释放，跨线程持有不可行。
- **结论：** 原子条件清理可实现，采用第 5.2 节方案 B。受保护区间分两段：
  1. 持有 jwAuthBusy；在同一 persistLock 临界区内读取状态、比较、写入退出 pending，并在释放 persistLock 之前确认 FIFO 清理任务已成功入队。
  2. FIFO 清理任务执行时自行获取 persistLock，调用 commitClear，在同一次 commit() 中删除凭证键、删除 pending、写入新代际号。
  
  jwAuthBusy 从第 2 步开始保持到清理任务返回终态。persistLock 不跨越 FIFO 删除过程持有；pending 写入成功后到删除完成之间，由 pending 栅栏阻止普通 Cookie 写回（第 6.4 节）。

### 3.2 持久化协议是否可实现

- **apply() 不能作为持久化证据。** 现有注释明确：apply() 只保证内存更新、磁盘异步，进程被杀可能丢失（CryptoStore.kt:80-82）。JS 意图正是经 apply() 写入（F28）。
- **commit() 同步写入并返回结果。** 现有 pending、登录提交、退出清理都用 commit()（F4-F7）。
- **多键单次 commit()。** commitLogin 把多个凭证条目和 pending 删除放在同一个 editor 中一次 commit()（125-131），注释称「单 commit 原子落盘，不存在部分新旧混合后仍被视为有效认证的窗口」（93-95）。本设计沿用同一假设：同一 editor 的一次 commit() 对其中所有键一起生效或一起不生效。**这是现有 A5 设计已经依赖的平台行为；commit() 在进程被杀或磁盘错误时的确切磁盘结果，无法从应用代码观察，标为未知。** 第 7 节按「不确定」处理。
- **结论：** 把代际号作为同一 secure_store 中的一个键，加入 commitLogin 和 commitClear 的同一个 editor，用 commit() 写入。**在上述平台假设成立时**，「凭证变化」和「代际号变化」同时落盘或同时不落盘；这不是应用代码能够证明的绝对保证（第 7.3 节列出假设失效时的残余风险）。不需要新的存储机制。

### 3.3 不假设的能力

本文不假设：apply() 会落盘；超出单个 editor 一次 commit() 的跨键事务；跨进程锁；getState 与后续调用之间的原子性；内存字段（authVersion、jwGen、jwOwner、persistenceUnconfirmed）在重启后仍有意义；Cookie 清理可确认。

### 3.4 架构限制

1. **必须修改 CryptoStore.kt。** commitLogin、commitClear、PrefsTxPersistence 都在 CryptoStore.kt 内（99-164），persistLock 是 private（288），而该文件当前冻结。不修改它，就无法把代际号与凭证放进同一次 commit()，也无法在 persistLock 内把复核与 pending 写入合并。
2. **推荐新增一个持久化键**，需要所有者授权（第 3.6 节）。
3. **升级前的旧数据没有代际号**，需要迁移规则（第 4.5 节）。
4. **单次 commit() 多键原子性是平台假设**，与 A5 现状相同，不能由应用代码证明。

### 3.5 如果不能修改 CryptoStore.kt

如果不允许修改 CryptoStore.kt，就无法在凭证提交的同一次 commit() 中更新代际号，也无法在 persistLock 内把复核与 pending 写入合并。可退回的方案都不能关闭残余窗口：

- 只在 Bridge.kt 新增入口、代际号另行 commit()：会出现「凭证已写、代际号未写」或相反的中间状态，而且 persistLock 是 private，Bridge.kt 无法在同一锁内完成复核与 pending 写入。不可行。
- 保持 rev5 现状：接受风险 7 残余；或者在恢复流程中禁止分支 4 选项 2 的清理，只允许保留当前账号，以牺牲恢复能力换取不误删。

### 3.6 是否需要新增持久化键

- **推荐：新增键 jw_auth_epoch**，值为随机 UUID 字符串。它不是 pending 键，不参与 hasPending() 判断，不改变 jw_tx_pending、sd_tx_pending、jw_logout_pending。**新增该键需要所有者授权。**
- **不新增键的替代方案：**
  1. 把代际号编码进 jiaowu_user 的值。缺点：改变现有凭证值格式，影响 getState、冷启动恢复、KbSync 的账号比较（Bridge.kt:55-58；MainActivity.kt:55-75；KbSync.kt:95-99），并与 A5 账号隔离逻辑耦合。风险高，不推荐。
  2. 用凭证密文作为代际标识。缺点：remember=false 时 jiaowu_pass、jiaowu_cookies 为 null（Bridge.kt:195-196），网页登录也写 null（JwWebLogin.kt:124）；同账号重新登录后密文是否变化不可依赖；Cookie 写回会改变密文而账号未变，导致误拒绝。不可靠，不推荐。
- 结论：推荐新增键；是否允许由所有者决定。

---

## 4. 版本机制：持久化原生认证代际号

### 4.1 定义

- **持久化代际号 jwAuthEpoch**：secure_store 中键 jw_auth_epoch 的值，随机 UUID 字符串。
- **持久化身份 jwAuthIdentity**：磁盘上的 jiaowu_user。密码登录写入真实学号（Bridge.kt:193-197）；网页登录写入 "web-unverified"（JwWebLogin.kt:124）。
- 条件清理不使用 authVersion、jwGen、jwOwner、chaoxing.userName 作为比较依据。它们是内存状态或随进程重启重置（F14）；而且网页登录后同一进程内 jwUser 可能是用户输入的学号，重启后是 "web-unverified"（Bridge.kt:58、JwWebLogin.kt:124-128）。

### 4.2 为什么用 UUID 而不是计数器

单调计数器在迁移从固定值开始、键丢失后重建、或 commit() 失败后内存与磁盘不一致等情况下，可能回到曾经用过的值，使旧确认误匹配（ABA）。UUID 每次生成新值，不读取旧值。比较时仍同时要求身份一致。

### 4.3 更新时机

| 事件 | 代际号 | 与凭证的关系 | 依据 |
| --- | --- | --- | --- |
| 密码登录成功提交 | 生成新 UUID 写入 jw_auth_epoch | 与 persistJwLogin 的凭证条目、pending 删除在同一 editor、同一次 commit() | F5、F8、F18 |
| 网页登录成功提交 | 同上 | 同上（JwWebLogin.kt:124 经 persistJwLogin） | F21 |
| 正常退出清理成功 | 生成新 UUID | 与 clearJwCredentials 的删除、pending 删除在同一 editor、同一次 commit() | F6、F9、F23 |
| 分支 1A 权威恢复清理成功 | 同上 | 同上 | 同上 |
| 条件清理成功 | 同上 | 条件删除与代际号更新同一次 commit() | 第 5 节 |
| 登录失败（网络失败、密码错误） | 不变 | 未提交凭证 | Bridge.kt:215-216 |
| 登录提交 SUPERSEDED | 不变 | 不写不删（CryptoStore.kt:123） | F5 |
| 登录提交 FAILED | 不确定：commit() 返回 false 时磁盘结果未知；同一进程内置 persistenceUnconfirmed（CryptoStore.kt:203） | 条件清理在 persistenceUnconfirmed 或 pending 时拒绝 | 第 7 节 |
| pending 写入失败 | 不变 | 事务未被接受（CryptoStore.kt:417-421、458-463） | F15、F16 |
| Cookie 写回（jwFetch 自动重登、KbSync） | **不变** | 只更新同一账号的 Cookie，不建立新认证状态 | F7、F19、F26 |
| 冷启动恢复内存会话 | 不变 | 只把磁盘凭证恢复到内存（MainActivity.kt:70-74） | F25 |
| 进程重启 | 从磁盘读取，不在内存中重建或推断 | 磁盘无该键时按第 4.5 节处理 | — |

Cookie 写回不更新代际号是有意的选择：它不改变账号身份；若更新，用户确认后发生的正常 Cookie 刷新会导致条件清理被拒绝，只损失可用性，没有安全收益。Cookie 写回在 persistLock 内执行，与条件清理串行。

### 4.4 一致性快照与 getState 返回（rev6 修订，P0-1）

rev5 本节只要求 expectedIdentity 与 expectedEpoch 来自同一次 getState，但没有要求这一次 getState 本身是原子读取：getState 不取 persistLock、不检查 jwAuthBusy（F17），各字段分散多次读取，展示身份 jwUser 取内存字段 chaoxing.userName（Bridge.kt:58），比较身份 jwAuthIdentity 取磁盘 jiaowu_user，两者来源不同。于是存在确认 A 却清理 B 的路径（登录 B 在 getState 读取中途提交，返回 jwUser=A、jwAuthIdentity=B、jwAuthEpoch=e2，确认复核只看 jwUser 时全部通过，条件清理随后删除 B），以及同账号重新登录在 getState 读取中途提交、新代际号被读进旧确认的路径。第 6.3 节证明的前提「EE 来自 B 提交之前的快照」在快照非原子时不成立。rev6 作如下修订。

**一致性快照（新增，原生侧）：** 新增一个原生一致性快照读取（建议名 getJwAuthSnapshot，名称实施时定），作为恢复流程分支判定、确认展示与期望值来源的唯一权威读数：

1. 快照在 persistLock 内一次性读取并组装，读取期间 commitLogin、commitClear、writeAuthIfNoPending、迁移写入都不能插入（它们都在 persistLock 内执行，F5–F7、F12）。因此快照内各字段必然属于同一个持久化状态，不存在「身份是提交前、代际号是提交后」的混合。
2. 快照至少包含：磁盘身份 jwAuthIdentity（jiaowu_user）、代际号 jwAuthEpoch、原生 pending（P）、persistenceUnconfirmed（U）、迁移状态（第 4.5 节）。U 是内存字段、P 由 hasPending() 读取，二者必须在同一次快照组装时读取，不得由 JS 分别取自不同次 getState 拼接。（U 与磁盘状态之间仍可能因 commit() 失败而短暂不一致，按第 7 节 fail-closed 处理，本文不改变。）
3. 快照不要求获取 jwAuthBusy：getState 不检查 jwAuthBusy，登录进行中时快照仍可读，读到的是登录提交前或提交后的完整状态，二选一，不混合。登录是否进行中不由快照判定；条件清理入口的 busy/state_changed 判定不变。快照之后状态仍可能变化，安全性由原生在互斥内的复核保证，而不是由快照保证。
4. 快照读取失败或字段不可读时，快照整体标记为不可用（对应 rev5 分支 1B 的 UNKNOWN 处理），不得返回部分字段供 JS 拼凑判定。身份/代际号的细粒度读取状态表达属于 P2-4 未裁决范围，本文只要求「不可用则整体不可用」，不预设其字段形态。
5. 迁移失败标记置位，或代际号不可信时（第 4.5 节），jwAuthEpoch 返回 null，不返回内存中可能存在的未确认值。

**展示身份与权威身份统一：**

1. 恢复流程的分支 3/4 判定、确认界面展示的「当前账号」、expectedIdentity，三者必须使用同一个权威身份值，即一致性快照的 jwAuthIdentity。禁止判定用 jwUser、清理比较用 jwAuthIdentity 的双源做法。
2. jwUser（chaoxing.userName）只可作为辅助展示信息，且必须与权威身份同时呈现其区别（验收 N26）；当 jwUser 与 jwAuthIdentity 不一致且无法由 web-unverified 规则解释时，按 UNKNOWN 处理：保持门控、禁止条件清理、只允许重新读取，不得仅提示用户区分后继续。
3. web-unverified 仍是普通权威身份参与比较（第 5.4 节不变）；网页登录后同一进程内 chaoxing.userName 是用户输入的学号（JwWebLogin.kt:127-128），而磁盘 jiaowu_user 是 "web-unverified"（JwWebLogin.kt:124），确认界面展示文案必须让用户知道原生比较的是该磁盘身份，不是界面上可能出现的输入学号。

### 4.5 升级迁移（旧数据没有代际号）

**60c5064 代码事实：**
- commit() 的实现位于 Android 平台，不在本仓库。60c5064 的代码在 commit() 返回 false 后没有任何回滚内存偏好的逻辑：writePending、commitLogin、commitClear 失败时只返回 false 或 FAILED（CryptoStore.kt:115-119、131-133、145-147）。因此应用代码**不能排除**「commit() 返回 false 后，当前进程内存中的 SharedPreferences 已经包含本次写入」；也**不能**由应用代码证明内存一定已更新。本文按「内存可能已更新」保守处理。
- hasPending() 只检查 prefs.contains(KEY_JW_TX_PENDING) || prefs.contains(KEY_JW_LOGOUT_PENDING)，异常时返回 true（CryptoStore.kt:170-172）。它读取的是当前进程的偏好状态，不区分该状态是否已确认落盘；它不读取 jw_auth_epoch。
- persistenceUnconfirmed 是内存字段（CryptoStore.kt:383-385），由 markPersistenceUnconfirmed() 置位（387）。现有置位路径是：登录 pending 落盘失败（419）、登录任务入队失败（428）、登录提交 FAILED（CryptoStore.kt:203；JwWebLogin.kt:139、146）、退出 pending 落盘失败（459）、退出清理 FAILED（480）、退出任务入队失败（487）、写回任务入队失败（531）。清除路径是：退出清理 COMMITTED（476）、当前事务登录提交成功 onTxCommitted（202、501-503）。
- 因此，如果迁移 commit() 失败时设置 persistenceUnconfirmed，getState 会返回 persistenceUnconfirmed=true（Bridge.kt:64），rev5 会分类为分支 1A，而 1A 允许权威清理。这正是复审指出的问题。

**修订后的迁移规则：**
**迁移触发点（rev6 定死，P1-2）：** 删除 rev5「getState 是否也触发迁移由实施时决定」的开放项。一致性快照读取（及 getState 中供恢复流程使用的字段）必须在 persistLock 内完成迁移判定：需要迁移则当场迁移，迁移失败标记置位则当场重试。理由：分支 4 确认界面需要非空 jwAuthEpoch 才能形成期望值；若快照不迁移，旧数据用户永远拿到 null，条件清理入口按 C1 返回 state_unknown，分支 1B 只允许重读，重读又不迁移，永久死锁。迁移只在 jw_auth_epoch 确认缺失（键不存在）、jiaowu_user 存在时触发；键存在但读取异常时不触发迁移、不得覆盖写入新 UUID，快照按不可用处理（state_unknown）。「缺失」与「不可读」必须区分，不得用同一个 null 混同后触发覆盖。

**迁移状态机（rev6 新增）：**

| 阶段 | 快照返回 | 条件清理入口 | JS 行为 |
| --- | --- | --- | --- |
| 未迁移（旧数据，首次快照） | 快照内先迁移；成功后返回新代际号 | 以迁移后状态判定 | 正常分类 |
| 迁移成功 commit()=true | jwAuthEpoch=本次写入的 UUID | 正常判定 | 正常分类 |
| 迁移 commit()=false/异常 | jwAuthEpoch=null，标记置位；P/U 不因迁移失败改变 | state_unknown（C12/C13） | 分支 1B，只重读 |
| 标记置位，后续快照 | 快照内重试迁移；成功才返回新 UUID 并清标记，失败仍 null | 同上 | 分支 1B，只重读 |
| 标记置位期间登录/清理同 editor 写新代际号且 commit()=true | 返回该次确认落盘的代际号，清标记 | 正常判定 | 正常分类 |
| 进程重启后 | 标记为 false，按磁盘实际内容重新判定：键在则用，缺失则迁移 | 同左 | 正常分类 |

不变式：迁移未完成（标记置位或本次迁移失败）时，快照不得报告看似正常、可授权清理的状态——jwAuthEpoch 必须为 null，且不得用内存中可能存在的未确认 UUID 填充。迁移失败不置 persistenceUnconfirmed、不写 pending、不进分支 1A（不变）。

**迁移与退出清理/登录并发（rev6 新增）：** 迁移写入在 persistLock 内，与 commitLogin、commitClear、条件清理复核串行，不存在迁移与清理同时改代际号的交错。迁移不获取 jwAuthBusy：登录进行中触发迁移时，迁移写入的 UUID 会被随后登录提交在同一 editor 中覆盖为登录的新 UUID；快照在迁移后、登录提交前读到的 (A, e_mig) 与登录提交后的 (B, e2) 不匹配，条件清理被拒绝，安全；反之登录先提交，快照读到完整新状态。pending 存在期间快照触发迁移时，迁移只新增代际号键，不改凭证与 pending，不影响分支 1A 的权威清理路径；条件清理入口仍按 C2/C12 优先级返回，不因迁移成功而授权清理。迁移期间进程被杀时，重启后按磁盘实际内容判定，不依赖重启前标记。
- **新增进程内迁移失败标记**（建议名 epochMigrationFailed，内存布尔值，不落盘，重启后为 false）。它与认证事务的 persistenceUnconfirmed 是两个独立状态：
  - 迁移 commit() 返回 false 或抛出异常：置位 epochMigrationFailed。**不**调用 markPersistenceUnconfirmed()，**不**写 pending，**不**修改凭证。
  - 标记置位期间，即使内存中 prefs.contains(jw_auth_epoch) 为 true，也**不得**把该代际号当作可信。contains() 只反映当前进程内存中的偏好状态；迁移 commit() 失败后，内存可能已包含未确认落盘的 UUID（见上）。
  - 标记置位期间，getState 的 jwAuthEpoch 返回 null；条件清理返回 state_unknown（第 5.4 节 C12），JS 进入 rev5 分支 1B。迁移失败**不**返回 native_pending，**不**进入分支 1A。
  - 重试（rev6 改为强制）：标记置位期间，每次一致性快照读取都必须在 persistLock 内重试迁移（重新生成 UUID、commit() 写入、不依据 contains() 判断是否需要重试）。只有重试的 commit() 返回 true，才清除标记，并把本次 commit() 返回 true 所写入的 UUID 作为可信代际号。重试再次失败则保持标记，快照保持 jwAuthEpoch=null。重试频率即快照频率，不另设定时重试；持续失败时保持 state_unknown，fail-closed。
  - 标记的进程级语义（rev6 新增）：epochMigrationFailed 必须是进程级状态（与 jwAuthBusy 同级的 companion/静态状态），不得是 CryptoStore 实例字段。CryptoStore 会被多处新建，实例字段会在 Activity 重建或新建实例后错误清零，并可能把未确认 UUID 当作可信。实施时须在代码审查中确认其声明位置。
  - 标记置位期间，如果某次登录或清理在同一 editor 中写入新代际号且 commit() 返回 true，也可以清除标记，因为该次成功提交已确认新代际号落盘。该次 commit() 失败则不影响标记。
- 迁移只新增键，不修改凭证和 pending。
- **进程重启：** epochMigrationFailed 是内存值，重启后为 false。重启后 SharedPreferences 从持久化存储重新加载，按实际持久化状态判断：键存在且可读则使用；键缺失且 jiaowu_user 存在则重新迁移。重启前迁移 commit() 失败或进程被杀时，磁盘上是否存在该键**未知**，只能以重启后读到的内容为准。
- 迁移生成的新 UUID 与任何此前 JS 持有的期望值都不同（此前不存在期望值），不会造成误匹配。
- 迁移失败标记不落盘，所以它只保护当前进程；跨重启的保护来自重启后重新读取持久化状态，而不是来自该标记。

### 4.6 持久化失败、写入中断与强停

| 情形 | 磁盘可能状态 | 处理 |
| --- | --- | --- |
| 登录 commit() 返回 false | 未知：可能全部未写，也可能已写 | 同一进程：persistenceUnconfirmed=true（CryptoStore.kt:203），条件清理拒绝。重启后内存标志丢失（F14），依赖磁盘 pending；pending 仍在则 fail-closed；pending 不在且凭证与代际号来自同一次 commit()，按一致状态处理 |
| 清理 commit() 返回 false | 同上 | 同一进程置 persistenceUnconfirmed=true（CryptoStore.kt:480）；条件清理拒绝 |
| commit() 过程中进程被杀 | 未知 | 重启后按磁盘实际内容判断 |
| 强停发生在登录 pending 已写、凭证未提交 | pending 在，凭证仍为旧账号，代际号仍为旧值 | 重启后门控；启动自动恢复按 rev5 处理 pending |
| 强停发生在凭证与代际号提交之后 | 新账号与新代际号都在 | 旧确认携带旧代际号，条件清理拒绝 |
| 迁移 commit() 返回 false | 未知：代际号可能已写，也可能未写；内存中可能已有该键 | 同一进程：置位 epochMigrationFailed，不置 persistenceUnconfirmed，不写 pending；代际号不可信；条件清理返回 state_unknown，JS 进入分支 1B，不进入 1A |
| 迁移期间进程被杀或强停 | 未知 | 重启后 epochMigrationFailed 为 false，按磁盘实际内容重新判断：键存在则使用，缺失则重新迁移 |

**原则：内存状态不作为跨重启的持久化证据。** 重启后只依据磁盘上的 pending、凭证和代际号。

---

## 5. 原子条件清理

### 5.1 新增原生入口（提议，未授权）

建议在 Bridge.kt 新增方法，例如：

    jwConditionalLogout(cbId: String, expectedIdentity: String, expectedEpoch: String)

- expectedIdentity 与 expectedEpoch 来自用户确认界面所依据的那一次 getState 返回的 jwAuthIdentity 与 jwAuthEpoch。
- JS 只原样传递，不生成、不修改、不判断代际号。两个期望值必须来自**同一次** getState 调用，不得分别取自两次读取，也不得在调用前重新读取替换（验收 N12、N25）。
- expectedIdentity 取该次 getState 的 jwAuthIdentity（磁盘身份），不取展示用的 jwUser（第 4.4 节）。
- 期望值绑定确认快照（rev6 新增）：expectedIdentity / expectedEpoch 必须来自生成确认界面展示值的那一次一致性快照。确认后复读只用于提前发现可见变化：复读本身也必须是一次一致性快照（第 4.4 节），不得分多次读取拼接，否则同账号重登时复读可能读到旧代际号而漏报变化；复读必须同时校验权威身份与代际号均未变化（只校验 jwUser 或只校验身份不足）；任一变化则放弃本次确认、重新分类，不得用复读的新值替换期望值后继续调用条件清理。复读漏报不直接造成误删（原生复核仍决定），但会削弱提前发现变化的作用，故同样按一致性快照要求。
- 原子快照不等于原子清理（rev6 新增）：快照之后、条件清理复核之前状态仍可变化，安全性继续由方案 B 保证——jwAuthBusy 内、persistLock 内复核 (I, E) 与 (EI, EE)，匹配后同临界区写 pending 并确认入队，FIFO 任务删除。快照修订只保证期望值本身对应一个真实存在过的单一状态，且与用户确认所见一致。

### 5.2 原生执行步骤（方案 B）

**60c5064 现有退出流程：**
- Bridge.jwLogout 先 tryBeginJwAuth()，失败则返回（Bridge.kt:347-349），然后调用 store.jwLogoutTx（374），终态经 finish 回调，并在 finally 中释放互斥（355-371）；准入抛异常时 finish("submit_failed")（386-388）。
- AuthSession.logout 在 admissionLock 内执行（CryptoStore.kt:449）：生成 txId，同步 writePending（451；writePending 在 persistLock 内 commit()，115-119）。pending 写入失败：置 persistenceUnconfirmed，终态 failed，不推进 gen，不清理（458-463）。
- pending 成功后，在 synchronized(guard) 内推进 gen、owner=null（464-466），然后 io.execute 把清理任务放入 FIFO（468）。入队抛异常：置 persistenceUnconfirmed，终态 submit_failed（486-488）；注释说明此时 pending 保留（441）。**因此入队可能失败**，失败后 pending 保留，跨重启 fail-closed。
- FIFO 任务执行时：gen 已被取代则终态 superseded（469-470）；否则执行 cleanup（472）。cleanup 即 clearJwCredentials → commitClear，在 persistLock 内、同一 editor 中删除凭证键和 pending，单次 commit()（Bridge.kt:377；CryptoStore.kt:137-149、223-228）。COMMITTED：persistenceUnconfirmed=false，终态 success（475-477）；SUPERSEDED：superseded（474）；其他：persistenceUnconfirmed=true，cleanup_failed（479-482）。
- 所以 pending 写入与实际删除发生在不同时间、不同线程，persistLock 在 writePending 返回时已释放（115-119），不会一直持有到 FIFO 删除。

**修订后的条件清理步骤（方案 B）：**
1. 参数检查：expectedIdentity、expectedEpoch 为空或非法，返回 state_unknown，不获取互斥，不清理。
2. 获取认证互斥：tryBeginJwAuth() 失败，返回 busy，不清理。
3. 进入条件退出准入，按现有锁顺序 admissionLock → persistLock（449、451）获取两把锁。**不得**在已持有 persistLock 时再获取 admissionLock，否则与现有 admissionLock → persistLock 顺序相反，可能死锁。
4. 在 persistLock 内读取：进程内迁移失败标记、hasPending()、persistenceUnconfirmed、磁盘 jiaowu_user、磁盘 jw_auth_epoch，按第 5.4 节状态表判定。
5. 判定为拒绝（C2–C8、C12 等）：不写 pending，释放 persistLock 与 admissionLock，在返回结果后释放 jwAuthBusy，不清理。
6. 全部匹配（C9）：在**同一 persistLock 临界区内**写入退出 pending（commit()），然后推进 gen、owner=null，并把清理任务放入 FIFO io。
7. 在释放 persistLock 之前，确认 FIFO 清理任务已成功入队，即 io.execute 正常返回、未抛异常（对应 468、486-488）。
   - pending 写入失败：沿用 458-463，终态 failed，不入队，不清理；释放锁后释放 jwAuthBusy。
   - 入队失败：沿用 486-488，pending 保留，persistenceUnconfirmed=true，终态 submit_failed，不清理；释放锁后释放 jwAuthBusy。
   - 锁顺序说明：推进 gen 在现有实现中位于 synchronized(guard) 内（464-465）。若条件准入在持有 persistLock 时进入 guard，顺序为 persistLock → guard。已核对 CryptoStore.kt 中 guard 内的路径（389、422-432、464-491、495-539）都没有在 guard 内获取 persistLock，注释也说明 guard 内禁止磁盘 I/O（287）。FIFO 任务可能在入队后、persistLock 释放前开始执行并等待 persistLock；准入线程不等待 FIFO 任务完成，因此不会互相等待。实施时必须保持这些约束。
8. 入队成功后释放 persistLock 与 admissionLock。**jwAuthBusy 继续保持**，直到 FIFO 清理任务经终态回调返回 success、superseded 或 cleanup_failed，再按 Bridge.kt:355-371 的「恰好一次」模式释放。
9. **实际凭证删除发生在之后的 FIFO 清理任务中**，不在第 4–7 步的 persistLock 临界区内。该任务在 FIFO 线程上自行获取 persistLock，执行 commitClear：在同一 editor 中删除凭证键、删除本事务 pending、写入新代际号，单次 commit()。pending 不属于本事务时返回 SUPERSEDED，不删除（139）。
10. 清理成功后的内存会话清除与 Cookie 清理沿用 Bridge.kt:378-382；Cookie 仍是 best-effort。

**三种机制的职责：**
- **persistLock：** 只保证单次持久化操作之间串行。第 4–7 步中，复核、pending 写入和入队确认在同一临界区内；FIFO 删除时它被再次获取。它不跨线程持有。
- **pending 栅栏：** pending 写入成功后，普通认证键写回在 persistLock 内发现 pending 存在即拒绝（writeAuthIfNoPending，CryptoStore.kt:151-153）。它保护 pending 写入之后、清理完成之前的区间（第 6.4 节）。
- **jwAuthBusy：** 排除密码登录、网页登录和其他退出在整个条件清理期间开始（Bridge.kt:182、347；JwWebLogin.kt:44）。它从第 2 步保持到终态。

**pending 写入顺序：** 现有退出事务在准入时先 commit() 写 pending（CryptoStore.kt:451）。条件清理必须在写入 pending 之前完成复核，否则复核失败时已经写入 pending，会改变门控状态。因此需要在 CryptoStore.kt 内提供先复核、匹配后再写 pending 的条件退出准入路径，不能直接复用先写 pending 的 jwLogoutTx。这需要修改 CryptoStore.kt，属于未来实施范围，未授权。

### 5.3 JS 可见结果与 JS 行为

| 原生结果 | 含义 | JS 行为 |
| --- | --- | --- |
| ok: true，result: "cleared" | 条件匹配，清理已提交 | 按 r6/rev5 恢复成功规则：复读 getState，两原生字段有效且为 false 后删除 JS 意图并解除门控 |
| ok: false，result: "state_changed" | 身份或代际号已变化 | 不清理，保持门控，不删除 JS 意图；重新 getState，按 rev5 分支 1A/1B/2/3/4 重新分类；仍为分支 4 时重新展示当前账号并要求重新确认 |
| ok: false，result: "state_unknown" | 参数非法、读取异常、代际号缺失或不可信、进程内迁移失败标记置位 | 进入 rev5 分支 1B：保持门控，不调用任何清理，只允许重新读取状态。**不得**因此进入分支 1A 或调用无条件 jwLogout |
| ok: false，result: "busy" | 认证互斥被登录或退出占用 | 保持门控，不清理；提示稍后重新读取状态；不自动重试清理 |
| ok: false，result: "native_pending" | 原生 pending 或**认证事务的** persistenceUnconfirmed 为 true，且迁移失败标记未置位 | 转入 rev5 分支 1A，由 1A 权威路径处理。迁移失败不会产生此结果 |
| ok: false，result: "no_credentials" | 原生已无凭证 | 按 rev5 分支 2 处理：复读确认后只删除 JS 意图 |
| ok: false，清理失败、入队失败或被取代 | 退出 pending 已写，但清理未确认成功或任务未入队 | 与现有 jwLogout 失败相同：保留意图和门控；pending 保留时按 rev5 的 pending 规则处理 |

**禁止降级：** JS 收到任何非 cleared 结果时，不得改为调用无条件 jwLogout 重试。原生拒绝时不执行任何清理。

### 5.4 条件清理完整状态表

记号：P=原生 pending（hasPending()），U=认证事务的 persistenceUnconfirmed，M=进程内迁移失败标记 epochMigrationFailed，I=磁盘 jiaowu_user，E=磁盘 jw_auth_epoch，EI/EE=JS 传入的期望身份与期望代际号。第 4 步的读取都在认证互斥、admissionLock 与 persistLock 内完成；匹配后的实际删除在之后的 FIFO 任务中完成（第 5.2 节）。

| 行 | 互斥 | 参数 | P / U | I | E | 比较 | 原生结果 | 是否清理 | JS 后续 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C0 | 获取失败 | — | — | — | — | — | busy | 否 | 保持门控，稍后重新读取 |
| C1 | 已获取 | EI 或 EE 为空、非法 | — | — | — | — | state_unknown | 否 | 分支 1B |
| C2 | 已获取 | 合法 | M=false，且 P=true 或 U=true | 任意 | 任意 | — | native_pending | 否 | 分支 1A |
| C3 | 已获取 | 合法 | 读取异常 | — | — | — | state_unknown | 否 | 分支 1B |
| C4 | 已获取 | 合法 | P=false，U=false | 读取异常 | — | — | state_unknown | 否 | 分支 1B |
| C5 | 已获取 | 合法 | P=false，U=false | 任意 | 缺失或读取异常 | — | state_unknown | 否 | 分支 1B |
| C6 | 已获取 | 合法 | P=false，U=false | 不存在 | 有效 | — | no_credentials | 否 | 分支 2 |
| C7 | 已获取 | 合法 | P=false，U=false | 存在，I ≠ EI | 有效 | 身份不同 | state_changed | 否 | 重新读取并重新分类 |
| C8 | 已获取 | 合法 | P=false，U=false | 存在，I = EI | E ≠ EE | 同账号但代际号不同（同账号重新登录、退出后重登） | state_changed | 否 | 重新读取并重新分类 |
| C9 | 已获取 | 合法 | P=false，U=false | 存在，I = EI | E = EE | 全部匹配 | 执行条件清理；commit() 成功则 cleared | 是 | 按恢复成功规则复核 |
| C10 | 已获取 | 合法 | 同 C9 | 同 C9 | 同 C9 | 全部匹配 | 清理 commit() 失败、退出 pending 写入失败或 FIFO 入队失败 | 尝试过或未开始，未确认成功 | 保留意图和门控 |
| C11 | 已获取 | 合法 | 同 C9 | 同 C9 | 同 C9 | 全部匹配 | 退出事务被取代（superseded） | 否 | 保持门控，重新读取 |
| C12 | 已获取 | 合法 | M=true（无论 P、U、内存中是否存在 jw_auth_epoch） | 任意 | 不可信 | — | state_unknown | 否 | 分支 1B：保持门控，不调用任何清理，只重新读取；不进入 1A |
| C13 | 已获取 | 合法 | M=false | 任意 | 迁移 commit() 失败，本次置位 M | — | state_unknown | 否 | 同 C12 |

C3–C11 均以 M=false 为前提。C12 的优先级高于 C2：迁移失败标记置位时，即使同时存在 P 或 U，条件清理入口也返回 state_unknown，不返回 native_pending。rev5 启动分类和其他分支不受本文改变；条件清理入口本身不会因为迁移失败而授权清理。

比较规则：严格字符串相等，不做大小写、空白或类型转换。"web-unverified" 作为普通身份参与比较；它不能证明真实身份，所以 rev5 分支 4 对 web-unverified 仍要求用户显式确认，但代际号可以判断确认之后是否发生了新的登录提交。

### 5.5 与 rev5 恢复分支的对应关系

| rev5 分支 | rev5 行为 | 本设计 |
| --- | --- | --- |
| 1A（P=true 或 U=true） | 权威 jwLogout | **不变**，仍为权威清理。pending 或未确认状态下，jwLogin 与网页登录在入口被拒绝（Bridge.kt:178-181；JwWebLogin.kt:38-41），不会有新账号在此期间提交 |
| 1B（UNKNOWN） | 保持门控，只重新读取 | **不变**，不调用任何清理 |
| 2（无凭证） | 不调用 jwLogout，复读后删除 JS 意图 | **不变** |
| 3（不同新账号） | 不调用 jwLogout，只保留当前账号 | **不变** |
| 4 选项 1（保留当前账号） | 不调用 jwLogout | **不变** |
| 4 选项 2（显式确认退出当前账号） | 确认后复读，通过后调用无条件 jwLogout | **改为调用 jwConditionalLogout**，携带确认界面依据的一致性快照的 jwAuthIdentity 与 jwAuthEpoch；确认后复读保留且本身须为一致性快照，同时校验身份与代际号，用于提前发现可见变化，安全性由原生复核保证 |
| 启动自动恢复 | 只在 P 或 U 为 true 时尝试（rev5 文档 5.3） | **不变**，属于 1A |
| 正常退出按钮 | 无条件 jwLogout | **不变** |

因此只有分支 4 选项 2 的清理调用变为条件清理。

### 5.6 对 D1/D3 的影响

rev5 结论：纯 JS 无法区分 D1（旧账号 A 在 pending 写入前被杀，旧凭证仍在）与 D3（A 退出后重新登录 A）（rev5 文档 13.4、13.8 第 1 项）。持久化代际号提供了区分依据：如果 JS 意图在退出点击时记录当时的 jwAuthEpoch（写入同一键 jw_logout_pending 的载荷，不需要新 JS 键），重启后 D1 的磁盘代际号仍等于记录值，D3 因重新登录而不同。但这依赖 JS 意图本身已落盘；JS 意图经 apply() 写入（F28），未落盘时记录也不存在。

因此本文**不改变 rev5 的 D1/D3 处理**：分支 4 仍要求用户显式二选一。代际号的作用是：即使用户选择清理，确认之后发生的同账号重新登录也会因代际号不同而被原生拒绝。是否进一步用代际号自动区分 D1/D3，需要单独设计与审查，不在本文范围。

---

## 6. 统一认证互斥

### 6.1 参与者

| 操作 | 获取 | 释放 | 获取失败 |
| --- | --- | --- | --- |
| 密码登录 jwLogin | Bridge.kt:182 | Bridge.kt:218（任务 finally）、224（准入异常） | 183-184 返回失败 |
| 网页登录 | JwWebLogin.kt:44 | JwWebLogin.kt:142（FIFO 任务 finally）、147（启动失败）、192（close，含失败、取消、返回键） | 45-46 返回失败 |
| 退出 jwLogout | Bridge.kt:347 | Bridge.kt:369 | 348-349 返回失败 |
| 条件清理（提议） | 同一 tryBeginJwAuth() | 拒绝、pending 写入失败或入队失败时，返回结果后释放；入队成功后保持到 FIFO 清理任务的终态回调，恰好一次 | 返回 busy |

### 6.2 异常退出

- **进程被杀：** jwAuthBusy 是内存 AtomicBoolean（CryptoStore.kt:285），进程重启后为 false。磁盘 pending 若已 commit()，重启后由冷启动和启动分类 fail-closed 处理（F25）。
- **Activity 销毁：** onDestroy 没有释放 jwAuthBusy 或关闭网页登录的代码（MainActivity.kt:139-147）。如果网页登录在 Activity 销毁时仍持有互斥，同一进程内后续登录和退出可能持续被拒绝，直到进程结束。这是 60c5064 的既有行为，运行时表现**未知**。条件清理在这种情况下得到 busy，保持门控，不会误清理。本文不修改这一行为。
- **回调丢失：** 原生已完成但 JS 未收到回调时，JS 保持门控（rev5 场景 D）。条件清理同样如此。

### 6.3 证明：条件清理路径上不存在「登录 B 已提交、旧清理意图随后删除 B」的窗口

条件清理携带的期望值为 (EI, EE)，来自用户确认界面所依据的快照。

**前提：**
- P1：密码登录、网页登录、退出、条件清理都先获取 jwAuthBusy，并在提交完成之后才释放（F18、F21、F23、6.1）。
- P2：每次成功提交新认证状态（密码登录、网页登录）都在同一 commit() 中写入新的 UUID 代际号（4.3）。
- P3：每次成功清理都在同一 commit() 中写入新的代际号（4.3）。
- P4：条件清理持有 jwAuthBusy，在同一 persistLock 临界区内读取 I、E 并比较，匹配后在该临界区内写入退出 pending，并在释放 persistLock 前确认 FIFO 清理任务已入队；jwAuthBusy 保持到该任务终态。实际删除由该 FIFO 任务在其自行获取的 persistLock 内执行 commitClear，且只在 pending 仍属于本事务时删除（5.2；CryptoStore.kt:137-139）。
- P4a：pending 写入成功后，普通认证键写回被 pending 栅栏拒绝（CryptoStore.kt:151-153）；其他登录或退出不能开始，因为 jwAuthBusy 仍被持有，且 pending 存在时登录入口被拒绝（Bridge.kt:178-181；JwWebLogin.kt:38-41）。
- P4b：进程内迁移失败标记置位，或代际号不可信时，条件清理返回 state_unknown，不进入删除（4.5；5.4 C12、C13）。
- P5：同一 editor 的一次 commit() 多键一起生效。**这是平台假设，不是应用代码已证明的保证**（3.2、7.3）。
- P6：单进程（F27）。
- P7（rev6 新增）：期望值 (EI, EE) 来自一次一致性快照（第 4.4 节），且确认展示的账号就是 EI。快照在 persistLock 内组装，登录提交也在 persistLock 内更换 (I, E)，二者有确定先后：快照整体在 B 提交前（EI=A、EE=e1，复核时 E=e2 不匹配）或整体在 B 提交后（展示与期望值都是 B，不存在「确认 A」）。同账号重新登录同理，不存在 (A, e_new) 混入旧确认的路径。P7 当前不成立（getState 非原子），需实施第 4.4 节快照后才成立；在此之前风险 7 保持开放。

**证明：**
1. 设登录 B 已经提交。由 P1，B 的提交发生在 B 的登录持有 jwAuthBusy 期间。
2. 条件清理必须先获取 jwAuthBusy 才能复核。互斥同一时刻只被一个操作持有（CryptoStore.kt:38），所以条件清理获取互斥的时刻，要么在 B 登录释放之后，要么在 B 登录获取之前，要么 B 登录仍持有。
3. **情形一：B 登录释放之后。** 由 P2、P5，B 提交后磁盘代际号是 B 的新 UUID。EE 来自 B 提交之前的快照，对应该快照时的认证状态。该状态之后经过了 B 的提交，代际号已更换；即使 B 与 A 是同一账号，代际号也不同。因此 E ≠ EE，返回 state_changed，不删除。身份不同时 I ≠ EI，同样拒绝。
4. **情形二：B 登录获取之前。** 条件清理持有互斥期间完成复核、写入退出 pending 并确认清理任务入队；由 P4a，此后到 FIFO 删除完成之间，凭证身份不会被普通写回改变，也不会有新登录提交；FIFO 任务删除的是复核时匹配的凭证。终态后释放互斥；B 登录只能在之后获取互斥。复核匹配时删除的是确认时状态对应的凭证；B 随后正常登录并写入新代际号。复核不匹配时拒绝，不删除。
5. **情形三：B 登录仍持有互斥。** 条件清理获取失败，返回 busy，不删除。
6. 所以在条件清理路径上，不存在「B 已提交，携带旧期望值的条件清理随后删除 B」的窗口。

**证明依赖、但当前代码不满足的条件：**
- P2、P3 当前不成立：60c5064 没有持久化代际号。需要修改冻结的 CryptoStore.kt，并决定是否新增键。
- P4 当前不成立：现有 jwLogout 不接收期望值，也不复核（Bridge.kt:346-389）。
- 证明只覆盖**条件清理路径**。rev5 分支 1A 和正常退出按钮仍调用无条件 jwLogout，不在证明范围内。
- 如果存在不经过 jwAuthBusy 就建立新认证状态的路径，P1 不成立。已核对：persistJwLogin 由 jwLogin 和网页登录调用；putJwAuth 只写 Cookie（F7、F19、F26）。本文没有做穷尽审计。
- 期望值必须确实来自确认界面依据的那次 getState。如果 JS 在调用前重新读取并替换期望值，就会把新状态当成已确认状态。实施时必须禁止这种替换（验收 N12）。

### 6.4 其他交错

- **Cookie 写回：** 不获取 jwAuthBusy，但在 persistLock 内写入（F7），与条件清理的复核和 pending 写入串行。分三种情况：
  - **复核之前已经入队、并在复核取得 persistLock 之前执行的写回：** 只更新同一账号的 Cookie，不改 jiaowu_user，也不改代际号（4.3），不影响身份与代际号比较。
  - **复核之前已经入队、但在 pending 写入之后才执行的写回：** 任务体调用 putJwAuth → writeAuthIfNoPending，在 persistLock 内发现 pending 存在即返回 false（CryptoStore.kt:151-153、236-238），不写入。KbSync 的任务体还先检查 hasPending()（KbSync.kt:130）。
  - **pending 写入之后才尝试入队的写回：** 条件清理在 pending 写入后推进 gen（对应 CryptoStore.kt:465），enqueueIfCurrent 在 guard 内要求 gen 与 owner 匹配（526-528），旧 gen 的写回被拒绝入队。
  
  pending 写入与 writeAuthIfNoPending 的检查和写入都在 persistLock 内，因此二者有确定先后：写回先取得锁则在 pending 之前完成；pending 先写入则写回被拒绝。这是 A5 既有机制，本文不改变。pending 写入 commit() 失败时磁盘结果未知，但此时不入队清理（458-463），条件清理不会删除凭证。
- **网页登录跨回调持有互斥：** 网页登录打开期间一直持有互斥（JwWebLogin.kt:43），条件清理得到 busy。

---

## 7. 持久化协议

### 7.1 apply() 与 commit() 的可靠性边界

| 写入 | 方式 | 位置 | 可靠性 |
| --- | --- | --- | --- |
| put / clear（含 JS secureSet / secureDel） | apply() | CryptoStore.kt:71-77、267；Bridge.kt:291、294 | 只保证内存更新，磁盘异步；进程被杀可能丢失（CryptoStore.kt:80-82） |
| putSync / clearSync | commit() | CryptoStore.kt:84-88 | 同步写入，返回是否成功 |
| writePending | commit()，persistLock 内 | CryptoStore.kt:115-119 | 同步 |
| commitLogin | 单 editor 单 commit()，persistLock 内 | CryptoStore.kt:121-135 | 同步；多键同一次提交 |
| commitClear | 单 editor 单 commit()，persistLock 内 | CryptoStore.kt:137-149 | 同步；多键同一次提交 |
| writeAuthIfNoPending | commit()，persistLock 内 | CryptoStore.kt:151-163 | 同步 |

commit() 返回 false 或过程中进程被杀时，磁盘的确切结果无法从应用代码观察，**未知**。设计按「不确定」处理。

### 7.2 协议规则

1. 代际号只通过 commit() 写入，并只在与凭证同一 editor 的同一次 commit() 中更新（迁移除外，迁移只新增键）。
2. 代际号不经 apply() 写入。
3. 条件清理复核不使用跨重启保留的内存缓存作为证据；重启后只读磁盘。
4. **认证事务**的 commit() 返回 false：沿用现有处理，置 persistenceUnconfirmed=true（登录提交 CryptoStore.kt:203；退出清理 480）。条件清理在 U=true 且迁移失败标记未置位时返回 native_pending。
5. **迁移**的 commit() 返回 false：只置位进程内迁移失败标记 epochMigrationFailed，不置 persistenceUnconfirmed，不写 pending；条件清理返回 state_unknown（4.5；5.4 C12、C13）。
6. 重启后 persistenceUnconfirmed 与 epochMigrationFailed 都丢失（前者 F14，后者为内存值），此时依据磁盘 pending、凭证、代际号判断。
7. commit() 返回 false 后，当前进程内存中的偏好状态是否已包含本次写入，60c5064 的代码没有回滚逻辑，也没有说明（4.5）。因此不得仅凭 prefs.contains() 把代际号当作已确认落盘。

### 7.3 版本与凭证的先后问题

- 「版本已写、凭证未写」「凭证已写、版本未写」「两者之间被杀」：因为凭证与代际号在同一 editor 的同一次 commit() 中写入，按 P5 假设，不存在只有其中一个生效的持久化结果。
- 如果 P5 假设不成立（平台出现部分写入），重启后可能出现：
  - 代际号已更新、凭证仍为旧账号：旧确认的 EE 与新 E 不同，拒绝；新确认携带新 E 时，清理的是用户看到并确认的当前磁盘账号。
  - 凭证已更新为 B、代际号仍为旧值：若 B 与 A 身份不同，I ≠ EI，拒绝；若 B 与 A 是同一账号，无法靠身份区分，可能匹配。**这是 P5 假设失效时的残余风险**，与 A5 现有事务依赖的平台假设相同，列为未解决风险。

### 7.4 不确定状态的 fail-closed

- 迁移失败，或进程内迁移失败标记置位（即使内存中存在 jw_auth_epoch）：state_unknown，不进入分支 1A。
- 代际号缺失且无法完成迁移：state_unknown。
- 读取异常：state_unknown。
- pending 不可读：hasPending() 返回 true（F13），结果为 native_pending。
- 所有拒绝都不清理、不删除 JS 意图、不解除门控。

---

## 8. 时序图

### 8.1 B 登录在条件清理获取互斥前完成：拒绝

~~~mermaid
sequenceDiagram
    participant L as 已开始的 B 登录
    participant M as jwAuthBusy
    participant JS as 恢复流程（分支 4 选项 2）
    participant C as jwConditionalLogout
    participant S as secure_store
    L->>M: tryBeginJwAuth 成功
    JS->>S: getState 快照
    S-->>JS: I=A，E=e1
    Note over JS: 用户确认退出 A，期望值 (A, e1)
    L->>S: commitLogin：写入 B，E=e2（同一 commit）
    L->>M: endJwAuth
    JS->>C: jwConditionalLogout(A, e1)
    C->>M: tryBeginJwAuth 成功
    C->>S: persistLock 内读取 I=B，E=e2
    C-->>JS: state_changed（e2 不等于 e1）
    C->>M: endJwAuth
    Note over JS,S: B 未被清理；JS 保持门控，重新读取并重新分类
~~~

### 8.2 条件清理先获取互斥：清理 A，随后 B 登录

~~~mermaid
sequenceDiagram
    participant JS as 恢复流程（分支 4 选项 2）
    participant C as jwConditionalLogout
    participant M as jwAuthBusy
    participant S as secure_store
    participant L as B 登录
    JS->>C: jwConditionalLogout(A, e1)
    C->>M: tryBeginJwAuth 成功
    L--xM: tryBeginJwAuth 失败，返回「教务登录或退出进行中」
    C->>S: persistLock 内读取 I=A，E=e1，匹配
    C->>S: 同一 persistLock 内写入退出 pending，推进 gen，FIFO 入队清理任务
    Note over C,S: 确认入队成功后释放 persistLock；jwAuthBusy 继续保持
    S->>S: FIFO 任务自行获取 persistLock，commitClear 删除 A、删除 pending、写入 E=e3（同一 commit）
    S-->>C: 终态 success
    C-->>JS: cleared
    C->>M: endJwAuth
    L->>M: 用户再次登录 B，成功获取
    L->>S: commitLogin：写入 B，E=e4
    Note over JS,S: 清理发生在 B 提交之前；B 不受影响
~~~

### 8.3 同账号重新登录

~~~mermaid
sequenceDiagram
    participant JS as 恢复流程
    participant S as secure_store
    participant L as A 重新登录
    participant C as jwConditionalLogout
    JS->>S: getState：I=A，E=e1
    Note over JS: 用户确认退出 A，期望值 (A, e1)
    L->>S: commitLogin：写入 A，E=e5（新 UUID）
    JS->>C: jwConditionalLogout(A, e1)
    C->>S: 读取 I=A，E=e5
    C-->>JS: state_changed（身份相同，代际号不同）
    Note over JS,S: 新登录的 A 未被清理；只比较账号名无法做到这一点
~~~

### 8.4 持久化失败或强停

~~~mermaid
sequenceDiagram
    participant L as B 登录
    participant S as secure_store
    participant P as 进程
    participant C as 条件清理
    L->>S: commitLogin（B 与新代际号）
    S-->>L: commit 返回 false（磁盘结果未知）
    Note over L: persistenceUnconfirmed=true（内存）
    L->>C: 同一进程内条件清理
    C-->>L: 按 U=true 拒绝（native_pending）
    P->>P: 强停
    Note over S: 重启后 U 丢失；按磁盘 pending、凭证、代际号判断
    C->>S: 重启后读取磁盘
    alt pending 仍在
        C-->>C: native_pending，不清理
    else 代际号缺失或不可读
        C-->>C: state_unknown，不清理
    else 状态完整
        C-->>C: 按身份与代际号比较
    end
~~~

### 8.5 UNKNOWN 或不可读状态

~~~mermaid
sequenceDiagram
    participant JS as 恢复流程
    participant C as jwConditionalLogout
    participant S as secure_store
    JS->>C: jwConditionalLogout(EI, EE)
    C->>S: persistLock 内读取
    S-->>C: 读取异常，或代际号缺失
    C-->>JS: state_unknown
    JS->>JS: 进入分支 1B：保持门控，不调用任何清理，只允许重新读取状态
    Note over JS,C: 不得降级为无条件 jwLogout
~~~

### 8.6 迁移失败：只进入 state_unknown，不进入分支 1A

~~~mermaid
sequenceDiagram
    participant JS as 恢复流程
    participant G as getState
    participant S as secure_store（内存偏好 / 磁盘）
    participant C as jwConditionalLogout
    G->>S: 发现 jw_auth_epoch 缺失，迁移 commit() 写入新 UUID
    S-->>G: commit 返回 false（磁盘结果未知；内存中可能已有该键）
    Note over G: 置位 epochMigrationFailed；不置 persistenceUnconfirmed；不写 pending
    JS->>G: getState
    G-->>JS: jwAuthEpoch=null；persistenceUnconfirmed 不因迁移失败而变为 true
    JS->>C: 分支 4 选项 2：jwConditionalLogout(EI, EE)
    C->>S: persistLock 内读取，发现迁移失败标记置位
    C-->>JS: state_unknown
    JS->>JS: 分支 1B：保持门控，不调用任何清理，只重新读取状态
    Note over JS,C: 重试迁移的 commit() 返回 true 后才清除标记；重启后按磁盘实际内容重新判断
~~~

### 8.7 P0-1 跨账号：快照在 B 提交前（rev6 新增）

恢复流程快照读到 (A, e1)，展示并确认 A；B 登录随后提交 (B, e2) 并释放互斥；条件清理 (A, e1) 复核 I=B、E=e2，state_changed，B 不被清理，JS 保持门控重新分类。

### 8.8 P0-1 跨账号：快照在 B 提交后（rev6 新增）

B 登录提交 (B, e2) 后快照才读：展示与期望值整体为 B。不存在「界面确认 A、期望值是 B」的组合；用户若确认，确认的是 B 本人，属显式指令（第 11 节未解决风险 8 不变）。

### 8.9 P0-1 同账号重登与快照交错（rev6 新增）

A 重登提交与快照读取交错：快照在 persistLock 内组装，重登 commitLogin 也在 persistLock 内，二者有确定先后。快照先：(A, e1)，重登后 E=e_new，条件清理 state_changed，新凭证保留。重登先：快照整体 (A, e_new)，展示与期望值一致。不存在 (A, e_new) 混入 e1 时代确认的路径。

### 8.10 展示身份与权威身份不一致（rev6 新增）

内存 chaoxing.userName=A、磁盘 jiaowu_user=B（或反之）时，快照权威身份为 B；判定、展示、期望值都用 B，jwUser 仅作辅助且标注区别；无法用 web-unverified 解释的不一致按 UNKNOWN 禁止条件清理。确认 A 清理 B 的双源路径被切断。

### 8.11 迁移与确认交错（rev6 新增）

旧数据无代际号：首次快照内迁移成功，返回 (A, e_mig)，确认与期望值一致；迁移失败返回 (A, null) 且标记置位，JS 进分支 1B，不形成确认；后续快照重试成功后才可确认。不存在「确认界面无代际号、调用时才迁移」的死锁路径。

---

## 9. 测试与验收

### 9.1 模拟测试与真实原生保证的区别

- **Node 模拟测试**（如 tests/jw-login-recover-ui.js）只能验证 JS 分支、参数传递和结果处理。即使在 Node 中模拟锁或按顺序返回结果，也**不能**证明原生互斥、persistLock 串行或 commit() 原子性。
- **JVM 单元测试**（app/src/test，JUnit 4，app/build.gradle.kts:52-54）可以测试纯判定逻辑，例如条件清理的状态表判定。SharedPreferences 在 JVM 上需要替身，替身的原子性不代表 Android 平台行为。
- **真实原生保证**需要 Android 仪器测试或真机：真实 SharedPreferences、真实线程交错、真实强停与重启。60c5064 的文件列表中没有 androidTest 目录，是否新增由实施时决定。

### 9.2 验收项

以下均为未来实施后的验收要求；本文没有执行任何一项。

| 编号 | 验收项 | 源码位置（基线 60c5064；实施后为对应新代码） | 验证方法 |
| --- | --- | --- | --- |
| N1 | 代际号不使用内存 authVersion；没有新提交时，强停重启前后 jwAuthEpoch 一致 | CryptoStore.kt:379-381；Bridge.kt:61-63 | 真机：记录代际号，强停重启，再读取比较 |
| N2 | 密码登录成功提交后，代际号变为新 UUID | Bridge.kt:193-197；CryptoStore.kt:121-135 | 仪器测试或真机；日志只记录代际号是否变化，不记录账号或凭证 |
| N3 | 网页登录成功提交后，代际号变为新 UUID | JwWebLogin.kt:120-128 | 同上 |
| N4 | 正常退出、分支 1A 清理、条件清理成功后，代际号变为新 UUID | Bridge.kt:374-385；CryptoStore.kt:137-149 | 同上 |
| N5 | 登录失败、SUPERSEDED、pending 写入失败时代际号不变 | Bridge.kt:199-200、215-216；CryptoStore.kt:123、417-421 | JVM 单元（判定与存储替身）加仪器测试 |
| N6 | Cookie 写回后代际号不变 | Bridge.kt:255-258、264-268；KbSync.kt:129-131；CryptoStore.kt:151-163 | 仪器测试或真机 |
| N7 | A 到 B 交错（密码登录）：B 登录已开始未完成，确认 A 后 B 提交，再调用条件清理，结果为 state_changed，B 凭证仍在 | Bridge.kt:182-218；第 8.1 节 | 仪器测试：用可控延迟或测试钩子让 B 登录停在提交前；真机日志观察结果码。Node 模拟只能验证 JS 收到 state_changed 后的处理 |
| N8 | A 到 B 交错（网页登录）：同上 | JwWebLogin.kt:44、117-142 | 同上 |
| N9 | 同账号重新登录：确认 A 后 A 重新登录提交，条件清理返回 state_changed，新会话凭证仍在 | 第 8.3 节 | 仪器测试或真机 |
| N10 | 条件清理先获取互斥：期间发起的登录被拒绝；清理 A 后登录 B 成功 | 第 8.2 节 | 仪器测试 |
| N11 | 条件清理期间认证互斥被占用：返回 busy，不清理，门控保持 | CryptoStore.kt:38；Bridge.kt:347-349 | 仪器测试；Node 模拟验证 JS 处理 |
| N12 | JS 传递的期望值来自确认界面依据的同一次 getState，调用前不被重新读取替换 | index.html（rev5 分支 4 选项 2 确认流程） | Node 单元测试检查调用参数；代码审查 |
| N13 | 身份不同：返回 state_changed，不清理 | 第 5.4 节 C7 | JVM 单元（判定）加仪器测试 |
| N14 | 参数为空、代际号缺失、读取异常：返回 state_unknown，不清理，JS 进入分支 1B | 第 5.4 节 C1、C3-C5 | JVM 单元加 Node 单元 |
| N15 | 原生 pending 或 persistenceUnconfirmed 为 true：返回 native_pending，不在条件清理中清理 | CryptoStore.kt:170-172、384 | JVM 单元加仪器测试 |
| N16 | 任何拒绝结果之后，JS 都不调用无条件 jwLogout | index.html 恢复流程 | Node 单元测试 |
| N17 | 强停：在登录 pending 已写、凭证未提交时强停，重启后 pending 存在，条件清理不清理 | CryptoStore.kt:115-119；MainActivity.kt:54-79 | 真机：adb shell am force-stop 后重启，读取状态 |
| N18 | 强停：凭证与代际号提交后强停，重启后代际号为新值，旧期望值被拒绝 | 第 4.6 节 | 真机 |
| N19 | 写入中断：注入 commit() 返回 false，同一进程内条件清理拒绝；重启后按磁盘内容处理并记录实际结果 | CryptoStore.kt:131-133、145-147、203、480 | 仪器测试（需要可注入失败的存储替身或故障注入）；真实磁盘失败难以稳定复现，无法复现时如实记录 |
| N20 | 升级迁移：旧数据无代际号时生成并 commit() 写入；迁移 commit() 失败时置位进程内迁移失败标记，不置 persistenceUnconfirmed，不写 pending；条件清理返回 state_unknown，JS 进入分支 1B，不进入 1A，不调用无条件 jwLogout | 第 4.5、5.4 节 C12、C13；CryptoStore.kt:203、383-387、480；Bridge.kt:60、64 | 仪器测试（可注入 commit() 失败的存储）加 Node 单元（JS 收到 state_unknown 后的处理）；检查失败后 getState 的 persistenceUnconfirmed 与 jwLogoutPending 未因迁移失败改变 |
| N20a | 迁移失败后，即使内存中存在 jw_auth_epoch，也不把它当作可信；重试 commit() 返回 true 之前 jwAuthEpoch 为 null，条件清理保持 state_unknown | 第 4.5 节 | 仪器测试：注入失败后让内存保留该键，再次读取并调用条件清理 |
| N20b | 迁移失败后强停重启：按磁盘实际内容判断，记录重启后键是否存在；不依赖重启前的内存标记 | 第 4.5、4.6 节 | 真机或仪器测试；磁盘结果无法预知时如实记录 |
| N21 | 凭证与代际号在同一次 commit() 中更新：代码审查确认二者位于同一 editor | CryptoStore.kt:125-131、141-145 | 代码审查；仪器测试比较提交前后两个键 |
| N22 | 分支 1A、1B、2、3、4 选项 1、正常退出按钮行为与 rev5 一致 | rev5 文档第 13 节 | Node 单元测试加回归 |
| N23 | 复核在写入退出 pending 之前完成：拒绝时 pending 不被写入；复核、pending 写入和入队确认位于同一 persistLock 临界区；实际删除在 FIFO 任务中执行 | CryptoStore.kt:115-119、137-149、449-489 | 代码审查加仪器测试 |
| N24 | 验收报告区分 Node 模拟、JVM 单元、仪器测试和真机结果；模拟测试通过不得写成原生并发已保证 | — | 验收记录审查 |
| N25 | **实施前条件：** expectedIdentity 与 expectedEpoch 来自同一次 getState 调用，JS 原样传递，不分别取自两次读取，不在调用前重新读取替换 | 第 4.4、5.1 节；index.html 分支 4 选项 2 | Node 单元测试检查两次期望值来自同一返回对象；代码审查 |
| N26 | **实施前条件：** 网页登录写入 web-unverified 时，UI 区分展示身份（jwUser，可能是输入的学号）与原生比较用的磁盘身份（jwAuthIdentity）；expectedIdentity 取磁盘身份 | Bridge.kt:58；JwWebLogin.kt:124、127-128；第 4.4 节 | Node 单元测试加真机界面检查 |
| N27 | **实施前条件：** 复核前后已有 Cookie 写回任务的并发测试：复核前入队并在 pending 写入前执行的写回只改 Cookie；复核前入队但在 pending 写入后执行的写回被 pending 栅栏拒绝；pending 写入后旧 gen 的写回被拒绝入队 | CryptoStore.kt:151-153、236-238、465、526-528；Bridge.kt:255-258、264-268；KbSync.kt:129-131 | 仪器测试，用可控延迟安排写回任务执行时机；Node 模拟不能作为栅栏证据 |
| N28 | **实施前条件：** 单次 commit() 多键一致性仍是平台假设。验收报告和文档不得把它描述成已由应用代码证明的绝对保证 | 第 3.2、3.4、7.3 节；CryptoStore.kt:93-95 | 文档与验收记录审查 |
| N29 | FIFO 入队失败：pending 保留，终态 submit_failed，不清理，保留意图和门控；jwAuthBusy 被释放 | CryptoStore.kt:441、486-488；Bridge.kt:361-362、368-370 | 仪器测试（注入入队失败）加代码审查 |
| N30 | jwAuthBusy 在入队成功后保持到 FIFO 清理任务终态；期间发起的登录、网页登录和退出被拒绝 | Bridge.kt:182、347、355-371；JwWebLogin.kt:44 | 仪器测试 |

| N31 | 快照原子性：登录提交与快照读取交错（含磁盘提交后、内存 restore 前）时，快照的身份、代际号、P、U 互相一致，不出现混合状态 | 第 4.4 节 | 仪器测试：可控延迟安排 commitLogin 与快照先后；Node 模拟不能作为证据 |
| N32 | 确认 A 不清 B：快照 (A,e1) 确认后 B 提交，条件清理 state_changed，B 凭证仍在；快照在 B 提交后时展示与期望值整体为 B | 第 4.4、8.7、8.8 节 | 仪器测试加 Node 单元（JS 处理） |
| N33 | 同账号重登与快照交错：两种先后下分别 state_changed 或整体新快照，新凭证不被旧确认清理 | 第 8.9 节 | 仪器测试 |
| N34 | 展示/权威身份不一致：判定、展示、期望值同源；不可解释的不一致进 UNKNOWN 且不调用条件清理 | 第 4.4、8.10 节 | Node 单元加真机界面检查 |
| N35 | 确认后复读本身为一次一致性快照（第 4.4 节），同时校验身份与代际号；任一变化放弃确认且不替换期望值 | 第 5.1 节 | Node 单元检查调用参数；代码审查；仪器测试安排重登与复读交错 |
| N36 | 迁移闭环：旧数据首次快照即迁移并返回非空代际号；迁移失败时快照 jwAuthEpoch=null、标记置位、P/U 不变；后续快照强制重试，成功才清标记 | 第 4.5 节 | 仪器测试（可注入 commit() 失败） |
| N37 | 迁移失败标记为进程级：Activity 重建、新建 CryptoStore 实例后标记仍生效；重启后按磁盘内容判定 | 第 4.5 节 | 仪器测试加代码审查声明位置；真机强停重启 |
| N38 | 代际号键读取异常不触发迁移覆盖：快照不可用、state_unknown，磁盘原值不被改写 | 第 4.5 节 | 仪器测试（注入读取异常） |

N7–N9、N12、N20、N25、N26 的验收范围按第 4.4、4.5、5.1 节扩展理解；其余验收项不变。

### 9.3 只能靠真实原生并发验证确认的事项（rev6 新增）

以下事项设计推演不能证明，必须仪器测试或真机验证，验证前风险 7 保持开放：

1. persistLock 内快照组装与 commitLogin/commitClear 的真实线程交错结果（N31–N33），含 commit 后、内存 restore 前窗口。
2. 单次 editor commit() 多键原子性（平台假设 P5 不变）。
3. 迁移 commit() 失败、重试、强停重启的真实磁盘结果（N36、N37）。
4. Keystore 解密失败时身份/代际号读取的真实返回形态（N38；其字段表达属 P2-4 未裁决，验证结果供裁决参考）。
5. FIFO 中 Cookie 写回、KbSync 旧 gen 写回与条件清理 pending 窗口的交错（N27 不变）。
6. 强停注入各时点（pending 已写未入队、入队未执行、commitClear 前后）的重启分类。

验收限制：rev5 验收第 30 项要求模拟已开始的登录事务与恢复流程交错（rev5 文档第 10 节第 30 项）。本设计实施后，N7、N8 取代其中对残余风险的描述，但只有仪器测试或真机结果可以作为原生原子性的证据。

---

## 10. 未来实施范围（未授权）

| 文件 | 提议改动 | 状态 |
| --- | --- | --- |
| CryptoStore.kt | 新增代际号键常量与读写；commitLogin、commitClear 在同一 editor 中写新代际号；新增条件退出准入：在同一 persistLock 内先复核、匹配后写 pending、确认入队；FIFO 清理任务在 commitClear 中写新代际号；迁移与进程内迁移失败标记 | **当前冻结，未授权修改** |
| Bridge.kt | getState 返回 jwAuthIdentity、jwAuthEpoch；新增 jwConditionalLogout | 未授权修改 |
| JwWebLogin.kt | 预计不需要直接改动，因为网页登录经 persistJwLogin 提交；实施时需确认 | 未授权修改 |
| MainActivity.kt | 预计不需要改动 | 未授权修改 |
| index.html | 分支 4 选项 2 改为调用条件清理并处理结果码；确认界面记录期望代际号 | 未授权修改 |
| 测试 | Node 测试、JVM 单元测试、可能新增仪器测试 | 未授权修改 |
| 持久化键 | 新增 jw_auth_epoch | **需要所有者授权** |

A5 冻结内容（CryptoStore.kt、A5SessionGuardTest.kt、tests/a5-race-test.js、persistLock、AuthSession、PrefsTxPersistence、sd_tx_pending、jw_tx_pending）不得顺带改动；其中对 CryptoStore.kt 内部的改动必须限定在教务代际号与条件清理所需范围，并单独审查。

rev6 增补（未授权）：实施时另需 CryptoStore 内一致性快照读取与进程级迁移失败标记、快照内迁移/重试；Bridge getState 改走快照并统一展示/权威身份；index.html 确认流程绑定确认快照与复读双校验。全部未授权，本文不实施。

---

## 11. 未解决风险

1. **P1 风险 7 状态不变：** 在实施并经真实原生并发验证前，仍为「主要顺序时序已防护，跨层并发残余风险仍存在」。
2. **场景 H：** JS 意图经 apply() 写入未落盘，且原生 pending 尚未写入时强停，重启后没有任何门控信号（rev5 文档第 8 节风险 3）。本设计不解决。
3. **Cookie best-effort：** 退出清理和网页登录打开前的 clearJwCookies() 都没有完成确认（Bridge.kt:27-36、381；JwWebLogin.kt:50、197-207）。本设计不解决，也不把条件清理成功解释为 Cookie 已清除。
4. **JS 意图删除不持久：** 仍经 apply()，可能导致保守误拦截（rev5 文档第 8 节风险 2）。本设计不解决。
5. **persistenceUnconfirmed 不落盘**（CryptoStore.kt:384）。重启后依赖磁盘 pending。
6. **平台原子性假设：** 单次 editor commit() 多键原子性无法由应用代码证明（第 7.3 节）。
7. **Activity 销毁时网页登录持有互斥：** 既有行为，运行时表现未知（第 6.2 节）。
8. **分支 4 用户误选：** 用户在确认界面看到的就是当前账号时误选清理，属于用户显式指令；代际号只能防止确认之后状态变化造成的误删。
9. **分支 2、3、4 解除门控的跨层并发限制**（rev5 文档 13.9、风险 10）：这些分支不清理凭证，本设计不改变它们；本文不宣称其并发安全已完全证明。
10. **rev5 复审提出的文案遗漏：** index.html:2182-2201 的登录失败提示在 UNKNOWN 时仍暗示点击会清理。属于 rev5 实施验收条件，本设计不处理。
11. **commit() 失败后的内存偏好状态：** 60c5064 没有回滚逻辑，内存是否已更新不能由应用代码确定（第 4.5 节）。修订后的迁移失败标记按「可能已更新」处理，但该标记只在当前进程有效。
12. **迁移失败标记与 rev5 其他分支：** 标记置位时条件清理入口返回 state_unknown。rev5 的启动分类与分支 1A 本身不读取代际号，本文不改变它们；如果迁移失败期间用户通过正常退出按钮或 rev5 其他路径操作，仍按 rev5 规则处理。
13. **P2-3、P2-4 未裁决（rev6 记录）：** P2-3（共享 PrefsTxPersistence 波及水电事务）、P2-4（身份 ReadStatus 与代际号编码）尚未裁决，本文不修改相关设计、不认定成立或误报，原始论据保留待核对。第 4.4 节「快照整体不可用」与第 4.5 节「缺失与不可读区分」是 P0-1/P1-2 闭环的最低要求，不预设 P2-4 的字段形态与 JS 分支处理。

---

## 12. 需要所有者决定的事项

1. 是否允许修改当前冻结的 CryptoStore.kt（条件清理无法在不修改它的情况下实现，见第 3.4、3.5 节）。
2. 是否允许新增持久化键 jw_auth_epoch（第 3.6 节）。
3. 是否允许修改 Bridge.kt、index.html 和测试。
4. 是否接受平台单次 commit() 多键原子性假设（与 A5 现状相同）。
5. 是否在未来单独设计用代际号自动区分 D1/D3（第 5.6 节）。

---

## 13. 声明

本文只是设计，未修改任何生产代码、测试、Kotlin、A5 文件或 pending key，未修改 main、60c5064、rev5 文档或 review/jw-cleanup-auto-recovery-design-3890022，未创建 PR，未合并，未构建或安装 APK。本文及后续设计审查通过都不构成实施授权。
