#!/bin/bash
set -e
BASE=/workspace/xy-probe-0df536d
MUT=$BASE/v4/mutations
rm -rf "$MUT"
mkdir -p "$MUT"
export NODE_PATH=$BASE/deps/node_modules
unset XY_PLANNED_ASSERTIONS
PROBE=$BASE/repo/tests/b5-probes-p1-p4.js
SUMMARY=$MUT/summary.txt
: > "$SUMMARY"

cp -a "$BASE/repo" "$MUT/_clean-repo"
# Keep only committed-like tree for index.html mutations; probe files exist in working tree which is fine

run_mut() {
  local name="$1"; local mode="$2"; local target="$3"
  local out="$MUT/${name}.out.txt"
  local err="$MUT/${name}.err.txt"
  set +e
  if [ "$mode" = baseline ]; then
    XY_REPO="$MUT/${name}-repo" node "$MUT/${name}-probe.js" --mode=baseline >"$out" 2>"$err"
  else
    XY_REPO="$MUT/${name}-repo" node "$MUT/${name}-probe.js" --mode=regression --target="$target" >"$out" 2>"$err"
  fi
  local ec=$?
  set -e
  echo "${name}_EXIT:$ec" | tee -a "$SUMMARY"
  grep -E '结论|GATE-FAIL|TIMEOUT|阻断失败测试|纵深防御失败|B5_MODE' "$out" | tail -6 | tee -a "$SUMMARY" || true
  echo "----" >> "$SUMMARY"
}


BASELINE_SHA=0df536d29b4ef9a02fff869fdbc8f0711f3be737

echo '### M1 drop login-during refresh intercept' | tee -a "$SUMMARY"
name=m1-drop-login-refresh-intercept
cp -a "$MUT/_clean-repo" "$MUT/${name}-repo"
cp "$PROBE" "$MUT/${name}-probe.js"
python3 - <<'PY'
from pathlib import Path
p = Path('/workspace/xy-probe-0df536d/v4/mutations/m1-drop-login-refresh-intercept-repo/app/src/main/assets/index.html')
t = p.read_text()
old = '      if (sdLoginOpActive() || sdRefreshBlockedByLogin()) return;'
if old not in t: raise SystemExit('m1 needle missing')
p.write_text(t.replace(old, '      // MUTATION m1: removed login-during refresh intercept\n', 1))
print('m1 patched')
PY
run_mut "$name" regression "$BASELINE_SHA"

echo '### M2 drop owner/session confirmation' | tee -a "$SUMMARY"
name=m2-drop-native-auth-confirmed
cp -a "$MUT/_clean-repo" "$MUT/${name}-repo"
cp "$PROBE" "$MUT/${name}-probe.js"
python3 - <<'PY'
from pathlib import Path
p = Path('/workspace/xy-probe-0df536d/v4/mutations/m2-drop-native-auth-confirmed-repo/app/src/main/assets/index.html')
t = p.read_text()
import re
m = re.search(r'function sdNativeAuthConfirmed\(st\) \{[\s\S]*?\n  \}', t)
if not m: raise SystemExit('m2 fn missing')
neu = 'function sdNativeAuthConfirmed(st) {\n    // MUTATION m2: always confirm\n    return true;\n  }'
p.write_text(t[:m.start()] + neu + t[m.end():])
print('m2 patched', m.start())
PY
run_mut "$name" regression "$BASELINE_SHA"

echo '### M3 drop P1 fail-closed on pending' | tee -a "$SUMMARY"
name=m3-drop-p1-fail-closed
cp -a "$MUT/_clean-repo" "$MUT/${name}-repo"
cp "$PROBE" "$MUT/${name}-probe.js"
python3 - <<'PY'
from pathlib import Path
p = Path('/workspace/xy-probe-0df536d/v4/mutations/m3-drop-p1-fail-closed-repo/app/src/main/assets/index.html')
t = p.read_text()
old = '''      if (st.sdAuthPending) {
        sdNotePending(true);
        // 无当前登录时 pending 必须 fail-closed 并清会话。
        // 当前登录在途时，JS 看不到 pending txId，不能证明它是否由本次操作产生；
        // 不得 sessInvalidate / 推进 reqSeq，否则会误杀当前登录。展示仍 fail-closed。
        if (!sdLoginOpActive()) {
          sessInvalidate(sdSess); reqSeq.sd++;
          if (typeof releaseSdRefresh === 'function') releaseSdRefresh();
          sdBlockEpoch++;
        }
        sdDisplayBlocked = true;
        $('water-result').style.display = 'none';
        $('history-card').style.display = 'none';
        renderHome();
      }'''
neu = '''      if (st.sdAuthPending) {
        // MUTATION m3: pending no longer fail-closes display
        sdNotePending(true);
      }'''
if old not in t: raise SystemExit('m3 block missing')
p.write_text(t.replace(old, neu, 1))
print('m3 patched')
PY
run_mut "$name" regression "$BASELINE_SHA"

echo '### M4 force async hang / timeout' | tee -a "$SUMMARY"
name=m4-async-timeout
cp -a "$MUT/_clean-repo" "$MUT/${name}-repo"
cp "$PROBE" "$MUT/${name}-probe.js"
python3 - <<'PY'
from pathlib import Path
p = Path('/workspace/xy-probe-0df536d/v4/mutations/m4-async-timeout-probe.js')
t = p.read_text()
t = t.replace('const WATCHDOG_MS = 20000;', 'const WATCHDOG_MS = 2500;', 1)
needle = "(async () => {\n  await runTest('P1'"
repl = "(async () => {\n  await new Promise(() => {});\n  await runTest('P1'"
if needle not in t: raise SystemExit('m4 needle missing')
p.write_text(t.replace(needle, repl, 1))
print('m4 patched')
PY
run_mut "$name" baseline "$BASELINE_SHA"

echo '### M5 forced assertion failure on pass-expected' | tee -a "$SUMMARY"
name=m5-forced-assert-fail
cp -a "$MUT/_clean-repo" "$MUT/${name}-repo"
cp "$PROBE" "$MUT/${name}-probe.js"
python3 - <<'PY'
from pathlib import Path
p = Path('/workspace/xy-probe-0df536d/v4/mutations/m5-forced-assert-fail-probe.js')
t = p.read_text()
old = "check('X1-1 登录成功后 sdSess.owner===B', E.P.sdSess.owner === 'B'"
neu = "check('X1-1 登录成功后 sdSess.owner===B', false /* MUTATION m5 forced fail */"
if old not in t: raise SystemExit('m5 needle missing')
p.write_text(t.replace(old, neu, 1))
print('m5 patched')
PY
run_mut "$name" baseline "$BASELINE_SHA"

echo '### M6 defense all fail but blocking pass => exit 0' | tee -a "$SUMMARY"
name=m6-defense-fail-blocking-pass
cp -a "$MUT/_clean-repo" "$MUT/${name}-repo"
cp "$PROBE" "$MUT/${name}-probe.js"
python3 - <<'PY'
from pathlib import Path
p = Path('/workspace/xy-probe-0df536d/v4/mutations/m6-defense-fail-blocking-pass-probe.js')
t = p.read_text()
# Bypass baseline blocking defects in throwaway probe only: reclassify P3-a/P3-b as defense
t = t.replace("'P3-a': 'blocking'", "'P3-a': 'defense' /* MUTATION m6 bypass blocking */", 1)
t = t.replace("'P3-b': 'blocking'", "'P3-b': 'defense' /* MUTATION m6 bypass blocking */", 1)
# Also empty known set so baseline mode isn't used; run regression
t = t.replace("const KNOWN_BASELINE_BLOCKING_TESTS = new Set(['P3-a', 'P3-b']);",
             "const KNOWN_BASELINE_BLOCKING_TESTS = new Set(); /* MUTATION m6 */", 1)
# Force remaining defense tests to stay failing is already true on baseline.
# Force low-priority P2-a stays non-blocking.
p.write_text(t)
print('m6 patched: P3-a/P3-b reclassified to defense on throwaway probe')
PY
run_mut "$name" regression "$BASELINE_SHA"

echo '### INFRA wrong target SHA' | tee -a "$SUMMARY"
name=infra-wrong-target
cp -a "$MUT/_clean-repo" "$MUT/${name}-repo"
cp "$PROBE" "$MUT/${name}-probe.js"
run_mut "$name" regression d91a409cc1e4b35e67a76d3c26e8b611eb95dee9

echo '### INFRA modified index.html vs HEAD' | tee -a "$SUMMARY"
name=infra-modified-html
cp -a "$MUT/_clean-repo" "$MUT/${name}-repo"
cp "$PROBE" "$MUT/${name}-probe.js"
echo ' <!-- mutation-touch -->' >> "$MUT/${name}-repo/app/src/main/assets/index.html"
run_mut "$name" regression "$BASELINE_SHA"

echo '### INFRA early return without forced exit code' | tee -a "$SUMMARY"
name=infra-early-return
cp -a "$MUT/_clean-repo" "$MUT/${name}-repo"
cp "$PROBE" "$MUT/${name}-probe.js"
python3 - <<'PY'
from pathlib import Path
p = Path('/workspace/xy-probe-0df536d/v4/mutations/infra-early-return-probe.js')
t = p.read_text()
needle = "await runTest('P2-a',"
repl = "console.log('EARLY RETURN AFTER P1'); done=true; clearTimeout(watchdog); return;\n  await runTest('P2-a',"
if needle not in t: raise SystemExit('early needle missing')
p.write_text(t.replace(needle, repl, 1))
print('early patched')
PY
run_mut "$name" baseline "$BASELINE_SHA"

echo '=== MUTATION SUMMARY ==='
cat "$SUMMARY"
