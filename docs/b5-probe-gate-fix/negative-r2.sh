#!/bin/bash
# B5-1 round 2 negative checks. All mutations are on throwaway copies under b5r2/neg; nothing committed.
B=/workspace/xy-probe-0df536d
W=$B/b5r2
N=$W/neg
L=$W/logs
S=0df536d29b4ef9a02fff869fdbc8f0711f3be737
export NODE_PATH=$B/deps/node_modules
unset XY_PROBE XY_PLANNED_ASSERTIONS XY_REPO XY_GATE_MODE XY_GATE_TARGET
NEW_GATE=$B/repo/tests/b5-gate.js
NEW_PROBE=$B/repo/tests/b5-probes-p1-p4.js
PREV_PROBE=$W/prev/tests/b5-probes-p1-p4.js   # d23ebf9 probe (previous round), for comparison
mkdir -p $W/prev/tests; git -C $B/repo show d23ebf9:tests/b5-probes-p1-p4.js > $PREV_PROBE
git -C $B/repo show d23ebf9:tests/b5-gate.js | cmp - $NEW_GATE && echo "b5-gate.js identical to d23ebf9"
rm -rf $N; mkdir -p $N $L
SUM=$L/r2-exit-codes.txt; : > $SUM

mkrepo() { rm -rf "$N/$1"; cp -a "$B/b5fix/base-wt" "$N/$1"; rm -rf "$N/$1/tests"; mkdir -p "$N/$1/tests"; cp "$NEW_GATE" "$N/$1/tests/b5-gate.js"; cp "$NEW_PROBE" "$N/$1/tests/b5-probes-p1-p4.js"; }

run() { # name dir cmd...
  local name=$1 dir=$2; shift 2
  ( cd "$dir" && "$@" ) > "$L/$name.out.txt" 2>&1
  local ec=$?
  echo "$name EXIT=$ec" | tee -a $SUM
  grep -E "probe source|GATE-FAIL|TIMEOUT|执行断言数|已知基线|已知缺陷 P3|结论|测试执行异常|THROWAWAY" "$L/$name.out.txt" | cut -c1-400 | sed 's/^/    /' | tee -a $SUM
  echo ---- | tee -a $SUM
}

mut() { # file spec-json
python3 - "$1" "$2" <<'PY'
import sys, json
from pathlib import Path
p=Path(sys.argv[1]); spec=json.loads(sys.argv[2]); t=p.read_text()
def rep(old,new):
    global t
    assert t.count(old)==1, old
    t=t.replace(old,new,1)
if spec.get('force_pass'):
    ids=spec['force_pass']
    needle="function check(name, ok, detail, kind) {\n"
    rep(needle, needle+"  if (" + " || ".join("currentTest === '%s'" % i for i in ids) + ") { ok = true; /* THROWAWAY: pretend assertions pass */ }\n")
if spec.get('force_pass_names'):
    needle="function check(name, ok, detail, kind) {\n"
    rep(needle, needle+"  if (" + " || ".join("name === %s" % json.dumps(n, ensure_ascii=False) for n in spec['force_pass_names']) + ") { ok = true; /* THROWAWAY: pretend this assertion passes */ }\n")
if spec.get('drop4'):
    ids=spec['drop4']
    old="    check(id + '-4 未以旧账号发起自动刷新（FIFO 无 shuidianBalance）',"
    rep(old, "    if (%s) /* THROWAWAY drop -4 to offset the +1 of the injected exception */\n" % " && ".join("id !== '%s'" % i for i in ids) + old)
end="    E.printLog();\n  });\n  await p3('P3-a',"
if spec.get('throw'):
    ids=spec['throw']
    rep(end, "    if (%s) throw new Error('THROWAWAY injected exception after all assertions');\n" % " || ".join("id === '%s'" % i for i in ids) + end)
p.write_text(t)
PY
}

both='["P3-a","P3-b"]'

echo '### R2-01 baseline, unmodified revised probe' | tee -a $SUM
mkrepo r01; run r2-01-baseline $N/r01 node tests/b5-gate.js --mode=baseline
echo '### R2-02 regression target 0df536d' | tee -a $SUM
mkrepo r02; run r2-02-regression-target-0df536d $N/r02 node tests/b5-gate.js --mode=regression --target=$S
echo '### R2-03 previous forced-pass negative: P3-a and P3-b assertions pass, no throw' | tee -a $SUM
mkrepo r03; mut $N/r03/tests/b5-probes-p1-p4.js "{\"force_pass\":$both}"; run r2-03-neg-baseline-p3a-p3b-forced-pass $N/r03 node tests/b5-gate.js --mode=baseline

echo '### R2-04 required case 1: P3-a and P3-b assertions all pass, then throw (count 86+2=88)' | tee -a $SUM
mkrepo r04; mut $N/r04/tests/b5-probes-p1-p4.js "{\"force_pass\":$both,\"throw\":$both}"; run r2-04-neg-pass-then-throw-both $N/r04 node tests/b5-gate.js --mode=baseline
cp $PREV_PROBE $N/r04/tests/b5-probes-p1-p4.js  # d23ebf9 probe, same mutation applied below
mut $N/r04/tests/b5-probes-p1-p4.js "{\"force_pass\":$both,\"throw\":$both}"
run r2-04-prev-d23ebf9-pass-then-throw-both $N/r04 node tests/b5-gate.js --mode=baseline

echo '### R2-05 case 1 equal-count variant: pass then throw, drop -4 in each, count stays 86' | tee -a $SUM
mkrepo r05; mut $N/r05/tests/b5-probes-p1-p4.js "{\"force_pass\":$both,\"throw\":$both,\"drop4\":$both}"; run r2-05-neg-pass-then-throw-both-count86 $N/r05 node tests/b5-gate.js --mode=baseline
cp $PREV_PROBE $N/r05/tests/b5-probes-p1-p4.js  # d23ebf9 probe, same mutation applied below
mut $N/r05/tests/b5-probes-p1-p4.js "{\"force_pass\":$both,\"throw\":$both,\"drop4\":$both}"
run r2-05-prev-d23ebf9-pass-then-throw-both-count86 $N/r05 node tests/b5-gate.js --mode=baseline

echo '### R2-06 only P3-a pass then throw, count 86 (drop P3-a -4)' | tee -a $SUM
mkrepo r06; mut $N/r06/tests/b5-probes-p1-p4.js '{"force_pass":["P3-a"],"throw":["P3-a"],"drop4":["P3-a"]}'; run r2-06-neg-p3a-only-pass-then-throw-count86 $N/r06 node tests/b5-gate.js --mode=baseline
cp $PREV_PROBE $N/r06/tests/b5-probes-p1-p4.js  # d23ebf9 probe, same mutation applied below
mut $N/r06/tests/b5-probes-p1-p4.js '{"force_pass":["P3-a"],"throw":["P3-a"],"drop4":["P3-a"]}'
run r2-06-prev-d23ebf9-p3a-only-pass-then-throw-count86 $N/r06 node tests/b5-gate.js --mode=baseline

echo '### R2-07 only P3-b pass then throw, count 86 (drop P3-b -4)' | tee -a $SUM
mkrepo r07; mut $N/r07/tests/b5-probes-p1-p4.js '{"force_pass":["P3-b"],"throw":["P3-b"],"drop4":["P3-b"]}'; run r2-07-neg-p3b-only-pass-then-throw-count86 $N/r07 node tests/b5-gate.js --mode=baseline
cp $PREV_PROBE $N/r07/tests/b5-probes-p1-p4.js  # d23ebf9 probe, same mutation applied below
mut $N/r07/tests/b5-probes-p1-p4.js '{"force_pass":["P3-b"],"throw":["P3-b"],"drop4":["P3-b"]}'
run r2-07-prev-d23ebf9-p3b-only-pass-then-throw-count86 $N/r07 node tests/b5-gate.js --mode=baseline

echo '### R2-08 designated assertions fail AND exception afterwards, both, count 88' | tee -a $SUM
mkrepo r08; mut $N/r08/tests/b5-probes-p1-p4.js "{\"throw\":$both}"; run r2-08-neg-designated-fail-then-throw-both $N/r08 node tests/b5-gate.js --mode=baseline

echo '### R2-09 designated assertions fail AND exception afterwards, both, count 86' | tee -a $SUM
mkrepo r09; mut $N/r09/tests/b5-probes-p1-p4.js "{\"throw\":$both,\"drop4\":$both}"; run r2-09-neg-designated-fail-then-throw-both-count86 $N/r09 node tests/b5-gate.js --mode=baseline
cp $PREV_PROBE $N/r09/tests/b5-probes-p1-p4.js  # d23ebf9 probe, same mutation applied below
mut $N/r09/tests/b5-probes-p1-p4.js "{\"throw\":$both,\"drop4\":$both}"
run r2-09-prev-d23ebf9-designated-fail-then-throw-both-count86 $N/r09 node tests/b5-gate.js --mode=baseline

echo '### R2-10 designated fail AND exception afterwards, only P3-b, count 86' | tee -a $SUM
mkrepo r10; mut $N/r10/tests/b5-probes-p1-p4.js '{"throw":["P3-b"],"drop4":["P3-b"]}'; run r2-10-neg-designated-fail-then-throw-p3b-count86 $N/r10 node tests/b5-gate.js --mode=baseline

echo '### R2-11 P3-b only one designated assertion fails (P3-b-3 forced pass), no exception' | tee -a $SUM
mkrepo r11; mut $N/r11/tests/b5-probes-p1-p4.js '{"force_pass_names":["P3-b-3 首页不显示 A 的余额/房间"]}'; run r2-11-neg-p3b-3-forced-pass $N/r11 node tests/b5-gate.js --mode=baseline
echo '### R2-12 P3-b only one designated assertion fails (P3-b-1 forced pass), no exception' | tee -a $SUM
mkrepo r12; mut $N/r12/tests/b5-probes-p1-p4.js '{"force_pass_names":["P3-b-1 不得建立可展示归属：sdSess.owner===\"\""]}'; run r2-12-neg-p3b-1-forced-pass $N/r12 node tests/b5-gate.js --mode=baseline

echo '### R2-13 regression: P3-a/P3-b pass then throw, count 86 — exception must stay blocking' | tee -a $SUM
mkrepo r13; mut $N/r13/tests/b5-probes-p1-p4.js "{\"force_pass\":$both,\"throw\":$both,\"drop4\":$both}"; run r2-13-regression-pass-then-throw-both-count86 $N/r13 node tests/b5-gate.js --mode=regression --target=$S
echo '### R2-14 regression: P3-a/P3-b forced pass, no throw (control)' | tee -a $SUM
mkrepo r14; mut $N/r14/tests/b5-probes-p1-p4.js "{\"force_pass\":$both}"; run r2-14-regression-forced-pass-control $N/r14 node tests/b5-gate.js --mode=regression --target=$S

echo '### R2-15 prefix-accident guard: designated P3-a-1 fails but only under a renamed name' | tee -a $SUM
mkrepo r15
python3 - $N/r15/tests/b5-probes-p1-p4.js <<'PY'
import sys
from pathlib import Path
p=Path(sys.argv[1]); t=p.read_text()
old="check(id + '-1 不得建立可展示归属：sdSess.owner===\"\"',"
assert t.count(old)==1
p.write_text(t.replace(old,"check(id + '-1 不得建立可展示归属：sdSess.owner===\"\"' + (id === 'P3-a' ? ' THROWAWAY-RENAMED' : ''),",1))
PY
run r2-15-neg-p3a-1-renamed $N/r15 node tests/b5-gate.js --mode=baseline
