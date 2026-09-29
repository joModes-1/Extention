#!/usr/bin/env node
/**
 * Read-only: is this dashboard instance ours and worth driving?
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const skillRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const instancePath = join(skillRoot, '.run', 'instance.json');
const expectedPort = Number(process.env.VILLA_VERIFY_PORT || 3002);
const expectedHost = process.env.VILLA_VERIFY_HOST || '127.0.0.1';
const expectedUrl = process.env.VILLA_DASHBOARD_URL || `http://${expectedHost}:${expectedPort}`;

function fail(msg) {
  console.error(`doctor FAIL: ${msg}`);
  process.exit(1);
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

if (!existsSync(instancePath)) {
  fail(`no ${instancePath} — launch with scripts/launch.mjs first; do not drive a shared instance`);
}

const instance = JSON.parse(readFileSync(instancePath, 'utf8'));
if (!pidAlive(instance.pid)) {
  fail(`pid ${instance.pid} is not running`);
}
if (instance.url !== expectedUrl) {
  fail(`instance url ${instance.url} != expected ${expectedUrl} (set VILLA_DASHBOARD_URL / VILLA_VERIFY_PORT to match)`);
}

const home = await fetch(instance.url, { redirect: 'manual' });
const homeText = await home.text();
if (home.status !== 200) fail(`GET ${instance.url} -> ${home.status}`);
if (!/Villa Code|Find Bugs Before/i.test(homeText)) {
  fail(`GET ${instance.url} body is not the Villa Code marketing home`);
}

const login = await fetch(new URL('/login', instance.url), { redirect: 'manual' });
const loginText = await login.text();
if (login.status !== 200) fail(`GET /login -> ${login.status}`);
if (!/Sign in/i.test(loginText)) fail('GET /login did not contain Sign in');

let apiNote = 'API not probed';
const apiUrl = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:3000';
try {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 1500);
  const api = await fetch(`${apiUrl.replace(/\/$/, '')}/health`, { signal: ac.signal });
  clearTimeout(t);
  const body = await api.json().catch(() => ({}));
  apiNote = `API ${apiUrl}/health status=${api.status} body.status=${body.status || 'n/a'}`;
} catch (err) {
  apiNote = `API ${apiUrl}/health unreachable (${err.cause?.code || err.message}) — login/register/health page will fail`;
}

console.log(
  JSON.stringify(
    {
      ok: true,
      pid: instance.pid,
      url: instance.url,
      startedAt: instance.startedAt,
      home: 'Villa Code marketing home 200',
      login: 'Sign in 200',
      api: apiNote,
    },
    null,
    2
  )
);
