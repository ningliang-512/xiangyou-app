# B5 门禁三项审查问题修正（B5-1 / B5-2 / B5-3）

本目录是新的审查材料，只含测试与文档。旧交付 `docs/b5-probe-gate-4e054d1/` 原样保留，未改写。
不得据此合并到 `main`。本轮没有修改 `index.html`、任何 Kotlin 文件或 A5 冻结范围。

推送状态更正：本节原文写的是“没有推送”，但 `7cdd964` 与随后的文档提交 `d23ebf984d79211761de9fabe8b17c6dce786723` 之后已发布到远端分支 `test/b5-probe-gate-0df536d`，独立复审读取的就是远端 `d23ebf9`。

## 提交关系

- 修正提交：`7cdd9640a5fd455c83498fb71556c21cd14606bd`
- 父提交：`ec06e1cb5f261c87957b66c053f1d512cf0b28d2`（上一轮审查材料）
- 分支：`test/b5-probe-gate-0df536d`
- 开发基线：`0df536d29b4ef9a02fff869fdbc8f0711f3be737`
- `7cdd964` 只修改：`tests/b5-gate.js`、`tests/b5-probes-p1-p4.js`
- 本目录由 `7cdd964` 之后的文档提交加入，不改变 `7cdd964` 的代码。

diff：

- `diff-ec06e1c-to-7cdd964.diff`：`ec06e1c..7cdd964` 完整 diff（只有上述两个测试文件）
- `diff-0df536d-to-7cdd964.diff`：`0df536d..7cdd964` 完整 diff

## 三项修正

### B5-1 基线取证模式可能假通过

原代码计算了 `knownBlockingMissing`，但基线模式决定退出码时没有使用它。现在：

- 已知基线阻断缺陷 `P3-a`、`P3-b` 只要“未完成”或“完成但未失败”，都计入 `knownBlockingMissing`。
- 基线模式退出 0 的条件：运行完整完成、断言数等于锁定值、`knownBlockingMissing` 为空（两项都已执行并按预期复现失败）、没有意外阻断失败。
- `knownBlockingMissing` 非空时退出 1，并打印未复现的测试名。
- 意外阻断失败仍然退出 1。

### B5-2 断言数量锁定可被环境变量覆盖

删除 `Number(process.env.XY_PLANNED_ASSERTIONS || PLANNED_ASSERTIONS_LOCKED)`，改为 `plannedAssert = PLANNED_ASSERTIONS_LOCKED`（提交内常量 86）。
已搜索两个文件中的全部 `process.env`：剩余的只有 `XY_GATE_MODE`、`XY_GATE_TARGET`、`XY_REPO`、`XY_PROBE`，都不是计划数量覆盖。

### B5-3 外层包装器没有进程超时，且会回退到旧探针

- `spawnSync` 增加 `timeout: 45000`、`killSignal: 'SIGKILL'`。45000 ms 明显大于探针自身的 20000 ms watchdog，子进程同步死循环时也会被终止。超时退出 2；子进程被信号终止也退出 2。
- 删除回退到 `../../claude-probes-0df536d-v4.js` 和 `/workspace/xy-probe-0df536d/claude-probes-0df536d-v4.js` 的候选路径。
- 默认只运行包装器同目录的 `tests/b5-probes-p1-p4.js`；缺失时退出 2，不回退。
- 只有显式设置 `XY_PROBE` 才运行外部探针；该路径不存在时退出 2。
- 日志打印 `probe source = default repo file` 或 `XY_PROBE (explicit)`。

## 运行方式

基线模式锁定 HEAD 必须等于 `0df536d`。分支顶端已经不是 `0df536d`，所以在分支顶端直接运行基线模式会因 HEAD 不一致退出 2（这是原有锁定行为，不是本轮引入）。
本轮做法：用 `git worktree add --detach <dir> 0df536d` 建立 `0df536d` 内容的独立工作树，把修正后的两个测试文件复制进去（未跟踪文件，不改变 HEAD 或 `index.html`），在该工作树中运行。负向检查都在该工作树的丢弃副本上进行。

```bash
NODE_PATH=<linkedom>/node_modules node tests/b5-gate.js --mode=baseline
NODE_PATH=<linkedom>/node_modules node tests/b5-gate.js --mode=regression --target=0df536d29b4ef9a02fff869fdbc8f0711f3be737
```

## 实测结果（本轮实际运行 Node v24.24.0）

| # | 检查 | 模式 | 退出码 | 日志 |
|---|---|---|---|---|
| 1 | 基线取证，`0df536d` 内容 | baseline | **0** | `logs/01-baseline-mode.out.txt`。15/15 完成，86/86 断言；`已知基线阻断缺陷复现 = ["P3-a","P3-b"]；已知缺陷未复现 = []` |
| 2 | 回归门禁，target=`0df536d…` | regression | **1** | `logs/02-regression-mode.out.txt`。阻断失败 `["P3-a","P3-b"]`，不转绿 |
| 3 | 负向基线：丢弃探针中让 P3-a、P3-b 的断言全部视为通过 | baseline | **1** | `logs/03-neg-baseline-p3a-p3b-pass.out.txt`。`已知缺陷未复现 = ["P3-a","P3-b"]` |
| 3-old | 同一丢弃改动，用 `ec06e1c` 旧门禁 | baseline | **0** | `logs/03-old-ec06e1c-neg-baseline-p3a-p3b-pass.out.txt`。复现了 B5-1 的假通过 |
| 3b | 负向基线：只让 P3-b 视为通过 | baseline | **1** | `logs/03b-neg-baseline-p3b-pass.out.txt`。`已知缺陷未复现 = ["P3-b"]` |
| 3c | 负向基线：跳过 P3-a 的执行 | baseline | **1** | `logs/03c-neg-baseline-p3a-not-completed.out.txt`。completedTests=14/15，`已知缺陷未复现 = ["P3-a"]`，按未完成退出 1 |
| 3d | 基线：P3-a、P3-b 复现，但 X1 被强制失败 | baseline | **1** | `logs/03d-neg-baseline-unexpected-x1-fail.out.txt`。意外阻断失败 `["X1"]` |
| 4a | `XY_PLANNED_ASSERTIONS=1` | baseline | **0** | `logs/04a-baseline-env-planned-1.out.txt`。锁定断言数仍为 86 |
| 4a-old | 同一环境变量，用 `ec06e1c` 旧门禁 | baseline | **1** | `logs/04a-old-ec06e1c-baseline-env-planned-1.out.txt`。锁定断言数被改成 1 |
| 4b | 丢弃探针删掉 2 条断言（executed=84），同时 `XY_PLANNED_ASSERTIONS=84` | baseline | **1** | `logs/04b-baseline-two-assertions-dropped-env-84.out.txt`。仍按 86 比较，断言数不一致，环境变量不能制造通过 |
| 5 | 丢弃探针为同步死循环 `while (true) {}`，使用提交的 45000 ms | baseline | **2** | `logs/05-wrapper-timeout-sync-spin-committed-45000.out.txt`。约 45 s 后被终止，未挂起 |
| 6 | 删除默认探针（`/workspace/xy-probe-0df536d/claude-probes-0df536d-v4.js` 仍存在） | baseline | **2** | `logs/06-missing-default-probe.out.txt`。`default probe missing … (no fallback)` |
| 6-old | 同样删除默认探针，用 `ec06e1c` 旧包装器 | baseline | **0** | `logs/06-old-ec06e1c-missing-default-probe.out.txt`。旧包装器静默运行了 `/workspace/xy-probe-0df536d/claude-probes-0df536d-v4.js` |
| 6b | `XY_PROBE` 指向不存在的文件 | baseline | **2** | `logs/06b-explicit-XY_PROBE-missing.out.txt` |
| 6c | 显式 `XY_PROBE` 指向外部探针副本 | baseline | **0** | `logs/06c-explicit-XY_PROBE-external.out.txt`。`probe source = XY_PROBE (explicit)` |
| 7a | 错误目标 SHA `d91a409…` | regression | **2** | `logs/07a-infra-wrong-target.out.txt` |
| 7b | 工作区 `index.html` 被改 | baseline / regression | **2 / 2** | `logs/07b-infra-dirty-index-html-baseline.out.txt`、`logs/07b-infra-dirty-index-html-regression.out.txt` |
| 7c | 提前返回（沿用上一轮注入：P1 后 `done=true; clearTimeout(watchdog); return;`，不强制退出码） | baseline | **1** | `logs/07c-infra-early-return.out.txt` |
| 7d | 异步挂起 | baseline | **2** | `logs/07d-infra-async-hang.out.txt`。探针 20000 ms watchdog 超时 |

汇总：`logs/exit-codes.txt`、`logs/negative-exit-codes.txt`。后者是脚本首次运行的原始输出，其中 04a-old 和 07c 两项因脚本自身问题无效（旧包装器从错误目录启动导致找不到仓库；提前返回没有清除 watchdog，落到 20 s 超时退出 2），已按 `extra.sh` 重跑，结果以上表为准。

### 负向基线方法说明

没有改生产代码。在丢弃探针副本的 `check()` 开头加入：当前测试为 P3-a / P3-b 时 `ok = true`。断言数量不变（86），只是这两个已知缺陷不再表现为失败，用来模拟“已知缺陷未复现”。3c 则把 P3-a 的调用改为不执行，模拟“未完成”。这些副本都没有提交。

## 上一轮变异测试的限制（保留记录，不夸大）

- **M1**：只删除 `refreshWater` 返回后的登录期拦截，没有产生新的阻断失败；阻断失败仍只有 P3-a、P3-b。原因是入口处的 `sdRefreshBlockedByLogin()` 仍然拦截了刷新。这可能说明两道检查存在冗余。**不能把 M1 描述为门禁成功检出。**
- **M1b**：同时关闭入口拦截和返回后拦截，X2 失败。这只说明两道保护都失效时能检出刷新和串号，**不能证明每一道保护都有独立的测试覆盖**。
- **M6**：只在丢弃探针副本里把 P3-a、P3-b 改标为纵深防御并清空已知阻断列表。它证明的是分类与退出码逻辑，**不能证明真实修复 P3-a、P3-b 后回归门禁能在生产代码上转绿**。
- 上一轮独立审查是在 GitHub 上做的静态审查，没有本地运行 Node。本轮的结果来自本地实际运行 Node，但仍是模拟桥，没有真机验证。

## 未改变 / 未验证

- 生产代码、`index.html`、Kotlin、A5 冻结文件未改。
- P3-a、P3-b 仍是待生产修复的阻断缺陷；回归门禁在 `0df536d` 上按预期不转绿。
- P4 的限制沿用上一轮：真实用户切号路径未验证，P4-d 是函数层测试。
- 推送状态更正：原文“未推送”已过时；上一轮的 `7cdd964` 和 `d23ebf9` 已在远端分支 `test/b5-probe-gate-0df536d` 上。

---

# 第二轮：B5-1 区分“指定缺陷断言失败”与“测试执行异常”

独立复审接受了 B5-2、B5-3，B5-1 主体修复也成立，但指出一个边界：`failedByTest[t]` 只表示该测试记录过失败，而 `runTest()` 的 `catch` 会把 `测试执行异常` 写进 `failedByTest`。如果 P3-a 或 P3-b 的预期缺陷断言全部通过、测试函数随后抛异常，异常会被当成“已知缺陷复现”。

## 提交关系

- 本轮代码提交：`20c2ade9c63fb8d78420df8b15306af008396b56`
- 父提交：`d23ebf984d79211761de9fabe8b17c6dce786723`
- 本轮代码提交只修改 `tests/b5-probes-p1-p4.js`（+39/−6）。`tests/b5-gate.js` 未改。
- 本目录下本轮新增：`diff-d23ebf9-to-probe-fix.diff`、`negative-r2.sh`、`logs-r2/`，并修改本 README。
- 本节随 `20c2ade` 之后的文档提交加入。该文档提交在本地生成时尚未推送；是否已发布以远端分支顶端为准。

## 指定缺陷断言规则

按 `logs/01-baseline-mode.out.txt` 的基线结果登记，按完整名称精确匹配（`Set.has`，不做前缀匹配）：

- P3-a：`P3-a-1 不得建立可展示归属：sdSess.owner===""`
- P3-b：`P3-b-1 不得建立可展示归属：sdSess.owner===""` 和 `P3-b-3 首页不显示 A 的余额/房间`

P3-b 要求两条指定断言都失败。理由：基线上 P3-b 稳定地同时出现这两条失败，它们分别对应“建立了可展示归属”和“首页显示 A 的余额”两个可观察的缺陷表现；只要求其中一条会把“另一条表现已经消失”的部分变化也算作完整复现。要求两条更严格，只会让基线更难退出 0。

一个已知缺陷算“复现”，必须同时满足：

1. 该测试已完成（在 `completedTests` 中）；
2. 该测试没有执行异常（`runTest()` 的 `catch` 现在额外记录 `exceptionByTest[id] = true`）；
3. 它的每一条指定缺陷断言都实际失败。

`测试执行异常` 永远不算指定缺陷断言，也不算预期缺陷复现。不再仅凭 `failedByTest` 判断。

其他断言失败沿用原有阻断规则：回归模式仍按 `blockingFailures` / `blockingFailTests` 判定，执行异常仍计入 `blockingFailures` 和 `failedByTest`，所以回归模式不会因此变宽松。基线模式中意外阻断失败仍然退出 1。

汇总部分新增每个已知缺陷的明细行：完成、测试执行异常、指定缺陷断言、其中已失败、复现、未复现原因。

## 断言数与异常的关系

`runTest()` 的 `catch` 会执行 `executedAssertions++`。因此，如果某测试的全部断言都已执行、之后才抛异常，断言数会变成 87（两个测试都抛则为 88），86 条断言门禁本身就会拦截。要构造“断言数仍为 86”的异常场景，必须在丢弃副本里同时少执行一条断言来抵消这个 +1。本轮做法：在对应的 P3-a / P3-b 中跳过非指定断言 `*-4 未以旧账号发起自动刷新`，每个抛异常的测试少一条。这是丢弃副本的变异，未提交。

## 本轮实测结果（Node v24.24.0，本地实际运行）

基线模式在 `0df536d` 的独立工作树中运行，复制本轮修正后的两个测试文件进去。所有变异都在该工作树的丢弃副本上，未提交。脚本：`negative-r2.sh`。汇总：`logs-r2/r2-exit-codes.txt`。

| # | 检查 | 模式 | 断言数 | 退出码 | 日志 |
|---|---|---|---|---|---|
| R2-01 | 必需情况 2：未修改的修正后探针，P3-a、P3-b 指定缺陷断言实际失败，测试正常完成 | baseline | 86 | **0** | `logs-r2/r2-01-baseline.out.txt` |
| R2-02 | 回归门禁，target=`0df536d…` | regression | 86 | **1** | `logs-r2/r2-02-regression-target-0df536d.out.txt` |
| R2-03 | 上一轮负向：P3-a、P3-b 断言强制通过，不抛异常 | baseline | 86 | **1** | `logs-r2/r2-03-neg-baseline-p3a-p3b-forced-pass.out.txt` |
| R2-04 | 必需情况 1：P3-a、P3-b 断言全部通过，随后抛异常 | baseline | 88 | **1**（断言数不一致） | `logs-r2/r2-04-neg-pass-then-throw-both.out.txt` |
| R2-04-prev | 同一变异，`d23ebf9` 探针 | baseline | 88 | 1（断言数不一致） | `logs-r2/r2-04-prev-d23ebf9-pass-then-throw-both.out.txt` |
| R2-05 | 情况 1 等断言数变体：两者通过后抛异常，各跳过 `-4` | baseline | 86 | **1**（未复现原因：测试执行异常） | `logs-r2/r2-05-neg-pass-then-throw-both-count86.out.txt` |
| R2-05-prev | 同一变异，`d23ebf9` 探针 | baseline | 86 | **0（上一轮的假通过）** | `logs-r2/r2-05-prev-d23ebf9-pass-then-throw-both-count86.out.txt` |
| R2-06 | 只有 P3-a 通过后抛异常，跳过 P3-a `-4` | baseline | 86 | **1** | `logs-r2/r2-06-neg-p3a-only-pass-then-throw-count86.out.txt` |
| R2-06-prev | 同一变异，`d23ebf9` 探针 | baseline | 86 | **0** | `logs-r2/r2-06-prev-d23ebf9-p3a-only-pass-then-throw-count86.out.txt` |
| R2-07 | 只有 P3-b 通过后抛异常，跳过 P3-b `-4` | baseline | 86 | **1** | `logs-r2/r2-07-neg-p3b-only-pass-then-throw-count86.out.txt` |
| R2-07-prev | 同一变异，`d23ebf9` 探针 | baseline | 86 | **0** | `logs-r2/r2-07-prev-d23ebf9-p3b-only-pass-then-throw-count86.out.txt` |
| R2-08 | 指定缺陷断言失败，随后抛异常，两者 | baseline | 88 | **1**（断言数不一致） | `logs-r2/r2-08-neg-designated-fail-then-throw-both.out.txt` |
| R2-09 | 指定缺陷断言失败，随后抛异常，两者，各跳过 `-4` | baseline | 86 | **1**（未复现原因：测试执行异常） | `logs-r2/r2-09-neg-designated-fail-then-throw-both-count86.out.txt` |
| R2-09-prev | 同一变异，`d23ebf9` 探针 | baseline | 86 | **0** | `logs-r2/r2-09-prev-d23ebf9-designated-fail-then-throw-both-count86.out.txt` |
| R2-10 | 指定缺陷断言失败，随后抛异常，只有 P3-b，跳过 P3-b `-4` | baseline | 86 | **1** | `logs-r2/r2-10-neg-designated-fail-then-throw-p3b-count86.out.txt` |
| R2-11 | P3-b-3 强制通过，P3-b-1 仍失败 | baseline | 86 | **1** | `logs-r2/r2-11-neg-p3b-3-forced-pass.out.txt` |
| R2-12 | P3-b-1 强制通过，P3-b-3 仍失败 | baseline | 86 | **1** | `logs-r2/r2-12-neg-p3b-1-forced-pass.out.txt` |
| R2-13 | 回归：P3-a、P3-b 通过后抛异常，断言数 86 | regression | 86 | **1**（阻断失败 2，异常仍阻断） | `logs-r2/r2-13-regression-pass-then-throw-both-count86.out.txt` |
| R2-14 | 回归对照：P3-a、P3-b 强制通过，不抛异常 | regression | 86 | 0 | `logs-r2/r2-14-regression-forced-pass-control.out.txt` |
| R2-15 | P3-a-1 失败但名称被改（加后缀），验证精确匹配 | baseline | 86 | **1** | `logs-r2/r2-15-neg-p3a-1-renamed.out.txt` |

两种必需情况的区分：R2-01 中指定缺陷断言失败且无异常，退出 0；R2-05 中指定缺陷断言通过、只有异常，断言数同为 86，退出 1。

R2-14 只是对照：它说明在丢弃副本里让 P3-a、P3-b 通过时回归模式会转绿；加上异常后（R2-13）回归模式仍退出 1，说明执行异常在回归模式中仍是阻断。

## 限制

- 仍是模拟桥测试，不是双真实账号、真实 WebView、真实网络或真机验证。
- 负向场景来自丢弃探针副本的注入，不代表生产代码会出现这些异常。
- 指定断言名单固定在探针代码中；若将来断言改名，基线会因“指定缺陷断言未失败”退出 1，需要同步审查名单。
- 未合并，未开始生产修复，`main` 未动。

## B5-4：测试执行异常一律退出 2

- 代码提交：`398223b24a2511d5a2243e03ae8c16bb9bcc3de0`（父提交 `ab02859`，只改 `tests/b5-probes-p1-p4.js`，sha256 `6e5f5bf9802de2e561754f6ecd54c347dff815d50b65685225ad7e21a39b5130`）
- 规则：任一测试（不分类别）抛出执行异常，baseline 与 regression 都退出 2，优先于断言数不一致、缺陷未复现等退出 1 的结论。纵深防御、低优先级的**断言失败**仍按原规则处理。
- diff：`diff-ab02859-to-b5-4.diff`

### 结果

- `negative-r3.sh`：P2-a、P2-b、P2-b2、P4-b、P4-c、P4-d（非阻断），P1（blocking），X1（pass-expected），各两种模式，共 16 次。把该测试最后一条断言换成 `throw`，断言数保持 86。
  - 修复前（`logs-r3/before/`）：六个非阻断测试 baseline 退出 0，regression 退出 1；P1、X1 两种模式退出 1。
  - 修复后（`logs-r3/after/`）：16 次全部退出 2。
- 原 R2-01 至 R2-15（15 组场景、21 次运行）复跑，见 `logs-r3/r2-rerun/`。
  - 预期变化：新版探针的 R2-04 至 R2-10、R2-13 由 1 改为 2。`logs-r2/` 是修复前记录，原样保留。
  - 其余不变：R2-01 baseline 退出 0，R2-02 regression 退出 1，`d23ebf9` 旧版对照保持原值。

复跑（仓库根目录）：

```
NODE_PATH=<linkedom>/node_modules bash docs/b5-probe-gate-fix/negative-r3.sh WORKTREE <日志目录>
```

`negative-r2.sh` 内的根目录 `B=` 是原作者环境路径，复跑时只替换了这一行。环境：Node v22.24.0，linkedom 0.18.12。

### 验证边界

- 以上是修改者（Claude）的自测，不是独立复审；独立复审须由未参与本次修改的人完成。
- B5-2 / B5-3 沿用上一轮审查结论，本轮未专项复跑；第一轮的 `negative.sh` 也未在新探针上复跑。
- 异常反例只覆盖上述 8 个测试（另有 R2 中的 P3-a、P3-b），且均为同步 `throw`；未覆盖全部 15 个测试和未处理的异步拒绝。
- 未改 `tests/b5-gate.js`、`app/`、A5 冻结范围；不构成合并 `main` 或修复生产缺陷的授权。
