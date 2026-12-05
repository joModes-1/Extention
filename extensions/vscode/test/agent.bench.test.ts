/**
 * LIVE speed benchmark: a validate-full-shaped unit (6 real route files from apps/api → one
 * ledger doc per file + a completion marker), run the OLD way (model-default reasoning, the
 * agent reads every file itself) and the NEW way (low reasoning, files preloaded).
 * `npm run test:bench`. Needs BENCH_API_KEY (+ optional BENCH_BASE_URL, BENCH_MODEL).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runAgent, type AgentModel, type ReasoningLevel } from '../src/agent/villaAgent';

const model: AgentModel = {
    baseUrl: process.env.BENCH_BASE_URL || 'https://openrouter.ai/api/v1',
    apiKey: process.env.BENCH_API_KEY || '',
    model: process.env.BENCH_MODEL || 'deepseek/deepseek-v4.1-flash',
};
const FILES = ['team.ts', 'paddleWebhook.ts', 'validationWallet.ts', 'usage.ts', 'feedback.ts', 'index.ts'];

function makeUnit(): { root: string; rels: string[] } {
    const src = path.resolve(__dirname, '..', '..', '..', '..', '..', 'apps', 'api', 'src', 'routes');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'villa-bench-'));
    fs.mkdirSync(path.join(root, 'routes'));
    for (const f of FILES) fs.copyFileSync(path.join(src, f), path.join(root, 'routes', f));
    return { root, rels: FILES.map((f) => `routes/${f}`) };
}

const TASK = (rels: string[]) =>
    'Validate the "routes" unit. For EACH source file below write a ledger entry at ' +
    'scan-results/full-validation/routes/file-ledger/<file path>.md containing: purpose, every exported ' +
    'function/route BY NAME with what it does, inputs it trusts, and every flaw you find (security, data integrity, ' +
    'error handling) with the line it is on. Then write scan-results/full-validation/routes/UNIT-COMPLETE.md ' +
    'with one line per file. Then call finish.\nFiles:\n' + rels.map((r) => `- ${r}`).join('\n');

async function run(label: string, reasoning: ReasoningLevel, preload: boolean) {
    const { root, rels } = makeUnit();
    const t0 = Date.now();
    const res = await runAgent({
        model, task: TASK(rels),
        policy: { root, canWrite: (rel) => /(^|\/)scan-results\//.test(rel) },
        allowTextAnswer: false, maxTurns: 40, reasoning,
        preload: preload ? rels : undefined,
    });
    const secs = (Date.now() - t0) / 1000;
    const ledgers = rels.filter((r) => fs.existsSync(path.join(root, 'scan-results/full-validation/routes/file-ledger', `${r}.md`))).length;
    const docChars = rels.reduce((n, r) => {
        try { return n + fs.readFileSync(path.join(root, 'scan-results/full-validation/routes/file-ledger', `${r}.md`), 'utf-8').length; } catch { return n; }
    }, 0);
    console.log(`  ${label.padEnd(30)} ${secs.toFixed(0).padStart(4)}s  turns ${String(res.turns).padStart(2)}  prompt ${res.promptTokens}  output ${res.completionTokens}  ledgers ${ledgers}/${rels.length} (${docChars} chars)  $${res.costUsd.toFixed(4)}${res.error ? `  error: ${res.error}` : ''}`);
    return { secs, res, ledgers, total: rels.length };
}

test('validate-full unit: old vs new', { skip: model.apiKey ? false : 'no BENCH_API_KEY', timeout: 30 * 60_000 }, async () => {
    // Run both at once: same network conditions, half the wall time.
    const [before, after] = await Promise.all([
        run('before (default reasoning, reads)', 'default', false),
        run('after (low reasoning, preload)', 'low', true),
    ]);
    console.log(`  → speed-up ${(before.secs / after.secs).toFixed(2)}x`);
    assert.equal(after.ledgers, after.total, 'new mode must still document every file');
});
