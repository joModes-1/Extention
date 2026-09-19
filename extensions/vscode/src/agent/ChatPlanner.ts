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

const SOURCE_EXTS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
  '.py', '.java', '.go', '.rs', '.rb', '.php', '.cs', '.cpp', '.c', '.h',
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

/** Files matching include extensions/patterns (e.g. "*.ts"), capped. */
export function filterByPatterns(files: string[], patterns?: string[]): string[] {
  if (!patterns || patterns.length === 0) return files;
  const exts = patterns
    .map((p) => p.trim().replace(/^\*/, '').toLowerCase())
    .filter(Boolean);
  return files.filter((f) => exts.some((e) => f.toLowerCase().endsWith(e)));
}

/**
 * Git-changed files relative to repo root, that still exist.
 *
 * "Changed" is ambiguous between two real intents, and they need different git
 * commands: "review my changes" means uncommitted work (working tree + staged
 * vs HEAD), while "review the files in my last commit" means a commit that is
 * already recorded and therefore has ZERO diff against HEAD — `git diff HEAD`
 * correctly returns nothing for it, which then reads as "no files found" and
 * silently mis-fires. `lastCommit: true` switches to `git show`, which lists
 * exactly the files that commit touched regardless of working-tree state.
 */
export function gitChangedFiles(root: string, lastCommit = false): string[] {
  try {
    let combined: string;
    if (lastCommit) {
      combined = execSync('git show --name-only --pretty=format: HEAD', { cwd: root, encoding: 'utf-8' });
    } else {
      const out = execSync('git diff --name-only HEAD', { cwd: root, encoding: 'utf-8' });
      const staged = execSync('git diff --name-only --cached', { cwd: root, encoding: 'utf-8' });
      combined = `${out}\n${staged}`;
    }
    const set = new Set(
      combined
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
    );
    return [...set].filter((f) => {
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
const GIT_WORDS = ['git', 'changed', 'staged', 'diff', 'uncommitted', 'modified files'];

/** Deterministic intent parsing — no AI required (CLI ChatAgent.planHeuristic). */
export function planHeuristic(message: string, candidateFiles: string[] = []): ChatPlan {
  const lower = message.toLowerCase();

  if (GIT_WORDS.some((w) => lower.includes(w))) {
    const reply = LAST_COMMIT_WORDS.test(message) ? 'Reviewing the files from that commit…' : 'Reviewing your changed files…';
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

// "last commit" / "1st commit" / "previous commit" phrasing — the user means a
// commit that is already recorded, not their current uncommitted work. Checked
// against the ORIGINAL message (not just the planner's scope) because both the
// AI planner and the heuristic fallback return the same flat 'git-changed'
// scope for either meaning; only the wording tells them apart.
const LAST_COMMIT_WORDS = /\b(last|latest|previous|prior|1st|first)\s+commit\b|\bcommit\s+(before|prior)\b/i;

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
      return { targets: gitChangedFiles(root, LAST_COMMIT_WORDS.test(message)), missing: [] };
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

export { PROJECT_FILE_CAP };
