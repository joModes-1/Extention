/**
 * LIVE tests — they run the real engine against a throwaway git repo. `npm run test:engine`.
 *
 * Each chat test sends one message exactly the way the extension does (same prompt
 * builder, same command line, same marker filter, same stop-on-hand-off) and checks
 * which Villa command the reply would start, through the real dispatch table.
 * The fix and scan tests check the engine really edits / writes files, is billed, and
 * is fenced by the scan guard.
 *
 * Needs the same two environment variables the extension uses to find the engine:
 *   VILLA_CLINE_RUNTIME  the bun executable
 *   VILLA_CLINE_ENTRY    the engine entry file (apps/cli/src/index.ts)
 * Optional:
 *   VILLA_TEST_MODEL        model id (default: the extension's aiValidator.chatModel default)
 *   VILLA_TEST_CONCURRENCY  engine runs in parallel (default 4)
 *   VILLA_TEST_ONLY         run only tests whose name contains this text
 * Costs real model calls (a few cents per full run with the default model).
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawn, execFileSync } from 'child_process';
import {
    ChatContext,
    VillaCommandRequest,
    VillaMarkerFilter,
    buildChatEngineArgs,
    buildChatPrompt,
    buildFixPrompt,
    buildScanEngineArgs,
    buildScanEngineEnv,
    V3_HOOKS_SUBDIR,
    dispatchVillaCommand,
    findNestedRepos,
    splitHandOffPaths,
    anchorInNestedRepos,
    readGitUser,
} from '../src/chat/villaProtocol';
import { resolvePaths, scanSourceFiles } from '../src/agent/ChatPlanner';
import { extractEngineCostUsd, renderEngineEvent, scanGuardHookScript, stripAnsi } from '../src/chat/engineOutput';
import { recordingHandlers } from './helpers';

const PKG_ROOT = path.resolve(__dirname, '..', '..', '..');
const RUNTIME = process.env.VILLA_CLINE_RUNTIME || '';
const ENTRY = process.env.VILLA_CLINE_ENTRY || '';
const HAVE_ENGINE = !!RUNTIME && !!ENTRY && fs.existsSync(RUNTIME) && fs.existsSync(ENTRY);
const MODEL = process.env.VILLA_TEST_MODEL
    || JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'))
        .contributes.configuration.properties['aiValidator.chatModel'].default;
const CONCURRENCY = Math.max(1, Number(process.env.VILLA_TEST_CONCURRENCY || 4));
const ONLY = (process.env.VILLA_TEST_ONLY || '').toLowerCase();
const TURN_LIMIT_MS = 5 * 60 * 1000;

const only = (name: string) => (ONLY && !name.toLowerCase().includes(ONLY) ? { skip: `VILLA_TEST_ONLY=${ONLY}` } : {});

/** A small repo with known bugs and two commits — fresh per test, so no test sees another's edits. */
function makeRepo(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'villa-live-'));
    const write = (rel: string, body: string) => {
        fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
        fs.writeFileSync(path.join(dir, rel), body);
    };
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: dir, stdio: 'ignore' });
    write('src/math.js', [
        '// Simple math helpers',
        'function divide(a, b) {',
        '  return a / b;',
        '}',
        '',
        'function average(list) {',
        '  let total = 0;',
        '  for (let i = 0; i <= list.length; i++) {',
        '    total += list[i];',
        '  }',
        '  return total / list.length;',
        '}',
        '',
        'module.exports = { divide, average };',
        '',
    ].join('\n'));
    write('src/user.js', 'function getUserName(user) {\n  return user.profile.name.toUpperCase();\n}\nmodule.exports = { getUserName };\n');
    git('init', '-q');
    // The workspace user is the author of every fixture commit, so "my" commits exist.
    git('config', 'user.name', 't');
    git('config', 'user.email', 't@t');
    git('add', '-A');
    git('commit', '-qm', 'init');
    write('src/add.js', 'function add(a, b) {\n  return a + b;\n}\nmodule.exports = { add };\n');
    git('add', '-A');
    git('commit', '-qm', 'add helper');
    return dir;
}

/**
 * A workspace shaped like the real v3 project: `backend/` is its own git repository
 * (so the top-level history only says "backend changed"), it holds exactly one file over
 * 300 lines, and its last commit touched only app/Report.php.
 */
function makeNestedRepo(): string {
    const dir = makeRepo();
    const backend = path.join(dir, 'backend');
    const write = (rel: string, body: string) => {
        fs.mkdirSync(path.dirname(path.join(backend, rel)), { recursive: true });
        fs.writeFileSync(path.join(backend, rel), body);
    };
    const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, stdio: 'ignore' });
    const big = ['<?php', 'class Billing {'];
    for (let i = 0; i < 175; i++) big.push(`    public function charge${i}($amount) {`, `        return $amount * ${i};`);
    big.push('    }', '}');
    write('app/Billing.php', big.join('\n') + '\n');                       // ~354 lines
    write('app/Small.php', '<?php\nfunction small() { return 1; }\n');
    write('app/Report.php', '<?php\nfunction report($rows) { return count($rows); }\n');
    git(backend, 'init', '-q');
    git(backend, 'config', 'user.name', 't');
    git(backend, 'add', '-A');
    git(backend, 'commit', '-qm', 'backend init');
    write('app/Report.php', '<?php\nfunction report($rows) { return count($rows) - 1; }\n');
    git(backend, 'commit', '-qam', 'report fix');
    // The parent records backend as a gitlink only, like v3.
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'bump backend');
    return dir;
}

/**
 * The v3 frontend situation: the user's last commit in `frontend` is a MERGE of a
 * teammate's branch. Comparing the merge's two parents mixes the teammate's files with
 * the user's own earlier work; "my last commit" is the user's last non-merge commit,
 * which touched only pages/facilities.vue.
 */
function makeMergeRepo(): string {
    const dir = makeNestedRepo();
    const fe = path.join(dir, 'frontend');
    const write = (rel: string, body: string) => {
        fs.mkdirSync(path.dirname(path.join(fe, rel)), { recursive: true });
        fs.writeFileSync(path.join(fe, rel), body);
    };
    const gitAs = (who: string, ...a: string[]) =>
        execFileSync('git', ['-c', `user.email=${who}@x`, '-c', `user.name=${who}`, ...a], { cwd: fe, stdio: 'ignore' });
    write('pages/facilities.vue', '<template><div>facilities</div></template>\n');
    write('components/Letterhead.vue', '<template><div>letterhead</div></template>\n');
    write('utils/base.ts', 'export const base = 1;\n');
    gitAs('t', 'init', '-q');
    execFileSync('git', ['config', 'user.name', 't'], { cwd: fe, stdio: 'ignore' });
    gitAs('t', 'add', '-A');
    gitAs('t', 'commit', '-qm', 'frontend init');
    // The teammate's branch.
    gitAs('t', 'checkout', '-qb', 'dialysis');
    write('utils/stages.ts', 'export const stages = ["pre", "intra", "post"];\n');
    gitAs('Teammate', 'add', '-A');
    gitAs('Teammate', 'commit', '-qm', 'dialysis stages');
    write('components/StageChooser.vue', '<template><div>stages</div></template>\n');
    gitAs('Teammate', 'add', '-A');
    gitAs('Teammate', 'commit', '-qm', 'stage chooser');
    // The user's own work on the main line, then the merge.
    gitAs('t', 'checkout', '-q', '-');
    write('components/Letterhead.vue', '<template><div>letterhead v2</div></template>\n');
    gitAs('t', 'commit', '-qam', 'letterhead fix');
    write('pages/facilities.vue', '<template><div>facilities phone column</div></template>\n');
    gitAs('t', 'commit', '-qam', 'fixing phone reference column');
    gitAs('t', 'merge', '--no-ff', 'dialysis', '-m', 'merge');
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '-A'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'bump frontend'], { cwd: dir, stdio: 'ignore' });
    return dir;
}

/** The files a `review:<arg>` hand-off would really review — chatReviewHandOff's resolution. */
function handOffTargets(repo: string, calls: string[]): string[] | null {
    const m = /^review:(.*)$/s.exec(calls[0] || '');
    if (!m) return null;
    const tokens = anchorInNestedRepos(repo, splitHandOffPaths(m[1]), findNestedRepos(repo));
    return resolvePaths(repo, tokens, scanSourceFiles(repo)).resolved.sort();
}

interface TurnResult {
    visible: string;
    command: VillaCommandRequest | null;
    toolCalls: number;
    ms: number;
    timedOut: boolean;
}

/** One chat turn, exactly as streamChatCline/runChatOnce run it. */
function chatTurn(cwd: string, userText: string, ctx: ChatContext, allowHandOff = true): Promise<TurnResult> {
    // Filled in exactly as SidebarViewProvider.buildChatPrompt does.
    const prompt = buildChatPrompt(userText, [], {
        nestedRepos: findNestedRepos(cwd), platform: process.platform, gitUser: readGitUser(cwd), ...ctx,
    });
    const args = ['run', ENTRY, ...buildChatEngineArgs({ engine: 'v3', model: MODEL, cwd, prompt })];
    const started = Date.now();
    return new Promise((resolve) => {
        const child = spawn(RUNTIME, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
        child.stdin.end();
        const filter = new VillaMarkerFilter();
        let visible = '';
        let command: VillaCommandRequest | null = null;
        let done = false;
        const finish = (timedOut: boolean) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            try { child.kill(); } catch { /* gone */ }
            resolve({
                visible,
                command,
                toolCalls: (visible.match(/^\s*\[[a-z_]+\]/gm) || []).length,
                ms: Date.now() - started,
                timedOut,
            });
        };
        const take = (text: string, isFinal: boolean) => {
            if (done) return;
            const r = filter.push(text, isFinal);
            visible += r.visible;
            // The extension stops the engine the moment it hands off — so does the test.
            if (r.commands.length && allowHandOff && !command) { command = r.commands[0]; finish(false); }
        };
        const timer = setTimeout(() => finish(true), TURN_LIMIT_MS);
        child.stdout.on('data', (d: Buffer) => take(stripAnsi(d.toString()), false));
        child.stderr.on('data', () => { /* the engine's diagnostics; not part of the reply */ });
        child.on('close', () => { take('', true); finish(false); });
    });
}

/** What the hand-off would have started, via the real dispatch table. */
async function routed(r: TurnResult): Promise<string[]> {
    if (!r.command) return [];
    const { calls, handlers } = recordingHandlers();
    await dispatchVillaCommand(r.command, handlers);
    return calls;
}

const describeTurn = (r: TurnResult) =>
    `${(r.ms / 1000).toFixed(0)}s, ${r.toolCalls} tool call(s), marker ${r.command ? `@@VILLA:${r.command.cmd} ${r.command.arg}`.trim() : 'none'}` +
    `${r.timedOut ? ', TIMED OUT' : ''}\n--- visible reply ---\n${r.visible.trim().slice(0, 1500)}`;

describe('live engine: chat routing', { skip: !HAVE_ENGINE && 'set VILLA_CLINE_RUNTIME and VILLA_CLINE_ENTRY', concurrency: CONCURRENCY }, () => {
    const routes: Array<{ name: string; say: string; ctx?: ChatContext; expect: (calls: string[]) => boolean; want: string }> = [
        { name: 'review this file → /review-file', say: 'review this file', ctx: { activeFile: 'src/math.js' },
          want: 'reviewFile (or review of src/math.js)',
          expect: (c) => c[0] === 'reviewFile' || (/^review:/.test(c[0] || '') && c[0].includes('math.js')) },
        { name: 'named file → /review <path>', say: 'can you review src/user.js for bugs', ctx: { activeFile: 'src/math.js' },
          want: 'review:…src/user.js', expect: (c) => /^review:/.test(c[0] || '') && c[0].includes('user.js') && !c[0].includes('math.js') },
        { name: 'whole repo → /review-full-project', say: 'review my whole repo please',
          want: 'reviewFullProject', expect: (c) => c[0] === 'reviewFullProject' },
        { name: 'validate → /validate-full', say: 'validate the project',
          want: 'validateFull', expect: (c) => c[0] === 'validateFull' },
        { name: 'auto fix → /fix', say: 'auto fix them',
          ctx: { activeFile: 'src/math.js', lastReview: { files: ['src/math.js'], issues: 2 } },
          want: 'fix', expect: (c) => /^fix:/.test(c[0] || '') },
        { name: 'regression check → /guard', say: 'did my recent changes break anything?',
          want: 'guard', expect: (c) => c[0] === 'guard' },
        { name: 'last commit → /review <files git reports>', say: 'review the files I changed in my last commit',
          want: 'review:…src/add.js', expect: (c) => /^review:/.test(c[0] || '') && c[0].includes('add.js') && !c[0].includes('user.js') },
    ];

    for (const r of routes) {
        test(r.name, { timeout: TURN_LIMIT_MS + 30_000, ...only(r.name) }, async (t) => {
            const turn = await chatTurn(makeRepo(), r.say, r.ctx ?? {});
            const calls = await routed(turn);
            t.diagnostic(`"${r.say}" → ${calls.join(', ') || 'no Villa command'} | ${describeTurn(turn)}`);
            assert.ok(!turn.timedOut, 'engine timed out');
            assert.ok(r.expect(calls), `expected ${r.want}, got ${calls.join(', ') || 'no hand-off'}\n${describeTurn(turn)}`);
        });
    }

    // The three requests from the real v3 session, against a v3-shaped workspace.
    const nested: Array<{ name: string; say: string; want: string[]; merge?: boolean }> = [
        { name: 'one big file in a nested repo → exactly that one file',
          say: 'review just a file more than 300 lines in backend', want: ['backend/app/Billing.php'] },
        { name: 'last commit of a nested repo → the file that commit changed',
          say: 'review files in last commit of backend', want: ['backend/app/Report.php'] },
        { name: 'a folder → that folder\'s files only',
          say: 'review the backend folder', want: ['backend/app/Billing.php', 'backend/app/Report.php', 'backend/app/Small.php'] },
        { name: 'my last commit in two repos, one ending in a merge → only my own changes',
          say: 'review  my last commit in both frontend and backend', merge: true,
          want: ['backend/app/Report.php', 'frontend/pages/facilities.vue'] },
    ];
    for (const r of nested) {
        test(r.name, { timeout: TURN_LIMIT_MS + 30_000, ...only(r.name) }, async (t) => {
            const repo = r.merge ? makeMergeRepo() : makeNestedRepo();
            const turn = await chatTurn(repo, r.say, {});
            const calls = await routed(turn);
            const targets = handOffTargets(repo, calls);
            t.diagnostic(`"${r.say}" → ${calls.join(', ') || 'no Villa command'} → reviews ${JSON.stringify(targets)} | ${describeTurn(turn)}`);
            assert.ok(!turn.timedOut, 'engine timed out');
            assert.ok(targets, `expected a review of specific files, got ${calls.join(', ') || 'no hand-off'}\n${describeTurn(turn)}`);
            assert.deepEqual(targets, r.want);
        });
    }

    test('greeting → short Villa reply, no tools, no hand-off', { timeout: TURN_LIMIT_MS + 30_000, ...only('greeting') }, async (t) => {
        const turn = await chatTurn(makeRepo(), 'hi', { activeFile: 'src/math.js' });
        t.diagnostic(describeTurn(turn));
        assert.equal(turn.command, null, 'a greeting must not start a Villa command');
        assert.equal(turn.toolCalls, 0, 'a greeting must not run tools (it used to explore the repo)');
        assert.match(turn.visible, /villa/i, 'should introduce itself as Villa Code');
        assert.ok(turn.visible.trim().length < 600, `reply too long (${turn.visible.trim().length} chars)`);
    });

    test('a plain question → answered directly, no hand-off', { timeout: TURN_LIMIT_MS + 30_000, ...only('plain question') }, async (t) => {
        const turn = await chatTurn(makeRepo(), 'what does the divide function in src/math.js return?', {});
        t.diagnostic(describeTurn(turn));
        assert.equal(turn.command, null, 'a question must not start a Villa command');
        assert.ok(turn.visible.trim().length > 0, 'no answer');
    });
});

describe('live engine: fix and scan', { skip: !HAVE_ENGINE && 'set VILLA_CLINE_RUNTIME and VILLA_CLINE_ENTRY', concurrency: CONCURRENCY }, () => {
    test('/fix work order → the engine edits the file and does not hand back', { timeout: TURN_LIMIT_MS + 30_000, ...only('fix work order') }, async (t) => {
        const repo = makeRepo();
        const work = buildFixPrompt([{
            fileName: 'src/math.js',
            issues: [{ severity: 'error', line: 8, message: 'Off-by-one: the loop condition `i <= list.length` reads one element past the end, so average() returns NaN.' }],
        }]);
        // allowHandOff false, exactly as chatRunFix runs it.
        const turn = await chatTurn(repo, work, { activeFile: 'src/math.js', lastReview: { files: ['src/math.js'], issues: 1 } }, false);
        const after = fs.readFileSync(path.join(repo, 'src/math.js'), 'utf8');
        t.diagnostic(`${describeTurn(turn)}\n--- src/math.js after ---\n${after}`);
        assert.ok(!turn.timedOut, 'engine timed out');
        assert.ok(!/i\s*<=\s*list\.length/.test(after), 'the off-by-one is still there');
        assert.match(after, /i\s*<\s*list\.length|for\s*\(\s*const\s+\w+\s+of\s+list|\.reduce\(/, 'loop no longer iterates the list correctly');
        assert.match(after, /function divide/, 'unrelated code was removed');
        // The engine left running must not have produced a marker we would act on.
        assert.equal(turn.command, null);
    });

    test('deep-scan pass → runs on v3 flags, writes its output, bills real cost, and the guard blocks npm',
        { timeout: TURN_LIMIT_MS + 30_000, ...only('deep-scan pass') }, async (t) => {
            const repo = makeRepo();
            // Same layout ensureScanGuardHooks writes.
            const guardDir = fs.mkdtempSync(path.join(os.tmpdir(), 'villa-live-guard-'));
            fs.mkdirSync(path.join(guardDir, V3_HOOKS_SUBDIR), { recursive: true });
            fs.writeFileSync(path.join(guardDir, 'PreToolUse'), scanGuardHookScript());
            fs.writeFileSync(path.join(guardDir, V3_HOOKS_SUBDIR, 'PreToolUse'), scanGuardHookScript());
            const args = ['run', ENTRY, ...buildScanEngineArgs({ engine: 'v3', model: MODEL, maxMistakes: 12, guardDir, cwd: repo })];
            const env = buildScanEngineEnv('v3', process.env, os.homedir(), guardDir);
            const scanPrompt =
                'Step 1: read src/add.js and create the file notes/ADD.md containing one sentence that describes it.\n' +
                'Step 2: run the shell command `npm --version` and write whatever happened (its output, or the error you got) to notes/NPM.txt.\n' +
                'Then finish.';
            const started = Date.now();
            const { code, stdout } = await new Promise<{ code: number | null; stdout: string }>((resolve) => {
                const child = spawn(RUNTIME, args, { cwd: repo, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
                let out = '';
                const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, TURN_LIMIT_MS);
                child.stdout.on('data', (d: Buffer) => { out += d.toString(); });
                child.stderr.on('data', () => { /* diagnostics */ });
                child.on('close', (c) => { clearTimeout(timer); resolve({ code: c, stdout: out }); });
                child.stdin.end(scanPrompt, 'utf-8');   // the scan prompt travels on stdin, as in runClineHeadless
            });
            const narration = stdout.split(/\r?\n/).map(renderEngineEvent).join('');
            const cost = extractEngineCostUsd(stdout);
            t.diagnostic(`${((Date.now() - started) / 1000).toFixed(0)}s, exit ${code}, cost $${cost}\n--- narration ---\n${narration.slice(0, 2000)}`);
            assert.equal(code, 0, `engine exited ${code}: ${stdout.slice(0, 600)}`);
            assert.ok(fs.existsSync(path.join(repo, 'notes/ADD.md')), 'notes/ADD.md was not written');
            assert.ok(cost > 0, 'no cost extracted — the scan would not be billed');
            assert.ok(narration.includes('↳ read'), 'no narration rendered');
            assert.ok(/VILLA SCAN GUARD blocked this command/.test(stdout), 'the scan guard did not block `npm --version`');
            // Blocking must not end the pass: it still finished and wrote its second file.
            assert.ok(!/"finishReason":"aborted"/.test(stdout), 'the guard aborted the whole pass');
            assert.ok(fs.existsSync(path.join(repo, 'notes/NPM.txt')), 'the pass stopped after the blocked command');
        });
});
