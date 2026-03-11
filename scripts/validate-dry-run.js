const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

function requestRaw(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const isHttps = u.protocol === 'https:';
    const client = isHttps ? https : http;

    const data = body ? JSON.stringify(body) : '';
    const req = client.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (isHttps ? 443 : 80),
        path: u.pathname + u.search,
        method,
        headers: {
          accept: 'application/json',
          ...(body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}),
          ...headers
        }
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, raw }));
      }
    );

    req.on('error', reject);
    if (body) req.write(data);
    req.end();
  });
}

function tryParseJson(raw) {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function normalizeBase(input) {
  const s = String(input || '').trim().replace(/\/$/, '');
  if (!s) return 'http://127.0.0.1:3000';
  if (s.endsWith('/api/v1')) return s.slice(0, -'/api/v1'.length);
  return s;
}

function shouldExcludeRel(rel) {
  const p = rel.replace(/\\/g, '/');
  if (p.includes('/node_modules/')) return true;
  if (p.includes('/.git/')) return true;
  if (p.includes('/.next/')) return true;
  if (p.includes('/.turbo/')) return true;
  if (p.includes('/dist/')) return true;
  if (p.includes('/build/')) return true;
  if (p.includes('/out/')) return true;
  if (p.includes('/coverage/')) return true;
  if (p.includes('/logs/')) return true;
  if (p.endsWith('.map')) return true;
  if (p.endsWith('.log')) return true;
  if (p.endsWith('.lock')) return true;
  if (p.endsWith('package-lock.json')) return true;
  if (p.endsWith('pnpm-lock.yaml')) return true;
  if (p.endsWith('yarn.lock')) return true;
  if (p.endsWith('.min.js')) return true;
  return false;
}

function isIncludedExt(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return ext === '.ts' || ext === '.tsx' || ext === '.js' || ext === '.jsx' || ext === '.mjs' || ext === '.cjs';
}

function walkFiles(rootDir) {
  const results = [];
  const queue = [rootDir];
  while (queue.length > 0) {
    const dir = queue.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      const abs = path.join(dir, ent.name);
      const rel = path.relative(rootDir, abs).replace(/\\/g, '/');
      if (ent.isDirectory()) {
        const dirRel = `/${rel}/`.replace(/\\/g, '/');
        if (shouldExcludeRel(dirRel)) continue;
        queue.push(abs);
      } else if (ent.isFile()) {
        if (!isIncludedExt(abs)) continue;
        if (shouldExcludeRel(rel)) continue;
        results.push(rel);
      }
    }
  }
  return results.sort();
}

function countByPrefix(relPaths, prefix) {
  const pfx = prefix.replace(/\\/g, '/').replace(/^\//, '').replace(/\/$/, '') + '/';
  return relPaths.filter(p => String(p).replace(/\\/g, '/').startsWith(pfx)).length;
}

async function main() {
  const base = normalizeBase(process.env.AI_VALIDATOR_API_URL || 'http://127.0.0.1:3000');
  const token = process.env.AI_VALIDATOR_TOKEN || '';
  const apiV1 = `${base}/api/v1`;

  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;

  console.log('=== API SMOKE TEST ===');
  console.log(`Base: ${base}`);

  console.log(`\n[1] GET ${apiV1}`);
  const idx = await requestRaw(apiV1, { method: 'GET', headers });
  console.log(`status: ${idx.status}`);
  console.log(String(idx.raw).slice(0, 400));

  console.log(`\n[2] GET ${apiV1}/health`);
  const health = await requestRaw(`${apiV1}/health`, { method: 'GET', headers });
  console.log(`status: ${health.status}`);
  console.log(String(health.raw).slice(0, 400));

  console.log(`\n[3] POST ${apiV1}/validate/scoped-sync (git-changed)`);
  const rootDir = process.cwd();
  const relPaths = walkFiles(rootDir);
  console.log(`Discovered ${relPaths.length} source files under ${rootDir}`);
  console.log('--- Breakdown (discovered source files) ---');
  console.log(`apps/dashboard: ${countByPrefix(relPaths, 'apps/dashboard')}`);
  console.log(`apps/api:       ${countByPrefix(relPaths, 'apps/api')}`);
  console.log(`apps/worker:    ${countByPrefix(relPaths, 'apps/worker')}`);
  console.log(`apps/* total:   ${countByPrefix(relPaths, 'apps')}`);
  console.log(`packages:       ${countByPrefix(relPaths, 'packages')}`);
  console.log(`extensions:     ${countByPrefix(relPaths, 'extensions')}`);

  const chunkSize = 200;
  const aggregatedFiles = [];
  for (let i = 0; i < relPaths.length; i += chunkSize) {
    const chunk = relPaths.slice(i, i + chunkSize);
    console.log(`Validating chunk ${i + 1}-${Math.min(i + chunk.length, relPaths.length)} / ${relPaths.length}`);

    const body = { scope: { mode: 'files', files: chunk, includeRelated: false, maxFiles: chunk.length } };
    const scoped = await requestRaw(`${apiV1}/validate/scoped-sync`, { method: 'POST', headers, body });
    if (scoped.status >= 400) {
      throw new Error(`scoped-sync failed (status ${scoped.status}). First 300 chars: ${String(scoped.raw).slice(0, 300)}`);
    }

    const parsed = tryParseJson(scoped.raw);
    if (!parsed || parsed.success === false) {
      throw new Error(`scoped-sync returned non-success. First 300 chars: ${String(scoped.raw).slice(0, 300)}`);
    }

    const data = parsed.data || parsed;
    const files = Array.isArray(data?.files) ? data.files : [];
    aggregatedFiles.push(...files);
  }

  const issueCount = aggregatedFiles.reduce((acc, f) => acc + (Array.isArray(f?.issues) ? f.issues.length : 0), 0);
  console.log(`\n=== VALIDATION SUMMARY ===`);
  console.log(`validatedFiles: ${aggregatedFiles.length}`);
  console.log(`totalIssues:    ${issueCount}`);
  console.log(`apps/dashboard validated: ${aggregatedFiles.filter(f => String(f?.fileName || '').replace(/\\/g, '/').startsWith('apps/dashboard/')).length}`);
  console.log(`firstFiles:`);
  for (const f of aggregatedFiles.slice(0, 10)) {
    console.log(`- ${f.fileName} (issues: ${Array.isArray(f.issues) ? f.issues.length : 0})`);
  }
}

main().catch((err) => {
  const text = err && err.stack ? err.stack : String(err);
  const hint =
    text.includes('ECONNREFUSED') || text.includes('ENOTFOUND')
      ? "\nHint: set AI_VALIDATOR_API_URL, e.g. 'http://127.0.0.1:3000/api/v1', and ensure the API is running."
      : '';
  console.error('[validate-dry-run] failed:', text + hint);
  process.exitCode = 1;
});
