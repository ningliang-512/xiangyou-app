# 第二期自动恢复实施证据（60c5064）

本目录只提供复审材料。它在独立证据分支上，不改变实施分支。

- 实施分支：`feat/jw-cleanup-auto-recovery-3890022`
- 实施提交：`60c5064f4bbd657d37753dcbdedc789fcf6ae8ca`
- 父提交：`38900226e07d074f026e14fe130e45a31c162b2c`
- 设计规格：`review/jw-cleanup-auto-recovery-design-3890022` 的 `36aa2e542b9c7436cbf5d2e750dcfa41eeeaa64f`（`phase2-design-r5.md`）
- 相对 `3890022` 只改了 `app/src/main/assets/index.html` 和 `tests/jw-login-recover-ui.js`
- 完整 diff：`full.diff`，sha256 `83bd25af6a185e0b00690cf13b92f533c6f6db0c478cdae533509632f77fb697`

日志是 2026-12-24 17:26（UTC+8）在该提交上重新运行的。退出码按进程退出码记录。

| 命令 | 退出码 | 结果 | 日志 |
| --- | --- | --- | --- |
| `node tests/jw-login-recover-ui.js`，在 `60c5064` | 0 | 323 pass, 0 fail | `jw-login-recover-ui.impl.log` |
| 同一份更新后的测试，针对未修改的 `3890022` `index.html` | 1 | 223 pass, 100 fail | `jw-login-recover-ui.vs-3890022.log` |
| `node tests/jw-login-recover-ui.js`，在未修改的 `3890022` | 0 | 268 pass, 0 fail | `jw-login-recover-ui.3890022-baseline.log` |
| `node tests/run-tests.js`，在 `60c5064` | 0 | 614 pass, 0 fail | `run-tests.log` |
| `node tests/a5-race-test.js`，在 `60c5064` | 0 | race test pass | `a5-race-test.log` |
| `node tests/b1-jw-web-login.js`，在 `60c5064` | 1 | 9 pass, 14 fail | `b1-jw-web-login.impl.log` |
| `node tests/b1-jw-web-login.js`，在未修改的 `3890022` | 0 | 23 pass, 0 fail | `b1-jw-web-login.3890022.log` |

## 需要复审注意的一点

`tests/b1-jw-web-login.js` 在 `60c5064` 上失败，在 `3890022` 上通过。该测试的启动桩让 `getState` 固定返回失败（`tests/b1-jw-web-login.js` 注释：`Startup getState fails`）。r5 把启动 `getState` 失败归为 UNKNOWN，并保持 `jwLoginHold`，因此网页登录处理函数在调用原生之前返回。B1 用例随后无法完成网页登录。

本轮授权不允许修改 `tests/b1-jw-web-login.js`，也不处理 B1 回调丢失。这里只记录该回归结果，不把它写成已通过。

`jwLogoutPending === true` 时，`3890022` 原有的 `applyJwStartupAuth` 仍会删除教务缓存。新增的 UNKNOWN 门控本身不删除缓存。

实施授权不等于验收通过。未推 `main`，未合并，未创建 PR。
