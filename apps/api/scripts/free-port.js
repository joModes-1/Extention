/**
 * Dev guard: free the API's port before the server binds it. `npm run dev` runs this
 * before every start and every nodemon restart.
 *
 * A previous `npm run dev` (or a crashed nodemon child) frequently leaves a
 * process holding the port, producing `EADDRINUSE` on the next start.
 * This script finds and kills that listener so `dev` always starts cleanly.
 *
 * Cross-platform: uses `netstat` on Windows and `lsof` on macOS/Linux.
 * Best-effort — any failure is swallowed so it never blocks `dev`.
 */
'use strict';

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const API_ROOT = path.join(__dirname, '..');

/**
 * The port the server will actually listen on — resolved the same way the server does:
 * PORT from the environment, then PORT from .env, then the default written in
 * src/config/index.ts (`process.env.PORT || '3000'`).
 *
 * The default is read from that file rather than repeated here. This script used to
 * hard-code 3100 while the server defaults to 3000, so with no PORT set it checked and
 * "freed" 3100 and the server still crashed with EADDRINUSE on 3000.
 */
function resolvePort() {
  if (process.env.PORT && /^\d+$/.test(process.env.PORT)) return process.env.PORT;
  try {
    const raw = fs.readFileSync(path.join(API_ROOT, '.env'), 'utf-8');
    const m = raw.match(/^\s*PORT\s*=\s*["']?(\d+)/m);
    if (m) return m[1];
  } catch {
    /* no .env — fall through */
  }
  try {
    const cfg = fs.readFileSync(path.join(API_ROOT, 'src', 'config', 'index.ts'), 'utf-8');
    const m = cfg.match(/port:\s*parseInt\(\s*process\.env\.PORT\s*\|\|\s*['"](\d+)['"]/);
    if (m) return m[1];
  } catch {
    /* config moved — fall through */
  }
  return '3000';
}

function pidsOnPortWindows(port) {
  const out = execSync(`netstat -ano -p tcp`, { encoding: 'utf-8' });
  const pids = new Set();
  for (const line of out.split(/\r?\n/)) {
    // e.g.  TCP    0.0.0.0:3100    0.0.0.0:0    LISTENING    18660
    if (!/LISTENING/i.test(line)) continue;
    const cols = line.trim().split(/\s+/);
    const local = cols[1] || '';
    const pid = cols[cols.length - 1];
    if (local.endsWith(`:${port}`) && /^\d+$/.test(pid) && pid !== '0') pids.add(pid);
  }
  return [...pids];
}

function pidsOnPortUnix(port) {
  try {
    const out = execSync(`lsof -ti tcp:${port} -s tcp:LISTEN`, { encoding: 'utf-8' });
    return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  } catch {
    return []; // lsof exits non-zero when nothing matches
  }
}

function main() {
  const port = resolvePort();
  try {
    const isWin = process.platform === 'win32';
    const pids = isWin ? pidsOnPortWindows(port) : pidsOnPortUnix(port);
    if (pids.length === 0) {
      console.log(`[dev] API starting on port ${port} (port is free)`);
      return;
    }
    for (const pid of pids) {
      try {
        if (isWin) execSync(`taskkill /PID ${pid} /F /T`, { stdio: 'ignore' });
        else execSync(`kill -9 ${pid}`, { stdio: 'ignore' });
        console.log(`[dev] freed port ${port} (stopped old process PID ${pid})`);
      } catch {
        console.log(`[dev] could not stop PID ${pid} on port ${port} (continuing)`);
      }
    }
    console.log(`[dev] API starting on port ${port}`);
  } catch (err) {
    // Never block dev startup on this guard.
    console.log(`[dev] port check skipped: ${err && err.message ? err.message : err}`);
  }
}

module.exports = { resolvePort };

// Only act when run as a script, so resolvePort can be checked without killing anything.
if (require.main === module) main();
