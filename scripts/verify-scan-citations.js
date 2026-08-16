#!/usr/bin/env node
/**
 * Verify scan findings cite REAL file:line locations.
 *
 * The audit finding: "file:line is mandated but unverified" — the scan prompts demand
 * file:line evidence, but nothing checks the cited line actually exists. This script
 * parses every finding citation out of scan-results/*.md (bug registers, ledgers,
 * discovery reports) and checks each one against the workspace:
 *   - does the file exist?
 *   - does the cited line (or range) actually exist in that file?
 *
 * Usage:
 *   node scripts/verify-scan-citations.js [scanRoot] [workspaceRoot]
 *   Defaults: scanRoot = ./scan-results, workspaceRoot = <repo root (script's parent/2)>
 *
 * Exit code: 0 = all citations verified, 1 = broken citations found (CI-gateable).
 *
 * Path resolution: register paths are relative to the scanned project's root (e.g.
 * "routes/plan.ts" for apps/api/src/routes/plan.ts). We try the path as-is first, then
 * search the workspace for a file ending in that relative path.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const DEFAULT_SCAN_ROOT = path.resolve(__dirname, '..', 'scan-results');
const DEFAULT_WORKSPACE = path.resolve(__dirname, '..');

// ── citation extraction ─────────────────────────────────────────────────────────────

/**
 * Pull (path, lineToken) pairs out of a register-style table row:
 *   | S-01 | Title | `routes/plan.ts` | 170 |
 *   | S-06 | Title | `config/index.ts` / `server.ts` | 31–34 / 37–40 |
 */
const TABLE_ROW = /\|\s*`([^`]+)`\s*\|\s*([^|]*)\s*\|/g;

/** Inline citations: `path.ts:42`, `path.ts (line 42)`, path.ts:42, "line 42" after a path. */
const INLINE_1 = /`([^`]+(?:\.\w+))`\s*(?:[:@]\s*(\d+)|\(\s*line\s+(\d+)\)|line\s+(\d+))/g;
const INLINE_2 = /\b([A-Za-z0-9_./\\-]+\.(?:ts|tsx|js|jsx|mjs|cjs|py|php|go|rb|java|cs|vue|rs))\s*:\s*(\d+)/g;

/** Expand a line token ("170", "49–55", "1047, 1150", "31–34 / 37–40") into line numbers. */
function expandLineToken(token) {
  const out = [];
  for (const group of String(token || '').split('/')) {
    const t = group.trim();
    if (!t || /^all routes$/i.test(t) || t === '~' || /^[A-Za-z]/.test(t)) continue;
    // range with en-dash or hyphen: 49–55 / 49-55
    const range = t.match(/^(\d+)\s*[–—-]\s*(\d+)$/);
    if (range) {
      for (let n = Number(range[1]); n <= Number(range[2]); n++) out.push(n);
      continue;
    }
    // comma-separated: 1047, 1150
    for (const part of t.split(',')) {
      const n = Number(part.trim());
      if (Number.isFinite(n) && n > 0) out.push(n);
    }
  }
  return [...new Set(out)];
}

function* extractCitations(text) {
  let m;
  TABLE_ROW.lastIndex = 0;
  while ((m = TABLE_ROW.exec(text)) !== null) {
    // path cell may hold several backticked paths separated by " / "
    const paths = m[1].split(/\s*\/\s*/).map((p) => p.trim()).filter(Boolean);
    for (const p of paths) {
      for (const line of expandLineToken(m[2])) yield { file: p, line };
    }
  }
  INLINE_1.lastIndex = 0;
  while ((m = INLINE_1.exec(text)) !== null) {
    const line = Number(m[2] || m[3] || m[4]);
    if (line > 0) yield { file: m[1], line };
  }
  INLINE_2.lastIndex = 0;
  while ((m = INLINE_2.exec(text)) !== null) {
    const line = Number(m[3]);
    if (line > 0) yield { file: m[1], line };
  }
}

// ── workspace resolution ────────────────────────────────────────────────────────────

const ignored = /(^|\/)(node_modules|dist|build|coverage|\.next|\.nuxt|\.turbo|scan-results|\.git|temp-test)(\/|$)/;

function resolveFile(rel, workspace) {
  // 1) exact / normalized relative path
  const norm = rel.replace(/\\/g, '/').replace(/^\.?\//, '').replace(/^[A-Za-z]:\//, '');
  const direct = path.join(workspace, norm);
  if (fs.existsSync(direct) && fs.statSync(direct).isFile()) return direct;
  // 2) search for a file whose path ends with the citation (handles moved roots, e.g.
  //    "routes/plan.ts" living under apps/api/src/). Prefer the shortest match.
  const needle = norm.split('/').slice(-2).join('/');
  let best = null;
  const walk = (dir, depth) => {
    if (depth > 6 || best) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (best) return;
      if (ignored.test(path.join(dir, e.name))) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (full.replace(/\\/g, '/').endsWith('/' + needle)) best = full;
    }
  };
  walk(workspace, 0);
  return best;
}

// ── main ────────────────────────────────────────────────────────────────────────────

const scanRoot = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_SCAN_ROOT;
const workspace = process.argv[3] ? path.resolve(process.argv[3]) : DEFAULT_WORKSPACE;

if (!fs.existsSync(scanRoot)) {
  console.error(`scan root not found: ${scanRoot}`);
  process.exit(2);
}

const mdFiles = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full);
    else if (e.name.endsWith('.md')) mdFiles.push(full);
  }
})(scanRoot);

const seen = new Set();
const broken = [];
let total = 0;
let okFiles = 0;
let brokenFiles = 0;

for (const file of mdFiles) {
  const text = fs.readFileSync(file, 'utf-8');
  const fileBroken = [];
  for (const c of extractCitations(text)) {
    const key = `${c.file}:${c.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    total++;
    const abs = resolveFile(c.file, workspace);
    if (!abs) {
      fileBroken.push({ file: c.file, line: c.line, reason: 'FILE_NOT_FOUND' });
      continue;
    }
    const lineCount = fs.readFileSync(abs, 'utf-8').split(/\r?\n/).length;
    if (c.line > lineCount) {
      fileBroken.push({ file: c.file, line: c.line, reason: `LINE_OUT_OF_RANGE (file has ${lineCount} lines)` });
      continue;
    }
    okFiles++;
  }
  if (fileBroken.length) {
    brokenFiles++;
    broken.push({ md: path.relative(workspace, file), issues: fileBroken });
  }
}

console.log(`Scan root:    ${scanRoot}`);
console.log(`Files parsed: ${mdFiles.length} markdown files`);
console.log(`Citations:    ${total} unique (file:line) references`);
console.log(`Verified:     ${okFiles}`);
console.log(`Broken:       ${total - okFiles}`);
console.log('');
if (broken.length) {
  for (const b of broken) {
    console.log(`✖ ${b.md}`);
    for (const i of b.issues.slice(0, 6)) {
      console.log(`    ${i.file}:${i.line} — ${i.reason}`);
    }
    if (b.issues.length > 6) console.log(`    …and ${b.issues.length - 6} more`);
  }
  process.exit(1);
} else {
  console.log('✓ All citations resolve to real file:line locations.');
}
