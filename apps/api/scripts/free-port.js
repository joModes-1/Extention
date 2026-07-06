/**
 * Pre-dev guard: free the API's port before nodemon binds it.
 *
 * A previous `npm run dev` (or a crashed nodemon child) frequently leaves a
 * process holding the port, producing `EADDRINUSE :::3100` on the next start.
 * This script finds and kills that listener so `dev` always starts cleanly.
 *
 * Cross-platform: uses `netstat` on Windows and `lsof` on macOS/Linux.
 * Best-effort — any failure is swallowed so it never blocks `dev`.
 */
'use strict';

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

function resolvePort() {
  // Prefer an explicit PORT env, then .env, then the project default 3100.
  if (process.env.PORT && /^\d+$/.test(process.env.PORT)) return process.env.PORT;
  try {
    const envPath = path.join(__dirname, '..', '.env');
    const raw = fs.readFileSync(envPath, 'utf-8');
    const m = raw.match(/^\s*PORT\s*=\s*(\d+)/m);
    if (m) return m[1];
  } catch {
    /* no .env — fall through */
  }
  return '3100';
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
      console.log(`[predev] port ${port} is free`);
      return;
    }
    for (const pid of pids) {
      try {
        if (isWin) execSync(`taskkill /PID ${pid} /F /T`, { stdio: 'ignore' });
        else execSync(`kill -9 ${pid}`, { stdio: 'ignore' });
        console.log(`[predev] freed port ${port} (killed PID ${pid})`);
      } catch {
        console.log(`[predev] could not kill PID ${pid} on port ${port} (continuing)`);
      }
    }
  } catch (err) {
    // Never block dev startup on this guard.
    console.log(`[predev] port check skipped: ${err && err.message ? err.message : err}`);
  }
}

main();
