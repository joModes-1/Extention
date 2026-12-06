/**
 * Villa agent tests: no VS Code, no network. The model is a scripted fake, so these check the
 * loop, the tools and the write policy deterministically. The real-API run is agent.live.test.ts.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { applyEdit, resolveInRoot, resolveForRead, runTool, type ToolPolicy } from '../src/agent/agentTools';
import { runAgent, parseTextToolCalls, LlmError, AdaptiveGate, retryAfterMs, isQuotaError, type CompletionFn, type CompletionResponse } from '../src/agent/villaAgent';
import { resolveAgentModel } from '../src/agent/agentModel';

function tempRepo(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'villa-agent-'));
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src', 'math.ts'), 'export function add(a: number, b: number) {\n    return a - b;\n}\n');
    return dir;
}

const scanPolicy = (root: string): ToolPolicy => ({ root, canWrite: (rel) => /(^|\/)scan-results\//.test(rel) });
const model = { baseUrl: 'http://fake/v1', apiKey: 'k', model: 'fake' };

function reply(p: Partial<CompletionResponse>): CompletionResponse {
    return { content: '', toolCalls: [], finishReason: 'stop', promptTokens: 10, completionTokens: 5, costUsd: 0.001, ...p };
}
function call(name: string, args: object, id = name) {
    return { id, name, arguments: JSON.stringify(args) };
}
/** A fake model that plays back `script` one reply per request. */
function scripted(script: Array<CompletionResponse | Error>): CompletionFn & { requests: number } {
    let i = 0;
    const fn = (async () => {
        fn.requests++;
        const next = script[Math.min(i++, script.length - 1)];
        if (next instanceof Error) throw next;
        return next;
    }) as unknown as CompletionFn & { requests: number };
    fn.requests = 0;
    return fn;
}

describe('applyEdit', () => {
    test('exact replacement', () => {
        const r = applyEdit('a\nb\nc\n', 'b', 'B');
        assert.equal(r.ok, true);
        assert.equal(r.content, 'a\nB\nc\n');
    });
    test('tolerates different indentation in the old text', () => {
        const r = applyEdit('function f() {\n    return 1;\n}\n', 'return 1;', 'return 2;');
        assert.equal(r.ok, true);
        assert.match(r.content!, /return 2;/);
    });
    test('reports a miss instead of corrupting the file', () => {
        const r = applyEdit('a\nb\n', 'zzz', 'y');
        assert.equal(r.ok, false);
    });
});

describe('path sandbox', () => {
    test('rejects paths that escape the repository', () => {
        const root = tempRepo();
        assert.ok('error' in resolveInRoot(root, '../outside.txt'));
        assert.ok(!('error' in resolveInRoot(root, 'src/math.ts')));
    });
    test('extra read roots are readable but never writable', () => {
        const root = tempRepo();
        const rules = fs.mkdtempSync(path.join(os.tmpdir(), 'villa-rules-'));
        fs.writeFileSync(path.join(rules, 'rule.md'), '# rule');
        const policy: ToolPolicy = { root, canWrite: () => true, readRoots: [rules] };
        const abs = path.join(rules, 'rule.md').replace(/\\/g, '/');
        assert.ok(!('error' in resolveForRead(policy, abs)));
        assert.equal(runTool('read_file', { path: abs }, policy).ok, true);
        assert.equal(runTool('write_file', { path: abs, content: 'x' }, policy).ok, false);
        assert.equal(fs.readFileSync(path.join(rules, 'rule.md'), 'utf-8'), '# rule');
    });
    test('scan policy refuses writes outside scan-results/', () => {
        const root = tempRepo();
        const out = runTool('write_file', { path: 'src/math.ts', content: 'hacked' }, scanPolicy(root));
        assert.equal(out.ok, false);
        assert.match(fs.readFileSync(path.join(root, 'src', 'math.ts'), 'utf-8'), /return a - b/);
        assert.equal(runTool('write_file', { path: 'scan-results/x/LEDGER.md', content: '# ok' }, scanPolicy(root)).ok, true);
    });
});

describe('text tool protocol parsing', () => {
    test('reads a fenced JSON tool call', () => {
        const { calls } = parseTextToolCalls('I will read it.\n```json\n{"tool": "read_file", "args": {"path": "src/a.ts"}}\n```');
        assert.equal(calls.length, 1);
        assert.equal(calls[0].name, 'read_file');
        assert.equal(calls[0].args.path, 'src/a.ts');
    });
    test('accepts the old engine\'s tool names', () => {
        const { calls } = parseTextToolCalls('```json\n{"tool": "write_to_file", "args": {"path": "a.md", "content": "x"}}\n```');
        assert.equal(calls.length, 1);
        assert.match(calls[0].name, /write_to_file|write_file/);
    });
});

describe('runAgent loop', () => {
    test('reads source, writes its doc under scan-results/, finishes', async () => {
        const root = tempRepo();
        const complete = scripted([
            reply({ toolCalls: [call('read_file', { path: 'src/math.ts' })], finishReason: 'tool_calls' }),
            reply({ toolCalls: [call('write_file', { path: 'scan-results/math/LEDGER.md', content: '# add\nBug: add() subtracts.' })], finishReason: 'tool_calls' }),
            reply({ toolCalls: [call('finish', { summary: 'documented add' })], finishReason: 'tool_calls' }),
        ]);
        const res = await runAgent({ model, task: 'document src/math.ts', policy: scanPolicy(root), complete });
        assert.equal(res.ok, true, res.error);
        assert.equal(res.finished, true);
        assert.deepEqual(res.filesRead, ['src/math.ts']);
        assert.deepEqual(res.filesWritten, ['scan-results/math/LEDGER.md']);
        assert.match(fs.readFileSync(path.join(root, 'scan-results', 'math', 'LEDGER.md'), 'utf-8'), /subtracts/);
        assert.ok(res.costUsd > 0);
    });

    test('fixes a bug with edit_file', async () => {
        const root = tempRepo();
        const complete = scripted([
            reply({ toolCalls: [call('edit_file', { path: 'src/math.ts', old: 'return a - b;', new: 'return a + b;' })], finishReason: 'tool_calls' }),
            reply({ toolCalls: [call('finish', { summary: 'fixed' })], finishReason: 'tool_calls' }),
        ]);
        const res = await runAgent({ model, task: 'fix add', policy: { root, canWrite: () => true }, complete });
        assert.equal(res.ok, true, res.error);
        assert.match(fs.readFileSync(path.join(root, 'src', 'math.ts'), 'utf-8'), /return a \+ b;/);
    });

    test('falls back to the text protocol when the endpoint rejects tools', async () => {
        const root = tempRepo();
        const complete = scripted([
            new LlmError('tools are not supported', 400, false, true),
            reply({ content: '```json\n{"tool": "write_file", "args": {"path": "scan-results/a.md", "content": "# a"}}\n```' }),
            reply({ content: '```json\n{"tool": "finish", "args": {"summary": "done"}}\n```' }),
        ]);
        const res = await runAgent({ model, task: 'write a', policy: scanPolicy(root), complete });
        assert.equal(res.protocol, 'text');
        assert.equal(res.ok, true, res.error);
        assert.ok(fs.existsSync(path.join(root, 'scan-results', 'a.md')));
    });

    test('a plain answer ends a chat turn', async () => {
        const complete = scripted([reply({ content: 'Hi! How can I help?' })]);
        const res = await runAgent({ model, task: 'hi', policy: { root: tempRepo(), canWrite: () => true }, allowTextAnswer: true, complete });
        assert.equal(res.ok, true, res.error);
        assert.equal(complete.requests, 1);
        assert.match(res.finalText, /How can I help/);
    });

    test('Stop aborts the run', async () => {
        const ctrl = new AbortController();
        ctrl.abort();
        const res = await runAgent({ model, task: 'x', policy: scanPolicy(tempRepo()), signal: ctrl.signal, complete: scripted([reply({ content: 'x' })]) });
        assert.equal(res.ok, false);
        assert.equal(res.error, 'stopped');
    });
});

describe('resolveAgentModel', () => {
    const base = { kind: 'scan' as const, byokKey: '', provider: '', agentBaseUrl: '', scanModel: '', chatModel: '', model: '', env: {} };
    test('no key anywhere → tells the user to run /byok', () => {
        const r = resolveAgentModel(base);
        assert.ok('error' in r && /byok/i.test(r.error));
    });
    test('BYOK key + provider picks that provider\'s URL', () => {
        const r = resolveAgentModel({ ...base, byokKey: 'sk-test-123456', provider: 'deepseek' });
        assert.ok(!('error' in r));
        assert.equal(r.baseUrl, 'https://api.deepseek.com/v1');
        assert.equal(r.model, 'deepseek-chat');
    });
    test('agentBaseUrl and scanModel override', () => {
        const r = resolveAgentModel({ ...base, byokKey: 'k123456789', provider: 'openrouter', agentBaseUrl: 'https://x.test/v1', scanModel: 'm1' });
        assert.ok(!('error' in r));
        assert.equal(r.baseUrl, 'https://x.test/v1');
        assert.equal(r.model, 'm1');
    });
    test('env key is the fallback; the old engine\'s OpenRouter key after that', () => {
        const env = resolveAgentModel({ ...base, env: { VILLA_AGENT_API_KEY: 'e', VILLA_AGENT_BASE_URL: 'https://e.test/v1', VILLA_AGENT_MODEL: 'em' } });
        assert.ok(!('error' in env));
        assert.equal(env.model, 'em');
        const or = resolveAgentModel({ ...base, byokKey: 'sk-or-v1-abc' });
        assert.ok(!('error' in or));
        assert.equal(or.baseUrl, 'https://openrouter.ai/api/v1');
    });
});

describe('speed: fewer round trips, smaller requests', () => {
    test('preload puts the files in the first message and counts them as read', async () => {
        const root = tempRepo();
        let firstUser = '';
        const complete: CompletionFn = async (req) => {
            if (!firstUser) firstUser = String(req.messages.find((m) => m.role === 'user')?.content || '');
            return reply({ toolCalls: [call('finish', { summary: 'ok' })], finishReason: 'tool_calls' });
        };
        const res = await runAgent({ model, task: 'doc it', policy: scanPolicy(root), complete, preload: ['src/math.ts', 'src/missing.ts'] });
        assert.match(firstUser, /Files already loaded/);
        assert.match(firstUser, /return a - b/);
        assert.deepEqual(res.filesRead, ['src/math.ts']);
    });

    test('read_files reads several files in one call', () => {
        const root = tempRepo();
        fs.writeFileSync(path.join(root, 'src', 'b.ts'), 'export const b = 2;\n');
        const out = runTool('read_files', { paths: ['src/math.ts', 'src/b.ts'] }, scanPolicy(root));
        assert.equal(out.ok, true);
        assert.match(out.output, /return a - b/);
        assert.match(out.output, /export const b/);
        assert.deepEqual(out.reads, ['src/math.ts', 'src/b.ts']);
    });

    test('a written document is not re-sent in later requests', async () => {
        const root = tempRepo();
        const big = '# Ledger\n' + 'x'.repeat(5000);
        const sizes: number[] = [];
        const script = [
            reply({ toolCalls: [call('write_file', { path: 'scan-results/a.md', content: big })], finishReason: 'tool_calls' }),
            reply({ toolCalls: [call('finish', { summary: 'done' })], finishReason: 'tool_calls' }),
        ];
        let i = 0;
        const complete: CompletionFn = async (req) => {
            sizes.push(JSON.stringify(req.messages).length);
            return script[i++];
        };
        const res = await runAgent({ model, task: 'write', policy: scanPolicy(root), complete });
        assert.equal(res.ok, true, res.error);
        assert.equal(fs.readFileSync(path.join(root, 'scan-results', 'a.md'), 'utf-8'), big, 'the file itself is complete');
        assert.ok(sizes[1] - sizes[0] < 1500, `second request grew by ${sizes[1] - sizes[0]} chars; the 5KB doc was re-sent`);
    });

    test('reasoning level reaches the request (default low)', async () => {
        const seen: Array<string | undefined> = [];
        const complete: CompletionFn = async (req) => { seen.push(req.reasoning); return reply({ content: 'hi' }); };
        await runAgent({ model, task: 'hi', policy: scanPolicy(tempRepo()), allowTextAnswer: true, complete });
        await runAgent({ model, task: 'hi', policy: scanPolicy(tempRepo()), allowTextAnswer: true, complete, reasoning: 'off' });
        assert.deepEqual(seen, ['low', 'off']);
    });
});

describe('session token refresh', () => {
    test('a 401 mid-run refreshes the key and retries the same request', async () => {
        const http = require('http');
        let calls = 0;
        const auths: string[] = [];
        const server = http.createServer((req: any, res: any) => {
            let body = '';
            req.on('data', (c: any) => (body += c));
            req.on('end', () => {
                calls++;
                auths.push(String(req.headers.authorization));
                if (req.headers.authorization !== 'Bearer fresh') { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end('{"error":{"message":"Invalid or expired token"}}'); return; }
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ choices: [{ message: { content: 'hello' }, finish_reason: 'stop' }], usage: {} }));
            });
        });
        await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
        const port = server.address().port;
        try {
            const res = await runAgent({
                model: { baseUrl: `http://127.0.0.1:${port}/api/v1/agent/v1`, apiKey: 'stale', model: 'm', getApiKey: async (force) => (force ? 'fresh' : 'stale') },
                task: 'hi', policy: scanPolicy(tempRepo()), allowTextAnswer: true,
            });
            assert.equal(res.ok, true, res.error);
            assert.deepEqual(auths, ['Bearer stale', 'Bearer fresh']);
        } finally { server.close(); }
    });
});

describe('provider pushback', () => {
    test('isQuotaError separates out-of-credit from busy', () => {
        assert.equal(isQuotaError(402, ''), true);
        assert.equal(isQuotaError(429, 'free_tier_limit_reached: allowance used up'), true);
        assert.equal(isQuotaError(429, 'Rate limit exceeded, slow down'), false);
        assert.equal(isQuotaError(503, 'model_concurrency limit'), false);
    });

    test('retryAfterMs reads seconds and HTTP dates', () => {
        assert.equal(retryAfterMs('3'), 3000);
        assert.equal(retryAfterMs(undefined), null);
        assert.equal(retryAfterMs('soon'), null);
        const d = retryAfterMs(new Date(Date.now() + 10_000).toUTCString())!;
        assert.ok(d > 5000 && d <= 10_000, String(d));
    });

    test('AdaptiveGate halves on throttle and queues the rest', async () => {
        const g = new AdaptiveGate();
        for (let i = 0; i < 4; i++) await g.acquire();
        g.throttled();
        assert.equal(g.currentLimit, 2);
        let fifth = false;
        const p = g.acquire().then(() => { fifth = true; });
        g.release(); g.release();
        await new Promise((r) => setImmediate(r));
        assert.equal(fifth, false, 'still 2 in flight at limit 2');
        g.release();
        await p;
        assert.equal(fifth, true);
        for (let i = 0; i < 4; i++) g.succeeded();
        assert.equal(g.currentLimit, 3, 'grows back after a run of successes');
    });

    async function serve(handler: (n: number, res: any) => void): Promise<{ url: string; close: () => void; count: () => number }> {
        const http = require('http');
        let n = 0;
        const server = http.createServer((req: any, res: any) => { req.on('data', () => {}); req.on('end', () => handler(++n, res)); });
        await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
        return { url: `http://127.0.0.1:${server.address().port}/v1`, close: () => server.close(), count: () => n };
    }
    const ok = (res: any) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: 'hello' }, finish_reason: 'stop' }], usage: {} })); };

    test('a 502 gateway page is retried after Retry-After, not given up', async () => {
        const s = await serve((n, res) => {
            if (n === 1) { res.writeHead(502, { 'Content-Type': 'text/html', 'Retry-After': '1' }); res.end('<html><body>Bad gateway</body></html>'); return; }
            ok(res);
        });
        try {
            const res = await runAgent({ model: { baseUrl: s.url, apiKey: 'k', model: 'gw-test' }, task: 'hi', policy: scanPolicy(tempRepo()), allowTextAnswer: true });
            assert.equal(res.ok, true, res.error);
            assert.equal(s.count(), 2);
        } finally { s.close(); }
    });

    test('a quota refusal stops at once with errorKind quota', async () => {
        const s = await serve((_n, res) => { res.writeHead(429, { 'Content-Type': 'application/json' }); res.end('{"error":{"message":"free_tier_limit_reached"}}'); });
        try {
            const res = await runAgent({ model: { baseUrl: s.url, apiKey: 'k', model: 'quota-test' }, task: 'hi', policy: scanPolicy(tempRepo()), allowTextAnswer: true });
            assert.equal(res.ok, false);
            assert.equal(res.errorKind, 'quota');
            assert.equal(s.count(), 1, 'no retries on quota');
        } finally { s.close(); }
    });
});

describe('history placeholder guard', () => {
    test('write_file / edit_file refuse the history placeholder text', () => {
        const root = tempRepo();
        const ph = '[content omitted: 5120 chars were already written to scan-results/a.md. This note is not file content — never write it into a file; read_file the file if you need its text.]';
        assert.equal(runTool('write_file', { path: 'scan-results/a.md', content: ph }, scanPolicy(root)).ok, false);
        assert.equal(fs.existsSync(path.join(root, 'scan-results', 'a.md')), false);
        assert.equal(runTool('write_file', { path: 'scan-results/b.md', content: '[5120 chars — already applied to scan-results/b.md]' }, scanPolicy(root)).ok, false);
        fs.mkdirSync(path.join(root, 'scan-results'), { recursive: true });
        fs.writeFileSync(path.join(root, 'scan-results', 'c.md'), 'real text here\n');
        assert.equal(runTool('edit_file', { path: 'scan-results/c.md', old: 'real text here', new: ph }, scanPolicy(root)).ok, false);
        assert.equal(fs.readFileSync(path.join(root, 'scan-results', 'c.md'), 'utf-8'), 'real text here\n');
        assert.equal(runTool('write_file', { path: 'scan-results/d.md', content: '# Real doc\n\nreal content' }, scanPolicy(root)).ok, true);
    });
});
