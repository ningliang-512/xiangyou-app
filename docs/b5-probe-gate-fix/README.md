# B5 门禁三项审查问题修正（B5-1 / B5-2 / B5-3）

本目录是新的审查材料，只含测试与文档。旧交付 `docs/b5-probe-gate-4e054d1/` 原样保留，未改写。
不得据此合并到 `main`。本轮没有修改 `index.html`、任何 Kotlin 文件或 A5 冻结范围，没有推送。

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
- 未推送。
