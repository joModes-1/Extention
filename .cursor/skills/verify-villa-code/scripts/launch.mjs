#!/usr/bin/env node
/**
 * Start a disposable Villa Code dashboard for verification.
 * Writes .run/instance.json. Does not kill a dashboard you did not start.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, openSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const skillRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = join(skillRoot, '..', '..', '..');
const runDir = join(skillRoot, '.run');
const instancePath = join(runDir, 'instance.json');
const port = Number(process.env.VILLA_VERIFY_PORT || 3002);
const host = process.env.VILLA_VERIFY_HOST || '127.0.0.1';
const url = `http://${host}:${port}`;

function pidAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function httpOk(target, timeoutMs = 1500) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(target, { signal: ac.signal, redirect: 'manual' });
    return res.status >= 200 && res.status < 500;
  } catch {
    return false;
  } finally {
    clearTimeout(t);
  }
}

if (existsSync(instancePath)) {
  const prev = JSON.parse(readFileSync(instancePath, 'utf8'));
  if (pidAlive(prev.pid) && prev.url === url) {
    console.log(`already running pid=${prev.pid} url=${prev.url}`);
    process.exit(0);
  }
}

if (await httpOk(url)) {
  console.error(
    `REFUSE: ${url} already answers, and it is not a verify-villa-code instance (missing live .run/instance.json). Do not drive a shared dashboard. Set VILLA_VERIFY_PORT to a free port.`
  );
  process.exit(2);
}

mkdirSync(runDir, { recursive: true });
const logPath = join(runDir, 'dashboard.log');
const logFd = openSync(logPath, 'w');

const child = spawn(
  'pnpm',
  ['--filter', 'ai-validator-dashboard', 'exec', 'next', 'dev', '-p', String(port), '-H', host],
  {
    cwd: repoRoot,
    env: {
      ...process.env,
      PORT: String(port),
      API_URL: process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:3000',
      NEXT_PUBLIC_API_URL:
        process.env.NEXT_PUBLIC_API_URL || process.env.API_URL || 'http://127.0.0.1:3000',
      NEXT_PUBLIC_APP_URL: url,
      BROWSER: 'none',
    },
    stdio: ['ignore', logFd, logFd],
    shell: process.platform === 'win32',
    detached: true,
    windowsHide: true,
  }
);

if (!child.pid) {
  console.error('failed to spawn dashboard');
  process.exit(1);
}

const instance = {
  pid: child.pid,
  port,
  host,
  url,
  logPath,
  startedAt: new Date().toISOString(),
};
writeFileSync(instancePath, JSON.stringify(instance, null, 2));

const deadline = Date.now() + 120_000;
while (Date.now() < deadline) {
  if (child.exitCode != null) {
    console.error(`dashboard exited early with code ${child.exitCode}; see ${logPath}`);
    process.exit(1);
  }
  if (await httpOk(url, 2000)) {
    console.log(`ready pid=${child.pid} url=${url} log=${logPath}`);
    child.unref();
    process.exit(0);
  }
  await new Promise((r) => setTimeout(r, 500));
}

console.error(`timed out waiting for ${url}; see ${logPath}`);
process.exit(1);
