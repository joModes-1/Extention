/******/ (() => { // webpackBootstrap
/******/ 	"use strict";

;// external "path"
const external_path_namespaceObject = require("path");
;// external "fs"
const external_fs_namespaceObject = require("fs");
;// external "child_process"
const external_child_process_namespaceObject = require("child_process");
;// ./src/agent/ChatPlanner.ts
/* unused harmony import specifier */ var fs;
/* unused harmony import specifier */ var path;
/* unused harmony import specifier */ var execSync;



// ── fileScan port ───────────────────────────────────────────────────────────
const SOURCE_EXTS = new Set([
    '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
    '.py', '.java', '.go', '.rs', '.rb', '.php', '.cs', '.cpp', '.c', '.h',
    // Single-file-component and mobile sources. Without these, a Vue/Nuxt or
    // Svelte frontend is invisible BOTH to the candidate list handed to the
    // planner and to git-changed results — so on a .vue-heavy repo "review my
    // changes" resolved zero files and the review stopped without saying why.
    '.vue', '.svelte', '.kt', '.swift', '.scala',
]);
const SKIP_DIRS = new Set([
    'node_modules', 'dist', 'build', '.git', 'coverage', '.next', 'out', '.turbo', 'vendor',
    'cline-main', 'scan-results', 'dist-autofix', 'logs',
    // Framework-generated output, not source. Laravel's storage/ holds compiled Blade views
    // and framework cache (59 .php files in a typical app) — documenting them produces
    // findings about generated code that no one can act on. .nuxt is the Nuxt build.
    'storage', '.nuxt', '.idea', '.vscode', '_ipynb_checkpoints',
]);
/** Recursively list source files under `root` (relative POSIX-style paths). */
function scanSourceFiles(root, limit = 400) {
    const out = [];
    const walk = (dir) => {
        if (out.length >= limit)
            return;
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const entry of entries) {
            if (out.length >= limit)
                return;
            if (entry.name.startsWith('.') && entry.name !== '.') {
                if (entry.isDirectory())
                    continue;
            }
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                if (SKIP_DIRS.has(entry.name))
                    continue;
                walk(full);
            }
            else if (entry.isFile() && SOURCE_EXTS.has(path.extname(entry.name).toLowerCase())) {
                out.push(path.relative(root, full).split(path.sep).join('/'));
            }
        }
    };
    walk(root);
    return out;
}
/** A glob ("*.ts", "**\/*.js", "src/**", "src/*.vue") as a case-insensitive regex. */
function globToRegExp(glob) {
    let re = '';
    for (let i = 0; i < glob.length; i++) {
        const c = glob[i];
        if (c === '*') {
            if (glob[i + 1] === '*') {
                // "**/" matches zero or more directories; a bare "**" matches anything.
                if (glob[i + 2] === '/') {
                    re += '(?:.*/)?';
                    i += 2;
                }
                else {
                    re += '.*';
                    i += 1;
                }
            }
            else {
                re += '[^/]*';
            }
        }
        else if (c === '?') {
            re += '[^/]';
        }
        else {
            re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
        }
    }
    return new RegExp(`^${re}$`, 'i');
}
/**
 * Files matching the planner's include patterns.
 *
 * Patterns are real globs. This used to strip one leading "*" and suffix-match, which
 * handled only "*.ts": "*" and "**\/*" became "" and were dropped, "**\/*.js" became
 * "*\/*.js" and matched nothing — so "review the whole project" with patterns ["*"]
 * resolved to ZERO files, and the turn ended on the planner's "Reviewing the entire
 * project…" with nothing reviewed. A pattern without "/" matches the file name in any
 * folder (as "*.ts" always did); a match-everything pattern means no filter at all.
 */
function filterByPatterns(files, patterns) {
    const globs = (patterns || []).map((p) => p.trim().replace(/\\/g, '/').replace(/^\.\//, '')).filter(Boolean);
    if (globs.length === 0)
        return files;
    if (globs.some((g) => /^(\*\*\/)*\*{1,2}(\.\*)?$/.test(g)))
        return files; // "*", "**", "**/*", "*.*"
    const matchers = globs.map((g) => ({ re: globToRegExp(g), byName: !g.includes('/') }));
    return files.filter((f) => matchers.some(({ re, byName }) => re.test(byName ? f.split('/').pop() || f : f)));
}
const MAX_COMMIT_LOOKBACK = 20;
const DEFAULT_RECENT_COMMITS = 3;
const WORD_NUMBERS = {
    one: 1, two: 2, three: 3, four: 4, five: 5,
    six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};
/**
 * How many commits back the user is asking about, or 0 for "my current
 * uncommitted work".
 *
 * This replaces a boolean regex that only matched the exact singular phrase
 * ("last commit"). Every plural or counted phrasing — "last 3 commits", "my
 * recent commits", "the last two commits" — fell through to the working-tree
 * diff, which for already-committed work is empty BY DEFINITION. The review
 * then resolved zero files and stopped silently, which is exactly what "it
 * says it will review and then does nothing" looked like from the chat.
 *
 * "uncommitted" deliberately does NOT match (no word boundary after "commit"),
 * so "review my uncommitted changes" still means the working tree.
 */
function parseCommitScope(message) {
    const lower = message.toLowerCase();
    if (!/\bcommits?\b/.test(lower))
        return 0;
    // "last 3 commits" / "previous two commits" / "past 5 commits"
    const counted = lower.match(/\b(?:last|latest|previous|prior|past|recent|final)\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+commits?\b/);
    if (counted) {
        const n = WORD_NUMBERS[counted[1]] ?? parseInt(counted[1], 10);
        if (Number.isFinite(n) && n > 0)
            return Math.min(n, MAX_COMMIT_LOOKBACK);
    }
    // A bare count: "3 commits", "my 2 commits"
    const bare = lower.match(/\b(\d{1,2})\s+commits?\b/);
    if (bare) {
        const n = parseInt(bare[1], 10);
        if (n > 0)
            return Math.min(n, MAX_COMMIT_LOOKBACK);
    }
    // "the commit before/prior" — include HEAD and its parent so the one they
    // mean is definitely in range. Checked BEFORE the singular case below, which
    // would otherwise swallow it on the leading "the commit".
    if (/\bcommit\s+(before|prior)\b/.test(lower))
        return 2;
    // Singular with no count: "my last commit", "the previous commit"
    if (/\b(last|latest|previous|prior|recent|this|my|the)\s+commit\b/.test(lower))
        return 1;
    // Plural with no number at all: "review my commits", "recent commits".
    if (/\bcommits\b/.test(lower))
        return DEFAULT_RECENT_COMMITS;
    return 1;
}
/** Human label for a commit scope, for chat messages. */
function commitScopeLabel(commits) {
    if (commits <= 0)
        return 'your uncommitted changes';
    return commits === 1 ? 'your last commit' : `your last ${commits} commits`;
}
/** Raw (unfiltered) file names for a commit scope. Empty array on git failure. */
function rawGitFiles(root, commits) {
    try {
        let combined;
        if (commits > 0) {
            // `git log --name-only -n N` rather than `HEAD~N..HEAD`: a repo with
            // fewer than N commits still works instead of failing with
            // "unknown revision".
            combined = execSync(`git log --name-only --pretty=format: -n ${Math.max(1, Math.floor(commits))} HEAD`, 
            // stdio: git's own "fatal: not a git repository" would otherwise leak
            // to the extension host's stderr on every non-repo folder.
            { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
        }
        else {
            const out = execSync('git diff --name-only HEAD', { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
            const staged = execSync('git diff --name-only --cached', { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
            combined = `${out}\n${staged}`;
        }
        return [...new Set(combined.split('\n').map((s) => s.trim()).filter(Boolean))];
    }
    catch {
        return null;
    }
}
/**
 * Explain, in one sentence the user can act on, why a git-scoped review found
 * nothing to review. Replaces the old behaviour of echoing the planner's
 * "Reviewing your last 3 commits…" acknowledgement and then silently stopping.
 */
function describeEmptyGitScope(root, message) {
    const commits = parseCommitScope(message);
    const label = commitScopeLabel(commits);
    const files = rawGitFiles(root, commits);
    if (files === null) {
        return `I couldn't read git history in this folder, so I can't resolve ${label}. Is this folder a git repository?`;
    }
    if (files.length === 0) {
        return commits > 0
            ? `${label[0].toUpperCase()}${label.slice(1)} didn't touch any files, so there's nothing for me to review.`
            : 'You have no uncommitted changes right now — nothing to review. Ask for "my last 3 commits" if you meant committed work.';
    }
    const present = files.filter((f) => fs.existsSync(path.resolve(root, f)));
    const deleted = files.length - present.length;
    const counts = new Map();
    for (const f of present) {
        const ext = path.extname(f).toLowerCase() || '(no extension)';
        if (!SOURCE_EXTS.has(ext))
            counts.set(ext, (counts.get(ext) ?? 0) + 1);
    }
    const breakdown = [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([ext, n]) => `${n} ${ext}`)
        .join(', ');
    const parts = [
        `${label[0].toUpperCase()}${label.slice(1)} touched ${files.length} file(s), but none of them are source files I can review`,
    ];
    if (breakdown)
        parts.push(` (${breakdown})`);
    if (deleted > 0)
        parts.push(`${breakdown ? ',' : ''} and ${deleted} were deleted`);
    parts.push('. Name a file directly, or say "review the whole project".');
    return parts.join('');
}
/**
 * Files for a git scope, filtered to reviewable source files that still exist.
 * `commits` is 0 for uncommitted work, or N for the last N commits.
 */
function gitChangedFiles(root, commits = 0) {
    try {
        const all = rawGitFiles(root, commits);
        if (all === null)
            return [];
        return all.filter((f) => {
            const ext = path.extname(f).toLowerCase();
            return SOURCE_EXTS.has(ext) && fs.existsSync(path.resolve(root, f));
        });
    }
    catch {
        return [];
    }
}
/** Resolve user-supplied path tokens to existing files (exact / dir / suffix match). */
function resolvePaths(root, tokens, known) {
    const resolved = [];
    const missing = [];
    for (const raw of tokens) {
        const token = raw.trim().replace(/^["'`]|["'`]$/g, '');
        if (!token)
            continue;
        const abs = path.resolve(root, token);
        if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
            resolved.push(path.relative(root, abs).split(path.sep).join('/'));
            continue;
        }
        if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
            for (const f of scanSourceFiles(abs, 50)) {
                resolved.push(path.relative(root, path.resolve(abs, f)).split(path.sep).join('/'));
            }
            continue;
        }
        const asDir = known.filter((k) => k.split('/').includes(token));
        if (asDir.length > 0) {
            resolved.push(...asDir);
            continue;
        }
        const norm = token.split(path.sep).join('/').toLowerCase();
        const match = known.find((k) => k.toLowerCase() === norm ||
            k.toLowerCase().endsWith('/' + norm) ||
            path.basename(k).toLowerCase() === path.basename(norm));
        if (match)
            resolved.push(match);
        else
            missing.push(token);
    }
    return { resolved: [...new Set(resolved)], missing };
}
// ── ChatAgent.planHeuristic port ─────────────────────────────────────────────
const PROJECT_WORDS = (/* unused pure expression or super */ null && (['project', 'whole', 'entire', 'everything', 'all files', 'codebase', 'repo', 'repository']));
// 'commit' matters: without it the heuristic fallback (used whenever the
// backend planner is unreachable or returns fallback:true) classified
// "review my last 3 commits" as scope 'none' and never reviewed anything.
const GIT_WORDS = (/* unused pure expression or super */ null && (['git', 'changed', 'staged', 'diff', 'uncommitted', 'modified files', 'commit']));
/** Deterministic intent parsing — no AI required (CLI ChatAgent.planHeuristic). */
function planHeuristic(message, candidateFiles = []) {
    const lower = message.toLowerCase();
    if (GIT_WORDS.some((w) => lower.includes(w))) {
        const commits = parseCommitScope(message);
        const reply = commits > 0
            ? `Reviewing the files from ${commitScopeLabel(commits)}…`
            : 'Reviewing your changed files…';
        return { scope: 'git-changed', reply };
    }
    // Explicit paths win over everything else.
    const paths = extractPaths(message);
    if (paths.length === 1) {
        return { scope: 'file', paths, reply: `Reviewing ${paths[0]}…` };
    }
    if (paths.length > 1) {
        return { scope: 'files', paths, reply: `Reviewing ${paths.length} files…` };
    }
    if (PROJECT_WORDS.some((w) => lower.includes(w))) {
        const patterns = extractPatterns(message);
        return { scope: 'project', patterns, reply: 'Reviewing the project…' };
    }
    // "choose / pick a (new) file for me" — let the assistant select one.
    if (isChooseIntent(lower) && candidateFiles.length > 0) {
        const chosen = pickFile(message, candidateFiles);
        return { scope: 'file', paths: [chosen], reply: `Picking ${chosen} to review…` };
    }
    return {
        scope: 'none',
        reply: 'Tell me what to review — a file (e.g. `src/auth.ts`), a few comma-separated files, `the whole project`, `changed files`, or just say `pick a file`.',
    };
}
function isChooseIntent(lower) {
    return /\b(choose|pick|select|surprise me|any file|some file|a file|new file|you (choose|pick|decide|select))\b/.test(lower);
}
/** Pick a source file from candidates. Prefers app/src code; varies per phrasing. */
function pickFile(message, candidates) {
    const preferred = candidates.filter((f) => !/(^|\/)(index|main|config|types?)\.[a-z]+$/i.test(f));
    const pool = preferred.length ? preferred : candidates;
    const idx = (message.length * 7 + pool.length) % pool.length;
    return pool[idx];
}
function extractPaths(message) {
    const tokens = message
        .split(/[\s,]+/)
        .map((t) => t.replace(/^["'`]|["'`:]$/g, '').trim())
        .filter(Boolean);
    return tokens.filter((t) => /\.[a-z]{1,5}$/i.test(t) || t.includes('/') || t.includes('\\'));
}
function extractPatterns(message) {
    const m = message.match(/\*\.[a-z]{1,5}/gi);
    return m && m.length ? [...new Set(m)] : undefined;
}
// ── resolveTargets port (from chat.ts) ───────────────────────────────────────
const PROJECT_FILE_CAP = 30;
// How many commits the user means is read from the ORIGINAL message (not just
// the planner's scope), because both the AI planner and the heuristic fallback
// return the same flat 'git-changed' scope whether the user meant uncommitted
// work or already-recorded commits — only the wording tells them apart.
// See parseCommitScope() above.
/** Expand a plan into concrete relative file paths (CLI resolveTargets). */
function resolveTargets(plan, root, known, message = '') {
    switch (plan.scope) {
        case 'none':
            return { targets: [], missing: [] };
        case 'git-changed':
            return { targets: gitChangedFiles(root, parseCommitScope(message)), missing: [] };
        case 'project': {
            let targets = filterByPatterns(known, plan.patterns);
            if (targets.length > PROJECT_FILE_CAP)
                targets = targets.slice(0, PROJECT_FILE_CAP);
            return { targets, missing: [] };
        }
        case 'file':
        case 'files': {
            const { resolved, missing } = resolvePaths(root, plan.paths ?? [], known);
            return { targets: resolved, missing };
        }
        default:
            return { targets: [], missing: [] };
    }
}
/**
 * Safety net for the backend planner misclassifying an explicit commit-review
 * request as small talk. The planner's own scope list has no notion of
 * "commits" (only 'git-changed'), so "review my last 3 commits" can come back
 * as scope 'none' with a chatty reply — after which nothing is ever reviewed.
 * When the message plainly asks to review commits, upgrade it.
 */
function applyCommitOverride(plan, message) {
    if (plan.scope !== 'none')
        return plan;
    const commits = parseCommitScope(message);
    if (commits <= 0)
        return plan;
    if (!/\b(review|check|audit|analy[sz]e|inspect|go through|look at|explain)\b/i.test(message))
        return plan;
    return {
        scope: 'git-changed',
        reply: `Reviewing the files from ${commitScopeLabel(commits)}…`,
    };
}


;// ./src/chat/serviceDiscovery.ts
/* unused harmony import specifier */ var serviceDiscovery_fs;
/* unused harmony import specifier */ var serviceDiscovery_path;
/**
 * Service discovery for /validate-full — vscode-free so it can be unit-tested.
 *
 * A SERVICE is a directory that declares its own dependencies: the place you would run
 * `npm install`, `composer install`, `go mod download`, `pip install`, `cargo build`…
 * That is the boundary a team actually ships, versions and owns. Folders are NOT services:
 * the old enumerator took every top-level folder of a Laravel app (app, config, routes,
 * tests…) as its own "service", gave each its own scan-results/ inside the source tree,
 * and left the real service home empty.
 *
 * Rules:
 *  - Every directory holding a project manifest is a candidate service ("manifest root").
 *    Several manifests in one directory (composer.json + package.json in Laravel) are ONE
 *    service.
 *  - A service owns its subtree MINUS any nested manifest root — those are services of
 *    their own (apps/api, apps/worker…), so no file is ever owned twice.
 *  - A manifest root with no source of its own (a workspace root whose code all lives in
 *    nested packages) is an AGGREGATOR, not a service.
 *  - No manifest anywhere: the workspace root is one service (plain-scripts repo).
 *  - Source outside every service is reported back as `unowned` — never silently dropped,
 *    never silently scanned.
 *
 * A service is then split into LAYERS (one agent each) by directory, exactly like before,
 * except that a layer never crosses into a nested service.
 */



// ── What counts as a project manifest ──────────────────────────────────────────────────
const MANIFEST_FILES = new Set([
    'package.json', 'deno.json', 'deno.jsonc', // JS / TS
    'composer.json', // PHP
    'go.mod', // Go
    'Cargo.toml', // Rust
    'pyproject.toml', 'setup.py', 'requirements.txt', 'Pipfile', // Python
    'pom.xml', 'build.gradle', 'build.gradle.kts', // JVM
    'Gemfile', // Ruby
    'mix.exs', // Elixir
    'pubspec.yaml', // Dart / Flutter
    'Package.swift', // Swift
]);
const DOTNET_PROJECT = /\.(csproj|fsproj|vbproj)$/i;
/**
 * A package.json is only a project if it declares something. Build tools drop marker files
 * like `{"type":"module"}` into subfolders to switch module format; treating those as
 * services would split one app into fragments.
 */
function isNodeProject(file) {
    try {
        const j = JSON.parse(external_fs_namespaceObject.readFileSync(file, 'utf-8'));
        if (!j || typeof j !== 'object')
            return false;
        return ['name', 'dependencies', 'devDependencies', 'peerDependencies', 'scripts', 'workspaces', 'main', 'exports', 'bin']
            .some((k) => k in j);
    }
    catch {
        return false; // unreadable / invalid JSON — not something anyone installs from
    }
}
function manifestsIn(dir, fileNames) {
    const out = [];
    for (const n of fileNames) {
        if (n === 'package.json') {
            if (isNodeProject(external_path_namespaceObject.join(dir, n)))
                out.push(n);
        }
        else if (MANIFEST_FILES.has(n) || DOTNET_PROJECT.test(n))
            out.push(n);
    }
    return out.sort();
}
// ── What is never source ───────────────────────────────────────────────────────────────
/** Generated, vendored or tool-owned directories, on top of the shared SKIP_DIRS. */
const EXTRA_SKIP = [
    'system-validation', 'outputs', 'bower_components', 'jspm_packages', '__pycache__',
    'site-packages', 'Pods', '.dart_tool',
];
/**
 * Manifests under these are test data, not services. Their files still belong to the
 * enclosing service — only the boundary is ignored.
 */
const FIXTURE_DIRS = new Set(['fixtures', '__fixtures__', '__mocks__', '__snapshots__', 'testdata', 'test-fixtures']);
/** Build-output folder names that are only output when a matching manifest sits beside them. */
function buildOutputsFor(fileNames) {
    const out = new Set();
    for (const n of fileNames) {
        if (n === 'Cargo.toml' || n === 'pom.xml' || n === 'build.gradle' || n === 'build.gradle.kts')
            out.add('target');
        if (DOTNET_PROJECT.test(n)) {
            out.add('bin');
            out.add('obj');
        }
    }
    return out;
}
function makeSkip(extra) {
    const s = new Set([...SKIP_DIRS, ...EXTRA_SKIP]);
    if (extra)
        for (const e of extra)
            if (e)
                s.add(e);
    return s;
}
function ignoredDir(name, skip) {
    return name.startsWith('.') || skip.has(name) || /scan-result|reverse-scan/i.test(name);
}
function isSourceFile(name) {
    return SOURCE_EXTS.has(external_path_namespaceObject.extname(name).toLowerCase());
}
function readDir(dir) {
    try {
        return external_fs_namespaceObject.readdirSync(dir, { withFileTypes: true });
    }
    catch {
        return null;
    }
}
const fileNamesOf = (entries) => entries.filter((e) => e.isFile()).map((e) => e.name);
/**
 * Walk source files under `dir`, never entering a boundary (other than `dir` itself), a
 * skipped/generated folder, or a Python virtualenv. Symlinks are not followed.
 */
function walkSource(dir, opts, onFile) {
    const cap = opts.cap ?? Infinity;
    let n = 0;
    const visit = (d, depth) => {
        if (n >= cap || depth > 25)
            return;
        const entries = readDir(d);
        if (!entries)
            return;
        const files = fileNamesOf(entries);
        if (depth > 0 && files.includes('pyvenv.cfg'))
            return; // a virtualenv, not code
        for (const f of files) {
            if (n >= cap)
                return;
            if (isSourceFile(f)) {
                n++;
                onFile(external_path_namespaceObject.join(d, f));
            }
        }
        if (opts.recursive === false)
            return;
        const outputs = buildOutputsFor(files);
        for (const e of entries) {
            if (!e.isDirectory() || ignoredDir(e.name, opts.skip) || outputs.has(e.name))
                continue;
            const p = external_path_namespaceObject.join(d, e.name);
            if (opts.boundaries.has(p))
                continue;
            visit(p, depth + 1);
        }
    };
    visit(external_path_namespaceObject.resolve(dir), 0);
    return n;
}
function countSource(dir, skip, boundaries) {
    return walkSource(dir, { skip, boundaries }, () => { });
}
/**
 * Source files a unit owns, as absolute paths. A `(root)` layer passes recursive:false —
 * it owns only the files sitting directly in its directory.
 */
function listSourceFiles(dir, opts = {}) {
    const out = [];
    const self = external_path_namespaceObject.resolve(dir);
    const boundaries = new Set([...(opts.boundaries || [])].map((b) => external_path_namespaceObject.resolve(b)).filter((b) => b !== self));
    walkSource(dir, { skip: makeSkip(opts.skip), boundaries, recursive: opts.recursive, cap: opts.cap }, (f) => out.push(f));
    return out;
}
// ── Discovery ──────────────────────────────────────────────────────────────────────────
/** Directories that only GROUP services. Dropped from a service name when in the middle,
 *  so `backend/services/billing` stays `backend-billing` — the name earlier runs used,
 *  which keeps those runs' docs and baselines matched. */
const CONTAINERS = new Set(['services', 'apps', 'packages']);
const sanitize = (s) => s.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');
function serviceName(rootAbs, rel) {
    if (!rel)
        return sanitize(external_path_namespaceObject.basename(rootAbs)) || 'root';
    const segs = rel.split('/');
    const kept = segs.filter((s, i) => !(i > 0 && i < segs.length - 1 && CONTAINERS.has(s)));
    return kept.map(sanitize).filter(Boolean).join('-') || 'root';
}
function discoverServices(root, opts = {}) {
    const rootAbs = external_path_namespaceObject.resolve(root);
    const skip = makeSkip(opts.skip);
    const maxDepth = opts.maxDepth ?? 6;
    // 1. Every manifest root, bounded in depth and in directories visited.
    const manifestRoots = new Map();
    let budget = 50000;
    const visit = (dir, depth, inFixture) => {
        if (--budget < 0)
            return;
        const entries = readDir(dir);
        if (!entries)
            return;
        const files = fileNamesOf(entries);
        if (depth > 0 && files.includes('pyvenv.cfg'))
            return;
        const found = inFixture ? [] : manifestsIn(dir, files);
        if (found.length)
            manifestRoots.set(dir, found);
        if (depth >= maxDepth)
            return;
        const outputs = buildOutputsFor(files);
        for (const e of entries) {
            if (!e.isDirectory() || ignoredDir(e.name, skip) || outputs.has(e.name))
                continue;
            visit(external_path_namespaceObject.join(dir, e.name), depth + 1, inFixture || FIXTURE_DIRS.has(e.name.toLowerCase()));
        }
    };
    visit(rootAbs, 0, false);
    // 2. A manifest root is a service if it owns source once nested services are carved out.
    const boundarySet = new Set(manifestRoots.keys());
    const services = [];
    const aggregators = [];
    const sorted = [...manifestRoots.keys()].sort((a, b) => a.localeCompare(b));
    for (const dir of sorted) {
        const n = countSource(dir, skip, new Set([...boundarySet].filter((b) => b !== dir)));
        const rel = external_path_namespaceObject.relative(rootAbs, dir).split(external_path_namespaceObject.sep).join('/');
        if (n === 0) {
            aggregators.push(dir);
            continue;
        }
        services.push({ name: '', path: dir, rel, manifests: manifestRoots.get(dir) || [], sourceFiles: n });
    }
    // 3. No service anywhere: the workspace itself is the unit (plain-scripts repo).
    let fallback = false;
    let boundaries = sorted;
    if (services.length === 0) {
        const n = countSource(rootAbs, skip, new Set());
        if (n > 0) {
            services.push({ name: '', path: rootAbs, rel: '', manifests: [], sourceFiles: n });
            fallback = true;
            boundaries = [];
        }
    }
    // 4. Names: unique, stable, slash-free.
    const used = new Map();
    for (const s of services) {
        const base = serviceName(rootAbs, s.rel);
        const k = (used.get(base) || 0) + 1;
        used.set(base, k);
        s.name = k === 1 ? base : `${base}-${k}`;
    }
    // 5. Source no service owns — reported, not scanned. Only meaningful when the root
    //    itself is not a service (a root service owns everything outside nested ones).
    const unowned = { files: 0, where: [] };
    if (services.length && !services.some((s) => s.path === rootAbs)) {
        const owned = new Set(sorted);
        const entries = readDir(rootAbs) || [];
        const loose = fileNamesOf(entries).filter(isSourceFile).length;
        if (loose) {
            unowned.files += loose;
            unowned.where.push(`(root files) ×${loose}`);
        }
        for (const e of entries) {
            if (!e.isDirectory() || ignoredDir(e.name, skip))
                continue;
            const p = external_path_namespaceObject.join(rootAbs, e.name);
            if (owned.has(p))
                continue;
            const n = countSource(p, skip, owned);
            if (n) {
                unowned.files += n;
                unowned.where.push(`${e.name}/ ×${n}`);
            }
        }
    }
    return { services, boundaries, aggregators, unowned, fallback };
}
// ── Layers ─────────────────────────────────────────────────────────────────────────────
/**
 * Split a service into layers by directory so several agents work inside it at once.
 * A layer bigger than maxFiles is split again (bounded by maxDepth). A directory that
 * CONTAINS a nested service is always split, whatever its size, so the nested service is
 * carved out instead of being documented twice. Files directly in a split directory form
 * a `<dir>/(root)` layer so nothing is dropped.
 */
function splitServiceIntoLayers(service, opts) {
    const skip = makeSkip(opts.skip);
    const self = external_path_namespaceObject.resolve(service.path);
    const boundaries = new Set([...(opts.boundaries || [])].map((b) => external_path_namespaceObject.resolve(b)).filter((b) => b !== self));
    const containsBoundary = (dir) => {
        const prefix = dir.endsWith(external_path_namespaceObject.sep) ? dir : dir + external_path_namespaceObject.sep;
        for (const b of boundaries)
            if (b.startsWith(prefix))
                return true;
        return false;
    };
    const split = (unit, depth) => {
        const entries = readDir(unit.path);
        if (!entries)
            return [unit];
        const files = fileNamesOf(entries);
        const outputs = buildOutputsFor(files);
        const layers = [];
        let loose = 0;
        for (const e of entries) {
            if (e.isDirectory()) {
                if (ignoredDir(e.name, skip) || outputs.has(e.name))
                    continue;
                const p = external_path_namespaceObject.join(unit.path, e.name);
                if (boundaries.has(p))
                    continue; // its own service
                const child = { name: `${unit.name}/${e.name}`, path: p };
                if (containsBoundary(p)) { // must carve the nested service out
                    layers.push(...split(child, depth + 1));
                    continue;
                }
                const n = countSource(p, skip, boundaries);
                if (n === 0)
                    continue;
                if (n > opts.maxFiles && depth < opts.maxDepth) {
                    const sub = split(child, depth + 1);
                    if (sub.length > 1) {
                        layers.push(...sub);
                        continue;
                    } // only if it really divided the work
                }
                layers.push(child);
            }
            else if (e.isFile() && isSourceFile(e.name)) {
                loose++;
            }
        }
        if (layers.length === 0 && !containsBoundary(unit.path))
            return [unit]; // flat — keep it whole
        if (loose > 0)
            layers.push({ name: `${unit.name}/(root)`, path: unit.path });
        return layers;
    };
    return split({ name: service.name, path: self }, 0);
}
// ── Repairing the old folder-as-service layout ─────────────────────────────────────────
/**
 * Docs written by the folder-as-service bug sit INSIDE a source folder:
 *   <service>/app/scan-results/full-validation/services/app/Http/Controllers/
 * Their correct home is the service's own:
 *   <home>/services/<service name>/app/Http/Controllers/
 * Ledger entries inside are repo-relative, so they stay valid after the move.
 *
 * Returns one move per unit directory whose target does not exist yet (never overwrites),
 * plus the stray homes, so the caller can carry their baselines and tidy up.
 */
function planMisplacedDocMoves(service, home, opts = {}) {
    const skip = makeSkip(opts.skip);
    const self = serviceDiscovery_path.resolve(service.path);
    const boundaries = new Set([...(opts.boundaries || [])].map((b) => serviceDiscovery_path.resolve(b)));
    const moves = [];
    const strayHomes = [];
    const isUnitDir = (d) => ['file-ledger', 'SCAN-MANIFEST.md', 'UNIT-COMPLETE.md', 'REMAINING.md'].some((m) => serviceDiscovery_fs.existsSync(serviceDiscovery_path.join(d, m)));
    for (const e of readDir(self) || []) {
        if (!e.isDirectory() || e.name.startsWith('.') || skip.has(e.name) || /scan-result/i.test(e.name))
            continue;
        const folder = serviceDiscovery_path.join(self, e.name);
        if (boundaries.has(folder))
            continue; // a real nested service owns its home
        const strayHome = serviceDiscovery_path.join(folder, 'scan-results', 'full-validation');
        const oldServices = serviceDiscovery_path.join(strayHome, 'services');
        if (!serviceDiscovery_fs.existsSync(oldServices))
            continue;
        strayHomes.push(strayHome);
        const walk = (d) => {
            if (isUnitDir(d)) {
                const rel = serviceDiscovery_path.relative(oldServices, d);
                const to = serviceDiscovery_path.join(home, 'services', service.name, rel);
                if (!serviceDiscovery_fs.existsSync(to))
                    moves.push({ from: d, to });
                return;
            }
            for (const c of readDir(d) || [])
                if (c.isDirectory())
                    walk(serviceDiscovery_path.join(d, c.name));
        };
        walk(oldServices);
    }
    return { moves, strayHomes };
}

;// ./src/agent/agentTools.ts
/* unused harmony import specifier */ var agentTools_fs;
/* unused harmony import specifier */ var agentTools_path;
/**
 * Villa's own file tools: what the agent can do to the repository. Free of `vscode` so the
 * tests (test/villaAgent.test.ts, test/agent.live.test.ts) run this exact code.
 *
 * Every path is resolved inside one root, and every write goes through a policy check, so a
 * scan can be limited to its scan-results/ output and can never touch source files. There is
 * deliberately no shell tool: reading and writing files is all validation and fixing need.
 */


/** Folders that are never listed or searched: generated, vendored or VCS data. */
const agentTools_SKIP_DIRS = new Set([
    'node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', '.turbo', 'coverage',
    '.vscode-test', 'vendor', '__pycache__', '.venv', 'venv', '.idea', '.cache', 'target',
]);
const MAX_READ_CHARS = 60000;
const MAX_LIST_ENTRIES = 400;
const MAX_SEARCH_HITS = 80;
const MAX_SEARCH_FILE_BYTES = 1000000;
/** The tools as JSON Schema, for native tool calling. */
const TOOL_DEFINITIONS = [
    {
        name: 'list_files',
        description: 'List files and folders under a directory of the repository.',
        parameters: {
            type: 'object',
            properties: {
                path: { type: 'string', description: 'Directory relative to the repository root. Use "." for the root.' },
                depth: { type: 'number', description: 'How many levels deep to list (1-6). Default 2.' },
            },
            required: ['path'],
        },
    },
    {
        name: 'read_file',
        description: 'Read a text file. Long files come back in parts: use start_line to continue.',
        parameters: {
            type: 'object',
            properties: {
                path: { type: 'string', description: 'File path relative to the repository root.' },
                start_line: { type: 'number', description: 'First line to read (1-based). Optional.' },
                end_line: { type: 'number', description: 'Last line to read. Optional.' },
            },
            required: ['path'],
        },
    },
    {
        name: 'read_files',
        description: 'Read SEVERAL text files in one call (faster than one read_file per file). Each file is capped; use read_file with start_line for the rest of a long one.',
        parameters: {
            type: 'object',
            properties: {
                paths: { type: 'array', items: { type: 'string' }, description: 'File paths relative to the repository root.' },
            },
            required: ['paths'],
        },
    },
    {
        name: 'search_files',
        description: 'Search file contents with a regular expression (case-insensitive). Returns file:line: text matches.',
        parameters: {
            type: 'object',
            properties: {
                pattern: { type: 'string', description: 'Regular expression or plain text to find.' },
                path: { type: 'string', description: 'Directory to search, relative to the root. Default ".".' },
                glob: { type: 'string', description: 'Only search files whose name matches, like "*.ts". Optional.' },
            },
            required: ['pattern'],
        },
    },
    {
        name: 'write_file',
        description: 'Create a file or replace its whole content. Always give the COMPLETE content.',
        parameters: {
            type: 'object',
            properties: {
                path: { type: 'string', description: 'File path relative to the repository root.' },
                content: { type: 'string', description: 'The full file content.' },
            },
            required: ['path', 'content'],
        },
    },
    {
        name: 'edit_file',
        description: 'Change part of an existing file: replace the text "old" with "new". Copy "old" exactly from the file, with enough lines to be unique.',
        parameters: {
            type: 'object',
            properties: {
                path: { type: 'string', description: 'File path relative to the repository root.' },
                old: { type: 'string', description: 'The exact existing text to replace.' },
                new: { type: 'string', description: 'The text to put in its place.' },
                replace_all: { type: 'boolean', description: 'Replace every occurrence instead of exactly one. Optional.' },
            },
            required: ['path', 'old', 'new'],
        },
    },
    {
        name: 'finish',
        description: 'Call this when the task is complete. Give a short summary of what you did.',
        parameters: {
            type: 'object',
            properties: { summary: { type: 'string', description: 'What you did, briefly.' } },
            required: ['summary'],
        },
    },
];
const TOOL_NAMES = TOOL_DEFINITIONS.map((t) => t.name);
/**
 * Names small models (and prompts written for other agents) use for the same tools.
 * Normalised: lower case, no separators.
 */
const TOOL_ALIASES = {
    listfiles: 'list_files', list: 'list_files', ls: 'list_files', listdir: 'list_files', listdirectory: 'list_files', dir: 'list_files',
    readfiles: 'read_files', readmultiplefiles: 'read_files', readmany: 'read_files', batchread: 'read_files',
    readfile: 'read_file', read: 'read_file', openfile: 'read_file', view: 'read_file', viewfile: 'read_file', cat: 'read_file', getfile: 'read_file',
    searchfiles: 'search_files', search: 'search_files', grep: 'search_files', find: 'search_files', findinfiles: 'search_files', searchcode: 'search_files',
    writefile: 'write_file', write: 'write_file', writetofile: 'write_file', createfile: 'write_file', savefile: 'write_file', create: 'write_file', newfile: 'write_file',
    editfile: 'edit_file', edit: 'edit_file', replaceinfile: 'edit_file', strreplace: 'edit_file', strreplacebasededittool: 'edit_file', applydiff: 'edit_file', applyedit: 'edit_file', modifyfile: 'edit_file', replace: 'edit_file', patch: 'edit_file', updatefile: 'edit_file',
    finish: 'finish', done: 'finish', complete: 'finish', attemptcompletion: 'finish', submit: 'finish', submitandexit: 'finish', taskcomplete: 'finish', end: 'finish',
};
function canonicalToolName(name) {
    const raw = String(name || '').trim();
    if (TOOL_NAMES.includes(raw))
        return raw;
    const key = raw.toLowerCase().replace(/[^a-z]/g, '');
    return TOOL_ALIASES[key] || null;
}
/** Argument names small models use, mapped to ours. */
const ARG_ALIASES = {
    file: 'path', filepath: 'path', filename: 'path', file_path: 'path', target_file: 'path', dir: 'path', directory: 'path', folder: 'path', relative_path: 'path', uri: 'path',
    text: 'content', contents: 'content', data: 'content', body: 'content', file_content: 'content', code: 'content',
    old_str: 'old', old_string: 'old', old_text: 'old', oldtext: 'old', search: 'old', find: 'old', original: 'old', from: 'old', target: 'old',
    new_str: 'new', new_string: 'new', new_text: 'new', newtext: 'new', replacement: 'new', replace: 'new', to: 'new', updated: 'new',
    query: 'pattern', regex: 'pattern', term: 'pattern', keyword: 'pattern', file_pattern: 'glob', include: 'glob',
    result: 'summary', message: 'summary', answer: 'summary',
    start: 'start_line', from_line: 'start_line', offset: 'start_line', end: 'end_line', to_line: 'end_line',
};
function normalizeArgs(args) {
    const out = {};
    for (const [k, v] of Object.entries(args || {})) {
        const key = k in ARG_ALIASES && !(ARG_ALIASES[k] in (args || {})) ? ARG_ALIASES[k] : k;
        out[key] = v;
    }
    return out;
}
/** Resolve a model-supplied path inside the root. Rejects anything that escapes it. */
function resolveInRoot(root, p) {
    let s = String(p ?? '').trim().replace(/^["'`]+|["'`]+$/g, '');
    if (!s)
        s = '.';
    s = s.replace(/\\/g, '/');
    const rootAbs = agentTools_path.resolve(root);
    let abs;
    if (agentTools_path.isAbsolute(s) || /^[a-zA-Z]:\//.test(s)) {
        abs = agentTools_path.resolve(s);
        // "/src/a.ts" from a model usually means root-relative, not the drive root.
        if (!isInside(rootAbs, abs) && s.startsWith('/') && !/^[a-zA-Z]:/.test(s))
            abs = agentTools_path.resolve(rootAbs, s.replace(/^\/+/, ''));
    }
    else {
        abs = agentTools_path.resolve(rootAbs, s.replace(/^\.\/+/, ''));
    }
    if (!isInside(rootAbs, abs))
        return { error: `Path "${String(p)}" is outside the repository. Use a path relative to the repository root.` };
    const rel = agentTools_path.relative(rootAbs, abs).replace(/\\/g, '/') || '.';
    return { abs, rel };
}
/**
 * Resolve a path for reading: inside the root first, else inside one of policy.readRoots
 * (absolute paths only). Files there are reported by their absolute path.
 */
function resolveForRead(policy, p) {
    const r = resolveInRoot(policy.root, p);
    if (!('error' in r) || !policy.readRoots?.length)
        return r;
    const s = String(p ?? '').trim().replace(/^["'`]+|["'`]+$/g, '').replace(/\\/g, '/');
    if (!agentTools_path.isAbsolute(s) && !/^[a-zA-Z]:\//.test(s))
        return r;
    const abs = agentTools_path.resolve(s);
    for (const extra of policy.readRoots) {
        if (isInside(agentTools_path.resolve(extra), abs))
            return { abs, rel: abs.replace(/\\/g, '/') };
    }
    return r;
}
function isInside(root, abs) {
    const r = agentTools_path.relative(root, abs);
    return r === '' || (!r.startsWith('..') && !agentTools_path.isAbsolute(r));
}
function isProbablyBinary(buf) {
    const n = Math.min(buf.length, 8000);
    for (let i = 0; i < n; i++)
        if (buf[i] === 0)
            return true;
    return false;
}
function agentTools_globToRegExp(glob) {
    const esc = glob.trim().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '.').replace(/\u0000/g, '.*');
    return new RegExp(`(^|/)${esc}$`, 'i');
}
/**
 * Replace `oldText` with `newText` in `content`, forgiving the ways small models get `old`
 * slightly wrong: CRLF vs LF, different indentation or trailing spaces, and line-number
 * prefixes copied from a numbered view. A unique match is required unless `replaceAll`.
 */
function applyEdit(content, oldText, newText, replaceAll = false) {
    const eol = /\r\n/.test(content) ? '\r\n' : '\n';
    const text = content.replace(/\r\n/g, '\n');
    let oldN = String(oldText ?? '').replace(/\r\n/g, '\n');
    const newN = String(newText ?? '').replace(/\r\n/g, '\n');
    if (!oldN.trim())
        return { ok: false, error: '"old" is empty. To create or fully replace a file, use write_file.' };
    const attempt = (needle) => {
        // 1. Exact text.
        const count = countOccurrences(text, needle);
        if (count === 1 || (count > 1 && replaceAll)) {
            const out = replaceAll ? text.split(needle).join(newN) : text.replace(needle, () => newN);
            return { ok: true, content: out.replace(/\n/g, eol), method: 'exact' };
        }
        if (count > 1)
            return { ok: false, error: `"old" appears ${count} times in the file. Include more surrounding lines so it is unique, or set replace_all to true.` };
        // 2. Same lines, ignoring indentation and trailing spaces.
        const fuzzy = replaceByTrimmedLines(text, needle, newN, replaceAll);
        if (fuzzy)
            return fuzzy.ok ? { ...fuzzy, content: fuzzy.content.replace(/\n/g, eol) } : fuzzy;
        return null;
    };
    const first = attempt(oldN);
    if (first)
        return first;
    // 3. Line numbers copied from a numbered listing ("12: foo", "12\tfoo", "12 | foo").
    const stripped = oldN.split('\n').map((l) => l.replace(/^\s*\d+\s*(?:[:|\t]|->)\s?/, '')).join('\n');
    if (stripped !== oldN) {
        const second = attempt(stripped);
        if (second)
            return second;
    }
    oldN = oldN.trim();
    return { ok: false, error: `Could not find "old" in the file.${closestHint(text, oldN)} Read the file again and copy "old" exactly.` };
}
function countOccurrences(hay, needle) {
    if (!needle)
        return 0;
    let n = 0;
    for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + needle.length))
        n++;
    return n;
}
function replaceByTrimmedLines(text, oldN, newN, replaceAll) {
    const lines = text.split('\n');
    const oldLines = trimBlankEdges(oldN.split('\n'));
    if (!oldLines.length)
        return null;
    const want = oldLines.map((l) => l.trim());
    const matches = [];
    for (let i = 0; i + want.length <= lines.length; i++) {
        let hit = true;
        for (let j = 0; j < want.length; j++) {
            if (lines[i + j].trim() !== want[j]) {
                hit = false;
                break;
            }
        }
        if (hit) {
            matches.push(i);
            i += want.length - 1;
        }
    }
    if (!matches.length)
        return null;
    if (matches.length > 1 && !replaceAll)
        return { ok: false, error: `"old" matches ${matches.length} places in the file. Include more surrounding lines so it is unique, or set replace_all to true.` };
    // Re-indent the new text by however much the file's indentation differs from the model's.
    const newLines = trimBlankEdges(newN.split('\n'));
    for (const start of [...matches].reverse()) {
        const fileIndent = lines[start].match(/^\s*/)[0];
        const modelIndent = oldLines[0].match(/^\s*/)[0];
        const adjusted = newLines.map((l) => {
            if (!l.trim())
                return l;
            if (modelIndent && l.startsWith(modelIndent))
                return fileIndent + l.slice(modelIndent.length);
            return fileIndent.length > modelIndent.length ? fileIndent.slice(modelIndent.length) + l : l;
        });
        lines.splice(start, want.length, ...adjusted);
    }
    return { ok: true, content: lines.join('\n'), method: 'whitespace-insensitive' };
}
function trimBlankEdges(lines) {
    let a = 0;
    let b = lines.length;
    while (a < b && !lines[a].trim())
        a++;
    while (b > a && !lines[b - 1].trim())
        b--;
    return lines.slice(a, b);
}
/** Show the model the file lines that best match the first line of its "old" text. */
function closestHint(text, oldN) {
    const firstLine = oldN.split('\n').map((l) => l.trim()).find(Boolean);
    if (!firstLine)
        return '';
    const words = firstLine.split(/\W+/).filter((w) => w.length > 2);
    if (!words.length)
        return '';
    const lines = text.split('\n');
    let best = -1;
    let bestScore = 0;
    lines.forEach((l, i) => {
        const score = words.filter((w) => l.includes(w)).length;
        if (score > bestScore) {
            best = i;
            bestScore = score;
        }
    });
    if (best < 0)
        return '';
    const from = Math.max(0, best - 2);
    const snippet = lines.slice(from, Math.min(lines.length, best + 4)).join('\n');
    return ` The closest text in the file (around line ${best + 1}) is:\n${snippet}\n`;
}
/** Parse a Cline-style SEARCH/REPLACE diff ("------- SEARCH … ======= … +++++++ REPLACE"). */
function parseSearchReplaceBlocks(diff) {
    const blocks = [];
    const re = /(?:^|\n)[-<]{3,}\s*SEARCH\s*\n([\s\S]*?)\n={3,}\s*\n([\s\S]*?)\n?[+>]{3,}\s*REPLACE/g;
    for (let m = re.exec(diff); m; m = re.exec(diff))
        blocks.push({ old: m[1], new: m[2] });
    return blocks;
}
// ── the tools ─────────────────────────────────────────────────────────────────
/** Run one tool. Never throws: problems come back as an error message the model can act on. */
function runTool(name, rawArgs, policy) {
    const args = normalizeArgs(rawArgs);
    try {
        switch (name) {
            case 'list_files': return listFiles(args, policy);
            case 'read_file': return readFile(args, policy);
            case 'read_files': return readFiles(args, policy);
            case 'search_files': return searchFiles(args, policy);
            case 'write_file': return writeFile(args, policy);
            case 'edit_file': return editFile(args, policy);
            default: return { ok: false, output: `Unknown tool "${name}". Available tools: ${TOOL_NAMES.join(', ')}.`, summary: `unknown tool ${name}` };
        }
    }
    catch (err) {
        return { ok: false, output: `Error: ${err?.message || err}`, summary: `${name} failed` };
    }
}
function listFiles(args, policy) {
    const r = resolveForRead(policy, args.path ?? '.');
    if ('error' in r)
        return { ok: false, output: r.error, summary: 'list (bad path)' };
    if (!agentTools_fs.existsSync(r.abs))
        return { ok: false, output: `No such directory: ${r.rel}`, summary: `list ${r.rel} (missing)` };
    if (!agentTools_fs.statSync(r.abs).isDirectory())
        return { ok: false, output: `${r.rel} is a file, not a directory. Use read_file.`, summary: `list ${r.rel}` };
    const depth = Math.max(1, Math.min(6, Number(args.depth) || (args.recursive === true ? 4 : 2)));
    const out = [];
    let truncated = false;
    const walk = (dir, prefix, level) => {
        let entries;
        try {
            entries = agentTools_fs.readdirSync(dir, { withFileTypes: true });
        }
        catch {
            return;
        }
        entries.sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
        for (const e of entries) {
            if (out.length >= MAX_LIST_ENTRIES) {
                truncated = true;
                return;
            }
            const rel = prefix ? `${prefix}/${e.name}` : e.name;
            if (e.isDirectory()) {
                if (agentTools_SKIP_DIRS.has(e.name))
                    continue;
                out.push(`${rel}/`);
                if (level < depth)
                    walk(agentTools_path.join(dir, e.name), rel, level + 1);
            }
            else if (e.isFile()) {
                let size = 0;
                try {
                    size = agentTools_fs.statSync(agentTools_path.join(dir, e.name)).size;
                }
                catch { /* ignore */ }
                out.push(`${rel} (${size} bytes)`);
            }
        }
    };
    walk(r.abs, r.rel === '.' ? '' : r.rel, 1);
    const note = truncated ? `\n… listing stopped at ${MAX_LIST_ENTRIES} entries. List a subdirectory to see more.` : '';
    return { ok: true, output: (out.join('\n') || '(empty directory)') + note, summary: `listed ${r.rel}` };
}
function readFile(args, policy) {
    const r = resolveForRead(policy, args.path);
    if ('error' in r)
        return { ok: false, output: r.error, summary: 'read (bad path)' };
    if (!agentTools_fs.existsSync(r.abs))
        return { ok: false, output: `No such file: ${r.rel}. Use list_files to find the right path.`, summary: `read ${r.rel} (missing)` };
    if (agentTools_fs.statSync(r.abs).isDirectory())
        return { ok: false, output: `${r.rel} is a directory. Use list_files.`, summary: `read ${r.rel}` };
    const buf = agentTools_fs.readFileSync(r.abs);
    if (isProbablyBinary(buf))
        return { ok: false, output: `${r.rel} is a binary file and cannot be read as text.`, summary: `read ${r.rel} (binary)` };
    const lines = buf.toString('utf-8').replace(/\r\n/g, '\n').split('\n');
    const start = Math.max(1, Math.floor(Number(args.start_line) || 1));
    let end = Math.min(lines.length, Math.floor(Number(args.end_line) || lines.length));
    let body = lines.slice(start - 1, end).join('\n');
    let more = '';
    if (body.length > MAX_READ_CHARS) {
        // Cut on a line boundary and say exactly where to continue.
        let used = 0;
        let i = start - 1;
        for (; i < end && used + lines[i].length + 1 <= MAX_READ_CHARS; i++)
            used += lines[i].length + 1;
        end = Math.max(start, i);
        body = lines.slice(start - 1, end).join('\n');
        more = `\n… [file continues: call read_file with start_line=${end + 1} to read lines ${end + 1}-${lines.length}]`;
    }
    const range = start > 1 || end < lines.length ? ` lines ${start}-${end} of ${lines.length}` : ` (${lines.length} lines)`;
    return { ok: true, output: `File: ${r.rel}${range}\n${body}${more}`, summary: `read ${r.rel}`, read: r.rel };
}
/** Batch read: one round trip for many files, within a total budget. */
function readFiles(args, policy) {
    const raw = Array.isArray(args.paths) ? args.paths : typeof args.paths === 'string' ? String(args.paths).split(/[,\n]/) : args.path ? [args.path] : [];
    const paths = raw.map((p) => String(p).trim()).filter(Boolean).slice(0, 40);
    if (!paths.length)
        return { ok: false, output: 'read_files needs "paths": an array of file paths.', summary: 'read_files (no paths)' };
    const parts = [];
    const readList = [];
    let used = 0;
    const skipped = [];
    for (const p of paths) {
        if (used >= MAX_READ_CHARS * 2) {
            skipped.push(p);
            continue;
        }
        const one = readFile({ path: p }, policy);
        parts.push(one.output);
        used += one.output.length;
        if (one.read)
            readList.push(one.read);
    }
    if (skipped.length)
        parts.push(`… not read (batch budget reached): ${skipped.join(', ')}. Read them in another call.`);
    return {
        ok: readList.length > 0,
        output: parts.join('\n\n────────\n\n'),
        summary: `read ${readList.length} file${readList.length === 1 ? '' : 's'}`,
        read: readList[0],
        reads: readList,
    };
}
function searchFiles(args, policy) {
    const pattern = String(args.pattern ?? '').trim();
    if (!pattern)
        return { ok: false, output: 'search_files needs a "pattern".', summary: 'search (no pattern)' };
    const r = resolveForRead(policy, args.path ?? '.');
    if ('error' in r)
        return { ok: false, output: r.error, summary: 'search (bad path)' };
    const base = agentTools_path.isAbsolute(r.rel) || /^[a-zA-Z]:\//.test(r.rel) ? r.abs : policy.root;
    let re;
    try {
        re = new RegExp(pattern, 'i');
    }
    catch {
        re = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    }
    const globRe = args.glob ? agentTools_globToRegExp(String(args.glob)) : null;
    const hits = [];
    const walk = (abs) => {
        if (hits.length >= MAX_SEARCH_HITS)
            return;
        let st;
        try {
            st = agentTools_fs.statSync(abs);
        }
        catch {
            return;
        }
        if (st.isDirectory()) {
            if (agentTools_SKIP_DIRS.has(agentTools_path.basename(abs)) && abs !== r.abs)
                return;
            let names = [];
            try {
                names = agentTools_fs.readdirSync(abs);
            }
            catch {
                return;
            }
            for (const n of names.sort())
                walk(agentTools_path.join(abs, n));
            return;
        }
        const rel = base === policy.root ? agentTools_path.relative(policy.root, abs).replace(/\\/g, '/') : abs.replace(/\\/g, '/');
        if (globRe && !globRe.test(rel))
            return;
        if (st.size > MAX_SEARCH_FILE_BYTES)
            return;
        let buf;
        try {
            buf = agentTools_fs.readFileSync(abs);
        }
        catch {
            return;
        }
        if (isProbablyBinary(buf))
            return;
        const lines = buf.toString('utf-8').split(/\r?\n/);
        for (let i = 0; i < lines.length && hits.length < MAX_SEARCH_HITS; i++) {
            if (re.test(lines[i]))
                hits.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 200)}`);
        }
    };
    walk(r.abs);
    const note = hits.length >= MAX_SEARCH_HITS ? `\n… stopped at ${MAX_SEARCH_HITS} matches; narrow the pattern or path.` : '';
    return { ok: true, output: (hits.join('\n') || 'No matches.') + note, summary: `searched "${pattern.slice(0, 40)}"` };
}
/**
 * The note runAgent leaves in history in place of content it already wrote (see
 * stubWrittenContent). A model that later re-writes the file sometimes copies the NOTE as the
 * content — 21 ledger entries of one real scan held nothing but this line. Never let it land.
 */
function isWritePlaceholder(text) {
    const t = String(text ?? '').trim();
    return t.length < 600 && /^\[(\d+ chars — already applied to|content omitted:)/.test(t);
}
const PLACEHOLDER_REFUSAL = (/* unused pure expression or super */ null && ('That text is the placeholder left in your history for content you wrote earlier — it is NOT file content. ' +
    'Write the real, complete content for this file (read_file it first if you need what was there).'));
function writeFile(args, policy) {
    if (isWritePlaceholder(args.content))
        return { ok: false, output: PLACEHOLDER_REFUSAL, summary: `write ${String(args.path ?? '')} (placeholder refused)` };
    const r = resolveInRoot(policy.root, args.path);
    if ('error' in r)
        return { ok: false, output: r.error, summary: 'write (bad path)' };
    if (r.rel === '.')
        return { ok: false, output: 'write_file needs a file path.', summary: 'write (no path)' };
    if (!policy.canWrite(r.rel)) {
        return { ok: false, output: `Writing ${r.rel} is not allowed here. ${policy.writeDeniedHint || ''}`.trim(), summary: `write ${r.rel} (refused)` };
    }
    if (typeof args.content !== 'string')
        return { ok: false, output: 'write_file needs "content" (the full file text).', summary: `write ${r.rel} (no content)` };
    if (agentTools_fs.existsSync(r.abs) && agentTools_fs.statSync(r.abs).isDirectory())
        return { ok: false, output: `${r.rel} is a directory.`, summary: `write ${r.rel}` };
    agentTools_fs.mkdirSync(agentTools_path.dirname(r.abs), { recursive: true });
    agentTools_fs.writeFileSync(r.abs, args.content, 'utf-8');
    const n = args.content.split('\n').length;
    return { ok: true, output: `Wrote ${r.rel} (${n} lines).`, summary: `wrote ${r.rel}`, wrote: r.rel };
}
function editFile(args, policy) {
    const r = resolveInRoot(policy.root, args.path);
    if ('error' in r)
        return { ok: false, output: r.error, summary: 'edit (bad path)' };
    if (!policy.canWrite(r.rel)) {
        return { ok: false, output: `Editing ${r.rel} is not allowed here. ${policy.writeDeniedHint || ''}`.trim(), summary: `edit ${r.rel} (refused)` };
    }
    if (!agentTools_fs.existsSync(r.abs)) {
        // A model that "edits" a file that does not exist yet usually means to create it.
        if (typeof args.new === 'string' && !String(args.old ?? '').trim())
            return writeFile({ path: args.path, content: args.new }, policy);
        return { ok: false, output: `No such file: ${r.rel}. Use write_file to create it.`, summary: `edit ${r.rel} (missing)` };
    }
    let content = agentTools_fs.readFileSync(r.abs, 'utf-8');
    // A Cline-style SEARCH/REPLACE diff, applied block by block.
    const pairs = typeof args.diff === 'string' ? parseSearchReplaceBlocks(args.diff) : [];
    if (!pairs.length) {
        if (typeof args.old !== 'string' || typeof args.new !== 'string') {
            return { ok: false, output: 'edit_file needs "old" (exact existing text) and "new" (replacement text).', summary: `edit ${r.rel} (bad args)` };
        }
        pairs.push({ old: args.old, new: args.new });
    }
    for (const p of pairs) {
        if (isWritePlaceholder(p.new))
            return { ok: false, output: PLACEHOLDER_REFUSAL, summary: `edit ${r.rel} (placeholder refused)` };
        const res = applyEdit(content, p.old, p.new, args.replace_all === true);
        if (!res.ok)
            return { ok: false, output: `Edit not applied to ${r.rel}: ${res.error}`, summary: `edit ${r.rel} (no match)` };
        content = res.content;
    }
    agentTools_fs.writeFileSync(r.abs, content, 'utf-8');
    return { ok: true, output: `Edited ${r.rel}.`, summary: `edited ${r.rel}`, wrote: r.rel };
}

;// ./src/chat/scanCoverage.ts
/**
 * Scan completeness — vscode-free, shared by the extension's /validate-full and the
 * standalone Claude Code plugin (plugins/villa-validate).
 *
 * The rule: a layer is finished when EVERY one of its real source files has a real ledger
 * entry on disk. Not when the agent says so (UNIT-COMPLETE.md), not when a baseline moved,
 * not when "no PENDING stubs" remain. Everything else (markers, COVERAGE.md) is derived
 * from this check, never the other way round.
 */



/**
 * Is this file's ledger entry REAL documentation? Not missing, not a "PENDING" stub left
 * by an older build, not an entry still carrying a "Documented: NO" changed-lines block,
 * not the history placeholder a model once copied back into a file instead of its
 * findings ("[2719 chars — already applied to …]"), and not a near-empty file.
 */
function ledgerEntryFilled(outDir, rel) {
    let body = '';
    try {
        body = external_fs_namespaceObject.readFileSync(external_path_namespaceObject.join(outDir, 'file-ledger', `${rel}.md`), 'utf-8');
    }
    catch {
        return false;
    }
    if (/Status:\s*DELETED/i.test(body))
        return false;
    if (/Documented:\s*NO/i.test(body) || /Status:\s*PENDING/i.test(body))
        return false;
    if (isWritePlaceholder(body))
        return false;
    return body.replace(/\s+/g, ' ').trim().length >= 80;
}
function layerCoverage(layer) {
    const todo = layer.expected.filter((f) => !ledgerEntryFilled(layer.outDir, f));
    return { layer, todo, done: layer.expected.length - todo.length };
}
/**
 * Recompute coverage for the layers of ONE service home, rewrite `<home>/COVERAGE.md`, and
 * keep each layer's markers honest: UNIT-COMPLETE.md only while nothing is missing (with the
 * real count), REMAINING.md only while something is (the real list, never a stale one).
 * Never throws — a report must not break a scan.
 */
function writeCoverage(home, layers) {
    const results = layers.map(layerCoverage);
    const total = results.reduce((n, r) => n + r.layer.expected.length, 0);
    const done = results.reduce((n, r) => n + r.done, 0);
    try {
        const rows = [];
        const gaps = [];
        for (const r of results) {
            const { layer, todo } = r;
            const exp = layer.expected.length;
            const pct = exp ? Math.round((r.done / exp) * 100) : 100;
            rows.push(`| ${layer.name} | ${exp} | ${r.done} | ${pct}% | ${todo.length === 0 ? 'complete' : `${todo.length} missing`} |`);
            if (todo.length)
                gaps.push(`### ${layer.name} — ${todo.length} missing\n\n` + todo.map((f) => `- ${f}`).join('\n'));
            const completeP = external_path_namespaceObject.join(layer.outDir, 'UNIT-COMPLETE.md');
            const remainP = external_path_namespaceObject.join(layer.outDir, 'REMAINING.md');
            if (!external_fs_namespaceObject.existsSync(layer.outDir))
                continue;
            if (todo.length === 0) {
                let cur = '';
                try {
                    cur = external_fs_namespaceObject.readFileSync(completeP, 'utf-8');
                }
                catch { /* none */ }
                if (!cur.includes(`All ${exp} source file(s)`)) {
                    external_fs_namespaceObject.writeFileSync(completeP, `# UNIT-COMPLETE (written by the orchestrator)\n\nAll ${exp} source file(s) of ${layer.name} have a real ledger entry.\n`, 'utf-8');
                }
                external_fs_namespaceObject.rmSync(remainP, { force: true });
            }
            else {
                external_fs_namespaceObject.rmSync(completeP, { force: true });
                external_fs_namespaceObject.writeFileSync(remainP, `# REMAINING (written by the orchestrator)\n\n${r.done} of ${exp} source file(s) have a real ledger entry. Still missing:\n\n` +
                    todo.map((f) => `- ${f}`).join('\n') + '\n', 'utf-8');
            }
        }
        external_fs_namespaceObject.mkdirSync(home, { recursive: true });
        const pctAll = total ? Math.round((done / total) * 100) : 100;
        external_fs_namespaceObject.writeFileSync(external_path_namespaceObject.join(home, 'COVERAGE.md'), `# COVERAGE (written by the orchestrator — ${new Date().toISOString()})\n\n` +
            `Computed from the real source files, not from ledger file counts. A file counts only if its ledger entry exists and is a real, filled entry (not PENDING, DELETED, a placeholder or empty).\n\n` +
            `**${done} of ${total} source files documented (${pctAll}%)**${done === total ? ' — complete' : ' — INCOMPLETE'}\n\n` +
            `| Layer | Source files | Documented | Coverage | Status |\n|---|---|---|---|---|\n${rows.join('\n')}\n\n` +
            (gaps.length ? `## Missing\n\n${gaps.join('\n\n')}\n` : ''), 'utf-8');
    }
    catch { /* coverage is a report; never break a scan for it */ }
    return { total, done, layers: results };
}

;// ./src/chat/validateCli.ts
/**
 * Orchestrator for the standalone Claude Code plugin (plugins/villa-validate).
 *
 * Villa's /validate-full is two things: prompts (the MAP and REDUCE passes) and a
 * deterministic orchestrator that decides what is left to do. A model following prompts
 * alone reports "done" while files are still undocumented — the failure the extension's
 * verifier was built to stop. So in the plugin the model drives (spawns one subagent per
 * layer) and THIS code decides: what the layers are, which files each must cover, whether
 * they are covered, and whether the run may end. Same discovery and same completeness check
 * as the extension (serviceDiscovery.ts, scanCoverage.ts).
 *
 * Commands (see validateMain.ts):  plan · next · verify · reduce-brief · finish · guard · abort
 * Vscode-free; bundled to a single dependency-free .js file for the plugin.
 */




const LAYER_MAX_FILES = 120;
const LAYER_MAX_DEPTH = 3;
/** Files handed to one subagent per dispatch. Keeps each context small; leftovers go in the next wave. */
const DEFAULT_CHUNK = 40;
const DEFAULT_WAVE = 4;
/** A guard state not touched for this long belongs to an abandoned run; it must not trap other sessions. */
const STATE_STALE_MS = 60 * 60 * 1000;
const MAX_STALLS = 2;
const MAX_BLOCKS = 40;
/** While a wave is out, the model is legitimately waiting for subagents; do not fight it for this long. */
const WAVE_GRACE_MS = 15 * 60 * 1000;
const scanRootOf = (root) => external_path_namespaceObject.join(root, 'scan-results', 'full-validation');
const runDirOf = (root) => external_path_namespaceObject.join(scanRootOf(root), '.villa');
const planPath = (root) => external_path_namespaceObject.join(runDirOf(root), 'plan.json');
const statePath = (root) => external_path_namespaceObject.join(runDirOf(root), 'state.json');
const norm = (p) => p.replace(/\\/g, '/');
// ── Small file helpers ────────────────────────────────────────────────────────────────
function readJson(file) {
    try {
        return JSON.parse(external_fs_namespaceObject.readFileSync(file, 'utf-8'));
    }
    catch {
        return null;
    }
}
function writeJson(file, v) {
    external_fs_namespaceObject.mkdirSync(external_path_namespaceObject.dirname(file), { recursive: true });
    external_fs_namespaceObject.writeFileSync(file, JSON.stringify(v, null, 2), 'utf-8');
}
/** The body of a framework prompt: what sits between BEGIN PROMPT and END PROMPT. */
function loadPromptBody(file) {
    try {
        const raw = external_fs_namespaceObject.readFileSync(file, 'utf-8');
        const b = raw.search(/BEGIN PROMPT/);
        const e = raw.search(/END PROMPT/);
        if (b === -1 || e === -1 || e <= b)
            return raw.trim();
        return raw.slice(raw.indexOf('\n', b) + 1, e).replace(/=+\s*$/, '').trim();
    }
    catch {
        return null;
    }
}
/** Directory names never to scan: `.validationignore` (one name per line) and VILLA_EXCLUDE (comma list). */
function readExcludes(root) {
    const out = new Set();
    const add = (v) => {
        const name = v.trim().replace(/^[./]+|[/\\]+$/g, '');
        if (!name || name.startsWith('#'))
            return;
        const last = name.split(/[/\\]/).filter(Boolean).pop();
        if (last)
            out.add(last);
    };
    try {
        for (const line of external_fs_namespaceObject.readFileSync(external_path_namespaceObject.join(root, '.validationignore'), 'utf-8').split(/\r?\n/))
            add(line);
    }
    catch { /* none */ }
    for (const v of (process.env.VILLA_EXCLUDE || '').split(','))
        add(v);
    return out;
}
/** The directory ledger paths are relative to: the nearest enclosing repo root inside the workspace. */
function repoBase(dir, root) {
    const top = external_path_namespaceObject.resolve(root);
    let d = external_path_namespaceObject.resolve(dir);
    for (;;) {
        if (external_fs_namespaceObject.existsSync(external_path_namespaceObject.join(d, '.git')))
            return d;
        if (d === top)
            return top;
        const up = external_path_namespaceObject.dirname(d);
        if (up === d || !d.startsWith(top))
            return top;
        d = up;
    }
}
// ── plan ──────────────────────────────────────────────────────────────────────────────
function makePlan(rootIn) {
    const root = external_path_namespaceObject.resolve(rootIn);
    const scanRoot = scanRootOf(root);
    const excludes = readExcludes(root);
    const discovery = discoverServices(root, { skip: excludes });
    const homeOf = (svcDir) => (external_path_namespaceObject.resolve(svcDir) === root ? scanRoot : external_path_namespaceObject.join(svcDir, 'scan-results', 'full-validation'));
    const layers = [];
    const perService = new Map();
    for (const s of discovery.services) {
        const home = homeOf(s.path);
        const ls = splitServiceIntoLayers(s, { skip: excludes, boundaries: discovery.boundaries, maxFiles: LAYER_MAX_FILES, maxDepth: LAYER_MAX_DEPTH });
        for (const l of ls) {
            const base = repoBase(s.path, root);
            const files = listSourceFiles(l.path, {
                skip: excludes, boundaries: discovery.boundaries, recursive: !/\/\(root\)$/.test(l.name), cap: 2000,
            })
                .map((f) => norm(external_path_namespaceObject.relative(base, f)))
                .filter((f) => f && !f.startsWith('..'))
                .sort();
            if (files.length === 0)
                continue; // nothing to document here
            layers.push({ name: l.name, path: l.path, outDir: external_path_namespaceObject.join(home, 'services', ...l.name.split('/')), home, base, files });
            perService.set(s.name, (perService.get(s.name) || 0) + 1);
        }
    }
    const plan = {
        version: 1, root, scanRoot, createdAt: new Date().toISOString(),
        services: discovery.services.map((s) => ({ name: s.name, rel: s.rel, manifests: s.manifests, sourceFiles: s.sourceFiles, layers: perService.get(s.name) || 0 })),
        aggregators: discovery.aggregators.map((a) => norm(external_path_namespaceObject.relative(root, a)) || '.'),
        unowned: discovery.unowned, fallback: discovery.fallback, layers,
    };
    writeJson(planPath(root), plan);
    const now = new Date().toISOString();
    writeJson(statePath(root), { active: true, phase: 'scan', startedAt: now, updatedAt: now, lastDone: 0, pendingWave: false, stalls: 0, blocks: 0 });
    return plan;
}
function loadPlan(root) {
    return readJson(planPath(external_path_namespaceObject.resolve(root)));
}
function touchState(root, patch) {
    const cur = readJson(statePath(root));
    if (!cur)
        return null;
    const next = { ...cur, ...patch, updatedAt: new Date().toISOString() };
    writeJson(statePath(root), next);
    return next;
}
// ── coverage ──────────────────────────────────────────────────────────────────────────
const toCoverageLayer = (l) => ({ name: l.name, outDir: l.outDir, expected: l.files });
/** Recompute coverage for the whole plan; rewrites COVERAGE.md and the markers of every service home. */
function computeCoverage(plan) {
    const byHome = new Map();
    for (const l of plan.layers)
        byHome.set(l.home, [...(byHome.get(l.home) || []), l]);
    let total = 0, done = 0;
    const incomplete = [];
    for (const [home, ls] of byHome) {
        const r = writeCoverage(home, ls.map(toCoverageLayer));
        total += r.total;
        done += r.done;
        for (const lc of r.layers) {
            if (lc.todo.length)
                incomplete.push({ layer: ls.find((l) => l.name === lc.layer.name), todo: lc.todo });
        }
    }
    return { total, done, incomplete };
}
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 100);
/** Source files touched after the plan was made — a validator must not edit what it validates. */
function touchedSincePlan(plan) {
    const since = Date.parse(plan.createdAt) + 1000;
    const out = [];
    for (const l of plan.layers) {
        for (const f of l.files) {
            try {
                if (external_fs_namespaceObject.statSync(external_path_namespaceObject.join(l.base, f)).mtimeMs > since)
                    out.push(f);
            }
            catch { /* deleted */ }
            if (out.length >= 5)
                return out;
        }
    }
    return out;
}
// ── commands that print ───────────────────────────────────────────────────────────────
function cmdPlan(root) {
    const plan = makePlan(root);
    const cov = computeCoverage(plan);
    const lines = [];
    const files = plan.layers.reduce((n, l) => n + l.files.length, 0);
    lines.push(`PLAN  ${plan.services.length} service(s), ${plan.layers.length} layer(s), ${files} source file(s)${plan.fallback ? '  (no manifest found: workspace root taken as one service)' : ''}`);
    for (const s of plan.services)
        lines.push(`  • ${s.name}${s.rel && s.rel !== s.name ? ` (${s.rel})` : ''} — ${s.manifests.join(' + ') || 'no manifest'}, ${s.sourceFiles} file(s), ${s.layers} layer(s)`);
    if (plan.aggregators.length)
        lines.push(`  aggregators (no code of their own): ${plan.aggregators.join(', ')}`);
    if (plan.unowned.files)
        lines.push(`  NOT SCANNED — ${plan.unowned.files} source file(s) belong to no service: ${plan.unowned.where.slice(0, 5).join(', ')}`);
    lines.push(`ALREADY DOCUMENTED  ${cov.done}/${cov.total} files (a re-run keeps real entries and redoes only the missing ones)`);
    lines.push(`NEXT  run: next`);
    return lines.join('\n');
}
function cmdVerify(root) {
    const plan = loadPlan(root);
    if (!plan)
        return 'ERROR: no plan found. Run: plan';
    const cov = computeCoverage(plan);
    const prev = readJson(statePath(external_path_namespaceObject.resolve(root)));
    // A wave that added no documented file is a stall; two in a row end the scan phase.
    let stalls = prev?.stalls ?? 0;
    if (prev?.pendingWave)
        stalls = cov.done > prev.lastDone ? 0 : stalls + 1;
    touchState(external_path_namespaceObject.resolve(root), { lastDone: cov.done, pendingWave: false, stalls });
    const lines = [];
    lines.push(`COVERAGE  ${cov.done}/${cov.total} source files documented (${pct(cov.done, cov.total)}%)`);
    for (const { layer, todo } of cov.incomplete)
        lines.push(`  ✗ ${layer.name}: ${layer.files.length - todo.length}/${layer.files.length}  — missing e.g. ${todo.slice(0, 3).join(', ')}`);
    const touched = touchedSincePlan(plan);
    if (touched.length)
        lines.push(`WARNING  source file(s) modified since the plan — the scan must not edit code: ${touched.join(', ')}`);
    if (cov.incomplete.length === 0) {
        lines.push('STATUS: COMPLETE — every source file has a real ledger entry. Next: reduce-brief');
    }
    else if (stalls >= MAX_STALLS) {
        lines.push(`STATUS: STALLED — ${cov.incomplete.length} layer(s) still have missing files and the last ${stalls} wave(s) added nothing. Stop dispatching. Go to reduce-brief, and report this as PARTIAL, naming the missing files (see COVERAGE.md).`);
    }
    else {
        lines.push(`STATUS: INCOMPLETE — ${cov.incomplete.length} layer(s) have missing files. Next: next (then dispatch, then verify)`);
    }
    return lines.join('\n');
}
// ── briefs ────────────────────────────────────────────────────────────────────────────
const MAP_ENV = (referencesDir) => `## ENVIRONMENT — these lines override anything in the prompt below that conflicts\n` +
    `- You can only Read, Grep, Glob, Write and Edit. There is NO shell: ignore the command allow-list and forbidden-list, never run git or any command, and never modify source code.\n` +
    `- Framework files live in \`${norm(referencesDir)}\` (the "RULES_DIR" the prompt below refers to). Read \`07-issue-taxonomy.md\` there before reporting findings.\n` +
    `- No STYLESHEET PRIVILEGE CHECK section exists here: simply never open, search or document stylesheets (.css .scss .less) or other non-code assets.\n` +
    `- The orchestrator writes UNIT-COMPLETE.md and REMAINING.md itself. Do NOT write either. Ignore the checkpoint, incremental and resume instructions below; this brief IS your resume list.\n` +
    `- Your job is finished when EVERY file in the list below has its own ledger entry at the stated path. An entry counts only if it is real documentation (per-function rows, flaws or "none observed") — a title-only, "PENDING" or placeholder file counts as MISSING and the file will be sent back to you.\n` +
    `- Write each entry with Write at the exact ledger path given. Never write the text of a note that says content was "omitted" or "already applied" into a file.\n` +
    `- After the file entries, append the rows that apply to the fixed discovery notes (structure, database, auth, api, business-logic, frontend, integrations) as the prompt describes; create only those seven names.\n` +
    `- When done, reply with ONE line: how many files you documented and any you could not.\n`;
function writeLayerBrief(layer, todo, chunk, referencesDir, briefDir) {
    const mapBody = loadPromptBody(external_path_namespaceObject.join(referencesDir, '04-map-prompt-per-service.md'));
    if (!mapBody)
        return null;
    const batch = todo.slice(0, chunk);
    external_fs_namespaceObject.mkdirSync(external_path_namespaceObject.join(layer.outDir, 'file-ledger'), { recursive: true });
    external_fs_namespaceObject.mkdirSync(external_path_namespaceObject.join(layer.outDir, 'discovery'), { recursive: true });
    const have = layer.files.length - todo.length;
    const prompt = mapBody
        .replace(/\{\{UNIT_NAME\}\}/g, layer.name)
        .replace(/\{\{UNIT_PATH\}\}/g, norm(layer.path))
        .replace(/\{\{OUTPUT_DIR\}\}/g, norm(layer.outDir))
        .replace(/\{\{RULES_DIR\}\}/g, norm(referencesDir));
    const list = batch.map((f) => `- source: ${norm(external_path_namespaceObject.join(layer.base, f))}\n  ledger: ${norm(external_path_namespaceObject.join(layer.outDir, 'file-ledger', `${f}.md`))}`).join('\n');
    const text = `# Layer brief — ${layer.name}\n\n` +
        MAP_ENV(referencesDir) + '\n' +
        `## FILES YOU MUST DOCUMENT NOW (${batch.length} of ${todo.length} still missing in this layer; ${layer.files.length} in total)\n` +
        (have > 0 ? `Real entries for the other ${have} file(s) already exist — leave them alone.\n` : '') +
        `\n${list}\n\n` +
        `## THE SCAN PROMPT\n\n${prompt}\n\n` +
        `## REMINDER\nDocument every file listed above, each at its own ledger path. Do not write UNIT-COMPLETE.md or REMAINING.md. Reply with one line when done.\n`;
    // Briefs live with the run state, not in the docs: the layer folders hold documentation only.
    const file = external_path_namespaceObject.join(briefDir, `${layer.name.replace(/[^\w.-]+/g, '__')}.md`);
    external_fs_namespaceObject.mkdirSync(briefDir, { recursive: true });
    external_fs_namespaceObject.writeFileSync(file, text, 'utf-8');
    return { file, sent: batch.length };
}
function cmdNext(root, referencesDir, max = DEFAULT_WAVE, chunk = DEFAULT_CHUNK) {
    const plan = loadPlan(root);
    if (!plan)
        return 'ERROR: no plan found. Run: plan';
    const st = readJson(statePath(plan.root));
    if (st?.pendingWave) {
        return 'A WAVE IS ALREADY OUT — its subagents may still be working on those layers, and dispatching again would put two agents on the same files. Wait until every dispatched subagent has reported, then run: verify';
    }
    const cov = computeCoverage(plan);
    if (cov.incomplete.length === 0) {
        touchState(external_path_namespaceObject.resolve(root), {});
        return 'NO INCOMPLETE LAYERS. Run: verify';
    }
    touchState(external_path_namespaceObject.resolve(root), { pendingWave: true, waveAt: new Date().toISOString(), lastDone: cov.done });
    const lines = [];
    let n = 0;
    for (const { layer, todo } of cov.incomplete) {
        if (n >= max)
            break;
        const w = writeLayerBrief(layer, todo, chunk, referencesDir, external_path_namespaceObject.join(runDirOf(plan.root), 'briefs'));
        if (!w)
            return `ERROR: the MAP prompt was not found in ${referencesDir}`;
        lines.push(`LAYER ${layer.name} | ${todo.length}/${layer.files.length} missing, ${w.sent} in this brief | brief: ${norm(w.file)}`);
        n++;
    }
    const left = cov.incomplete.length - n;
    lines.push(`WAVE  ${n} layer(s) now${left > 0 ? `, ${left} more layer(s) after this wave` : ''}. Dispatch one layer-scanner subagent per LAYER line, all in parallel; each prompt: "Read <brief path> and follow it exactly." Then run: verify`);
    return lines.join('\n');
}
function cmdReduceBrief(root, referencesDir) {
    const plan = loadPlan(root);
    if (!plan)
        return 'ERROR: no plan found. Run: plan';
    const reduce = loadPromptBody(external_path_namespaceObject.join(referencesDir, '05-reduce-prompt-synthesis.md'));
    if (!reduce)
        return `ERROR: the REDUCE prompt was not found in ${referencesDir}`;
    const cov = computeCoverage(plan);
    const docDirs = plan.layers.map((l) => l.outDir).filter((d) => external_fs_namespaceObject.existsSync(d));
    const body = reduce
        .replace(/\{\{SCAN_ROOT\}\}/g, norm(plan.scanRoot))
        .replace(/\{\{UNIT_DOC_DIRS\}\}/g, docDirs.length ? docDirs.map((d) => `- ${norm(d)}/`).join('\n') : '- (none — no unit documentation exists yet)')
        .replace(/\{\{UNIT_LIST\}\}/g, plan.layers.map((l) => l.name).join(', '))
        .replace(/\{\{TEMPLATES\}\}/g, norm(external_path_namespaceObject.join(referencesDir, 'templates')))
        .replace(/\{\{RULES_DIR\}\}/g, norm(referencesDir));
    const homes = [...new Set(plan.layers.map((l) => l.home))];
    const text = `# Synthesis brief\n\n` +
        `## ENVIRONMENT — these lines override anything in the prompt below that conflicts\n` +
        `- You can only Read, Grep, Glob, Write and Edit. No shell. Never modify application source.\n` +
        `- GROUND TRUTH for completeness is the orchestrator's COVERAGE.md in each of these folders — trust it over any UNIT-COMPLETE.md or REMAINING.md:\n` +
        homes.map((h) => `  - ${norm(external_path_namespaceObject.join(h, 'COVERAGE.md'))}`).join('\n') + '\n' +
        `- Overall: ${cov.done}/${cov.total} source files documented (${pct(cov.done, cov.total)}%)${cov.incomplete.length ? ` — ${cov.incomplete.length} layer(s) INCOMPLETE; say so at the top of your summary and in the deployment-readiness verdict` : ''}.\n` +
        `- Write everything under ${norm(plan.scanRoot)}. Do not write UNIT-COMPLETE.md or REMAINING.md.\n` +
        `- When done, reply with 3-5 lines: deployment verdict, P0/P1/P2 counts, the path of MASTER-BUG-REGISTER.md.\n\n` +
        `## THE SYNTHESIS PROMPT\n\n${body}\n`;
    const file = external_path_namespaceObject.join(runDirOf(plan.root), 'REDUCE-BRIEF.md');
    external_fs_namespaceObject.mkdirSync(external_path_namespaceObject.dirname(file), { recursive: true });
    external_fs_namespaceObject.writeFileSync(file, text, 'utf-8');
    touchState(plan.root, { phase: 'reduce' });
    return `REDUCE BRIEF  ${norm(file)}\nDispatch ONE synthesizer subagent: "Read ${norm(file)} and follow it exactly." Then run: finish`;
}
function cmdFinish(root, force = false) {
    const plan = loadPlan(root);
    if (!plan)
        return 'ERROR: no plan found. Run: plan';
    const cov = computeCoverage(plan);
    const state = readJson(statePath(plan.root));
    const stalled = (state?.stalls ?? 0) >= MAX_STALLS;
    const register = external_path_namespaceObject.join(plan.scanRoot, 'MASTER-BUG-REGISTER.md');
    let findings = 0;
    try {
        findings = new Set(external_fs_namespaceObject.readFileSync(register, 'utf-8').match(/BUG-\d+/g) || []).size;
    }
    catch { /* none */ }
    const complete = cov.incomplete.length === 0;
    if (!complete && !stalled && !force) {
        return `NOT FINISHED — ${cov.incomplete.length} layer(s) still have missing files (${cov.done}/${cov.total}). Run: next, dispatch, verify. (If it truly cannot advance, verify reports STALLED.)`;
    }
    if (!external_fs_namespaceObject.existsSync(register) && !force) {
        return `NOT FINISHED — the synthesis has not produced ${norm(register)}. Run: reduce-brief, dispatch the synthesizer, then finish again.`;
    }
    touchState(plan.root, { active: false, phase: 'done' });
    const lines = [complete ? `DONE  complete — ${cov.done}/${cov.total} source files documented (100%).` : `DONE  PARTIAL — ${cov.done}/${cov.total} source files documented (${pct(cov.done, cov.total)}%); ${cov.incomplete.length} layer(s) have missing files.`];
    for (const { layer, todo } of cov.incomplete)
        lines.push(`  ✗ ${layer.name}: ${todo.length} missing`);
    lines.push(`COVERAGE.md  ${[...new Set(plan.layers.map((l) => norm(external_path_namespaceObject.join(l.home, 'COVERAGE.md'))))].join(', ')}`);
    lines.push(`BUG REGISTER  ${external_fs_namespaceObject.existsSync(register) ? `${norm(register)} (${findings} finding id(s))` : '(not written)'}`);
    if (!complete)
        lines.push('Run /validate-full again to continue: it keeps the real entries and redoes only the missing files.');
    return lines.join('\n');
}
function cmdAbort(root) {
    const state = touchState(external_path_namespaceObject.resolve(root), { active: false });
    return state ? 'ABORTED  the run is no longer guarded; documented files are kept.' : 'nothing to abort';
}
// ── Stop hook ─────────────────────────────────────────────────────────────────────────
/**
 * Decide whether the session may end. Returns a block reason, or null to allow. Inert unless a
 * run is active in `cwd` and was touched recently, so it never affects unrelated sessions.
 */
function guardDecision(cwd, scriptPath) {
    const root = external_path_namespaceObject.resolve(cwd);
    const state = readJson(statePath(root));
    if (!state || !state.active)
        return null;
    if (Date.now() - Date.parse(state.updatedAt) > STATE_STALE_MS)
        return null;
    const plan = loadPlan(root);
    if (!plan)
        return null;
    // A wave is out: the model is waiting for its subagents, not quitting.
    if (state.pendingWave && state.waveAt && Date.now() - Date.parse(state.waveAt) < WAVE_GRACE_MS)
        return null;
    if (state.blocks >= MAX_BLOCKS) {
        touchState(root, { active: false });
        return null;
    }
    const cov = computeCoverage(plan);
    const run = (c) => `node "${norm(scriptPath)}" ${c}`;
    let reason = null;
    const stalled = state.stalls >= MAX_STALLS;
    if (cov.incomplete.length > 0 && !stalled) {
        reason = (state.pendingWave ? `A wave was dispatched over ${Math.round((Date.now() - Date.parse(state.waveAt || state.updatedAt)) / 60000)} min ago. Make sure every subagent has reported (or failed), then run \`${run('verify')}\`. ` : '') + `validate-full is NOT finished: ${cov.done} of ${cov.total} source files have a real ledger entry; ${cov.incomplete.length} layer(s) still have missing files (${cov.incomplete.slice(0, 4).map((i) => `${i.layer.name}: ${i.todo.length}`).join(', ')}). ` +
            `Do not report this as done. Run \`${run('next')}\`, dispatch the layer-scanner subagents it lists, then \`${run('verify')}\`.`;
    }
    else if (state.phase !== 'done') {
        reason = state.phase === 'scan'
            ? `validate-full scan phase is over (${cov.done}/${cov.total} files documented) but the synthesis has not run. Run \`${run('reduce-brief')}\`, dispatch the synthesizer subagent, then \`${run('finish')}\`.`
            : `validate-full synthesis was started but not confirmed. Make sure the synthesizer finished, then run \`${run('finish')}\` and report its output.`;
    }
    if (reason)
        touchState(root, { blocks: state.blocks + 1 });
    return reason;
}

;// ./src/chat/validateMain.ts
/**
 * Entry point of plugins/villa-validate/skills/validate-full/scripts/validate.js.
 *
 *   node validate.js plan         [--root DIR]
 *   node validate.js next         [--root DIR] [--max N] [--chunk N]
 *   node validate.js verify       [--root DIR]
 *   node validate.js reduce-brief [--root DIR]
 *   node validate.js finish       [--root DIR] [--force]
 *   node validate.js abort        [--root DIR]
 *   node validate.js guard        (Stop hook: reads the hook JSON on stdin)
 *
 * --root defaults to the current directory. Framework prompts are read from ../references
 * next to this script (override with VILLA_VALIDATE_REFERENCES).
 */


function flag(args, name) {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
}
async function readStdin() {
    if (process.stdin.isTTY)
        return '';
    return new Promise((resolve) => {
        let data = '';
        process.stdin.setEncoding('utf-8');
        process.stdin.on('data', (c) => (data += c));
        process.stdin.on('end', () => resolve(data));
        process.stdin.on('error', () => resolve(data));
        setTimeout(() => resolve(data), 3000);
    });
}
async function main() {
    const [cmd, ...rest] = process.argv.slice(2);
    const root = external_path_namespaceObject.resolve(flag(rest, '--root') || process.cwd());
    const references = process.env.VILLA_VALIDATE_REFERENCES || external_path_namespaceObject.resolve(__dirname, '..', 'references');
    const num = (v, d) => (v && Number(v) > 0 ? Math.floor(Number(v)) : d);
    switch (cmd) {
        case 'plan':
            console.log(cmdPlan(root));
            break;
        case 'next':
            console.log(cmdNext(root, references, num(flag(rest, '--max'), DEFAULT_WAVE), num(flag(rest, '--chunk'), DEFAULT_CHUNK)));
            break;
        case 'verify':
            console.log(cmdVerify(root));
            break;
        case 'reduce-brief':
            console.log(cmdReduceBrief(root, references));
            break;
        case 'finish':
            console.log(cmdFinish(root, rest.includes('--force')));
            break;
        case 'abort':
            console.log(cmdAbort(root));
            break;
        case 'guard': {
            // A hook must never crash the session: any problem means "allow".
            try {
                let input = {};
                try {
                    input = JSON.parse(await readStdin() || '{}');
                }
                catch { /* no input */ }
                const reason = guardDecision(input.cwd || process.cwd(), __filename);
                if (reason)
                    console.log(JSON.stringify({ decision: 'block', reason }));
            }
            catch { /* allow */ }
            break;
        }
        default:
            console.log('usage: validate.js <plan|next|verify|reduce-brief|finish|abort|guard> [--root DIR] [--max N] [--chunk N] [--force]');
            process.exitCode = cmd ? 2 : 0;
    }
}
main().catch((e) => { console.error(String(e && e.message || e)); process.exitCode = 1; });

/******/ })()
;