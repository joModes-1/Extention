// Contract test: verifies Villa's approval-gate logic matches Cline core's
// desktop tool-approval IPC protocol (request/decision JSON file naming + format).
// Simulates the exact behavior extracted from @cline/core (requestDesktopToolApproval).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

let failures = 0;
const ok = (cond, msg) => { console.log((cond ? 'PASS' : 'FAIL') + '  ' + msg); if (!cond) failures++; };

// ---- Simulated Cline core side (from requestDesktopToolApproval in @cline/core) ----
const sanitize = (s) => String(s).replace(/[^a-zA-Z0-9._-]+/g, '_');

function clineWriteRequest(dir, sessionId, toolCallId, toolName, input) {
    const W = sanitize(toolCallId);
    const requestPath = path.join(dir, `${sessionId}.request.${W}.json`);
    const decisionPath = path.join(dir, `${sessionId}.decision.${W}.json`);
    fs.writeFileSync(requestPath, JSON.stringify({
        requestId: W, sessionId, createdAt: new Date().toISOString(),
        toolCallId, toolName, input, iteration: 1, agentId: 'lead', conversationId: sessionId
    }));
    return { requestPath, decisionPath, requestId: W };
}

async function clinePollDecision(dir, sessionId, toolCallId, timeoutMs) {
    const W = sanitize(toolCallId);
    const decisionPath = path.join(dir, `${sessionId}.decision.${W}.json`);
    const requestPath = path.join(dir, `${sessionId}.request.${W}.json`);
    const deadline = Date.now() + (timeoutMs || 5000);
    while (Date.now() < deadline) {
        try {
            const A = JSON.parse(fs.readFileSync(decisionPath, 'utf8'));
            const result = { approved: A.approved === true, reason: typeof A.reason === 'string' ? A.reason : undefined };
            fs.unlinkSync(decisionPath); try { fs.unlinkSync(requestPath); } catch {}
            return result;
        } catch {}
        await new Promise((r) => setTimeout(r, 200));
    }
    return { approved: false, reason: 'timed out' };
}

// ---- Villa-side watcher logic (mirror of startChatApprovalWatcher/sweep) ----
const SAFE = new Set(['read_file', 'search_files', 'list_files', 'list_code_definition_names', 'web_search', 'web_fetch', 'get_theme', 'get_cwd', 'get_workspace_root']);
const EDIT = new Set(['write_to_file', 'apply_diff', 'replace_in_file', 'multi_edit', 'delete_file']);
const CMD = new Set(['bash', 'execute_command', 'run_command', 'shell']);
const pending = new Map();

function villaHandleRequest(dir, f) {
    if (!f.includes('.request.')) return null;
    const m = f.match(/^(.*)\.request\.(.*)\.json$/);
    if (!m) return null;
    const sessionId = m[1], requestId = m[2];
    const requestPath = path.join(dir, f);
    const decisionPath = path.join(dir, `${sessionId}.decision.${requestId}.json`);
    if (pending.has(requestId) || fs.existsSync(decisionPath)) return null;
    let req; try { req = JSON.parse(fs.readFileSync(requestPath, 'utf8')); } catch { return null; }
    const toolName = String(req.toolName || '');
    const input = req.input && typeof req.input === 'object' ? req.input : {};
    // SAFE or EDIT: auto-approve instantly
    if (SAFE.has(toolName) || EDIT.has(toolName)) {
        fs.writeFileSync(decisionPath, JSON.stringify({ approved: true }));
        return { id: requestId, decision: 'auto-approve' };
    }
    // COMMAND: post to user, await decision
    const isCommand = CMD.has(toolName);
    const command = isCommand
        ? String(input.command ?? input.script ?? input.description ?? JSON.stringify(input))
        : `${toolName} ${JSON.stringify(input).slice(0, 160)}`;
    pending.set(requestId, { sessionId, requestPath, decisionPath, command, toolName });
    return { id: requestId, toolName, command, decision: 'needs-approval' };
}

function villaRespond(dir, id, approved) {
    const p = pending.get(id); if (!p) return false;
    pending.delete(id);
    const data = approved ? { approved: true } : { approved: false, reason: 'denied by user' };
    fs.writeFileSync(p.decisionPath, JSON.stringify(data));
    try { fs.rmSync(p.requestPath, { force: true }); } catch {}
    return true;
}

function villaSweep(dir) {
    let entries; try { entries = fs.readdirSync(dir); } catch { return; }
    for (const f of entries) villaHandleRequest(dir, f);
}

(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'villa-approval-test-'));
    const sid = 'sess-abc-123';

    // ====== 1. read_file = auto-approved ======
    console.log('\n--- Test 1: read_file auto-approves ---');
    clineWriteRequest(dir, sid, 'call-1', 'read_file', { file_path: '/x/y.ts' });
    villaSweep(dir);
    const r1 = await clinePollDecision(dir, sid, 'call-1', 3000);
    ok(r1.approved === true, 'read_file auto-approved');

    // ====== 2. apply_diff = auto-approved (act mode edit) ======
    console.log('\n--- Test 2: apply_diff auto-approves ---');
    clineWriteRequest(dir, sid, 'call-2', 'apply_diff', { file_path: '/x/y.ts', diff: '...' });
    villaSweep(dir);
    const r2 = await clinePollDecision(dir, sid, 'call-2', 3000);
    ok(r2.approved === true, 'apply_diff auto-approved');

    // ====== 3. bash command = user denies ======
    console.log('\n--- Test 3: bash command → user denies ---');
    clineWriteRequest(dir, sid, 'call-3', 'bash', { command: 'git push origin main --force' });
    const card3 = villaHandleRequest(dir, `call-3`); // wrong — needs full filename from dir
    // Actually use sweep:
    villaSweep(dir);
    ok(pending.has('call-3'), 'bash request is pending (not yet decided)');
    const p3 = pending.get('call-3');
    ok(p3.command === 'git push origin main --force', 'bash command extracted correctly');
    // User denies
    ok(villaRespond(dir, 'call-3', false) === true, 'user denies');
    const r3 = await clinePollDecision(dir, sid, 'call-3', 3000);
    ok(r3.approved === false && r3.reason === 'denied by user', 'Cline receives denied');

    // ====== 4. execute_command with script = user allows ======
    console.log('\n--- Test 4: execute_command (script field) → user allows ---');
    clineWriteRequest(dir, sid, 'call-4', 'execute_command', { script: 'npm test' });
    villaSweep(dir);
    ok(pending.has('call-4'), 'execute_command is pending');
    const p4 = pending.get('call-4');
    ok(p4.command === 'npm test', 'script field extracted as command text');
    ok(villaRespond(dir, 'call-4', true) === true, 'user allows');
    const r4 = await clinePollDecision(dir, sid, 'call-4', 3000);
    ok(r4.approved === true, 'Cline receives allowed');

    // ====== 5. write_to_file = auto-approved (editor tool) ======
    console.log('\n--- Test 5: write_to_file auto-approves (editor tool) ---');
    clineWriteRequest(dir, sid, 'call-5', 'write_to_file', { file_path: '/x/y.ts', content: 'hi' });
    villaSweep(dir);
    const r5 = await clinePollDecision(dir, sid, 'call-5', 3000);
    ok(r5.approved === true, 'write_to_file auto-approved');

    // ====== 6. unknown tool = also needs user (falls through to command category) ======
    console.log('\n--- Test 6: unknown tool needs user decision ---');
    clineWriteRequest(dir, sid, 'call-6', 'use_skill', { skill: 'deploy' });
    villaSweep(dir);
    ok(pending.has('call-6'), 'unknown tool is pending');
    ok(villaRespond(dir, 'call-6', true) === true, 'user allows unknown tool');
    const r6 = await clinePollDecision(dir, sid, 'call-6', 3000);
    ok(r6.approved === true, 'unknown tool decision reaches Cline');

    // ====== 7. sanitized toolCallId (edge case from Cline core: sanitize replaces special chars) ======
    console.log('\n--- Test 7: sanitized toolCallId ---');
    clineWriteRequest(dir, sid, 'call:7@weird id', 'read_file', { file_path: '/a/b.ts' });
    villaSweep(dir);
    const r7 = await clinePollDecision(dir, sid, 'call:7@weird id', 3000);
    ok(r7.approved === true, 'sanitized toolCallId handled');

    // ====== 8. cleanup: sweep after stop = deny remaining ======
    console.log('\n--- Test 8: stop denies everything pending ---');
    clineWriteRequest(dir, sid, 'call-8', 'bash', { command: 'rm -rf /' });
    villaSweep(dir);
    ok(pending.has('call-8'), 'call-8 is pending');
    // Simulate watcher stop: deny all
    for (const [id, p] of pending) {
        if (!fs.existsSync(p.decisionPath)) {
            fs.writeFileSync(p.decisionPath, JSON.stringify({ approved: false, reason: 'run ended before decision' }));
        }
        pending.delete(id);
    }
    const r8 = await clinePollDecision(dir, sid, 'call-8', 3000);
    ok(r8.approved === false && r8.reason === 'run ended before decision', 'stop denies remaining');

    // Cleanup
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(failures === 0 ? '\n✓ ALL 8 CONTRACT TESTS PASSED' : `\n✗ ${failures} TEST(S) FAILED`);
    process.exit(failures === 0 ? 0 : 1);
})();