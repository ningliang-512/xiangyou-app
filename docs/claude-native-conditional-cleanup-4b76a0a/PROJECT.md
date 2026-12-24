# 项目说明：xiangyou-app 教务账号隔离与退出恢复

给 Claude 的只读评审材料。本文件说明项目背景、分工和当前边界，不构成实施授权。

## 仓库

- 公开仓库：https://github.com/ningliang-512/xiangyou-app
- 应用：Kotlin 混合壳 Android 校园查询应用。教务页面在 `app/src/main/assets/index.html`，原生桥在 `Bridge.kt`，凭证与事务持久化在 `CryptoStore.kt`。
- 当前议题：教务退出后的旧凭证清理、JS 退出意图，以及恢复流程会不会误删后来登录的新账号凭证。

## 分工

- Grok：按项目负责人授权实施，并发布评审材料。
- Claude：独立审查，不实施。
- GPT：独立只读审查。
- Muse：生产环境或真机验证，不改代码。
- 项目负责人 ning：最终合并决定。

评审建议不等于实施授权。没有项目负责人对具体范围的明确授权，不改代码、不补测试、不移动已评审分支。

## 固定约束

- 不直接推 `main`，不合并，不开 PR。
- 不移动已评审的代码分支。
- 给评审方的材料发布到评审方能读取的 GitHub 分支。
- 冻结项历史上包括 SessionGuard 相关机制。本轮报告不要求重开 SessionGuard。
- `60c5064` 的真机回归未通过，不能合并。
- 风险 7 的状态仍是「主要顺序时序已防护，跨层并发残余风险仍存在」。N23、N27、N29、N30 未验证前，不能宣布风险 7 关闭。

## 请从这些位置读取

| 对象 | 分支 | 提交 |
| --- | --- | --- |
| main | `main` | `d91a409cc1e4b35e67a76d3c26e8b611eb95dee9` |
| 实施基线，真机未通过 | `feat/jw-cleanup-auto-recovery-3890022` | `60c5064f4bbd657d37753dcbdedc789fcf6ae8ca` |
| 更早的恢复代码分支，保持不动 | `fix/jw-login-recover-ui-6b53e81` | `38900226e07d074f026e14fe130e45a31c162b2c` |
| rev5 JS 设计基线 | `review/jw-cleanup-auto-recovery-design-3890022` | `68761d2a60162207a64992529b263b2f4a8ed8ea` |
| 原生条件清理设计，GPT 设计层有条件通过 | `review/jw-native-conditional-cleanup-design-60c5064` | `0024327c9501d8f609c48b353f5ef9ae667c514d` |
| 原生条件清理首次实施 | `cursor/jw-native-conditional-cleanup-7d2a` | `b23c5a44e3c3816d0f2e52a11cc038e0a5370c94` |
| 修复后的代码评审版本 | `review/jw-native-conditional-cleanup-fix-b23c5a4` | `4b76a0abb3387e0af2082e79642c60f02a274076` |
| 修复证据 | `review/jw-native-conditional-cleanup-fix-b23c5a4-evidence` | `a26f92de9ed8e36734fd57ed0ded9f24dc232333` |

设计文档：

https://github.com/ningliang-512/xiangyou-app/blob/0024327c9501d8f609c48b353f5ef9ae667c514d/docs/jw-native-conditional-cleanup/native-conditional-cleanup-design.md

修复提交：

https://github.com/ningliang-512/xiangyou-app/commit/4b76a0abb3387e0af2082e79642c60f02a274076

另外，远端有分支 `feat/jw-native-conditional-cleanup-0024327`，指向 `d91a409`，与 `main` 相同。它在原生条件清理实施前不存在，创建者未确认，里面没有新提交。未删除。

## 当前阶段

GPT 对修复提交 `4b76a0a` 的裁决是：修复补丁通过代码审查，整体实施尚未验收。

GPT 建议补齐分支 4 的三项测试，但先固定测试范围。随后的文字给出了拟议范围：只改测试文件。项目负责人目前没有明确授权这一轮补测。本材料只供 Claude 做下一步判断，不表示已经开始补测。
