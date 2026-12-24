cd /workspace/xy-probe-0df536d/b5fix
B=/workspace/xy-probe-0df536d; W=$PWD; N=$PWD/neg; L=$PWD/logs
export NODE_PATH=$B/deps/node_modules; unset XY_PROBE XY_PLANNED_ASSERTIONS
mk(){ rm -rf $N/$1; cp -a $W/base-wt $N/$1; cp $B/repo/tests/b5-gate.js $B/repo/tests/b5-probes-p1-p4.js $N/$1/tests/; }
mk n04old; cp old/tests/b5-gate.js old/tests/b5-probes-p1-p4.js $N/n04old/tests/
(cd $N/n04old && XY_PLANNED_ASSERTIONS=1 node tests/b5-gate.js --mode=baseline) > $L/04a-old-ec06e1c-baseline-env-planned-1.out.txt 2>&1; echo old-env1=$?; grep -E "锁定断言数|结论" $L/04a-old-ec06e1c-baseline-env-planned-1.out.txt
mk n07d; python3 - $N/n07d/tests/b5-probes-p1-p4.js <<'PY'
import sys
from pathlib import Path
p=Path(sys.argv[1]); t=p.read_text()
old="  await runTest('P2-a',"
assert t.count(old)==1
p.write_text(t.replace(old,"  console.log('EARLY RETURN AFTER P1'); done=true; clearTimeout(watchdog); return; /* THROWAWAY */\n"+old,1))
PY
(cd $N/n07d && timeout 60 node tests/b5-gate.js --mode=baseline) > $L/07c-infra-early-return.out.txt 2>&1; echo early=$?; grep -E "EARLY|GATE-FAIL|TIMEOUT|结论" $L/07c-infra-early-return.out.txt
mk n06old; cp old/tests/b5-gate.js $N/n06old/tests/; rm -f $N/n06old/tests/b5-probes-p1-p4.js
(cd $N/n06old && timeout 60 node tests/b5-gate.js --mode=baseline) > $L/06-old-ec06e1c-missing-default-probe.out.txt 2>&1; echo oldmissing=$?; grep -E "probe:|探针版本|结论" $L/06-old-ec06e1c-missing-default-probe.out.txt
mk n06x; mv $N/n06x/tests/b5-probes-p1-p4.js $N/n06x/external-probe.js
(cd $N/n06x && XY_PROBE=$N/n06x/external-probe.js node tests/b5-gate.js --mode=baseline) > $L/06c-explicit-XY_PROBE-external.out.txt 2>&1; echo explicit=$?; grep -E "probe source|结论" $L/06c-explicit-XY_PROBE-external.out.txt
