import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';

const SOURCE_EXTS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
  '.py', '.java', '.go', '.rs', '.rb', '.php', '.cs', '.cpp', '.c', '.h',
]);

const SKIP_DIRS = new Set([
  'node_modules', 'dist', 'build', '.git', 'coverage', '.next', 'out', '.turbo', 'vendor',
  // Cloned/generated trees that are NOT the user's code to review. Without
  // these, the 400-file cap fills up with the Cline clone (~200 files) and
  // generated docs, crowding out the user's actual project files.
  'cline-main', 'scan-results', 'dist-autofix', 'logs',
]);

/**
 * Recursively list source files under `root` (relative POSIX-style paths).
 * Bounded by `limit` to keep the prompt + scan cheap.
 */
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

/** Git-changed files (working tree + staged) relative to repo root, that still exist. */
export function gitChangedFiles(root: string): string[] {
  try {
    const out = execSync('git diff --name-only HEAD', { cwd: root, encoding: 'utf-8' });
    const staged = execSync('git diff --name-only --cached', { cwd: root, encoding: 'utf-8' });
    const set = new Set(
      `${out}\n${staged}`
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

/**
 * Resolve a list of user-supplied path tokens to existing files. Tries the
 * exact path first, then a basename / suffix match against the scanned file
 * list (so "auth.ts" resolves to "src/auth.ts").
 */
export function resolvePaths(root: string, tokens: string[], known: string[]): { resolved: string[]; missing: string[] } {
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
    // A DIRECTORY token (e.g. "temp-test" or a full path to a folder) → expand
    // to the source files directly inside it. Lets "review the temp-test folder"
    // work without the user naming each file.
    if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
      for (const f of scanSourceFiles(abs, 50)) {
        resolved.push(path.relative(root, path.resolve(abs, f)).split(path.sep).join('/'));
      }
      continue;
    }
    // A folder named only by its basename (not a real path from root): match it
    // against known dirs and expand.
    const asDir = known.filter((k) => k.split('/').includes(token));
    if (asDir.length > 0) {
      resolved.push(...asDir);
      continue;
    }
    const norm = token.split(path.sep).join('/').toLowerCase();
    const match = known.find(
      (k) => k.toLowerCase() === norm || k.toLowerCase().endsWith('/' + norm) || path.basename(k).toLowerCase() === path.basename(norm),
    );
    if (match) resolved.push(match);
    else missing.push(token);
  }
  return { resolved: [...new Set(resolved)], missing };
}
