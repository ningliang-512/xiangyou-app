#!/usr/bin/env node
// B5 account-isolation gate wrapper (probe + dual mode).
// Does not modify production code. Prefer: node tests/b5-gate.js --mode=...
'use strict';
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');

function usage() {
  console.log('Usage:');
  console.log('  node tests/b5-gate.js --mode=baseline');
  console.log('  node tests/b5-gate.js --mode=regression --target=<40-char-sha>');
  console.log('Env: XY_REPO (repo root), NODE_PATH (for linkedom), XY_PROBE (override probe path)');
}

const args = process.argv.slice(2);
if (args.includes('-h') || args.includes('--help') || args.length === 0) { usage(); process.exit(args.length ? 0 : 2); }

let mode = process.env.XY_GATE_MODE || '';
let target = process.env.XY_GATE_TARGET || '';
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--mode' || a.startsWith('--mode=')) mode = a.includes('=') ? a.split('=')[1] : args[++i];
  else if (a === '--target' || a.startsWith('--target=')) target = a.includes('=') ? a.split('=')[1] : args[++i];
}
if (mode !== 'baseline' && mode !== 'regression') { console.error('GATE-FAIL need --mode=baseline|regression'); usage(); process.exit(2); }
if (mode === 'regression' && !/^[0-9a-f]{40}$/.test(target)) { console.error('GATE-FAIL regression needs full --target SHA'); process.exit(2); }

const repo = process.env.XY_REPO || path.resolve(__dirname, '..');
// B5-3: default probe is only the repo file next to this wrapper. No fallback to older probes.
// An external probe runs only when XY_PROBE is explicitly set (and must exist).
let probe;
if (process.env.XY_PROBE) {
  probe = path.resolve(process.env.XY_PROBE);
  if (!fs.existsSync(probe)) { console.error('GATE-FAIL XY_PROBE not found: ' + probe + ' (no fallback)'); process.exit(2); }
  console.log('B5-GATE probe source = XY_PROBE (explicit)');
} else {
  probe = path.join(__dirname, 'b5-probes-p1-p4.js');
  if (!fs.existsSync(probe)) { console.error('GATE-FAIL default probe missing: ' + probe + ' (no fallback)'); process.exit(2); }
  console.log('B5-GATE probe source = default repo file');
}
// B5-3: independent wrapper timeout, well above the probe's 20s watchdog, so a synchronous
// infinite loop in the child (which cannot run the watchdog) is still killed. Timeout => exit 2.
const WRAPPER_TIMEOUT_MS = 45000;

const nodeArgs = [probe, '--mode=' + mode];
if (mode === 'regression') nodeArgs.push('--target=' + target);

console.log('B5-GATE launching', { mode, target: target || null, repo, probe, wrapperTimeoutMs: WRAPPER_TIMEOUT_MS });
const env = Object.assign({}, process.env, { XY_REPO: repo });
const r = spawnSync(process.execPath, nodeArgs, { stdio: 'inherit', env, cwd: repo, timeout: WRAPPER_TIMEOUT_MS, killSignal: 'SIGKILL' });
if (r.error && r.error.code === 'ETIMEDOUT') { console.error('GATE-FAIL probe exceeded wrapper timeout ' + WRAPPER_TIMEOUT_MS + 'ms; killed. exit 2'); process.exit(2); }
if (r.error) { console.error('GATE-FAIL spawn', r.error); process.exit(2); }
if (r.signal) { console.error('GATE-FAIL probe terminated by signal ' + r.signal + '. exit 2'); process.exit(2); }
process.exit(r.status == null ? 2 : r.status);
