#!/bin/bash
set -e
BASE=/workspace/xy-probe-0df536d
MUT=$BASE/v4/mutations
PROBE=$BASE/repo/tests/b5-probes-p1-p4.js
export NODE_PATH=$BASE/deps/node_modules
unset XY_PLANNED_ASSERTIONS
BASELINE_SHA=0df536d29b4ef9a02fff869fdbc8f0711f3be737
name=m1b-drop-login-refresh-all
rm -rf "$MUT/${name}-repo" "$MUT/${name}-probe.js"
cp -a "$MUT/_clean-repo" "$MUT/${name}-repo"
cp "$PROBE" "$MUT/${name}-probe.js"
python3 - "$MUT/${name}-probe.js" <<'PY'
from pathlib import Path
import sys
p = Path(sys.argv[1]); t = p.read_text()
repls = [
 ('if (blob !== headBlob) { console.log(\'GATE-FAIL 工作区 index.html 与目标 commit 不一致\'); process.exit(2); }',
  'if (blob !== headBlob) { console.log(\'MUTATION-ALLOW-DIRTY\'); }'),
 ('if (headBlob !== blob) { console.log(\'GATE-FAIL 工作区 index.html 与 HEAD 提交不一致\'); process.exit(2); }',
  'if (headBlob !== blob) { console.log(\'MUTATION-ALLOW-DIRTY\'); }'),
 ('if (blob !== LOCK_BLOB) { console.log(\'GATE-FAIL index.html blob 与基线不一致\'); process.exit(2); }',
  'if (blob !== LOCK_BLOB) { console.log(\'MUTATION-ALLOW-DIRTY\'); }'),
]
for a,b in repls:
  if a not in t: raise SystemExit('missing '+a[:50])
  t = t.replace(a,b,1)
p.write_text(t)
print('probe dirty ok')
PY
python3 <<'PY'
from pathlib import Path
p = Path('/workspace/xy-probe-0df536d/v4/mutations/m1b-drop-login-refresh-all-repo/app/src/main/assets/index.html')
t = p.read_text()
old1 = '      if (sdLoginOpActive() || sdRefreshBlockedByLogin()) return;'
if old1 not in t: raise SystemExit('old1 missing')
t = t.replace(old1, '      // MUTATION m1b removed refreshWater login intercept\n', 1)
i = t.find('function sdRefreshBlockedByLogin')
if i < 0: raise SystemExit('fn missing')
j = t.find('\n  function ', i+1)
if j < 0: j = t.find('\n  async function ', i+1)
if j < 0: raise SystemExit('end missing')
k = t.rfind('}', i, j)
neu = 'function sdRefreshBlockedByLogin() {\n    // MUTATION m1b never block\n    return false;\n  }'
t = t[:i] + neu + t[k+1:]
p.write_text(t)
print('m1b patched', i, k)
PY
set +e
XY_REPO="$MUT/${name}-repo" node "$MUT/${name}-probe.js" --mode=regression --target=$BASELINE_SHA >"$MUT/${name}.out.txt" 2>"$MUT/${name}.err.txt"
echo M1B_EXIT:$?
set -e
grep -E '结论|阻断失败测试|X2-|意外阻断|FAIL X2|PASS X2' "$MUT/${name}.out.txt" | tail -40
