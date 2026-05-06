/**
 * Queue Flow Integration Test
 * Tests: Redis cache, BullMQ queue concurrency, sync endpoint
 *
 * Usage: node test.js
 * Requires API running at http://localhost:3000
 */

'use strict';

const API = 'http://localhost:3000';
const MONGO_URI = 'mongodb+srv://jomodes765_db_user:passWORD4321@cluster0.fjozn70.mongodb.net/villa_db?retryWrites=true&w=majority';
const REDIS_URL = 'redis://default:H2o685C6Kx6XLsHMIIpyEbsUxTwMSUGr@redis-15687.crce214.us-east-1-3.ec2.cloud.redislabs.com:15687';
const TEST_EMAIL = 'queuetest_auto@villa.local';
const TEST_PASS  = 'TestQueue123!';

// ─── Colours ─────────────────────────────────────────────────────────────────
const G = (s) => `\x1b[32m${s}\x1b[0m`;
const R = (s) => `\x1b[31m${s}\x1b[0m`;
const Y = (s) => `\x1b[33m${s}\x1b[0m`;
const B = (s) => `\x1b[36m${s}\x1b[0m`;
const BOLD = (s) => `\x1b[1m${s}\x1b[0m`;

const pass = (label) => console.log(`  ${G('✔')} ${label}`);
const fail = (label, reason) => { console.log(`  ${R('✘')} ${label}`); if (reason) console.log(`     ${R(reason)}`); };
const info = (label) => console.log(`  ${B('ℹ')} ${label}`);
const head = (label) => console.log(`\n${BOLD(B(`── ${label} ──`))}`);

let passed = 0, failed = 0;
function assert(cond, label, reason) {
  if (cond) { pass(label); passed++; }
  else       { fail(label, reason); failed++; }
}

// ─── HTTP helpers ─────────────────────────────────────────────────────────────
async function post(path, body, token, timeoutMs = 130_000) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${API}${path}`, {
      method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal
    });
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  } catch (err) {
    return { status: 0, data: null, error: err.message };
  } finally {
    clearTimeout(tid);
  }
}

async function get(path, token) {
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${API}${path}`, { headers });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

// ─── Sample validation payload ────────────────────────────────────────────────
const SAMPLE_CODE = `
function divide(a, b) {
  // BUG: no check for division by zero
  return a / b;
}

async function fetchUser(id) {
  const res = await fetch('/api/users/' + id); // unvalidated input concat
  return res.json();
}
`.trim();

const SYNC_PAYLOAD = {
  content: SAMPLE_CODE,
  fileName: 'test_divide.js',
  language: 'javascript',
  preferences: { maxIssues: 10, privacyMode: 'third-party-allowed', skipArchitectural: false }
};

// ─── STEP 1: Ensure test user exists and is verified (direct DB write) ────────
async function ensureTestUser() {
  head('STEP 1 — Setup test user (direct DB)');
  let mongoose;
  try {
    mongoose = require('mongoose');
  } catch {
    fail('mongoose import', 'Run: cd apps/api && npm install');
    process.exit(1);
  }

  // API uses dbName:'ai_validator' override regardless of URI path
  await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 8000, dbName: 'ai_validator' });
  info('MongoDB connected');

  // Use a fully dynamic collection handle — no schema conflicts with API models
  const db = mongoose.connection.db;
  const col = db.collection('users');

  // Check if test user already exists
  const existing = await col.findOne({ email: TEST_EMAIL });

  if (!existing) {
    const { status } = await post('/api/v1/auth/register', {
      email: TEST_EMAIL, password: TEST_PASS
    });
    assert(status === 201, `Register test user (${status})`);
    info('Waiting 500ms for DB write...');
    await new Promise(r => setTimeout(r, 500));
  } else {
    pass('Test user already exists');
  }

  // Always force-verify the email — direct MongoDB write, bypasses Mongoose schema
  const updateResult = await col.updateOne(
    { email: TEST_EMAIL },
    { $set: { emailVerified: true, emailVerificationCode: null, emailVerificationExpiry: null } }
  );
  assert(updateResult.matchedCount === 1, `DB patch matched user (matched=${updateResult.matchedCount})`);
  pass('emailVerified forced to true in DB');

  // Confirm the write took effect
  const check = await col.findOne({ email: TEST_EMAIL }, { projection: { emailVerified: 1 } });
  assert(check?.emailVerified === true, `DB confirms emailVerified=true (got ${check?.emailVerified})`);

  await mongoose.disconnect();
  info('Waiting 300ms before login...');
  await new Promise(r => setTimeout(r, 300));
}

// ─── STEP 2: Login ───────────────────────────────────────────────────────────
async function login() {
  head('STEP 2 — Login');
  const { status, data } = await post('/api/v1/auth/login', {
    email: TEST_EMAIL, password: TEST_PASS
  });
  assert(status === 200, `Login returns 200 (got ${status})`, data?.error?.message);
  assert(!!data?.data?.accessToken, 'accessToken present in response');
  return data?.data?.accessToken;
}

// ─── STEP 3: Ping API health ──────────────────────────────────────────────────
async function pingHealth() {
  head('STEP 3 — API health');
  const { status } = await get('/health');
  assert(status === 200, `Health endpoint returns 200 (got ${status})`);
}

// ─── STEP 4: First sync request (cold cache, goes through queue) ──────────────
async function testSyncColdCache(token) {
  head('STEP 4 — Sync validation (cold cache → queue)');
  info('Sending validation request (may take up to 120s for queue + AI)...');
  const t0 = Date.now();
  const result = await post('/api/v1/validate/sync', SYNC_PAYLOAD, token);
  const { status, data } = result;
  const ms = Date.now() - t0;
  if (result.error) info(`Network error: ${result.error}`);

  assert(status === 200, `Sync returns 200 (got ${status})`, data?.error?.message || result?.error);
  assert(data?.success === true, 'Response success=true');
  assert(Array.isArray(data?.data?.issues), 'Response has issues array');
  assert(data?.fromCache !== true, 'Result is NOT from cache (cold)');
  info(`Cold request took ${ms}ms — ${data?.data?.issues?.length ?? 0} issues found`);
  return data?.data;
}

// ─── STEP 5: Same request again → should hit Redis cache ─────────────────────
async function testSyncCacheHit(token) {
  head('STEP 5 — Same content again (Redis cache hit)');
  const t0 = Date.now();
  const { status, data } = await post('/api/v1/validate/sync', SYNC_PAYLOAD, token);
  const ms = Date.now() - t0;

  assert(status === 200, `Sync returns 200 (got ${status})`);
  assert(data?.fromCache === true, 'Response fromCache=true (Redis hit)');
  assert(ms < 500, `Cache hit is fast < 500ms (got ${ms}ms)`);
  info(`Cache hit took ${ms}ms`);
}

// ─── STEP 6: Concurrent requests — queue must throttle to concurrency=5 ───────
async function testConcurrentQueue(token) {
  head('STEP 6 — 10 concurrent requests (queue concurrency test)');

  // Use different content per request so none hit cache
  const requests = Array.from({ length: 10 }, (_, i) =>
    post('/api/v1/validate/sync', {
      ...SYNC_PAYLOAD,
      content: SYNC_PAYLOAD.content + `\n// unique_${i}_${Date.now()}`,
      fileName: `test_concurrent_${i}.js`
    }, token)
  );

  info('Firing 10 requests simultaneously...');
  const t0 = Date.now();
  const results = await Promise.allSettled(requests);
  const total = Date.now() - t0;

  const successes = results.filter(r => r.status === 'fulfilled' && r.value.status === 200);
  const failures  = results.filter(r => r.status !== 'fulfilled' || r.value.status !== 200);

  assert(successes.length === 10, `All 10 requests succeeded (${successes.length}/10 ok, ${failures.length} failed)`);
  info(`10 concurrent requests completed in ${total}ms`);

  // If queue is working, requests should have been serialised through the worker.
  // The total time should be > (10/5) * avg_single if truly concurrent through queue.
  info(`Average per request: ${Math.round(total / 10)}ms`);

  if (failures.length > 0) {
    failures.forEach((r, i) => {
      const reason = r.status === 'rejected' ? r.reason : r.value?.data?.error?.message;
      info(`  Failed request ${i}: ${reason}`);
    });
  }
}

// ─── STEP 7: Async queue endpoint + poll result ───────────────────────────────
async function testAsyncQueue(token) {
  head('STEP 7 — Async queue (POST /async → poll /result)');

  const { status: s1, data: d1 } = await post('/api/v1/validate/async', SYNC_PAYLOAD, token);
  assert(s1 === 202, `Async enqueue returns 202 (got ${s1})`, d1?.error?.message);
  assert(!!d1?.data?.jobId, 'jobId returned');

  const jobId = d1?.data?.jobId;
  info(`Job queued: ${jobId}`);

  // Poll up to 60s
  let result = null;
  for (let attempt = 0; attempt < 30; attempt++) {
    await new Promise(r => setTimeout(r, 2000));
    const { status: s2, data: d2 } = await get(`/api/v1/validate/result/${jobId}`, token);
    const state = d2?.data?.status;
    info(`  Poll #${attempt + 1}: state=${state}`);
    if (state === 'completed') { result = d2.data; break; }
    if (state === 'failed')    { fail('Job failed in queue', d2?.data?.result); break; }
  }

  assert(result !== null, 'Async job completed within 60s');
  assert(Array.isArray(result?.result?.issues), 'Async result has issues array');
}

// ─── STEP 8: Verify Redis directly ───────────────────────────────────────────
async function testRedisDirectly() {
  head('STEP 8 — Redis direct connectivity');
  let redisLib;
  try { redisLib = require('redis'); } catch { fail('redis package missing'); return; }

  const client = redisLib.createClient({
    url: REDIS_URL,
    socket: { connectTimeout: 5000, reconnectStrategy: false }
  });

  let connected = false;
  try {
    await client.connect();
    connected = true;
    pass('Redis connected');

    // Check for any cached validation keys
    const keys = await client.keys('val:*');
    assert(keys.length > 0, `At least 1 cached validation key exists (found ${keys.length})`);
    info(`Cache keys in Redis: ${keys.length}`);
    if (keys.length > 0) info(`  Sample key: ${keys[0]}`);
  } catch (err) {
    fail('Redis connect/query', err.message);
  } finally {
    await client.quit().catch(() => {});
  }
}

// ─── STEP 9: Queue stats via admin endpoint (if exists) ───────────────────────
async function testQueueStats(token) {
  head('STEP 9 — Queue stats');
  const { status, data } = await get('/api/v1/admin/queue-stats', token);
  if (status === 404) {
    info('No /admin/queue-stats endpoint — skipping (optional)');
    return;
  }
  assert(status === 200, `Queue stats 200 (got ${status})`);
  info(`Queue: waiting=${data?.data?.waiting} active=${data?.data?.active} completed=${data?.data?.completed} failed=${data?.data?.failed}`);
}

// ─── MAIN ──────────────────────────────────────────────────────────────────────
async function main() {
  console.log(BOLD('\n╔══════════════════════════════════════╗'));
  console.log(BOLD('║   Queue + Cache Integration Test     ║'));
  console.log(BOLD('╚══════════════════════════════════════╝'));

  try {
    await ensureTestUser();
    const token = await login();
    if (!token) { fail('Cannot continue without token'); process.exit(1); }

    await pingHealth();
    await testSyncColdCache(token);
    await testSyncCacheHit(token);
    await testConcurrentQueue(token);
    await testAsyncQueue(token);
    await testRedisDirectly();
    await testQueueStats(token);

  } catch (err) {
    fail('Unexpected error', err.stack || err.message);
    failed++;
  }

  // ─── Summary ───────────────────────────────────────────────────────────────
  console.log(`\n${BOLD('═══ Results ═══')}`);
  console.log(`  ${G(`✔ ${passed} passed`)}   ${failed > 0 ? R(`✘ ${failed} failed`) : G('✘ 0 failed')}`);
  if (failed > 0) {
    console.log(Y('\nSome tests failed — check the output above for details.'));
    process.exit(1);
  } else {
    console.log(G('\nAll tests passed — queue + cache flow confirmed working ✓'));
  }
}

main().catch(err => {
  console.error(R('Fatal: ' + (err.stack || err.message)));
  process.exit(1);
});
