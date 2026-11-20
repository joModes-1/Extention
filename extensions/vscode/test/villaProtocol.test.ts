/**
 * Fast tests — no engine, no network, no VS Code. `npm test`.
 *
 * They load the SAME modules the extension bundles (src/chat/*), so a pass here means the
 * shipped prompt, marker filter, dispatch table, engine command lines, event parser,
 * billing and scan guard behave as asserted. The live engine suite is
 * engine.live.test.ts (`npm run test:engine`).
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import {
    CHAT_MASTER_PROMPT,
    SCAN_POSITIONAL_PROMPT,
    VILLA_COMMANDS,
    VillaMarkerFilter,
    buildChatEngineArgs,
    buildChatPrompt,
    buildFixPrompt,
    buildScanEngineArgs,
    buildScanEngineEnv,
    dispatchVillaCommand,
    parseVillaMarker,
    renderChatContext,
    splitHandOffPaths,
    findNestedRepos,
    anchorInNestedRepos,
    readGitUser,
} from '../src/chat/villaProtocol';
import { filterByPatterns, resolvePaths, resolveTargets, scanSourceFiles } from '../src/agent/ChatPlanner';
import { extractEngineCostUsd, renderEngineEvent, scanGuardHookScript, stripAnsi } from '../src/chat/engineOutput';
import { recordingHandlers } from './helpers';

// Compiled to out/tests/test/, so the package root is three levels up.
const PKG_ROOT = path.resolve(__dirname, '..', '..', '..');
const FIXTURE_V3_SCAN = path.join(PKG_ROOT, 'test', 'fixtures', 'v3-scan-run.jsonl');

describe('@@VILLA marker filter', () => {
    test('swallows a marker line and returns it as a command', () => {
        const f = new VillaMarkerFilter();
        const r = f.push('@@VILLA:review-file\n', false);
        assert.equal(r.visible, '');
        assert.deepEqual(r.commands, [{ cmd: 'review-file', arg: '' }]);
    });

    test('recognises a marker split across two stdout chunks, showing none of it', () => {
        const f = new VillaMarkerFilter();
        const a = f.push('@@VIL', false);
        assert.equal(a.visible, '');
        assert.equal(a.commands.length, 0);
        const b = f.push('LA:review src/a.ts src/b.ts\n', false);
        assert.equal(b.visible, '');
        assert.deepEqual(b.commands, [{ cmd: 'review', arg: 'src/a.ts src/b.ts' }]);
    });

    test('catches a marker on the final line with no trailing newline', () => {
        const f = new VillaMarkerFilter();
        assert.equal(f.push('@@VILLA:fix', false).commands.length, 0);
        assert.deepEqual(f.push('', true).commands, [{ cmd: 'fix', arg: '' }]);
    });

    test('passes ordinary text through and keeps text around a marker', () => {
        const f = new VillaMarkerFilter();
        const r = f.push('Let me check your commits.\n   @@VILLA:review src/x.ts\nafter\n', false);
        assert.equal(r.visible, 'Let me check your commits.\nafter\n');
        assert.deepEqual(r.commands, [{ cmd: 'review', arg: 'src/x.ts' }]);
    });

    test('ignores @@VILLA mentioned mid-sentence', () => {
        const f = new VillaMarkerFilter();
        const r = f.push('I would reply with @@VILLA:fix here.\n', true);
        assert.equal(r.commands.length, 0);
        assert.equal(r.visible, 'I would reply with @@VILLA:fix here.\n');
    });

    test('holds a partial line until its newline arrives', () => {
        const f = new VillaMarkerFilter();
        assert.equal(f.push('Hello the', false).visible, '');
        assert.equal(f.push('re\nmore', false).visible, 'Hello there\n');
        assert.equal(f.push('', true).visible, 'more');
    });

    test('parseVillaMarker lower-cases the verb and trims the argument', () => {
        assert.deepEqual(parseVillaMarker('  @@VILLA:Review-File   src/a.ts  '), { cmd: 'review-file', arg: 'src/a.ts' });
        assert.equal(parseVillaMarker('@@VILLA:'), null);
        assert.equal(parseVillaMarker('VILLA:review'), null);
    });
});

describe('hand-off dispatch', () => {
    const table: Array<[string, string, string]> = [
        ['review-file', '', 'reviewFile'],
        ['review-file', 'src/math.js', 'review:src/math.js'],
        ['review', 'src/a.ts src/b.ts', 'review:src/a.ts src/b.ts'],
        ['review', '', 'review:review the project'],
        ['review-full-project', '', 'reviewFullProject'],
        ['review-project', '', 'reviewFullProject'],
        ['validate-full', '', 'validateFull'],
        ['validate', '', 'validateFull'],
        ['scan', '', 'validateFull'],
        ['guard', '', 'guard'],
        ['fix', '', 'fix:'],
        ['summary', '', 'summary'],
        ['help', '', 'help'],
        ['launch-rockets', '', 'unknown:launch-rockets'],
    ];
    for (const [cmd, arg, expected] of table) {
        test(`@@VILLA:${cmd}${arg ? ' ' + arg : ''} → ${expected}`, async () => {
            const { calls, handlers } = recordingHandlers();
            await dispatchVillaCommand({ cmd, arg }, handlers);
            assert.deepEqual(calls, [expected]);
        });
    }

    test('every protocol command reaches a real handler and is taught in the prompt', async () => {
        for (const cmd of VILLA_COMMANDS) {
            const { calls, handlers } = recordingHandlers();
            const ran = await dispatchVillaCommand({ cmd, arg: '' }, handlers);
            assert.notEqual(ran, null, `${cmd} fell through to unknown`);
            assert.ok(!calls[0].startsWith('unknown:'), `${cmd} fell through to unknown`);
            assert.ok(CHAT_MASTER_PROMPT.includes(`@@VILLA:${cmd}`), `prompt never teaches @@VILLA:${cmd}`);
        }
    });
});

describe('engine command lines', () => {
    test('v3 chat: explicit act + auto-approve, never --yolo or --json, prompt last', () => {
        const args = buildChatEngineArgs({ engine: 'v3', model: 'm/x', cwd: 'C:/ws', prompt: 'User: hi' });
        assert.deepEqual(args, ['--act', '--auto-approve', 'true', '--model', 'm/x', '--cwd', 'C:/ws', 'User: hi']);
        for (const bad of ['--yolo', '-y', '--json', '--plan']) assert.ok(!args.includes(bad), `v3 chat must not pass ${bad}`);
    });

    test('legacy chat keeps --act --yolo (plain output under piped stdio)', () => {
        const args = buildChatEngineArgs({ engine: 'legacy', cwd: 'C:/ws', prompt: 'p' });
        assert.deepEqual(args, ['--act', '--yolo', '--cwd', 'C:/ws', 'p']);
    });

    test('v3 scan: --retries, the guard via --config, and a positional prompt last', () => {
        const args = buildScanEngineArgs({ engine: 'v3', model: '', maxMistakes: 12, guardDir: 'C:/g', cwd: 'C:/ws' });
        assert.deepEqual(args, ['--yolo', '--json', '--retries', '12', '--config', 'C:/g', '--cwd', 'C:/ws', SCAN_POSITIONAL_PROMPT]);
        assert.ok(!args.includes('--max-consecutive-mistakes'), 'v3 rejects the old flag name');
        assert.ok(!args.includes('--hooks-dir'), 'v3 ignores --hooks-dir');
        // v3 rejects a positional prompt with no whitespace as an unknown command.
        assert.match(SCAN_POSITIONAL_PROMPT, /\s/);
    });

    test('legacy scan keeps --max-consecutive-mistakes, --hooks-dir and no positional prompt', () => {
        const args = buildScanEngineArgs({ engine: 'legacy', model: 'm', maxMistakes: 5, guardDir: 'C:/g', cwd: 'C:/ws' });
        assert.deepEqual(args, ['--act', '--yolo', '--json', '--model', 'm', '--max-consecutive-mistakes', '5', '--hooks-dir', 'C:/g', '--cwd', 'C:/ws']);
    });

    test('v3 scan env pins the real data dir so --config does not lose the API key', () => {
        const home = path.join('C:', 'Users', 'me');
        assert.equal(buildScanEngineEnv('v3', { PATH: 'x' }, home, 'C:/g').CLINE_DATA_DIR, path.join(home, '.cline', 'data'));
        assert.equal(buildScanEngineEnv('v3', { CLINE_DIR: 'D:/cl' }, home, 'C:/g').CLINE_DATA_DIR, path.join('D:/cl', 'data'));
        assert.equal(buildScanEngineEnv('v3', { CLINE_DATA_DIR: 'E:/d' }, home, 'C:/g').CLINE_DATA_DIR, 'E:/d');
        const legacyEnv = { PATH: 'x' };
        assert.equal(buildScanEngineEnv('legacy', legacyEnv, home, 'C:/g'), legacyEnv, 'legacy env is untouched');
        assert.equal(buildScanEngineEnv('v3', legacyEnv, home, null), legacyEnv, 'no guard, no --config, nothing to pin');
    });
});

describe('prompts', () => {
    test('tells the engine which file is open and that no review exists yet', () => {
        const p = buildChatPrompt('review this file', [], { activeFile: 'src/math.js', lastReview: null });
        assert.ok(p.startsWith(CHAT_MASTER_PROMPT));
        assert.ok(p.includes('- File open in the editor: src/math.js'));
        assert.ok(p.includes('- No review has been run in this session yet.'));
        assert.ok(p.endsWith('User: review this file'));
    });

    test('says so when no file is open, and summarises the last review', () => {
        const p = buildChatPrompt('fix', [], { activeFile: null, lastReview: { files: ['src/a.ts', 'src/b.ts'], issues: 4 } });
        assert.ok(p.includes('- No file is open in the editor.'));
        assert.ok(p.includes('- Last review: 4 issue(s) in src/a.ts, src/b.ts.'));
    });

    test('replays the session memory before the latest message', () => {
        const p = buildChatPrompt('why?', [{ role: 'User', text: 'edit a.ts' }, { role: 'Assistant', text: 'I changed a.ts' }], {});
        const mem = p.indexOf('Assistant: I changed a.ts');
        assert.ok(mem > 0 && mem < p.indexOf('User: why?'));
    });

    test('fix work order lists every issue and forbids handing back', () => {
        const p = buildFixPrompt([
            { fileName: 'src/math.js', issues: [{ severity: 'error', line: 8, message: 'Off-by-one in loop' }] },
            { fileName: 'src/clean.js', issues: [] },
            { fileName: 'src/user.js', issues: [{ severity: 'warning', range: { startLine: 2 }, message: 'Null deref' }] },
        ]);
        assert.ok(p.includes('File: src/math.js\n  - line 8: [error] Off-by-one in loop'));
        assert.ok(p.includes('File: src/user.js\n  - line 2: [warning] Null deref'));
        assert.ok(!p.includes('src/clean.js'), 'files with no issues are left out');
        assert.ok(p.includes('do not reply with a @@VILLA line'));
        assert.ok(!/attempt_completion/.test(p), 'v3 has no attempt_completion tool');
    });
});

describe('hand-off paths (what @@VILLA:review <paths> reviews)', () => {
    const git = (cwd: string, ...a: string[]) =>
        spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf-8' });
    const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'villa-paths-'));
    const touch = (root: string, rel: string, body = 'x\n') => {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), body);
    };

    test('splits paths in every quoting / separator style a model uses', () => {
        assert.deepEqual(
            splitHandOffPaths('backend/a.php, "b c.ts" `src/d.ts` \'e.js\' win\\f.py.'),
            ['backend/a.php', 'b c.ts', 'src/d.ts', 'e.js', 'win/f.py'],
        );
        assert.deepEqual(splitHandOffPaths(''), []);
    });

    test('finds folders that are git repositories of their own', () => {
        const root = tmp();
        fs.mkdirSync(path.join(root, 'backend', '.git'), { recursive: true });        // nested clone
        touch(root, 'frontend/.git', 'gitdir: ../.git/modules/frontend\n');           // submodule
        fs.mkdirSync(path.join(root, 'node_modules', 'x', '.git'), { recursive: true });
        fs.mkdirSync(path.join(root, 'vendor', '.git'), { recursive: true });
        fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
        assert.deepEqual(findNestedRepos(root), ['backend', 'frontend']);
    });

    test('re-anchors a path git printed from inside a nested repository', () => {
        const root = tmp();
        fs.mkdirSync(path.join(root, 'backend', '.git'), { recursive: true });
        fs.mkdirSync(path.join(root, 'frontend', '.git'), { recursive: true });
        touch(root, 'backend/services/StoreSeeder.php');
        touch(root, 'backend/shared.js');
        touch(root, 'frontend/shared.js');
        touch(root, 'top.js');
        assert.deepEqual(
            anchorInNestedRepos(root, ['services/StoreSeeder.php', 'top.js', 'shared.js', 'nope.js'], ['backend', 'frontend']),
            ['backend/services/StoreSeeder.php', 'top.js', 'shared.js', 'nope.js'],
            'ambiguous and missing paths are left alone',
        );
    });

    test('a folder name resolves to that folder\'s files — not "Tell me what to review"', () => {
        const root = tmp();
        touch(root, 'backend/app/A.php');
        touch(root, 'backend/app/B.php');
        touch(root, 'frontend/main.js');
        const { resolved, missing } = resolvePaths(root, splitHandOffPaths('backend'), scanSourceFiles(root));
        assert.deepEqual(resolved.sort(), ['backend/app/A.php', 'backend/app/B.php']);
        assert.deepEqual(missing, []);
    });

    test('the real nested-repo case: last commit inside backend, re-anchored and resolved', () => {
        const root = tmp();
        touch(root, 'backend/app/A.php');
        touch(root, 'backend/app/B.php');
        git(path.join(root, 'backend'), 'init', '-q');
        git(path.join(root, 'backend'), 'add', '-A');
        git(path.join(root, 'backend'), 'commit', '-qm', 'one');
        touch(root, 'backend/app/B.php', 'changed\n');
        git(path.join(root, 'backend'), 'commit', '-qam', 'two');
        const changed = git(path.join(root, 'backend'), 'log', '-1', '--name-only', '--format=').stdout.trim();
        assert.equal(changed, 'app/B.php');
        const tokens = anchorInNestedRepos(root, splitHandOffPaths(changed), findNestedRepos(root));
        assert.deepEqual(resolvePaths(root, tokens, scanSourceFiles(root)).resolved, ['backend/app/B.php']);
    });

    test('the prompt states nested repos and the Windows shell rules only when they apply', () => {
        const withBoth = renderChatContext({ nestedRepos: ['backend', 'frontend'], platform: 'win32' });
        assert.match(withBoth, /separate git repositories: backend, frontend/);
        assert.match(withBoth, /git -C backend log -1 --name-only/);
        assert.match(withBoth, /NEVER wrap them in powershell\.exe -Command/);
        assert.match(withBoth, /git ls-files/);
        const plain = renderChatContext({ platform: 'linux' });
        assert.ok(!/separate git repositories/.test(plain));
        assert.ok(!/PowerShell/.test(plain));
        assert.match(CHAT_MASTER_PROMPT, /NEVER WIDEN THE REQUEST/);
        assert.match(CHAT_MASTER_PROMPT, /review-full-project ONLY when the user asks for everything/);
    });

    test('"my" commits: the git user is stated, merges are skipped, merge parents are never diffed', () => {
        const root = tmp();
        git(root, 'init', '-q');
        git(root, 'config', 'user.name', 'Jo Modes');
        assert.equal(readGitUser(root), 'Jo Modes');
        assert.match(renderChatContext({ gitUser: 'Jo Modes' }), /Git user \(the author of the user's own "my" commits\): Jo Modes/);
        assert.ok(!/Git user/.test(renderChatContext({ gitUser: null })));
        assert.match(CHAT_MASTER_PROMPT, /git log --no-merges --author="<git user>"/);
        assert.match(CHAT_MASTER_PROMPT, /never diff a merge's two parents against each other/);
        assert.match(CHAT_MASTER_PROMPT, /git diff --name-only <merge>\^1 <merge>/);
    });
});

describe('project review patterns (the planner\'s globs)', () => {
    const files = ['src/App.js', 'src/pages/Scanner.js', 'src/pages/Map.jsx', 'src/styles/a.ts', 'server/index.js', 'README.js'];
    const cases: Array<[string[] | undefined, string[]]> = [
        [undefined, files],
        [['*'], files],                         // what broke "review full project": 0 files before
        [['**/*'], files],
        [['*.*'], files],
        [['**'], files],
        [['*.js'], ['src/App.js', 'src/pages/Scanner.js', 'server/index.js', 'README.js']],
        [['**/*.js'], ['src/App.js', 'src/pages/Scanner.js', 'server/index.js', 'README.js']],
        [['src/**'], ['src/App.js', 'src/pages/Scanner.js', 'src/pages/Map.jsx', 'src/styles/a.ts']],
        [['src/pages/*'], ['src/pages/Scanner.js', 'src/pages/Map.jsx']],
        [['*.jsx', '*.ts'], ['src/pages/Map.jsx', 'src/styles/a.ts']],
        [['*.py'], []],
    ];
    for (const [patterns, want] of cases) {
        test(`${JSON.stringify(patterns ?? '(none)')} → ${want.length} file(s)`, () => {
            assert.deepEqual(filterByPatterns(files, patterns), want);
        });
    }
    test('a project plan with a wildcard pattern resolves to the project\'s files, not zero', () => {
        const { targets } = resolveTargets({ scope: 'project', patterns: ['*'], reply: 'Reviewing the entire project…' }, '.', files);
        assert.deepEqual(targets, files);
    });
});

describe('engine output (scan narration + billing)', () => {
    const v3 = (event: object) => JSON.stringify({ ts: 't', type: 'agent_event', event });

    test('v3 events render as narration and tool lines', () => {
        assert.equal(renderEngineEvent(v3({ type: 'content_end', contentType: 'text', text: '  I will read it.  ' })), 'I will read it.\n');
        assert.equal(renderEngineEvent(v3({ type: 'content_start', contentType: 'text', text: 'I', accumulated: 'I' })), '');
        assert.equal(renderEngineEvent(v3({ type: 'content_start', contentType: 'tool', toolName: 'read_files', input: { files: [{ path: 'src/a.ts' }, { path: 'src/b.ts' }] } })), '  ↳ read src/a.ts, src/b.ts\n');
        assert.equal(renderEngineEvent(v3({ type: 'content_start', contentType: 'tool', toolName: 'editor', input: { path: 'docs\\A.md' } })), '  ↳ edited docs/A.md\n');
        assert.equal(renderEngineEvent(v3({ type: 'content_start', contentType: 'tool', toolName: 'run_commands', input: { commands: ['git status', { command: 'git', args: ['log', '-1'] }] } })), '  $ git status\n  $ git log -1\n');
        assert.equal(renderEngineEvent(v3({ type: 'done', reason: 'completed', text: 'Submission recorded (verified): All done.' })), '\nAll done.\n');
        assert.equal(renderEngineEvent(v3({ type: 'usage', totalCost: 0.1 })), '');
        assert.equal(renderEngineEvent('{"type":"error","message":"JSON output mode requires a prompt"}'), '  ✖ JSON output mode requires a prompt\n');
        assert.equal(renderEngineEvent('not json'), '');
    });

    test('a real captured v3 scan run renders its work and bills its real cost', () => {
        const raw = fs.readFileSync(FIXTURE_V3_SCAN, 'utf8');
        const shown = raw.split('\n').map(renderEngineEvent).join('');
        assert.ok(shown.includes('↳ read src/add.js'), shown);
        assert.ok(shown.includes('↳ edited notes/ADD.md'), shown);
        assert.ok(!shown.includes('"type"'), 'no raw JSON may leak into the chat');
        assert.equal(extractEngineCostUsd(raw), 0.002523);
    });

    test('a v3 run killed before run_result still bills what it spent', () => {
        const raw = [v3({ type: 'usage', cost: 0.01, totalCost: 0.01 }), v3({ type: 'usage', cost: 0.02, totalCost: 0.03 })].join('\n');
        assert.equal(extractEngineCostUsd(raw), 0.03);
    });

    test('legacy api_req_started costs are summed and de-duplicated', () => {
        const ev = (ts: number, cost: number) => JSON.stringify({ ts, type: 'say', say: 'api_req_started', text: JSON.stringify({ cost }) });
        assert.equal(extractEngineCostUsd([ev(1, 0.5), ev(1, 0.5), ev(2, 0.25)].join('\n')), 0.75);
    });

    test('legacy events still render', () => {
        assert.equal(renderEngineEvent(JSON.stringify({ type: 'say', say: 'text', text: 'Hello' })), 'Hello\n');
        assert.equal(renderEngineEvent(JSON.stringify({ type: 'say', say: 'tool', text: JSON.stringify({ tool: 'readFile', path: 'a.ts' }) })), '  ↳ read a.ts\n');
    });

    test('stripAnsi removes colour codes', () => {
        assert.equal(stripAnsi('\x1b[36m[run_commands]\x1b[0m dir'), '[run_commands] dir');
    });
});

describe('scan guard hook (runs the generated script for real)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'villa-guard-test-'));
    const script = path.join(dir, 'PreToolUse');
    fs.writeFileSync(script, scanGuardHookScript(), 'utf-8');

    const run = (payload: unknown): { cancel: boolean; errorMessage?: string; context?: string; overrideInput?: any } => {
        const r = spawnSync(process.execPath, [script], {
            input: typeof payload === 'string' ? payload : JSON.stringify(payload),
            encoding: 'utf-8',
        });
        assert.equal(r.status, 0, r.stderr);
        return JSON.parse(r.stdout);
    };
    const v3cmds = (commands: unknown[]) => ({
        hookName: 'tool_call',
        tool_call: { id: '1', name: 'run_commands', input: { commands } },
        preToolUse: { toolName: 'run_commands', parameters: { commands: JSON.stringify(commands) } },
    });

    // v3 refusal: never cancel (that stops the whole run); swap the command for an echo.
    const assertV3Blocked = (r: ReturnType<typeof run>, reason: RegExp) => {
        assert.equal(r.cancel, false, 'v3 cancel:true would abort the entire scan pass');
        const cmds = r.overrideInput?.commands;
        assert.ok(Array.isArray(cmds) && cmds.length === 1, 'the forbidden command must be replaced');
        assert.match(cmds[0], /^echo 'VILLA SCAN GUARD blocked this command\. /);
        assert.ok(!cmds[0].slice(6, -1).includes("'"), 'the echoed text must not break its quoting');
        assert.match(cmds[0], /^[\x20-\x7E]+$/, 'echoed text must be plain ASCII');
        assert.match(r.context || '', reason);
    };

    test('v3: blocks a package manager without stopping the run', () => {
        assertV3Blocked(run(v3cmds(['npm install'])), /Package managers are forbidden/);
    });
    test('v3: blocks a denied command hidden behind a chain', () => {
        assertV3Blocked(run(v3cmds(['dir && npm test'])), /Package managers are forbidden/);
    });
    test('v3: blocks a structured command', () => {
        assertV3Blocked(run(v3cmds([{ command: 'rm', args: ['-rf', 'src'] }])), /Destructive file commands/);
    });
    test('v3: blocks git writes (reason has a non-ASCII dash, echo stays ASCII)', () => {
        assertV3Blocked(run(v3cmds(['git commit -am wip'])), /Git writes are forbidden/);
    });
    test('v3: keeps the other tool input fields when rewriting', () => {
        const r = run({ tool_call: { name: 'run_commands', input: { commands: ['yarn build'], timeout: 30 } } });
        assert.equal(r.overrideInput?.timeout, 30);
    });
    test('v3: allows read-only inspection untouched', () => {
        const r = run(v3cmds(['git status', 'git log --oneline -5', 'Get-ChildItem src']));
        assert.equal(r.cancel, false);
        assert.equal(r.overrideInput, undefined);
    });
    test('v3: allows non-shell tools', () => {
        assert.equal(run({ tool_call: { name: 'editor', input: { path: 'docs/A.md', new_text: 'x' } } }).cancel, false);
    });
    test('v3: parameters-only payload (commands JSON-encoded) is still checked', () => {
        assert.equal(run({ preToolUse: { toolName: 'run_commands', parameters: { commands: '["yarn build"]' } } }).cancel, true);
    });
    test('legacy: blocks preToolUse.parameters.command', () => {
        assert.equal(run({ preToolUse: { parameters: { command: 'git commit -am x' } } }).cancel, true);
    });
    test('unparsable input is allowed, never breaks a run', () => {
        assert.equal(run('not json').cancel, false);
    });
});
