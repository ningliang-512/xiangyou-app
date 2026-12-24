# 湘邮助手 B5 探针 v4 + 门禁交付（基线 0df536d）

## 提交
- branch: `test/b5-probe-gate-0df536d`（**未推送**，无 upstream）
- commit: `4e054d1b1f085e8fbf4b6e1c5b98ee56da4a57c5`
- parent: `0df536d29b4ef9a02fff869fdbc8f0711f3be737`
- files: only `tests/b5-probes-p1-p4.js`, `tests/b5-gate.js`
- full diff: `/workspace/xy-probe-0df536d/v4/commit.diff`

## 工作副本（v2/v3 未改）
- v4 probe: `/workspace/xy-probe-0df536d/claude-probes-0df536d-v4.js`
- NODE_PATH: `/workspace/xy-probe-0df536d/deps/node_modules`

## 两种模式日志
| Mode | Log | Exit | Notes |
|---|---|---|---|
| baseline 取证 | `v4/baseline-mode.out.txt` | **0** | 15/15 tests; 86/86 asserts; known blocking P3-a,P3-b reproduced; defense fails reported; product-gap=1 |
| regression | `v4/regression-mode.out.txt` | **1** | same HEAD target 0df536d; blocking fails P3-a,P3-b → not green |

### Exit-code meanings
**baseline**: 0=forensics complete & blocking fails ⊆ known {P3-a,P3-b}; 1=unexpected blocking / assert count mismatch; 2=infra/timeout/HEAD|blob mismatch. Known-defect reproduction is **not** treated as repair-gate failure.
**regression**: 0=all blocking+pass-expected pass & complete; 1=blocking fail / assert mismatch / incomplete; 2=infra. Defense/low-priority failures reported, do not block green.

## Classification (v4)
- blocking: P1, P3-a, P3-b, P3-c1/c2/d & P4-a & X1/X2 as pass-expected
- defense: P2-b, P2-b2, P4-b, P4-c, P4-d
- low-priority: P2-a
- product-gap (not failure): P1-13 prompt wording「请重新登录后查看」

## P1 prompt gap classification
Recorded as `product-gap` only; does **not** decide blocking result. Fail-closed behavior itself is asserted by P1-1..P1-18 (blocking).

## UNVERIFIED (P4)
- Startup getState-failure path is an exceptional entry; normal “A online → login form for B” UI path not demonstrated.
- P4-d A-late in-flight is function-level (`refreshJw` + `kbLabel`), not a user-path in-flight request.
- Consecutive sync failure covers getState throws only, not native jw FIFO / real WebView.

## Mutations
See `v4/mutation-results.md` and `v4/mutation-snippets/`.

## Frozen scope
CryptoStore.kt, a5-race-test.js, index.html production content unchanged in commit. No push to main or any remote.
