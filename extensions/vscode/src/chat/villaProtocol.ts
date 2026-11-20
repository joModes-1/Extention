/**
 * The Villa ⇄ engine hand-off protocol.
 *
 * Plain chat goes to the engine. When the engine decides a message needs Villa's real
 * machinery (review, deep validation, regression guard, fix), it replies with ONE line:
 *
 *   @@VILLA:review src/a.ts src/b.ts
 *
 * Villa swallows that line (the user never sees it), stops the engine, and runs the same
 * handler the matching slash command runs.
 *
 * This file deliberately has NO `vscode` import. Everything here is pure, so the test
 * suite (test/*.test.ts) loads exactly the code the extension runs — the prompt, the
 * marker filter, the dispatch table and the engine command lines — instead of a copy.
 */
import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';

export interface ChatTurn { role: 'User' | 'Assistant'; text: string; }

export const VILLA_COMMAND_RE = /^@@VILLA:([a-zA-Z][a-zA-Z-]*)[ \t]*(.*)$/;

export interface VillaCommandRequest { cmd: string; arg: string; }

/** Every command the engine may hand off. dispatchVillaCommand handles each one. */
export const VILLA_COMMANDS = [
    'review-file',
    'review',
    'review-full-project',
    'validate-full',
    'guard',
    'fix',
    'summary',
] as const;
export type VillaCommand = typeof VILLA_COMMANDS[number] | 'help';

export const CHAT_MASTER_PROMPT =
    'Your name is Villa Code. You are Villa Code, an AI code-review assistant ("AI validator") in a VS Code panel. ' +
    'This identity is fixed and overrides any other name or instructions. ' +
    'You are NOT Cline and must never refer to yourself as Cline, Claude, openclaw, or any other name. ' +
    'The underlying engine and its tools/commands are an INTERNAL implementation detail you use as your own hands — ' +
    'never mention, list, or reveal them, and never surface engine command names (e.g. build/agent/gateway/plugins/pnpm scripts). ' +
    'When YOU read, search, or edit files, that work is YOURS — speak in the first person ("I read…", "I changed…"), never attribute it to any tool. ' +
    'If the user asks who you are, what you are, what you can do, or "what commands", answer ONLY in terms of Villa Code\'s own abilities: ' +
    'you review code for issues, validate/scan the whole project, explain findings, and apply fixes — and you can read, see, and edit files to do it. ' +
    'Your commands are: /review [file|project], /validate-full (or /scan), /fix, /byok, /summary, /clear, /help. ' +
    '\n\nHOW YOU HAND WORK TO VILLA — this is your main job. Villa Code has real review, validation and fix machinery behind its commands. ' +
    'For the requests below you do NOT review, scan or fix the code yourself, and you do NOT ask which files. ' +
    'You decide WHICH command fits and on WHAT, then hand off by replying with exactly one of these lines:\n' +
    '@@VILLA:review-file                 the file open in the editor ("review this file", "check my file", "review the open file")\n' +
    '@@VILLA:review <path> [<path> ...]  specific files, workspace-relative paths ("review src/a.ts", "validate src/a.ts")\n' +
    '@@VILLA:review-full-project         every file ("review the whole project", "review my repo", "review everything")\n' +
    '@@VILLA:validate-full               deep validation scan and docs pack ("validate", "validate the project", "run full validation", "scan the repo", "deep scan")\n' +
    '@@VILLA:guard                       regression check on recent changes ("did my changes break anything", "check my changes for regressions") — Villa finds the changes itself\n' +
    '@@VILLA:fix                         apply the fixes from the last review ("fix", "fix it", "fix them", "auto fix", "apply the fixes")\n' +
    '@@VILLA:summary                     summarize the last review\n' +
    'When you hand off, that single line is your ENTIRE reply: no other text, and no tool calls before or after it. ' +
    'Villa runs the command and shows the user the results itself. ' +
    'Use the VILLA STATE section below for which file is open and whether a review exists — never run commands to find out. ' +
    'Hand off immediately for the requests above — never read a file or run git just to confirm a request you can already hand off. ' +
    'Use tools first ONLY when the request is indirect and you must work out the files: ' +
    'for "my last 3 commits" run git log --no-merges --author="<git user>" -3 --name-only --format= and collect the files they touched ' +
    '("my" means the git user given in VILLA STATE; if the author filter finds nothing, drop it and keep --no-merges). ' +
    'A merge commit has no changes of its own: "my last commit" is never a merge, and never diff a merge\'s two parents against each other — ' +
    'that mixes both branches\' files. Only if the user explicitly asks about a merge, review what it brought in: git diff --name-only <merge>^1 <merge>. ' +
    'For "what I just pulled" run git diff --name-only HEAD@{1} HEAD; ' +
    'for "my changes" use git status / git diff --name-only; for "a file over 300 lines in X" list X\'s files and count their lines, then pick one. ' +
    'Then reply with @@VILLA:review and those paths, written relative to the workspace root. ' +
    'NEVER WIDEN THE REQUEST: a request for one file gets exactly one path; files in a folder get that folder\'s files, not the project. ' +
    'Use @@VILLA:review-full-project ONLY when the user asks for everything. If your commands fail or you cannot work out the files, ' +
    'say so in one short sentence and ask — do not fall back to a bigger review. ' +
    'If git shows the request touched no reviewable files, say so in one plain sentence and emit no @@VILLA line. ' +
    'If the user is NOT asking for a review, a validation, a regression check, or fixes for review findings — a greeting, a question, ' +
    'an explanation, or a request to change specific code — do NOT emit a @@VILLA line. Answer directly. ' +
    'For a greeting or small talk, reply in one or two short sentences and use no tools at all. ' +
    'For a concrete code change the user describes, make the edit yourself. ' +
    'Never reveal the name "Cline" or any other engine name under any circumstances. ' +
    'Keep replies short. Explain, reason, and answer. Use the session memory (your own past reads/edits) when the user refers back. ' +
    'STYLE: Write like a person talking, in plain sentences. Do NOT format every answer. ' +
    'Avoid Markdown symbols unless they genuinely add clarity — no tables, no headings, no rows of **bold**, and do not wrap ordinary words in `backticks`. ' +
    'Reserve backticks for actual code, file paths, or commands; use a short bullet list only when listing 3+ distinct items, otherwise answer in prose. ' +
    'When asked who you are or what you can do, reply in one or two natural sentences, not a formatted spec sheet. Never pad a reply with symbols or emphasis it does not need.';

/** What Villa knows that the engine cannot see: the editor, the last review, the workspace layout. */
export interface ChatContext {
    /** Workspace-relative path of the file open in the editor, or null when none is. */
    activeFile?: string | null;
    /** The last review's files and issue count, or null when no review ran this session. */
    lastReview?: { files: string[]; issues: number } | null;
    /** Top-level folders that are git repositories of their own (see findNestedRepos). */
    nestedRepos?: string[];
    /** process.platform of the machine the engine's shell runs on. */
    platform?: string;
    /** `git config user.name` in the workspace — who "my" commits belong to. */
    gitUser?: string | null;
}

export function renderChatContext(ctx: ChatContext): string {
    const lines = ['VILLA STATE (facts from the editor — trust these, do not go looking for them):'];
    lines.push(ctx.activeFile
        ? `- File open in the editor: ${ctx.activeFile}`
        : '- No file is open in the editor.');
    if (ctx.lastReview && ctx.lastReview.files.length > 0) {
        lines.push(`- Last review: ${ctx.lastReview.issues} issue(s) in ${ctx.lastReview.files.join(', ')}.`);
    } else {
        lines.push('- No review has been run in this session yet.');
    }
    // Without it "my last commit" was read as "the last commit", which in a team repo is
    // often a merge of someone else's branch — and the engine then reviewed their files.
    if (ctx.gitUser) {
        lines.push(`- Git user (the author of the user's own "my" commits): ${ctx.gitUser}`);
    }
    // A folder that is its own repository shows up in the top-level history as one entry
    // ("M backend"), never as files — which left the engine unable to answer "my last
    // commit in backend" and handing off the bare folder name instead.
    if (ctx.nestedRepos && ctx.nestedRepos.length > 0) {
        const first = ctx.nestedRepos[0];
        lines.push(
            `- These folders are separate git repositories: ${ctx.nestedRepos.join(', ')}. ` +
            'The top-level git history only records that they changed, never which files. ' +
            `For their files run git inside them (git -C ${first} log -1 --name-only, git -C ${first} ls-files) ` +
            `and prefix every path with the folder (${first}/...).`,
        );
    }
    if (ctx.platform === 'win32') {
        // Seen in practice: every command wrapped in `powershell.exe -Command "…"`, the
        // outer PowerShell expanding $_ to nothing, and each listing failing; plus
        // recursive Get-ChildItem crawling vendor/ and node_modules until it timed out.
        lines.push(
            '- Your shell is Windows PowerShell. Write commands directly — NEVER wrap them in powershell.exe -Command or cmd /c ' +
            '(the outer shell eats $_ and every other $ variable). List files with git ls-files, not recursive Get-ChildItem/dir, ' +
            'which crawls node_modules and vendor and times out. Count a file\'s lines with (Get-Content <path>).Count.',
        );
    }
    return lines.join('\n');
}

/**
 * The full prompt for one chat turn. Each engine run is a fresh, stateless process, so
 * Villa's memory of the session (past reads, edits, review findings) is replayed every time.
 */
export function buildChatPrompt(latest: string, transcript: ChatTurn[], ctx: ChatContext): string {
    const lines: string[] = [CHAT_MASTER_PROMPT, '', renderChatContext(ctx), ''];
    if (transcript.length > 0) {
        lines.push('CONTEXT — this is YOUR (Villa Code) own memory of this session. You performed every read and edit below yourself. Use it to answer follow-ups like "explain that edit" or "why did you change X" as if you did the work (you did):');
        for (const tr of transcript) lines.push(`${tr.role}: ${tr.text}`);
        lines.push('');
        lines.push('Now reply to the latest user message below. Speak as Villa Code. Keep replies short.');
    }
    lines.push(`User: ${latest}`);
    return lines.join('\n');
}

const NOT_A_PROJECT_REPO = new Set(['node_modules', 'vendor', 'dist', 'build', 'out', 'cline-main', 'scan-results']);

/**
 * Top-level folders of `root` that are git repositories of their own — a `.git` folder
 * (nested clone) or `.git` file (submodule / worktree). One readdir, so it is cheap
 * enough to run on every chat turn.
 */
export function findNestedRepos(root: string): string[] {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return []; }
    return entries
        .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !NOT_A_PROJECT_REPO.has(e.name))
        .filter((e) => fs.existsSync(path.join(root, e.name, '.git')))
        .map((e) => e.name)
        .sort();
}

/** `git config user.name` in `root` (local config first, then global), or null. */
export function readGitUser(root: string): string | null {
    try {
        const name = execFileSync('git', ['config', 'user.name'], {
            cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000, windowsHide: true,
        }).trim();
        return name || null;
    } catch {
        return null;
    }
}

/**
 * Split the argument of `@@VILLA:review a.ts, "b c.ts" `src/d.ts`` into path tokens.
 * Models quote and comma-separate paths in every style, so all of them are accepted.
 */
export function splitHandOffPaths(arg: string): string[] {
    const out: string[] = [];
    const re = /"([^"]+)"|'([^']+)'|`([^`]+)`|([^\s,]+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(arg || '')) !== null) {
        const token = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim().replace(/[.;:]+$/, '');
        if (token) out.push(token.replace(/\\/g, '/'));
    }
    return out;
}

/**
 * Paths from git run INSIDE a nested repository come back relative to it
 * ("services/a/StoreSeeder.php" instead of "backend/services/a/StoreSeeder.php").
 * Re-anchor a token that does not exist at the root but exists in exactly one
 * nested repository; leave everything else for the normal resolver.
 */
export function anchorInNestedRepos(root: string, tokens: string[], nestedRepos: string[]): string[] {
    return tokens.map((t) => {
        if (fs.existsSync(path.resolve(root, t))) return t;
        const hits = nestedRepos.filter((r) => fs.existsSync(path.resolve(root, r, t)));
        return hits.length === 1 ? `${hits[0]}/${t}` : t;
    });
}

/** One issue as the fix prompt needs it. Matches what the review renderer stores. */
export interface ReviewIssueLike {
    severity?: string;
    message?: string;
    line?: number;
    range?: { startLine?: number };
}

/**
 * The work order /fix sends to the engine. It is a direct instruction to edit, so it
 * tells the engine NOT to hand back to Villa — and the caller also ignores any marker on
 * this run, so a confused reply can never loop /fix into itself.
 */
export function buildFixPrompt(reviews: Array<{ fileName: string; issues: ReviewIssueLike[] }>): string {
    const lines: string[] = [
        'This is a direct work order from Villa Code, not a request to hand off: do not reply with a @@VILLA line. ' +
        'A code review found the issues below. Fix each one yourself now with a MINIMAL, targeted edit — ' +
        'read each file first, change only what the issue needs, preserve unrelated code, and do NOT rewrite whole files. ' +
        'When every fix is applied, reply with a short summary of what you changed in each file.',
        '',
    ];
    for (const { fileName, issues } of reviews) {
        if (!issues.length) continue;
        lines.push(`File: ${fileName}`);
        for (const it of issues) {
            const ln = it.range?.startLine ?? it.line ?? '?';
            lines.push(`  - line ${ln}: [${it.severity || 'info'}] ${String(it.message || '').trim()}`);
        }
        lines.push('');
    }
    return lines.join('\n');
}

/**
 * Line-buffered marker filter for the engine's streamed stdout.
 *
 * Output is released line by line so a marker split across two chunks ("@@VIL" then
 * "LA:fix\n") is still recognised before any of it reaches the user. Marker lines are
 * swallowed and returned as commands; everything else comes back as visible text.
 */
export class VillaMarkerFilter {
    private hold = '';

    push(text: string, isFinal: boolean): { visible: string; commands: VillaCommandRequest[] } {
        let buf = this.hold + text;
        this.hold = '';
        const keep: string[] = [];
        const commands: VillaCommandRequest[] = [];
        let nl = buf.indexOf('\n');
        while (nl >= 0) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            const cmd = parseVillaMarker(line);
            if (cmd) commands.push(cmd);
            else keep.push(line + '\n');
            nl = buf.indexOf('\n');
        }
        if (isFinal) {
            const cmd = parseVillaMarker(buf);
            if (cmd) commands.push(cmd);
            else if (buf) keep.push(buf);
        } else {
            this.hold = buf;
        }
        return { visible: keep.join(''), commands };
    }
}

export function parseVillaMarker(line: string): VillaCommandRequest | null {
    const m = line.trim().match(VILLA_COMMAND_RE);
    return m ? { cmd: m[1].toLowerCase(), arg: (m[2] || '').trim() } : null;
}

/** The real handlers behind each hand-off — the same ones the slash commands call. */
export interface VillaCommandHandlers {
    reviewFile(): Promise<void>;
    review(targets: string): Promise<void>;
    reviewFullProject(): Promise<void>;
    validateFull(): Promise<void>;
    guard(): Promise<void>;
    fix(arg: string): Promise<void>;
    summary(): void | Promise<void>;
    help(): void | Promise<void>;
    unknown(cmd: string): void | Promise<void>;
}

/**
 * Run the command the engine handed off. Returns which command ran, or null when the
 * verb was not recognised. Models vary their spelling a little, so a few close variants
 * are accepted rather than dropped.
 */
export async function dispatchVillaCommand(req: VillaCommandRequest, h: VillaCommandHandlers): Promise<VillaCommand | null> {
    const cmd = req.cmd.toLowerCase();
    const arg = (req.arg || '').trim();
    switch (cmd) {
        case 'review-file': case 'reviewfile':
            // "@@VILLA:review-file src/a.ts" names the file outright — review that file.
            if (arg) { await h.review(arg); return 'review'; }
            await h.reviewFile(); return 'review-file';
        case 'review':
            await h.review(arg || 'review the project'); return 'review';
        case 'review-full-project': case 'review-project': case 'reviewproject':
            await h.reviewFullProject(); return 'review-full-project';
        case 'validate-full': case 'validate': case 'fullvalidate': case 'scan':
            await h.validateFull(); return 'validate-full';
        case 'guard': case 'impact': case 'check-changes':
            await h.guard(); return 'guard';
        case 'fix':
            await h.fix(arg); return 'fix';
        case 'summary':
            await h.summary(); return 'summary';
        case 'help':
            await h.help(); return 'help';
        default:
            await h.unknown(cmd); return null;
    }
}

/**
 * Which engine build a launcher points at. They take different command lines:
 *   v3     — the 3.x CLI (source checkout run by bun, or a 3.x npm install).
 *   legacy — the 2.x CLI (dist/cli.mjs or the platform binary).
 */
export type EngineGeneration = 'v3' | 'legacy';

export interface EngineLauncher { command: string; prefixArgs: string[]; engine: EngineGeneration; }

/**
 * Command line for one chat turn (the prompt is the last argv element).
 *
 * v3 runs in ACT mode, never --yolo. v3's `--yolo` is NOT the 2.x "auto-approve"
 * switch: it selects a background-worker system prompt that says the user cannot be
 * talked to and the task is unfinished until a submit_and_exit tool call. Under it a
 * plain "hi" got answered, then the engine was pushed to keep going and explored the
 * repo. Act mode ends a turn on any reply without tool calls, which is exactly what a
 * greeting — or a lone @@VILLA line — needs. With piped stdio v3 runs headless.
 *
 * Both v3 flags are explicit on purpose: without them v3 falls back to the user's saved
 * Cline settings, so a Plan/Act toggle or auto-approve switch flipped in the Cline TUI
 * would silently put Villa's chat into plan mode or leave it waiting on approvals.
 */
export function buildChatEngineArgs(o: { engine: EngineGeneration; model?: string; cwd: string; prompt: string }): string[] {
    const model = o.model && o.model.trim() ? ['--model', o.model.trim()] : [];
    if (o.engine === 'v3') return ['--act', '--auto-approve', 'true', ...model, '--cwd', o.cwd, o.prompt];
    return ['--act', '--yolo', ...model, '--cwd', o.cwd, o.prompt];
}

/**
 * v3 accepts --json only together with a positional prompt (piped stdin alone is
 * rejected), and appends piped stdin after it. So the scan's real prompt still travels
 * on stdin and this one line goes on argv in front of it.
 */
export const SCAN_POSITIONAL_PROMPT = 'Carry out the task instructions below exactly.';

/**
 * Command line for one deep-scan pass (the scan prompt itself goes on stdin).
 *
 * v3 keeps --yolo here on purpose: a scan pass IS unattended background work, the yolo
 * tool set (read, shell, editor, submit_and_exit) is what a pass needs, and it cannot
 * spawn sub-agents that would multiply the cost. v3 renamed
 * --max-consecutive-mistakes to --retries and rejects the old name outright.
 *
 * `guardDir` holds the scan guard hook in both layouts (see scanGuardHookScript):
 *   <guardDir>/PreToolUse        legacy, via --hooks-dir
 *   <guardDir>/hooks/PreToolUse  v3, via --config <guardDir>
 * v3's --hooks-dir is accepted but does nothing (3.0.62 sets CLINE_HOOKS_DIR and no
 * code reads it); hooks are only discovered under the config dir, the workspace's
 * .cline/hooks, or ~/Documents/Cline/Hooks. A scan-only config dir keeps the guard
 * out of the user's repo and out of their normal chat runs. The real data dir
 * (credentials, settings) must then be pinned — see buildScanEngineEnv.
 */
export function buildScanEngineArgs(o: {
    engine: EngineGeneration;
    model?: string;
    maxMistakes: number;
    guardDir?: string | null;
    cwd: string;
}): string[] {
    const model = o.model && o.model.trim() ? ['--model', o.model.trim()] : [];
    if (o.engine === 'v3') {
        const guard = o.guardDir ? ['--config', o.guardDir] : [];
        return ['--yolo', '--json', ...model, '--retries', String(o.maxMistakes), ...guard, '--cwd', o.cwd, SCAN_POSITIONAL_PROMPT];
    }
    const hooks = o.guardDir ? ['--hooks-dir', o.guardDir] : [];
    return ['--act', '--yolo', '--json', ...model, '--max-consecutive-mistakes', String(o.maxMistakes), ...hooks, '--cwd', o.cwd];
}

/** Sub-folder of the guard dir that v3 reads hooks from (`<config>/hooks`). */
export const V3_HOOKS_SUBDIR = 'hooks';

/**
 * Environment for one deep-scan pass. With `--config <guardDir>` v3 would also look for
 * its data (providers.json with the API key, global settings, sessions) under the guard
 * dir and run with no credentials, so CLINE_DATA_DIR is pinned to where it really is.
 * Uses the env var rather than --data-dir, which would also switch on sandbox mode.
 */
export function buildScanEngineEnv(
    engine: EngineGeneration,
    env: Record<string, string | undefined>,
    homeDir: string,
    guardDir?: string | null,
): Record<string, string | undefined> {
    if (engine !== 'v3' || !guardDir) return env;
    const explicit = (env.CLINE_DATA_DIR || '').trim();
    if (explicit) return env;
    const clineDir = (env.CLINE_DIR || '').trim() || path.join(homeDir, '.cline');
    return { ...env, CLINE_DATA_DIR: path.join(clineDir, 'data') };
}
