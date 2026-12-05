import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';

/**
 * Chat review planner — a faithful PORT of the CLI's chat brain
 * (apps/cli/src/agent/ChatAgent.ts + apps/cli/src/agent/fileScan.ts +
 * the resolveTargets() in apps/cli/src/commands/chat.ts).
 *
 * The extension chat must decide WHAT to review exactly like the CLI does:
 *   1. parse the message into a {scope, paths, patterns} plan
 *   2. expand that plan into concrete relative file paths
 *   3. (the caller) read each file and submit its CONTENT to the API
 *
 * The heuristic planner here mirrors ChatAgent.planHeuristic — including
 * pickFile() for "pick a file of your choice". When the user is logged in, the
 * caller can ask the backend planner first (ValidationClient.plan) and fall
 * back to this; the shapes are identical.
 */

export type PlanScope = 'file' | 'files' | 'project' | 'git-changed' | 'none';

export interface ChatPlan {
  scope: PlanScope;
  paths?: string[];
  patterns?: string[];
  reply: string;
}

// ── fileScan port ───────────────────────────────────────────────────────────

export const SOURCE_EXTS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
  '.py', '.java', '.go', '.rs', '.rb', '.php', '.cs', '.cpp', '.c', '.h',
  // Single-file-component and mobile sources. Without these, a Vue/Nuxt or
  // Svelte frontend is invisible BOTH to the candidate list handed to the
  // planner and to git-changed results — so on a .vue-heavy repo "review my
  // changes" resolved zero files and the review stopped without saying why.
  '.vue', '.svelte', '.kt', '.swift', '.scala',
]);

export const SKIP_DIRS = new Set([
  'node_modules', 'dist', 'build', '.git', 'coverage', '.next', 'out', '.turbo', 'vendor',
  'cline-main', 'scan-results', 'dist-autofix', 'logs',
  // Framework-generated output, not source. Laravel's storage/ holds compiled Blade views
  // and framework cache (59 .php files in a typical app) — documenting them produces
  // findings about generated code that no one can act on. .nuxt is the Nuxt build.
  'storage', '.nuxt', '.idea', '.vscode', '_ipynb_checkpoints',
]);

/** Recursively list source files under `root` (relative POSIX-style paths). */
export function scanSourceFiles(root: string, limit = 400): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    if (out.length >= limit) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= limit) return;
      if (entry.name.startsWith('.') && entry.name !== '.') {
        if (entry.isDirectory()) continue;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(full);
      } else if (entry.isFile() && SOURCE_EXTS.has(path.extname(entry.name).toLowerCase())) {
        out.push(path.relative(root, full).split(path.sep).join('/'));
      }
    }
  };
  walk(root);
  return out;
}

/** A glob ("*.ts", "**\/*.js", "src/**", "src/*.vue") as a case-insensitive regex. */
function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        // "**/" matches zero or more directories; a bare "**" matches anything.
        if (glob[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else {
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
export function filterByPatterns(files: string[], patterns?: string[]): string[] {
  const globs = (patterns || []).map((p) => p.trim().replace(/\\/g, '/').replace(/^\.\//, '')).filter(Boolean);
  if (globs.length === 0) return files;
  if (globs.some((g) => /^(\*\*\/)*\*{1,2}(\.\*)?$/.test(g))) return files;   // "*", "**", "**/*", "*.*"
  const matchers = globs.map((g) => ({ re: globToRegExp(g), byName: !g.includes('/') }));
  return files.filter((f) => matchers.some(({ re, byName }) => re.test(byName ? f.split('/').pop() || f : f)));
}

const MAX_COMMIT_LOOKBACK = 20;
const DEFAULT_RECENT_COMMITS = 3;
const WORD_NUMBERS: Record<string, number> = {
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
export function parseCommitScope(message: string): number {
  const lower = message.toLowerCase();
  if (!/\bcommits?\b/.test(lower)) return 0;

  // "last 3 commits" / "previous two commits" / "past 5 commits"
  const counted = lower.match(
    /\b(?:last|latest|previous|prior|past|recent|final)\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+commits?\b/,
  );
  if (counted) {
    const n = WORD_NUMBERS[counted[1]] ?? parseInt(counted[1], 10);
    if (Number.isFinite(n) && n > 0) return Math.min(n, MAX_COMMIT_LOOKBACK);
  }

  // A bare count: "3 commits", "my 2 commits"
  const bare = lower.match(/\b(\d{1,2})\s+commits?\b/);
  if (bare) {
    const n = parseInt(bare[1], 10);
    if (n > 0) return Math.min(n, MAX_COMMIT_LOOKBACK);
  }

  // "the commit before/prior" — include HEAD and its parent so the one they
  // mean is definitely in range. Checked BEFORE the singular case below, which
  // would otherwise swallow it on the leading "the commit".
  if (/\bcommit\s+(before|prior)\b/.test(lower)) return 2;

  // Singular with no count: "my last commit", "the previous commit"
  if (/\b(last|latest|previous|prior|recent|this|my|the)\s+commit\b/.test(lower)) return 1;

  // Plural with no number at all: "review my commits", "recent commits".
  if (/\bcommits\b/.test(lower)) return DEFAULT_RECENT_COMMITS;

  return 1;
}

/** Human label for a commit scope, for chat messages. */
export function commitScopeLabel(commits: number): string {
  if (commits <= 0) return 'your uncommitted changes';
  return commits === 1 ? 'your last commit' : `your last ${commits} commits`;
}

/** Raw (unfiltered) file names for a commit scope. Empty array on git failure. */
function rawGitFiles(root: string, commits: number): string[] | null {
  try {
    let combined: string;
    if (commits > 0) {
      // `git log --name-only -n N` rather than `HEAD~N..HEAD`: a repo with
      // fewer than N commits still works instead of failing with
      // "unknown revision".
      combined = execSync(
        `git log --name-only --pretty=format: -n ${Math.max(1, Math.floor(commits))} HEAD`,
        // stdio: git's own "fatal: not a git repository" would otherwise leak
        // to the extension host's stderr on every non-repo folder.
        { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] },
      );
    } else {
      const out = execSync('git diff --name-only HEAD', { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
      const staged = execSync('git diff --name-only --cached', { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
      combined = `${out}\n${staged}`;
    }
    return [...new Set(combined.split('\n').map((s) => s.trim()).filter(Boolean))];
  } catch {
    return null;
  }
}

/**
 * Explain, in one sentence the user can act on, why a git-scoped review found
 * nothing to review. Replaces the old behaviour of echoing the planner's
 * "Reviewing your last 3 commits…" acknowledgement and then silently stopping.
 */
export function describeEmptyGitScope(root: string, message: string): string {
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
  const counts = new Map<string, number>();
  for (const f of present) {
    const ext = path.extname(f).toLowerCase() || '(no extension)';
    if (!SOURCE_EXTS.has(ext)) counts.set(ext, (counts.get(ext) ?? 0) + 1);
  }
  const breakdown = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([ext, n]) => `${n} ${ext}`)
    .join(', ');

  const parts = [
    `${label[0].toUpperCase()}${label.slice(1)} touched ${files.length} file(s), but none of them are source files I can review`,
  ];
  if (breakdown) parts.push(` (${breakdown})`);
  if (deleted > 0) parts.push(`${breakdown ? ',' : ''} and ${deleted} were deleted`);
  parts.push('. Name a file directly, or say "review the whole project".');
  return parts.join('');
}

/**
 * Files for a git scope, filtered to reviewable source files that still exist.
 * `commits` is 0 for uncommitted work, or N for the last N commits.
 */
export function gitChangedFiles(root: string, commits = 0): string[] {
  try {
    const all = rawGitFiles(root, commits);
    if (all === null) return [];
    return all.filter((f) => {
      const ext = path.extname(f).toLowerCase();
      return SOURCE_EXTS.has(ext) && fs.existsSync(path.resolve(root, f));
    });
  } catch {
    return [];
  }
}

/** Resolve user-supplied path tokens to existing files (exact / dir / suffix match). */
export function resolvePaths(
  root: string,
  tokens: string[],
  known: string[],
): { resolved: string[]; missing: string[] } {
  const resolved: string[] = [];
  const missing: string[] = [];
  for (const raw of tokens) {
    const token = raw.trim().replace(/^["'`]|["'`]$/g, '');
    if (!token) continue;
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
    const match = known.find(
      (k) =>
        k.toLowerCase() === norm ||
        k.toLowerCase().endsWith('/' + norm) ||
        path.basename(k).toLowerCase() === path.basename(norm),
    );
    if (match) resolved.push(match);
    else missing.push(token);
  }
  return { resolved: [...new Set(resolved)], missing };
}

// ── ChatAgent.planHeuristic port ─────────────────────────────────────────────

const PROJECT_WORDS = ['project', 'whole', 'entire', 'everything', 'all files', 'codebase', 'repo', 'repository'];
// 'commit' matters: without it the heuristic fallback (used whenever the
// backend planner is unreachable or returns fallback:true) classified
// "review my last 3 commits" as scope 'none' and never reviewed anything.
const GIT_WORDS = ['git', 'changed', 'staged', 'diff', 'uncommitted', 'modified files', 'commit'];

/** Deterministic intent parsing — no AI required (CLI ChatAgent.planHeuristic). */
export function planHeuristic(message: string, candidateFiles: string[] = []): ChatPlan {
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
    reply:
      'Tell me what to review — a file (e.g. `src/auth.ts`), a few comma-separated files, `the whole project`, `changed files`, or just say `pick a file`.',
  };
}

function isChooseIntent(lower: string): boolean {
  return /\b(choose|pick|select|surprise me|any file|some file|a file|new file|you (choose|pick|decide|select))\b/.test(
    lower,
  );
}

/** Pick a source file from candidates. Prefers app/src code; varies per phrasing. */
function pickFile(message: string, candidates: string[]): string {
  const preferred = candidates.filter((f) => !/(^|\/)(index|main|config|types?)\.[a-z]+$/i.test(f));
  const pool = preferred.length ? preferred : candidates;
  const idx = (message.length * 7 + pool.length) % pool.length;
  return pool[idx];
}

function extractPaths(message: string): string[] {
  const tokens = message
    .split(/[\s,]+/)
    .map((t) => t.replace(/^["'`]|["'`:]$/g, '').trim())
    .filter(Boolean);
  return tokens.filter((t) => /\.[a-z]{1,5}$/i.test(t) || t.includes('/') || t.includes('\\'));
}

function extractPatterns(message: string): string[] | undefined {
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
export function resolveTargets(
  plan: ChatPlan,
  root: string,
  known: string[],
  message = '',
): { targets: string[]; missing: string[] } {
  switch (plan.scope) {
    case 'none':
      return { targets: [], missing: [] };
    case 'git-changed':
      return { targets: gitChangedFiles(root, parseCommitScope(message)), missing: [] };
    case 'project': {
      let targets = filterByPatterns(known, plan.patterns);
      if (targets.length > PROJECT_FILE_CAP) targets = targets.slice(0, PROJECT_FILE_CAP);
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
export function applyCommitOverride(plan: ChatPlan, message: string): ChatPlan {
  if (plan.scope !== 'none') return plan;
  const commits = parseCommitScope(message);
  if (commits <= 0) return plan;
  if (!/\b(review|check|audit|analy[sz]e|inspect|go through|look at|explain)\b/i.test(message)) return plan;
  return {
    scope: 'git-changed',
    reply: `Reviewing the files from ${commitScopeLabel(commits)}…`,
  };
}

export { PROJECT_FILE_CAP };
