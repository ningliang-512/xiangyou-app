# B5 mutation / infra results (throwaway copies under v4/mutations; not committed)

| ID | Mutation | Mode | Exit | Result |
|---|---|---|---|---|
| M1b | Remove refreshWater login intercept + sdRefreshBlockedByLogin always false | regression | **1** | Blocking fails include **X2** (unexpected). Gate fails. |
| M2 | sdNativeAuthConfirmed always true | regression | **1** | Extra blocking fails **P3-c2, P3-d**. Gate fails. |
| M3 | pending no longer fail-closes display | regression | **1** | Blocking fails include **P1**. Gate fails. |
| M4 | async hang (watchdog 2500ms) | baseline | **2** | TIMEOUT. |
| M5 | force X1-1 assertion false | baseline | **1** | Unexpected blocking X1. |
| M6 | throwaway probe: reclassify P3-a/P3-b as defense | regression | **0** | Blocking pass; defense fails reported; green. |
| INFRA wrong target | regression target=d91a409… | regression | **2** | HEAD mismatch. |
| INFRA dirty html | append comment to index.html | regression | **2** | working tree != HEAD blob. |
| INFRA early return | return after P1 without forcing exit | baseline | **1** | incompleteGate non-zero. |

## M6 construction
On throwaway probe only: `P3-a`/`P3-b` TEST_CLASS changed from `blocking` to `defense`; KNOWN_BASELINE_BLOCKING_TESTS cleared. Production untouched. Demonstrates defense failures do not block regression green.

## Dirty-tree note for M1–M3
Production mutations change index.html, which normally fails blob/HEAD checks (exit 2). Throwaway probe copies soft-warned those checks so the mutated production code could run; the committed probe still hard-fails dirty trees.
