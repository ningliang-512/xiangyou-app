# 3890022 测试日志

对应提交：`38900226e07d074f026e14fe130e45a31c162b2c`
代码分支：`fix/jw-login-recover-ui-6b53e81`，顶端保持 `3890022`，本证据分支不改动该分支。
父提交：`3e635612f5eb5694d637826915b8fe26a79198e8`
基线：`6b53e81b7794b935ae6be9198a3965078b1c6a44`

重跑时间：2026-12-24 15:58:10 +0800
`index.html` blob：`e17c4fe7ba5e4eadc29d9d7cbc40e9ce498a3e21`
`tests/jw-login-recover-ui.js` blob：`5befb280e43d2a29e559a95687a0756c879459e5`

判定以进程退出码为准。

| 日志 | 命令 | 退出码 | 结果 |
| --- | --- | --- | --- |
| logs/postfix-jw-login-recover-ui-3890022.txt | `node tests/jw-login-recover-ui.js`，在 3890022 上 | 0 | 268 pass, 0 fail |
| logs/prefix-jw-login-recover-ui-vs-3e63561.txt | 3890022 的更新测试，对 3e63561 的 index.html | 1 | 266 pass, 2 fail |
| logs/postfix-run-tests-3890022.txt | `node tests/run-tests.js`，在 3890022 上 | 0 | 614 pass, 0 fail |
| logs/postfix-a5-race-test-3890022.txt | `node tests/a5-race-test.js`，在 3890022 上 | 0 | race test pass |
| logs/postfix-b1-jw-web-login-3890022.txt | `node tests/b1-jw-web-login.js`，在 3890022 上 | 0 | 23 pass, 0 fail |

修复前的 2 条失败都是新组合的文案断言，原生登录和网页登录各一条：

- `native login / native clean + jwLocal + JS jw_logout_pending intent: error points at 「退出并清理旧凭证」 and does not suggest retrying login`
- `web login / native clean + jwLocal + JS jw_logout_pending intent: error points at 「退出并清理旧凭证」 and does not suggest retrying login`

当时实际文案：`登录未成功：旧凭证清理未确认，请重新尝试登录`

3890022 上这两条以及无 JS 退出意图的对照均通过。

本分支只新增 `docs/jw-login-recover-ui-3890022/` 下的说明和日志。不包含生产代码改动。未合并，未推 main，未创建 PR。
