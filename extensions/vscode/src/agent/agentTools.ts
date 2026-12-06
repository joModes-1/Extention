/**
 * Villa's own file tools: what the agent can do to the repository. Free of `vscode` so the
 * tests (test/villaAgent.test.ts, test/agent.live.test.ts) run this exact code.
 *
 * Every path is resolved inside one root, and every write goes through a policy check, so a
 * scan can be limited to its scan-results/ output and can never touch source files. There is
 * deliberately no shell tool: reading and writing files is all validation and fixing need.
 */
import * as fs from 'fs';
import * as path from 'path';

export interface ToolPolicy {
    /** Repository root. Every path the model gives is resolved inside it. */
    root: string;
    /** May the agent write this file? `rel` is the root-relative path with forward slashes. */
    canWrite: (rel: string) => boolean;
    /** Shown to the model when a write is refused, so it can correct course. */
    writeDeniedHint?: string;
    /** Extra folders the agent may READ (never write), e.g. Villa's rule docs. Absolute paths. */
    readRoots?: string[];
}

export interface ToolOutcome {
    ok: boolean;
    /** What goes back to the model. */
    output: string;
    /** One line for the user, like "read src/a.ts". */
    summary: string;
    /** Set for a file that was read, or written / edited. */
    read?: string;
    /** Every file a batch read covered. */
    reads?: string[];
    wrote?: string;
}

/** Folders that are never listed or searched: generated, vendored or VCS data. */
const SKIP_DIRS = new Set([
    'node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', '.turbo', 'coverage',
    '.vscode-test', 'vendor', '__pycache__', '.venv', 'venv', '.idea', '.cache', 'target',
]);
const MAX_READ_CHARS = 60_000;
const MAX_LIST_ENTRIES = 400;
const MAX_SEARCH_HITS = 80;
const MAX_SEARCH_FILE_BYTES = 1_000_000;

/** The tools as JSON Schema, for native tool calling. */
export const TOOL_DEFINITIONS = [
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

export const TOOL_NAMES = TOOL_DEFINITIONS.map((t) => t.name);

/**
 * Names small models (and prompts written for other agents) use for the same tools.
 * Normalised: lower case, no separators.
 */
const TOOL_ALIASES: Record<string, string> = {
    listfiles: 'list_files', list: 'list_files', ls: 'list_files', listdir: 'list_files', listdirectory: 'list_files', dir: 'list_files',
    readfiles: 'read_files', readmultiplefiles: 'read_files', readmany: 'read_files', batchread: 'read_files',
    readfile: 'read_file', read: 'read_file', openfile: 'read_file', view: 'read_file', viewfile: 'read_file', cat: 'read_file', getfile: 'read_file',
    searchfiles: 'search_files', search: 'search_files', grep: 'search_files', find: 'search_files', findinfiles: 'search_files', searchcode: 'search_files',
    writefile: 'write_file', write: 'write_file', writetofile: 'write_file', createfile: 'write_file', savefile: 'write_file', create: 'write_file', newfile: 'write_file',
    editfile: 'edit_file', edit: 'edit_file', replaceinfile: 'edit_file', strreplace: 'edit_file', strreplacebasededittool: 'edit_file', applydiff: 'edit_file', applyedit: 'edit_file', modifyfile: 'edit_file', replace: 'edit_file', patch: 'edit_file', updatefile: 'edit_file',
    finish: 'finish', done: 'finish', complete: 'finish', attemptcompletion: 'finish', submit: 'finish', submitandexit: 'finish', taskcomplete: 'finish', end: 'finish',
};

export function canonicalToolName(name: string): string | null {
    const raw = String(name || '').trim();
    if (TOOL_NAMES.includes(raw)) return raw;
    const key = raw.toLowerCase().replace(/[^a-z]/g, '');
    return TOOL_ALIASES[key] || null;
}

/** Argument names small models use, mapped to ours. */
const ARG_ALIASES: Record<string, string> = {
    file: 'path', filepath: 'path', filename: 'path', file_path: 'path', target_file: 'path', dir: 'path', directory: 'path', folder: 'path', relative_path: 'path', uri: 'path',
    text: 'content', contents: 'content', data: 'content', body: 'content', file_content: 'content', code: 'content',
    old_str: 'old', old_string: 'old', old_text: 'old', oldtext: 'old', search: 'old', find: 'old', original: 'old', from: 'old', target: 'old',
    new_str: 'new', new_string: 'new', new_text: 'new', newtext: 'new', replacement: 'new', replace: 'new', to: 'new', updated: 'new',
    query: 'pattern', regex: 'pattern', term: 'pattern', keyword: 'pattern', file_pattern: 'glob', include: 'glob',
    result: 'summary', message: 'summary', answer: 'summary',
    start: 'start_line', from_line: 'start_line', offset: 'start_line', end: 'end_line', to_line: 'end_line',
};

export function normalizeArgs(args: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(args || {})) {
        const key = k in ARG_ALIASES && !(ARG_ALIASES[k] in (args || {})) ? ARG_ALIASES[k] : k;
        out[key] = v;
    }
    return out;
}

/** Resolve a model-supplied path inside the root. Rejects anything that escapes it. */
export function resolveInRoot(root: string, p: unknown): { abs: string; rel: string } | { error: string } {
    let s = String(p ?? '').trim().replace(/^["'`]+|["'`]+$/g, '');
    if (!s) s = '.';
    s = s.replace(/\\/g, '/');
    const rootAbs = path.resolve(root);
    let abs: string;
    if (path.isAbsolute(s) || /^[a-zA-Z]:\//.test(s)) {
        abs = path.resolve(s);
        // "/src/a.ts" from a model usually means root-relative, not the drive root.
        if (!isInside(rootAbs, abs) && s.startsWith('/') && !/^[a-zA-Z]:/.test(s)) abs = path.resolve(rootAbs, s.replace(/^\/+/, ''));
    } else {
        abs = path.resolve(rootAbs, s.replace(/^\.\/+/, ''));
    }
    if (!isInside(rootAbs, abs)) return { error: `Path "${String(p)}" is outside the repository. Use a path relative to the repository root.` };
    const rel = path.relative(rootAbs, abs).replace(/\\/g, '/') || '.';
    return { abs, rel };
}

/**
 * Resolve a path for reading: inside the root first, else inside one of policy.readRoots
 * (absolute paths only). Files there are reported by their absolute path.
 */
export function resolveForRead(policy: ToolPolicy, p: unknown): { abs: string; rel: string } | { error: string } {
    const r = resolveInRoot(policy.root, p);
    if (!('error' in r) || !policy.readRoots?.length) return r;
    const s = String(p ?? '').trim().replace(/^["'`]+|["'`]+$/g, '').replace(/\\/g, '/');
    if (!path.isAbsolute(s) && !/^[a-zA-Z]:\//.test(s)) return r;
    const abs = path.resolve(s);
    for (const extra of policy.readRoots) {
        if (isInside(path.resolve(extra), abs)) return { abs, rel: abs.replace(/\\/g, '/') };
    }
    return r;
}

function isInside(root: string, abs: string): boolean {
    const r = path.relative(root, abs);
    return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
}

function isProbablyBinary(buf: Buffer): boolean {
    const n = Math.min(buf.length, 8000);
    for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
    return false;
}

function globToRegExp(glob: string): RegExp {
    const esc = glob.trim().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '.').replace(/\u0000/g, '.*');
    return new RegExp(`(^|/)${esc}$`, 'i');
}

// ── edit matching ─────────────────────────────────────────────────────────────

export interface EditResult { ok: boolean; content?: string; method?: string; error?: string }

/**
 * Replace `oldText` with `newText` in `content`, forgiving the ways small models get `old`
 * slightly wrong: CRLF vs LF, different indentation or trailing spaces, and line-number
 * prefixes copied from a numbered view. A unique match is required unless `replaceAll`.
 */
export function applyEdit(content: string, oldText: string, newText: string, replaceAll = false): EditResult {
    const eol = /\r\n/.test(content) ? '\r\n' : '\n';
    const text = content.replace(/\r\n/g, '\n');
    let oldN = String(oldText ?? '').replace(/\r\n/g, '\n');
    const newN = String(newText ?? '').replace(/\r\n/g, '\n');
    if (!oldN.trim()) return { ok: false, error: '"old" is empty. To create or fully replace a file, use write_file.' };

    const attempt = (needle: string): EditResult | null => {
        // 1. Exact text.
        const count = countOccurrences(text, needle);
        if (count === 1 || (count > 1 && replaceAll)) {
            const out = replaceAll ? text.split(needle).join(newN) : text.replace(needle, () => newN);
            return { ok: true, content: out.replace(/\n/g, eol), method: 'exact' };
        }
        if (count > 1) return { ok: false, error: `"old" appears ${count} times in the file. Include more surrounding lines so it is unique, or set replace_all to true.` };
        // 2. Same lines, ignoring indentation and trailing spaces.
        const fuzzy = replaceByTrimmedLines(text, needle, newN, replaceAll);
        if (fuzzy) return fuzzy.ok ? { ...fuzzy, content: fuzzy.content!.replace(/\n/g, eol) } : fuzzy;
        return null;
    };

    const first = attempt(oldN);
    if (first) return first;
    // 3. Line numbers copied from a numbered listing ("12: foo", "12\tfoo", "12 | foo").
    const stripped = oldN.split('\n').map((l) => l.replace(/^\s*\d+\s*(?:[:|\t]|->)\s?/, '')).join('\n');
    if (stripped !== oldN) {
        const second = attempt(stripped);
        if (second) return second;
    }
    oldN = oldN.trim();
    return { ok: false, error: `Could not find "old" in the file.${closestHint(text, oldN)} Read the file again and copy "old" exactly.` };
}

function countOccurrences(hay: string, needle: string): number {
    if (!needle) return 0;
    let n = 0;
    for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + needle.length)) n++;
    return n;
}

function replaceByTrimmedLines(text: string, oldN: string, newN: string, replaceAll: boolean): EditResult | null {
    const lines = text.split('\n');
    const oldLines = trimBlankEdges(oldN.split('\n'));
    if (!oldLines.length) return null;
    const want = oldLines.map((l) => l.trim());
    const matches: number[] = [];
    for (let i = 0; i + want.length <= lines.length; i++) {
        let hit = true;
        for (let j = 0; j < want.length; j++) {
            if (lines[i + j].trim() !== want[j]) { hit = false; break; }
        }
        if (hit) { matches.push(i); i += want.length - 1; }
    }
    if (!matches.length) return null;
    if (matches.length > 1 && !replaceAll) return { ok: false, error: `"old" matches ${matches.length} places in the file. Include more surrounding lines so it is unique, or set replace_all to true.` };
    // Re-indent the new text by however much the file's indentation differs from the model's.
    const newLines = trimBlankEdges(newN.split('\n'));
    for (const start of [...matches].reverse()) {
        const fileIndent = lines[start].match(/^\s*/)![0];
        const modelIndent = oldLines[0].match(/^\s*/)![0];
        const adjusted = newLines.map((l) => {
            if (!l.trim()) return l;
            if (modelIndent && l.startsWith(modelIndent)) return fileIndent + l.slice(modelIndent.length);
            return fileIndent.length > modelIndent.length ? fileIndent.slice(modelIndent.length) + l : l;
        });
        lines.splice(start, want.length, ...adjusted);
    }
    return { ok: true, content: lines.join('\n'), method: 'whitespace-insensitive' };
}

function trimBlankEdges(lines: string[]): string[] {
    let a = 0;
    let b = lines.length;
    while (a < b && !lines[a].trim()) a++;
    while (b > a && !lines[b - 1].trim()) b--;
    return lines.slice(a, b);
}

/** Show the model the file lines that best match the first line of its "old" text. */
function closestHint(text: string, oldN: string): string {
    const firstLine = oldN.split('\n').map((l) => l.trim()).find(Boolean);
    if (!firstLine) return '';
    const words = firstLine.split(/\W+/).filter((w) => w.length > 2);
    if (!words.length) return '';
    const lines = text.split('\n');
    let best = -1;
    let bestScore = 0;
    lines.forEach((l, i) => {
        const score = words.filter((w) => l.includes(w)).length;
        if (score > bestScore) { best = i; bestScore = score; }
    });
    if (best < 0) return '';
    const from = Math.max(0, best - 2);
    const snippet = lines.slice(from, Math.min(lines.length, best + 4)).join('\n');
    return ` The closest text in the file (around line ${best + 1}) is:\n${snippet}\n`;
}

/** Parse a Cline-style SEARCH/REPLACE diff ("------- SEARCH … ======= … +++++++ REPLACE"). */
export function parseSearchReplaceBlocks(diff: string): Array<{ old: string; new: string }> {
    const blocks: Array<{ old: string; new: string }> = [];
    const re = /(?:^|\n)[-<]{3,}\s*SEARCH\s*\n([\s\S]*?)\n={3,}\s*\n([\s\S]*?)\n?[+>]{3,}\s*REPLACE/g;
    for (let m = re.exec(diff); m; m = re.exec(diff)) blocks.push({ old: m[1], new: m[2] });
    return blocks;
}

// ── the tools ─────────────────────────────────────────────────────────────────

/** Run one tool. Never throws: problems come back as an error message the model can act on. */
export function runTool(name: string, rawArgs: Record<string, unknown>, policy: ToolPolicy): ToolOutcome {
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
    } catch (err: any) {
        return { ok: false, output: `Error: ${err?.message || err}`, summary: `${name} failed` };
    }
}

function listFiles(args: Record<string, unknown>, policy: ToolPolicy): ToolOutcome {
    const r = resolveForRead(policy, args.path ?? '.');
    if ('error' in r) return { ok: false, output: r.error, summary: 'list (bad path)' };
    if (!fs.existsSync(r.abs)) return { ok: false, output: `No such directory: ${r.rel}`, summary: `list ${r.rel} (missing)` };
    if (!fs.statSync(r.abs).isDirectory()) return { ok: false, output: `${r.rel} is a file, not a directory. Use read_file.`, summary: `list ${r.rel}` };
    const depth = Math.max(1, Math.min(6, Number(args.depth) || (args.recursive === true ? 4 : 2)));
    const out: string[] = [];
    let truncated = false;
    const walk = (dir: string, prefix: string, level: number) => {
        let entries: fs.Dirent[];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        entries.sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
        for (const e of entries) {
            if (out.length >= MAX_LIST_ENTRIES) { truncated = true; return; }
            const rel = prefix ? `${prefix}/${e.name}` : e.name;
            if (e.isDirectory()) {
                if (SKIP_DIRS.has(e.name)) continue;
                out.push(`${rel}/`);
                if (level < depth) walk(path.join(dir, e.name), rel, level + 1);
            } else if (e.isFile()) {
                let size = 0;
                try { size = fs.statSync(path.join(dir, e.name)).size; } catch { /* ignore */ }
                out.push(`${rel} (${size} bytes)`);
            }
        }
    };
    walk(r.abs, r.rel === '.' ? '' : r.rel, 1);
    const note = truncated ? `\n… listing stopped at ${MAX_LIST_ENTRIES} entries. List a subdirectory to see more.` : '';
    return { ok: true, output: (out.join('\n') || '(empty directory)') + note, summary: `listed ${r.rel}` };
}

function readFile(args: Record<string, unknown>, policy: ToolPolicy): ToolOutcome {
    const r = resolveForRead(policy, args.path);
    if ('error' in r) return { ok: false, output: r.error, summary: 'read (bad path)' };
    if (!fs.existsSync(r.abs)) return { ok: false, output: `No such file: ${r.rel}. Use list_files to find the right path.`, summary: `read ${r.rel} (missing)` };
    if (fs.statSync(r.abs).isDirectory()) return { ok: false, output: `${r.rel} is a directory. Use list_files.`, summary: `read ${r.rel}` };
    const buf = fs.readFileSync(r.abs);
    if (isProbablyBinary(buf)) return { ok: false, output: `${r.rel} is a binary file and cannot be read as text.`, summary: `read ${r.rel} (binary)` };
    const lines = buf.toString('utf-8').replace(/\r\n/g, '\n').split('\n');
    const start = Math.max(1, Math.floor(Number(args.start_line) || 1));
    let end = Math.min(lines.length, Math.floor(Number(args.end_line) || lines.length));
    let body = lines.slice(start - 1, end).join('\n');
    let more = '';
    if (body.length > MAX_READ_CHARS) {
        // Cut on a line boundary and say exactly where to continue.
        let used = 0;
        let i = start - 1;
        for (; i < end && used + lines[i].length + 1 <= MAX_READ_CHARS; i++) used += lines[i].length + 1;
        end = Math.max(start, i);
        body = lines.slice(start - 1, end).join('\n');
        more = `\n… [file continues: call read_file with start_line=${end + 1} to read lines ${end + 1}-${lines.length}]`;
    }
    const range = start > 1 || end < lines.length ? ` lines ${start}-${end} of ${lines.length}` : ` (${lines.length} lines)`;
    return { ok: true, output: `File: ${r.rel}${range}\n${body}${more}`, summary: `read ${r.rel}`, read: r.rel };
}

/** Batch read: one round trip for many files, within a total budget. */
function readFiles(args: Record<string, unknown>, policy: ToolPolicy): ToolOutcome {
    const raw = Array.isArray(args.paths) ? args.paths : typeof args.paths === 'string' ? String(args.paths).split(/[,\n]/) : args.path ? [args.path] : [];
    const paths = raw.map((p) => String(p).trim()).filter(Boolean).slice(0, 40);
    if (!paths.length) return { ok: false, output: 'read_files needs "paths": an array of file paths.', summary: 'read_files (no paths)' };
    const parts: string[] = [];
    const readList: string[] = [];
    let used = 0;
    const skipped: string[] = [];
    for (const p of paths) {
        if (used >= MAX_READ_CHARS * 2) { skipped.push(p); continue; }
        const one = readFile({ path: p }, policy);
        parts.push(one.output);
        used += one.output.length;
        if (one.read) readList.push(one.read);
    }
    if (skipped.length) parts.push(`… not read (batch budget reached): ${skipped.join(', ')}. Read them in another call.`);
    return {
        ok: readList.length > 0,
        output: parts.join('\n\n────────\n\n'),
        summary: `read ${readList.length} file${readList.length === 1 ? '' : 's'}`,
        read: readList[0],
        reads: readList,
    };
}

function searchFiles(args: Record<string, unknown>, policy: ToolPolicy): ToolOutcome {
    const pattern = String(args.pattern ?? '').trim();
    if (!pattern) return { ok: false, output: 'search_files needs a "pattern".', summary: 'search (no pattern)' };
    const r = resolveForRead(policy, args.path ?? '.');
    if ('error' in r) return { ok: false, output: r.error, summary: 'search (bad path)' };
    const base = path.isAbsolute(r.rel) || /^[a-zA-Z]:\//.test(r.rel) ? r.abs : policy.root;
    let re: RegExp;
    try { re = new RegExp(pattern, 'i'); } catch { re = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); }
    const globRe = args.glob ? globToRegExp(String(args.glob)) : null;
    const hits: string[] = [];
    const walk = (abs: string) => {
        if (hits.length >= MAX_SEARCH_HITS) return;
        let st: fs.Stats;
        try { st = fs.statSync(abs); } catch { return; }
        if (st.isDirectory()) {
            if (SKIP_DIRS.has(path.basename(abs)) && abs !== r.abs) return;
            let names: string[] = [];
            try { names = fs.readdirSync(abs); } catch { return; }
            for (const n of names.sort()) walk(path.join(abs, n));
            return;
        }
        const rel = base === policy.root ? path.relative(policy.root, abs).replace(/\\/g, '/') : abs.replace(/\\/g, '/');
        if (globRe && !globRe.test(rel)) return;
        if (st.size > MAX_SEARCH_FILE_BYTES) return;
        let buf: Buffer;
        try { buf = fs.readFileSync(abs); } catch { return; }
        if (isProbablyBinary(buf)) return;
        const lines = buf.toString('utf-8').split(/\r?\n/);
        for (let i = 0; i < lines.length && hits.length < MAX_SEARCH_HITS; i++) {
            if (re.test(lines[i])) hits.push(`${rel}:${i + 1}: ${lines[i].trim().slice(0, 200)}`);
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
export function isWritePlaceholder(text: unknown): boolean {
    const t = String(text ?? '').trim();
    return t.length < 600 && /^\[(\d+ chars — already applied to|content omitted:)/.test(t);
}
const PLACEHOLDER_REFUSAL =
    'That text is the placeholder left in your history for content you wrote earlier — it is NOT file content. ' +
    'Write the real, complete content for this file (read_file it first if you need what was there).';

function writeFile(args: Record<string, unknown>, policy: ToolPolicy): ToolOutcome {
    if (isWritePlaceholder(args.content)) return { ok: false, output: PLACEHOLDER_REFUSAL, summary: `write ${String(args.path ?? '')} (placeholder refused)` };
    const r = resolveInRoot(policy.root, args.path);
    if ('error' in r) return { ok: false, output: r.error, summary: 'write (bad path)' };
    if (r.rel === '.') return { ok: false, output: 'write_file needs a file path.', summary: 'write (no path)' };
    if (!policy.canWrite(r.rel)) {
        return { ok: false, output: `Writing ${r.rel} is not allowed here. ${policy.writeDeniedHint || ''}`.trim(), summary: `write ${r.rel} (refused)` };
    }
    if (typeof args.content !== 'string') return { ok: false, output: 'write_file needs "content" (the full file text).', summary: `write ${r.rel} (no content)` };
    if (fs.existsSync(r.abs) && fs.statSync(r.abs).isDirectory()) return { ok: false, output: `${r.rel} is a directory.`, summary: `write ${r.rel}` };
    fs.mkdirSync(path.dirname(r.abs), { recursive: true });
    fs.writeFileSync(r.abs, args.content, 'utf-8');
    const n = args.content.split('\n').length;
    return { ok: true, output: `Wrote ${r.rel} (${n} lines).`, summary: `wrote ${r.rel}`, wrote: r.rel };
}

function editFile(args: Record<string, unknown>, policy: ToolPolicy): ToolOutcome {
    const r = resolveInRoot(policy.root, args.path);
    if ('error' in r) return { ok: false, output: r.error, summary: 'edit (bad path)' };
    if (!policy.canWrite(r.rel)) {
        return { ok: false, output: `Editing ${r.rel} is not allowed here. ${policy.writeDeniedHint || ''}`.trim(), summary: `edit ${r.rel} (refused)` };
    }
    if (!fs.existsSync(r.abs)) {
        // A model that "edits" a file that does not exist yet usually means to create it.
        if (typeof args.new === 'string' && !String(args.old ?? '').trim()) return writeFile({ path: args.path, content: args.new }, policy);
        return { ok: false, output: `No such file: ${r.rel}. Use write_file to create it.`, summary: `edit ${r.rel} (missing)` };
    }
    let content = fs.readFileSync(r.abs, 'utf-8');
    // A Cline-style SEARCH/REPLACE diff, applied block by block.
    const pairs = typeof args.diff === 'string' ? parseSearchReplaceBlocks(args.diff) : [];
    if (!pairs.length) {
        if (typeof args.old !== 'string' || typeof args.new !== 'string') {
            return { ok: false, output: 'edit_file needs "old" (exact existing text) and "new" (replacement text).', summary: `edit ${r.rel} (bad args)` };
        }
        pairs.push({ old: args.old, new: args.new });
    }
    for (const p of pairs) {
        if (isWritePlaceholder(p.new)) return { ok: false, output: PLACEHOLDER_REFUSAL, summary: `edit ${r.rel} (placeholder refused)` };
        const res = applyEdit(content, p.old, p.new, args.replace_all === true);
        if (!res.ok) return { ok: false, output: `Edit not applied to ${r.rel}: ${res.error}`, summary: `edit ${r.rel} (no match)` };
        content = res.content!;
    }
    fs.writeFileSync(r.abs, content, 'utf-8');
    return { ok: true, output: `Edited ${r.rel}.`, summary: `edited ${r.rel}`, wrote: r.rel };
}
