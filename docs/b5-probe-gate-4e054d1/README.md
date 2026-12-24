# B5 探针与测试门禁交付（开发基线 0df536d）

本目录是审查材料，不含生产代码。不得据此合并到 main。

## 提交

- 探针与门禁提交：`4e054d1b1f085e8fbf4b6e1c5b98ee56da4a57c5`
- 父提交 / 开发基线：`0df536d29b4ef9a02fff869fdbc8f0711f3be737`
- 分支：`test/b5-probe-gate-0df536d`
- `4e054d1` 只新增：
  - `tests/b5-probes-p1-p4.js`
  - `tests/b5-gate.js`
- 相对 `0df536d` 的完整 diff：`commit-4e054d1.diff`
- 本目录由后续提交加入同一分支，便于审查阅读。探针文件本身仍以 `4e054d1` 为准。

## 运行

```bash
NODE_PATH=<linkedom 所在 node_modules> node tests/b5-gate.js --mode=baseline
NODE_PATH=<linkedom 所在 node_modules> node tests/b5-gate.js --mode=regression --target=<40位完整SHA>
```

## 两种模式

| 模式 | 日志 | 退出码 | 结果 |
|---|---|---|---|
| 基线取证 | `baseline-mode.out.txt` | 0 | 15/15 测试完成，86/86 断言。已知阻断缺陷 P3-a、P3-b 复现。退出码 0 表示取证完成，不是修复通过。 |
| 回归门禁 | `regression-mode.out.txt` | 1 | 目标 `0df536d29b4ef9a02fff869fdbc8f0711f3be737`。阻断失败为 P3-a、P3-b，所以不转绿。 |

两种模式都报告：纵深防御失败 `P2-b`、`P2-b2`、`P4-b`、`P4-d`；低优先级失败 `P2-a`；提示语产品缺口 1 条。

退出码约定：

- 基线取证：0 = 取证完成，且阻断失败属于已知的 P3-a、P3-b；1 = 意外阻断失败或断言数不一致；2 = 基础设施错误、超时、HEAD 或 blob 不一致。
- 回归门禁：0 = 阻断项全部通过且运行完成；1 = 阻断失败、断言数不一致或未完成；2 = 基础设施错误。纵深防御和低优先级失败单独报告，不阻止转绿。

回归模式校验 HEAD 等于指定目标完整 SHA，并要求工作区 `index.html` 与该目标提交内的文件一致，不写死基线 blob。

## 分类

- 阻断：P1、P3-a、P3-b；P3-c1、P3-c2、P3-d、P4-a、X1、X2 为预期通过的阻断保护。
- 纵深防御：P2-b、P2-b2、P4-b、P4-c、P4-d。
- 低优先级：P2-a。
- 产品缺口，不计入失败：P1 提示语尚未包含「请重新登录后查看」。

## 变异与基础设施检查

详见 `mutation-results.md`。原始日志在 `mutations/`，生产变异片段在 `mutation-snippets/`。

| 项目 | 退出码 | 说明 |
|---|---|---|
| 只删除 `refreshWater` 返回后的登录期拦截 | 1 | X2 仍通过。阻断失败仍只有 P3-a、P3-b。入口处的 `sdRefreshBlockedByLogin()` 仍会拦住刷新，因此这次删除没有形成新的阻断失败。 |
| 再让 `sdRefreshBlockedByLogin()` 恒为 false（M1b） | 1 | X2 失败，登录在途时发出了刷新并出现串号。 |
| 删除关键 owner/会话确认（M2） | 1 | 新增阻断失败 P3-c2、P3-d。 |
| 删除 P1 的 fail-closed 保护（M3） | 1 | 新增阻断失败 P1。 |
| 异步超时（M4） | 2 | 超时。 |
| 故意断言失败（M5） | 1 | 非零。 |
| 纵深防御失败且阻断项通过（M6） | 0 | 明确报告纵深防御失败。这个 0 是在丢弃用的探针副本里把 P3-a、P3-b 改标为纵深防御得到的，不是生产代码已修复。 |
| 错误目标 SHA | 2 | HEAD 不一致。 |
| 工作区改动 `index.html` | 2 | 工作区文件与 HEAD 不一致。 |
| 提前返回且不强制退出码 | 1 | 未完成，非零。 |

M1、M2、M3 改了丢弃副本中的生产 `index.html`。为了让变异后的代码跑到断言，丢弃用的探针临时放宽了脏文件检查。已提交的探针仍会对脏工作区失败并退出 2。

## 未验证

- P4 从启动时 `getState` 失败进入，没有证明 A 在线时的正常换号路径。
- P4-d 的迟到请求由探针调用生产 `refreshJw` 构造，是函数层在途，不是用户操作路径。
- 连续同步失败只覆盖 `getState` 抛错，没有模拟原生教务连续取数失败或真机 WebView。

以上都是模拟桥结果，没有真机验证。等待独立审查。
