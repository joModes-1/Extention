#!/usr/bin/env node
/**
 * prompt-sync — single source of truth for Villa Code's reverse-scan prompt set.
 *
 * The canonical copy ships with the extension at:
 *   extensions/vscode/docs-system/reverse-scan/
 *
 * This script syncs it to:
 *   system-validation/docs-system/reverse-scan/      (dev-host layout)
 *   temp-test/doc-framework/reverse-scan/             (test framework copy)
 *   temp-test/system-validation/docs-system/reverse-scan/ (test system copy)
 *
 * Usage:
 *   node scripts/sync-prompts.js          # dry-run (show diffs)
 *   node scripts/sync-prompts.js --apply  # actually sync
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const CANONICAL = path.join(ROOT, 'extensions', 'vscode', 'docs-system', 'reverse-scan');

const TARGETS = [
  path.join(ROOT, 'system-validation', 'docs-system', 'reverse-scan'),
  path.join(ROOT, 'temp-test', 'doc-framework', 'reverse-scan'),
  path.join(ROOT, 'temp-test', 'system-validation', 'docs-system', 'reverse-scan'),
];

const APPLY = process.argv.includes('--apply');

function hash(file) {
  try {
    return crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return null;
  }
}

const files = fs.readdirSync(CANONICAL).filter(f => f.endsWith('.md'));
let anyDrift = false;

for (const targetRoot of TARGETS) {
  console.log(`\n=== ${path.relative(ROOT, targetRoot)} ===`);

  if (!fs.existsSync(targetRoot)) {
    console.log(`  MISSING — skipping (not a copy we maintain)`);
    continue;
  }

  for (const f of files) {
    const src = path.join(CANONICAL, f);
    const dst = path.join(targetRoot, f);

    if (!fs.existsSync(dst)) {
      console.log(`  [NEW]     ${f}`);
      anyDrift = true;
      if (APPLY) fs.copyFileSync(src, dst);
      continue;
    }

    const hSrc = hash(src);
    const hDst = hash(dst);

    if (hSrc !== hDst) {
      console.log(`  [DRIFT]   ${f}`);
      anyDrift = true;
      if (APPLY) fs.copyFileSync(src, dst);
    }
  }
}

if (!anyDrift) {
  console.log('\nAll copies are in sync with canonical.');
} else if (!APPLY) {
  console.log('\nDrift detected. Run with --apply to sync.');
} else {
  console.log('\nSynced.');
}