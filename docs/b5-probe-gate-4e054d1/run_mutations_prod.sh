#!/bin/bash
set -e
BASE=/workspace/xy-probe-0df536d
MUT=$BASE/v4/mutations
PROBE=$BASE/repo/tests/b5-probes-p1-p4.js
SUMMARY=$MUT/summary-prod.txt
export NODE_PATH=$BASE/deps/node_modules
unset XY_PLANNED_ASSERTIONS
BASELINE_SHA=0df536d29b4ef9a02fff869fdbc8f0711f3be737
: > "$SUMMARY"

allow_dirty() {
  local probe="$1"
  python3 - "$probe" <<'PY'
from pathlib import Path
import sys
p = Path(sys.argv[1])
t = p.read_text()
# Soften both working-tree checks to warnings for throwaway production mutations
t = t.replace(
  "if (blob !== headBlob) { console.log('GATE-FAIL 工作区 index.html 与目标 commit 不一致'); process.exit(2); }",
  "if (blob !== headBlob) { console.log('MUTATION-ALLOW-DIRTY 工作区 index.html 与目标 commit 不一致（继续）'); }",
  1)
t = t.replace(
  "if (headBlob !== blob) { console.log('GATE-FAIL 工作区 index.html 与 HEAD 提交不一致'); process.exit(2); }",
  "if (headBlob !== blob) { console.log('MUTATION-ALLOW-DIRTY 工作区 index.html 与 HEAD 提交不一致（继续）'); }",
  1)
# baseline mode also locks EXPECTED_BLOB — skip that exit too
t = t.replace(
  "if (blob !== LOCK_BLOB) { console.log('GATE-FAIL index.html blob 与基线不一致'); process.exit(2); }",
  "if (blob !== LOCK_BLOB) { console.log('MUTATION-ALLOW-DIRTY blob 与基线不一致（继续）'); }",
  1)
p.write_text(t)
print('dirty-allow patched', p)
PY
}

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
  grep -E '结论|GATE-FAIL|TIMEOUT|阻断失败测试|纵深防御|MUTATION-ALLOW|B5_MODE|意外阻断' "$out" | tail -10 | tee -a "$SUMMARY" || true
  echo "----" >> "$SUMMARY"
}

echo '### M1 retry' | tee -a "$SUMMARY"
name=m1-drop-login-refresh-intercept
# repo already mutated from previous run; recreate
rm -rf "$MUT/${name}-repo" "$MUT/${name}-probe.js"
cp -a "$MUT/_clean-repo" "$MUT/${name}-repo"
cp "$PROBE" "$MUT/${name}-probe.js"
allow_dirty "$MUT/${name}-probe.js"
python3 - <<'PY'
from pathlib import Path
p = Path('/workspace/xy-probe-0df536d/v4/mutations/m1-drop-login-refresh-intercept-repo/app/src/main/assets/index.html')
t = p.read_text()
old = '      if (sdLoginOpActive() || sdRefreshBlockedByLogin()) return;'
if old not in t: raise SystemExit('m1 needle missing')
p.write_text(t.replace(old, '      // MUTATION m1: removed login-during refresh intercept\n', 1))
print('m1 prod patched')
PY
run_mut "$name" regression "$BASELINE_SHA"

echo '### M2 retry' | tee -a "$SUMMARY"
name=m2-drop-native-auth-confirmed
rm -rf "$MUT/${name}-repo" "$MUT/${name}-probe.js"
cp -a "$MUT/_clean-repo" "$MUT/${name}-repo"
cp "$PROBE" "$MUT/${name}-probe.js"
allow_dirty "$MUT/${name}-probe.js"
python3 - <<'PY'
from pathlib import Path
import re
p = Path('/workspace/xy-probe-0df536d/v4/mutations/m2-drop-native-auth-confirmed-repo/app/src/main/assets/index.html')
t = p.read_text()
m = re.search(r'function sdNativeAuthConfirmed\(st\) \{[\s\S]*?\n  \}', t)
if not m: raise SystemExit('m2 fn missing')
neu = 'function sdNativeAuthConfirmed(st) {\n    // MUTATION m2: always confirm\n    return true;\n  }'
p.write_text(t[:m.start()] + neu + t[m.end():])
print('m2 prod patched')
PY
run_mut "$name" regression "$BASELINE_SHA"

echo '### M3 retry' | tee -a "$SUMMARY"
name=m3-drop-p1-fail-closed
rm -rf "$MUT/${name}-repo" "$MUT/${name}-probe.js"
cp -a "$MUT/_clean-repo" "$MUT/${name}-repo"
cp "$PROBE" "$MUT/${name}-probe.js"
allow_dirty "$MUT/${name}-probe.js"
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
print('m3 prod patched')
PY
run_mut "$name" regression "$BASELINE_SHA"

echo '=== PROD MUTATION SUMMARY ==='
cat "$SUMMARY"
