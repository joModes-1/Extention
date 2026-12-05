/**
 * LIVE tests: Villa's agent against real model APIs, on a throwaway repo. Run with
 * `npm run test:live`. Each endpoint is skipped when its key is missing.
 *
 * Keys come from the repo-root .env (NEWKEY, TEST_API_KEY) or the environment and are never
 * printed. What is checked is what the user needs: the agent finds the code on its own, reads
 * it, and writes real files — docs under scan-results/ for a scan, a fixed source file for a fix.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runAgent, type AgentModel } from '../src/agent/villaAgent';

function loadDotEnv(): Record<string, string> {
    let dir = __dirname;
    for (let i = 0; i < 8; i++) {
        const f = path.join(dir, '.env');
        if (fs.existsSync(f)) {
            const out: Record<string, string> = {};
            for (const line of fs.readFileSync(f, 'utf-8').split(/\r?\n/)) {
                const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
                if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
            }
            if (out.NEWKEY || out.TEST_API_KEY) {
                // The platform's own OpenRouter key (apps/api/.env), same as the dashboard uses.
                const api = path.join(dir, 'apps', 'api', '.env');
                if (fs.existsSync(api)) {
                    for (const line of fs.readFileSync(api, 'utf-8').split(/\r?\n/)) {
                        const m = line.match(/^\s*(PLATFORM_[A-Z_]+)\s*=\s*(.*)\s*$/);
                        if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
                    }
                }
                return out;
            }
        }
        dir = path.dirname(dir);
    }
    return {};
}
const dotenv = loadDotEnv();
const key = (name: string) => process.env[name] || dotenv[name] || '';

const ENDPOINTS: Array<{ name: string; model: AgentModel }> = [
    { name: 'TokenHarbor deepseek-v4.1-flash', model: { baseUrl: 'https://tokenharbor.ai/v1', apiKey: key('NEWKEY'), model: process.env.LIVE_TH_MODEL || 'deepseek-v4.1-flash:free' } },
    { name: `OpenRouter ${key('PLATFORM_MODEL') || 'deepseek/deepseek-v4-flash'}`, model: { baseUrl: key('PLATFORM_BASE_URL') || 'https://openrouter.ai/api/v1', apiKey: key('PLATFORM_API_KEY'), model: key('PLATFORM_MODEL') || 'deepseek/deepseek-v4-flash' } },
    { name: 'Dahl GLM-5.3-Flash', model: { baseUrl: 'https://inference.dahl.global/v1', apiKey: key('TEST_API_KEY'), model: process.env.LIVE_DAHL_MODEL || 'zai-org/GLM-5.3-Flash' } },
];

function makeRepo(): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'villa-live-'));
    fs.mkdirSync(path.join(root, 'src', 'orders'), { recursive: true });
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'shop', version: '1.0.0' }, null, 2));
    fs.writeFileSync(path.join(root, 'src', 'orders', 'orders.ts'), [
        "export interface Order { id: string; total: number; status: 'open' | 'paid' | 'cancelled' }",
        'const orders = new Map<string, Order>();',
        '',
        'export function createOrder(id: string, total: number): Order {',
        "    const o: Order = { id, total, status: 'open' };",
        '    orders.set(id, o);',
        '    return o;',
        '}',
        '',
        '/** Cancel an order. BUG: paid orders can be cancelled without a refund. */',
        'export function cancelOrder(id: string): Order | undefined {',
        '    const o = orders.get(id);',
        "    if (o) o.status = 'cancelled';",
        '    return o;',
        '}',
        '',
    ].join('\n'));
    fs.writeFileSync(path.join(root, 'src', 'math.ts'), 'export function add(a: number, b: number): number {\n    return a - b;\n}\n');
    return root;
}

const log = (label: string) => (e: any) => {
    if (e.type === 'tool') console.log(`    [${label}] ${e.ok ? '✓' : '✖'} ${e.summary}`);
    else if (e.type === 'note') console.log(`    [${label}] · ${e.text}`);
};

for (const ep of ENDPOINTS) {
    describe(`live: ${ep.name}`, { skip: ep.model.apiKey ? false : 'no key' }, () => {
        test('scan: explores the repo itself and writes docs under scan-results/', { timeout: 6 * 60_000 }, async () => {
            const root = makeRepo();
            const src = fs.readFileSync(path.join(root, 'src', 'orders', 'orders.ts'), 'utf-8');
            const out = 'scan-results/full-validation/services/orders';
            const res = await runAgent({
                model: ep.model,
                task:
                    'Validate the "orders" unit of this repository. Find its source yourself. ' +
                    `Write ${out}/LEDGER.md listing every exported function BY NAME, what it does, and every flaw you find. ` +
                    `Then write ${out}/UNIT-COMPLETE.md containing one line: DONE. Then call finish.`,
                policy: { root, canWrite: (rel) => /(^|\/)scan-results\//.test(rel) },
                allowTextAnswer: false,
                maxTurns: 30,
                onEvent: log('scan'),
            });
            console.log(`    → ok=${res.ok} turns=${res.turns} protocol=${res.protocol} read=${res.filesRead.join(',')} wrote=${res.filesWritten.join(',')} tokens=${res.promptTokens}/${res.completionTokens}${res.error ? ` error=${res.error}` : ''}`);
            assert.equal(res.ok, true, res.error);
            assert.ok(res.filesRead.some((f) => f.endsWith('orders.ts')), 'agent should have read the source on its own');
            const ledger = fs.readFileSync(path.join(root, out, 'LEDGER.md'), 'utf-8');
            assert.match(ledger, /createOrder/);
            assert.match(ledger, /cancelOrder/);
            assert.ok(fs.existsSync(path.join(root, out, 'UNIT-COMPLETE.md')), 'UNIT-COMPLETE.md marker');
            assert.equal(fs.readFileSync(path.join(root, 'src', 'orders', 'orders.ts'), 'utf-8'), src, 'scan must not modify source');
        });

        test('fix: edits the buggy source file in place', { timeout: 4 * 60_000 }, async () => {
            const root = makeRepo();
            const res = await runAgent({
                model: ep.model,
                task: 'add() in src/math.ts returns the wrong result (add(2, 3) gives -1). Fix the bug in the file.',
                policy: { root, canWrite: (rel) => !/(^|\/)(\.git|node_modules)(\/|$)/.test(rel) },
                allowTextAnswer: true,
                maxTurns: 15,
                onEvent: log('fix'),
            });
            console.log(`    → ok=${res.ok} turns=${res.turns} protocol=${res.protocol} wrote=${res.filesWritten.join(',')}${res.error ? ` error=${res.error}` : ''}`);
            const fixed = fs.readFileSync(path.join(root, 'src', 'math.ts'), 'utf-8');
            assert.match(fixed, /a\s*\+\s*b/, `math.ts after the run:\n${fixed}`);
            assert.doesNotMatch(fixed, /a\s*-\s*b/);
        });
    });
}
