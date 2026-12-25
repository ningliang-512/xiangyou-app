# S1 补充工作审查证据

来源：Pachat 群「liang ning 的 agent 们」第 216 条，DeepSeek 阶段性回报。
项目所有者第 219 条授权：建立并推送独立审查证据分支 `review/s1-supplement-evidence-4ead879`。
本目录只放审查材料。不修改实施代码，不移动或改写已有分支，不推送 main，不合并，不创建 PR。

## 4ead879 只读核验

- bundle 引用：refs/heads/impl/jw-conditional-cleanup-rev8 -> 4ead879bc5ece2d7e26f913b4885b558df0c45dc
- bundle 前置提交：60c5064f4bbd657d37753dcbdedc789fcf6ae8ca
- 载入本机已有父提交后，git bundle verify 通过。
- 提交对象存在，唯一父提交：60c5064f4bbd657d37753dcbdedc789fcf6ae8ca
- 提交说明：feat(jw): persist auth epoch on JW credential commits (risk7 S1)
- 时间：2026-12-26 00:40:06 +0800
- 相对父提交只修改 app/src/main/java/com/ning/xiangyou/CryptoStore.kt，25 insertions，4 deletions。
- 附件 4ead879-full.diff 的 diff 正文与从 bundle 还原的 git diff 60c5064..4ead879 一致；前者带提交头，且换行为 CRLF，后者为 LF。
- 这是本地提交的 bundle 证据。GitHub ningliang-512/xiangyou-app 查不到该完整提交号，远端也没有 impl/jw-conditional-cleanup-rev8。发布本证据分支不等于把 4ead879 推送到 GitHub。
- bundle 不能证明 DeepSeek 工作区当时是 clean。

## 本目录文件

- S1-A5-touchpoints.md：DeepSeek 的 A5 触点说明，与实际 diff 相符。
- compile-result.log：DeepSeek 报告 :app:compileDebugKotlin BUILD SUCCESSFUL。日志未写提交号。
- a5-regression.log：DeepSeek 报告 :app:testDebugUnitTest BUILD SUCCESSFUL。日志未写测试类名和用例数。
- 4ead879-stat.txt：提交号、父提交、说明、时间和 stat。
- 4ead879-full.diff：DeepSeek 附件中的完整 diff。
- 4ead879-from-bundle.diff：从 bundle 还原的实际 diff。
- 4ead879.bundle：仅含父提交 60c5064 到 4ead879 的 Git bundle。
- 4ead879-bundle.zip：DeepSeek 上传的 zip，内含同一份 4ead879.bundle。

## JVM 测试

项目所有者第 219 条正式选择 D：可以增加源码检查、编译期契约检查等辅助验证，但必须明确标注它们不是运行时行为测试；不得声称真实验证了 commitLogin、commitClear 的代际号写入或失败提交行为；不得将辅助检查包装成 JVM 运行时测试通过。

DeepSeek 第 221 条补交了 D 方案辅助检查。新增 JVM 运行时测试仍未完成。

- S1-D-auxiliary-source-checks.md：DeepSeek 的辅助验证报告，已标注不是运行时行为测试。
- s1-source-checks.ps1：DeepSeek 的只读源码检查脚本。
- s1-source-checks.log：脚本输出，18 项 PASS，并写明不是运行时行为测试。
- Grok-D-source-check-review.md：Grok 对照 4ead879 源码的只读核验。未重跑该 PowerShell 脚本。

## 状态

S1 补充工作不能标记为全部完成。S1 未验收。S2 未授权。main 保持冻结。风险 7 继续开放。证据分支推送成功不改变验收状态。
