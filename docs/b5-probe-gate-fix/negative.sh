#!/bin/bash
# Negative / infra checks for B5 fixes. All mutations are on throwaway copies; nothing committed.
B=/workspace/xy-probe-0df536d
W=$B/b5fix
N=$W/neg
L=$W/logs
S=0df536d29b4ef9a02fff869fdbc8f0711f3be737
export NODE_PATH=$B/deps/node_modules
unset XY_PROBE XY_PLANNED_ASSERTIONS XY_REPO XY_GATE_MODE XY_GATE_TARGET
FIXED_GATE=$B/repo/tests/b5-gate.js
FIXED_PROBE=$B/repo/tests/b5-probes-p1-p4.js
OLD_GATE=$W/old/tests/b5-gate.js
OLD_PROBE=$W/old/tests/b5-probes-p1-p4.js
rm -rf $N; mkdir -p $N $L $W/old/tests
git -C $B/repo show ec06e1c:tests/b5-gate.js > $OLD_GATE
git -C $B/repo show ec06e1c:tests/b5-probes-p1-p4.js > $OLD_PROBE
SUM=$L/negative-exit-codes.txt; : > $SUM

mkrepo() { rm -rf "$N/$1"; cp -a "$W/base-wt" "$N/$1"; cp "$FIXED_GATE" "$N/$1/tests/b5-gate.js"; cp "$FIXED_PROBE" "$N/$1/tests/b5-probes-p1-p4.js"; }

run() { # name dir cmd...
  local name=$1 dir=$2; shift 2
  local t0=$(date +%s)
  ( cd "$dir" && "$@" ) > "$L/$name.out.txt" 2>&1
  local ec=$?
  local t1=$(date +%s)
  echo "$name EXIT=$ec elapsed=$((t1-t0))s" | tee -a $SUM
  grep -E "probe source|GATE-FAIL|TIMEOUT|B5-GATE launching|已知基线|结论|锁定断言数" "$L/$name.out.txt" | sed 's/^/    /' | tee -a $SUM
  echo ---- | tee -a $SUM
}

force_pass() { python3 - "$1" "$2" <<'PY'
import sys
from pathlib import Path
p=Path(sys.argv[1]); ids=sys.argv[2].split(',')
t=p.read_text()
needle="function check(name, ok, detail, kind) {\n"
assert needle in t
inj="  if (" + " || ".join("['%s'].includes(currentTest)" % i for i in ids) + ") { ok = true; /* THROWAWAY NEGATIVE CHECK: pretend known defect not reproduced */ }\n"
p.write_text(t.replace(needle, needle+inj,1))
PY
}

echo '### 03 negative baseline: P3-a and P3-b forced to pass (throwaway probe)' | tee -a $SUM
mkrepo n03; force_pass $N/n03/tests/b5-probes-p1-p4.js P3-a,P3-b
run 03-neg-baseline-p3a-p3b-pass $N/n03 node tests/b5-gate.js --mode=baseline
mkrepo n03old; cp $OLD_GATE $N/n03old/tests/; cp $OLD_PROBE $N/n03old/tests/; force_pass $N/n03old/tests/b5-probes-p1-p4.js P3-a,P3-b
run 03-old-ec06e1c-neg-baseline-p3a-p3b-pass $N/n03old node tests/b5-gate.js --mode=baseline

echo '### 03b negative baseline: only P3-b forced to pass (throwaway probe)' | tee -a $SUM
mkrepo n03b; force_pass $N/n03b/tests/b5-probes-p1-p4.js P3-b
run 03b-neg-baseline-p3b-pass $N/n03b node tests/b5-gate.js --mode=baseline

echo '### 03c negative baseline: P3-a skipped (not completed), PLANNED_TESTS unchanged' | tee -a $SUM
mkrepo n03c
python3 - $N/n03c/tests/b5-probes-p1-p4.js <<'PY'
import sys
from pathlib import Path
p=Path(sys.argv[1]); t=p.read_text()
old="  await p3('P3-a',"
assert t.count(old)==1
p.write_text(t.replace(old,"  /* THROWAWAY */ void 0 && await p3('P3-a',",1))
PY
run 03c-neg-baseline-p3a-not-completed $N/n03c node tests/b5-gate.js --mode=baseline

echo '### 03d baseline: unexpected blocking failure (X1 forced fail) while P3-a/P3-b reproduced' | tee -a $SUM
mkrepo n03d
python3 - $N/n03d/tests/b5-probes-p1-p4.js <<'PY'
import sys
from pathlib import Path
p=Path(sys.argv[1]); t=p.read_text()
needle="function check(name, ok, detail, kind) {\n"
p.write_text(t.replace(needle, needle+"  if (currentTest === 'X1') { ok = false; /* THROWAWAY */ }\n",1))
PY
run 03d-neg-baseline-unexpected-x1-fail $N/n03d node tests/b5-gate.js --mode=baseline

echo '### 04 XY_PLANNED_ASSERTIONS override ignored' | tee -a $SUM
mkrepo n04
run 04a-baseline-env-planned-1 $N/n04 env XY_PLANNED_ASSERTIONS=1 node tests/b5-gate.js --mode=baseline
run 04a-old-ec06e1c-baseline-env-planned-1 $N/n04 env XY_PLANNED_ASSERTIONS=1 node $OLD_GATE --mode=baseline
python3 - $N/n04/tests/b5-probes-p1-p4.js <<'PY'
import sys
from pathlib import Path
p=Path(sys.argv[1]); t=p.read_text()
lines=t.split('\n'); n=0
for i,l in enumerate(lines):
    if n<2 and l.strip().startswith("check('P4a-"):
        lines[i]='    /* THROWAWAY dropped assertion */'; n+=1
assert n==2
p.write_text('\n'.join(lines))
PY
run 04b-baseline-two-assertions-dropped-env-84 $N/n04 env XY_PLANNED_ASSERTIONS=84 node tests/b5-gate.js --mode=baseline

echo '### 05 wrapper timeout on synchronous infinite loop (throwaway probe)' | tee -a $SUM
mkrepo n05
printf "'use strict';\nconsole.log('THROWAWAY sync spin probe start');\nwhile (true) {}\n" > $N/n05/tests/b5-probes-p1-p4.js
run 05-wrapper-timeout-sync-spin-committed-45000 $N/n05 timeout 120 node tests/b5-gate.js --mode=baseline

echo '### 06 missing default probe' | tee -a $SUM
mkrepo n06; rm $N/n06/tests/b5-probes-p1-p4.js
ls -l $B/claude-probes-0df536d-v4.js $N/claude-probes-0df536d-v4.js 2>&1 | sed 's/^/    old fallback candidate: /' | tee -a $SUM
run 06-missing-default-probe $N/n06 node tests/b5-gate.js --mode=baseline
run 06b-explicit-XY_PROBE-missing $N/n06 env XY_PROBE=$N/does-not-exist.js node tests/b5-gate.js --mode=baseline

echo '### 07 prior infra checks' | tee -a $SUM
mkrepo n07
run 07a-infra-wrong-target $N/n07 node tests/b5-gate.js --mode=regression --target=d91a409cc1e4b35e67a76d3c26e8b611eb95dee9
printf '\n<!-- THROWAWAY dirty -->\n' >> $N/n07/app/src/main/assets/index.html
run 07b-infra-dirty-index-html-baseline $N/n07 node tests/b5-gate.js --mode=baseline
mkrepo n07c; printf '\n<!-- THROWAWAY dirty -->\n' >> $N/n07c/app/src/main/assets/index.html
run 07b-infra-dirty-index-html-regression $N/n07c node tests/b5-gate.js --mode=regression --target=$S
mkrepo n07d
python3 - $N/n07d/tests/b5-probes-p1-p4.js <<'PY'
import sys
from pathlib import Path
p=Path(sys.argv[1]); t=p.read_text()
old="  await p3('P3-a',"
assert t.count(old)==1
p.write_text(t.replace(old,"  return; /* THROWAWAY early return, no forced exit code */\n"+old,1))
PY
run 07c-infra-early-return $N/n07d node tests/b5-gate.js --mode=baseline
mkrepo n07e
python3 - $N/n07e/tests/b5-probes-p1-p4.js <<'PY'
import sys
from pathlib import Path
p=Path(sys.argv[1]); t=p.read_text()
old="  await p3('P3-a',"
assert t.count(old)==1
p.write_text(t.replace(old,"  await new Promise(() => {}); /* THROWAWAY async hang */\n"+old,1))
PY
run 07d-infra-async-hang $N/n07e timeout 120 node tests/b5-gate.js --mode=baseline
