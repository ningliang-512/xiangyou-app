# JW branch 4 tests review evidence

- Test branch: `review/jw-branch4-tests-4b76a0a`
- Test commit: `95f14fc679b6c7b3d27f54b78c6435126c5475f0`
- Parent commit: `4b76a0abb3387e0af2082e79642c60f02a274076`
- Evidence branch: `review/jw-branch4-tests-4b76a0a-evidence`
- Full diff: `4b76a0a-vs-95f14fc.diff`
- diff SHA256: `0b8ac73a27c11fe43c548c982bbf9a5177a5f2694bc15adac77a7234685f1c84`

This evidence branch stores the full diff against `4b76a0a`, the diff SHA256, and before/after test logs. The test commit itself changes only:

```
 tests/b1-jw-web-login.js     | 26 ++++++++++++--
 tests/jw-login-recover-ui.js | 86 ++++++++++++++++++++++++++++++++++++++++++++
 2 files changed, 110 insertions(+), 2 deletions(-)
```

`app/src/main/assets/index.html`, Kotlin files, and design documents were not changed. No existing assertion was deleted, skipped, or loosened. `main` was not pushed. No existing branch was moved. No pull request was opened. Nothing was merged.

## New assertions

26 new `ok()` assertions were added in `tests/jw-login-recover-ui.js`. `tests/b1-jw-web-login.js` kept the same 15 `ok()` calls and only changed the startup `getState` stub.

The new recover-UI assertions cover:

1. Cancel confirmation: `jwConditionalLogout` is not called, `jw_logout_pending` is not deleted, login hold remains, unconditional `jwLogout` is not called.
2. Conditional cleanup failure, separately for `state_changed`, `busy`, `state_unknown`, and `native_pending`: JS intent and login hold checks, plus no mistaken unconditional fallback except the designed `native_pending` -> branch 1A path.
3. Confirmation snapshot: a later `getState` does not replace the original `expectedIdentity` / `expectedEpoch`; native `jwConditionalLogout` is invoked with those original values.

## native_pending vs owner failure rule

Design 5.3 routes `native_pending` to rev5 branch 1A, the authoritative `jwLogout` path. Existing assertion `N15 native_pending reclassifies to branch 1A authoritative jwLogout` was kept unchanged.

The owner requirement that a conditional-cleanup failure must not fall back to unconditional `jwLogout` conflicts with that designed `native_pending` -> 1A path. Production behavior was not changed. The existing N15 assertion was not weakened. Additional intent/hold checks follow the design:

- After successful 1A cleanup, JS intent deletion and hold release are 1A success rules.
- If 1A `jwLogout` fails, the JS intent remains and the login hold remains.

## B1 startup simulation

On `4b76a0a`, `tests/b1-jw-web-login.js` stubbed startup `getState` as a failure. The later login hold then blocked web login, producing 9 pass, 14 fail. The stub now returns a complete clean state with boolean `jwLogoutPending=false` and `persistenceUnconfirmed=false`, while keeping `jwLocal` / `jwSessionReady` false so the login form stays visible. B1 assertions were not loosened.

After that stub change, B1 is 23 pass, 0 fail. Temporarily deleting the production `clearJwSessionData()` call after successful web login, without committing that mutation, produced 11 pass, 12 fail. Production code was restored and was not changed.

## Before / after results

| Command | Before `4b76a0a` | After `95f14fc` |
| --- | --- | --- |
| `node tests/run-tests.js` | 622 pass, 0 fail | 622 pass, 0 fail |
| `node tests/jw-login-recover-ui.js` | 361 pass, 0 fail | 387 pass, 0 fail |
| `node tests/a5-race-test.js` | pass | pass |
| `node tests/b1-jw-web-login.js` | 9 pass, 14 fail | 23 pass, 0 fail |
| `./gradlew testDebugUnitTest assembleDebug` | BUILD SUCCESSFUL | BUILD SUCCESSFUL |
| `node tests/b1-restart-path.js` | not present, not run | not present, not run |

## Production defects

No new test exposed a production-code defect. All newly added assertions passed against `4b76a0a` production code.

## Unverified items

N23, N27, N29, and N30 remain unverified. Node simulation cannot prove native lock ordering, persistLock serialization, pending-fence Cookie writeback, FIFO submit failure, or `jwAuthBusy` hold-until-terminal-state. Risk 7 is not claimed closed.
