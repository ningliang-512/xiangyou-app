#!/bin/bash
# B5-4: execution exceptions in any test must exit 2. Mutations are on throwaway copies only.
# Usage (from repo root): NODE_PATH=<linkedom>/node_modules bash docs/b5-probe-gate-fix/negative-r3.sh <probe-git-ref|WORKTREE> <logdir>
set -u
REPO=$(git rev-parse --show-toplevel); REF=$1; OUT=$(mkdir -p "$2" && cd "$2" && pwd)
S=0df536d29b4ef9a02fff869fdbc8f0711f3be737
unset XY_PROBE XY_REPO XY_GATE_MODE XY_GATE_TARGET
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
git clone -q "$REPO" "$T/base" && git -C "$T/base" -c advice.detachedHead=false checkout -q $S || exit 2
if [ "$REF" = WORKTREE ]; then cp "$REPO/tests/b5-probes-p1-p4.js" "$T/probe.js"; else git -C "$REPO" show "$REF:tests/b5-probes-p1-p4.js" > "$T/probe.js" || exit 2; fi
SUM="$OUT/r3-exit-codes.txt"; : > "$SUM"
for t in P2a P2b P2b2 P4b P4c P4d P1 X1; do
  # replace the test's last check() statement with a throw: assertion total stays 86
  python3 - "$T/probe.js" "$T/m-$t.js" "$t" <<'PY' || exit 2
import sys, re
src, dst, t = sys.argv[1:]
L = open(src, encoding='utf8').read().split('\n')
hits = [i for i, l in enumerate(L) if re.match(r"\s*check\('%s-\d+ " % t, l)]
i = hits[-1]; j = i
while not L[j].rstrip().endswith(');'): j += 1
L[i:j+1] = ["    throw new Error('B5-4 injected in %s');" % t]
open(dst, 'w', encoding='utf8').write('\n'.join(L))
PY
  for mode in baseline regression; do
    args=(--mode=$mode); [ $mode = regression ] && args+=(--target=$S)
    XY_REPO="$T/base" XY_PROBE="$T/m-$t.js" node "$REPO/tests/b5-gate.js" "${args[@]}" > "$OUT/r3-$t-$mode.out.txt" 2>&1
    ec=$?
    n=$(grep -o 'executedAssertions = [0-9]*' "$OUT/r3-$t-$mode.out.txt" | grep -o '[0-9]*$')
    x=$(grep -c "injected in $t" "$OUT/r3-$t-$mode.out.txt")
    echo "$t $mode EXIT=$ec assertions=$n injected_seen=$([ $x -gt 0 ] && echo yes || echo no)" | tee -a "$SUM"
  done
done
