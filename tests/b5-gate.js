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
const probeCandidates = [
  process.env.XY_PROBE,
  path.join(__dirname, 'b5-probes-p1-p4.js'),
  path.join(__dirname, '..', '..', 'claude-probes-0df536d-v4.js'),
  path.resolve('/workspace/xy-probe-0df536d/claude-probes-0df536d-v4.js'),
].filter(Boolean);
const probe = probeCandidates.find(p => fs.existsSync(p));
if (!probe) { console.error('GATE-FAIL probe not found; set XY_PROBE'); process.exit(2); }

const nodeArgs = [probe, '--mode=' + mode];
if (mode === 'regression') nodeArgs.push('--target=' + target);

console.log('B5-GATE launching', { mode, target: target || null, repo, probe });
const env = Object.assign({}, process.env, { XY_REPO: repo });
const r = spawnSync(process.execPath, nodeArgs, { stdio: 'inherit', env, cwd: repo });
if (r.error) { console.error('GATE-FAIL spawn', r.error); process.exit(2); }
process.exit(r.status == null ? 2 : r.status);
