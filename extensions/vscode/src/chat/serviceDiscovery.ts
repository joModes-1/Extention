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
import * as fs from 'fs';
import * as path from 'path';
import { SKIP_DIRS, SOURCE_EXTS } from '../agent/ChatPlanner';

export interface ScanService {
    /** Unique, slash-free, filesystem-safe. Layer names are `<name>/<dir>/…`. */
    name: string;
    /** Absolute path of the manifest root. */
    path: string;
    /** Workspace-relative path with '/' separators; '' for the workspace root. */
    rel: string;
    /** Manifest files that made this a service, e.g. ['composer.json', 'package.json']. */
    manifests: string[];
    /** Source files this service owns (nested services excluded). */
    sourceFiles: number;
}

export interface ScanLayer { name: string; path: string }

export interface ServiceDiscovery {
    services: ScanService[];
    /** Every manifest root (services AND aggregators). A layer never crosses one. */
    boundaries: string[];
    /** Manifest roots that only group other services (no source of their own). */
    aggregators: string[];
    /** Source that belongs to no service (only when services were found). Not scanned. */
    unowned: { files: number; where: string[] };
    /** True when no manifest exists anywhere and the workspace root was taken whole. */
    fallback: boolean;
}

export interface DiscoveryOptions {
    /** Extra directory NAMES to skip (scanExclude / .validationignore). */
    skip?: Iterable<string>;
    /** How deep to look for manifests. Default 6 (backend/services/x/… is depth 3). */
    maxDepth?: number;
}

export interface SplitOptions {
    skip?: Iterable<string>;
    /** Manifest roots from discoverServices — subtrees a layer must never swallow. */
    boundaries?: Iterable<string>;
    /** A layer with more source files than this is split further. */
    maxFiles: number;
    /** Bound on how deep a too-big layer may be split (forced splits ignore it). */
    maxDepth: number;
}

// ── What counts as a project manifest ──────────────────────────────────────────────────

const MANIFEST_FILES = new Set([
    'package.json', 'deno.json', 'deno.jsonc',                       // JS / TS
    'composer.json',                                                  // PHP
    'go.mod',                                                         // Go
    'Cargo.toml',                                                     // Rust
    'pyproject.toml', 'setup.py', 'requirements.txt', 'Pipfile',     // Python
    'pom.xml', 'build.gradle', 'build.gradle.kts',                   // JVM
    'Gemfile',                                                        // Ruby
    'mix.exs',                                                        // Elixir
    'pubspec.yaml',                                                   // Dart / Flutter
    'Package.swift',                                                  // Swift
]);
const DOTNET_PROJECT = /\.(csproj|fsproj|vbproj)$/i;

/**
 * A package.json is only a project if it declares something. Build tools drop marker files
 * like `{"type":"module"}` into subfolders to switch module format; treating those as
 * services would split one app into fragments.
 */
function isNodeProject(file: string): boolean {
    try {
        const j = JSON.parse(fs.readFileSync(file, 'utf-8'));
        if (!j || typeof j !== 'object') return false;
        return ['name', 'dependencies', 'devDependencies', 'peerDependencies', 'scripts', 'workspaces', 'main', 'exports', 'bin']
            .some((k) => k in j);
    } catch {
        return false;   // unreadable / invalid JSON — not something anyone installs from
    }
}

function manifestsIn(dir: string, fileNames: string[]): string[] {
    const out: string[] = [];
    for (const n of fileNames) {
        if (n === 'package.json') { if (isNodeProject(path.join(dir, n))) out.push(n); }
        else if (MANIFEST_FILES.has(n) || DOTNET_PROJECT.test(n)) out.push(n);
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
function buildOutputsFor(fileNames: string[]): Set<string> {
    const out = new Set<string>();
    for (const n of fileNames) {
        if (n === 'Cargo.toml' || n === 'pom.xml' || n === 'build.gradle' || n === 'build.gradle.kts') out.add('target');
        if (DOTNET_PROJECT.test(n)) { out.add('bin'); out.add('obj'); }
    }
    return out;
}

function makeSkip(extra?: Iterable<string>): Set<string> {
    const s = new Set<string>([...SKIP_DIRS, ...EXTRA_SKIP]);
    if (extra) for (const e of extra) if (e) s.add(e);
    return s;
}

function ignoredDir(name: string, skip: Set<string>): boolean {
    return name.startsWith('.') || skip.has(name) || /scan-result|reverse-scan/i.test(name);
}

export function isSourceFile(name: string): boolean {
    return SOURCE_EXTS.has(path.extname(name).toLowerCase());
}

function readDir(dir: string): fs.Dirent[] | null {
    try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
}

const fileNamesOf = (entries: fs.Dirent[]) => entries.filter((e) => e.isFile()).map((e) => e.name);

/**
 * Walk source files under `dir`, never entering a boundary (other than `dir` itself), a
 * skipped/generated folder, or a Python virtualenv. Symlinks are not followed.
 */
function walkSource(
    dir: string,
    opts: { skip: Set<string>; boundaries: Set<string>; recursive?: boolean; cap?: number },
    onFile: (abs: string) => void,
): number {
    const cap = opts.cap ?? Infinity;
    let n = 0;
    const visit = (d: string, depth: number) => {
        if (n >= cap || depth > 25) return;
        const entries = readDir(d);
        if (!entries) return;
        const files = fileNamesOf(entries);
        if (depth > 0 && files.includes('pyvenv.cfg')) return;   // a virtualenv, not code
        for (const f of files) {
            if (n >= cap) return;
            if (isSourceFile(f)) { n++; onFile(path.join(d, f)); }
        }
        if (opts.recursive === false) return;
        const outputs = buildOutputsFor(files);
        for (const e of entries) {
            if (!e.isDirectory() || ignoredDir(e.name, opts.skip) || outputs.has(e.name)) continue;
            const p = path.join(d, e.name);
            if (opts.boundaries.has(p)) continue;
            visit(p, depth + 1);
        }
    };
    visit(path.resolve(dir), 0);
    return n;
}

function countSource(dir: string, skip: Set<string>, boundaries: Set<string>): number {
    return walkSource(dir, { skip, boundaries }, () => { /* count only */ });
}

/**
 * Source files a unit owns, as absolute paths. A `(root)` layer passes recursive:false —
 * it owns only the files sitting directly in its directory.
 */
export function listSourceFiles(
    dir: string,
    opts: { skip?: Iterable<string>; boundaries?: Iterable<string>; recursive?: boolean; cap?: number } = {},
): string[] {
    const out: string[] = [];
    const self = path.resolve(dir);
    const boundaries = new Set([...(opts.boundaries || [])].map((b) => path.resolve(b)).filter((b) => b !== self));
    walkSource(dir, { skip: makeSkip(opts.skip), boundaries, recursive: opts.recursive, cap: opts.cap }, (f) => out.push(f));
    return out;
}

// ── Discovery ──────────────────────────────────────────────────────────────────────────

/** Directories that only GROUP services. Dropped from a service name when in the middle,
 *  so `backend/services/billing` stays `backend-billing` — the name earlier runs used,
 *  which keeps those runs' docs and baselines matched. */
const CONTAINERS = new Set(['services', 'apps', 'packages']);

const sanitize = (s: string) => s.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');

function serviceName(rootAbs: string, rel: string): string {
    if (!rel) return sanitize(path.basename(rootAbs)) || 'root';
    const segs = rel.split('/');
    const kept = segs.filter((s, i) => !(i > 0 && i < segs.length - 1 && CONTAINERS.has(s)));
    return kept.map(sanitize).filter(Boolean).join('-') || 'root';
}

export function discoverServices(root: string, opts: DiscoveryOptions = {}): ServiceDiscovery {
    const rootAbs = path.resolve(root);
    const skip = makeSkip(opts.skip);
    const maxDepth = opts.maxDepth ?? 6;

    // 1. Every manifest root, bounded in depth and in directories visited.
    const manifestRoots = new Map<string, string[]>();
    let budget = 50_000;
    const visit = (dir: string, depth: number, inFixture: boolean) => {
        if (--budget < 0) return;
        const entries = readDir(dir);
        if (!entries) return;
        const files = fileNamesOf(entries);
        if (depth > 0 && files.includes('pyvenv.cfg')) return;
        const found = inFixture ? [] : manifestsIn(dir, files);
        if (found.length) manifestRoots.set(dir, found);
        if (depth >= maxDepth) return;
        const outputs = buildOutputsFor(files);
        for (const e of entries) {
            if (!e.isDirectory() || ignoredDir(e.name, skip) || outputs.has(e.name)) continue;
            visit(path.join(dir, e.name), depth + 1, inFixture || FIXTURE_DIRS.has(e.name.toLowerCase()));
        }
    };
    visit(rootAbs, 0, false);

    // 2. A manifest root is a service if it owns source once nested services are carved out.
    const boundarySet = new Set(manifestRoots.keys());
    const services: ScanService[] = [];
    const aggregators: string[] = [];
    const sorted = [...manifestRoots.keys()].sort((a, b) => a.localeCompare(b));
    for (const dir of sorted) {
        const n = countSource(dir, skip, new Set([...boundarySet].filter((b) => b !== dir)));
        const rel = path.relative(rootAbs, dir).split(path.sep).join('/');
        if (n === 0) { aggregators.push(dir); continue; }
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
    const used = new Map<string, number>();
    for (const s of services) {
        const base = serviceName(rootAbs, s.rel);
        const k = (used.get(base) || 0) + 1;
        used.set(base, k);
        s.name = k === 1 ? base : `${base}-${k}`;
    }

    // 5. Source no service owns — reported, not scanned. Only meaningful when the root
    //    itself is not a service (a root service owns everything outside nested ones).
    const unowned = { files: 0, where: [] as string[] };
    if (services.length && !services.some((s) => s.path === rootAbs)) {
        const owned = new Set(sorted);
        const entries = readDir(rootAbs) || [];
        const loose = fileNamesOf(entries).filter(isSourceFile).length;
        if (loose) { unowned.files += loose; unowned.where.push(`(root files) ×${loose}`); }
        for (const e of entries) {
            if (!e.isDirectory() || ignoredDir(e.name, skip)) continue;
            const p = path.join(rootAbs, e.name);
            if (owned.has(p)) continue;
            const n = countSource(p, skip, owned);
            if (n) { unowned.files += n; unowned.where.push(`${e.name}/ ×${n}`); }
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
export function splitServiceIntoLayers(service: { name: string; path: string }, opts: SplitOptions): ScanLayer[] {
    const skip = makeSkip(opts.skip);
    const self = path.resolve(service.path);
    const boundaries = new Set([...(opts.boundaries || [])].map((b) => path.resolve(b)).filter((b) => b !== self));
    const containsBoundary = (dir: string) => {
        const prefix = dir.endsWith(path.sep) ? dir : dir + path.sep;
        for (const b of boundaries) if (b.startsWith(prefix)) return true;
        return false;
    };

    const split = (unit: ScanLayer, depth: number): ScanLayer[] => {
        const entries = readDir(unit.path);
        if (!entries) return [unit];
        const files = fileNamesOf(entries);
        const outputs = buildOutputsFor(files);
        const layers: ScanLayer[] = [];
        let loose = 0;
        for (const e of entries) {
            if (e.isDirectory()) {
                if (ignoredDir(e.name, skip) || outputs.has(e.name)) continue;
                const p = path.join(unit.path, e.name);
                if (boundaries.has(p)) continue;                    // its own service
                const child: ScanLayer = { name: `${unit.name}/${e.name}`, path: p };
                if (containsBoundary(p)) {                          // must carve the nested service out
                    layers.push(...split(child, depth + 1));
                    continue;
                }
                const n = countSource(p, skip, boundaries);
                if (n === 0) continue;
                if (n > opts.maxFiles && depth < opts.maxDepth) {
                    const sub = split(child, depth + 1);
                    if (sub.length > 1) { layers.push(...sub); continue; }   // only if it really divided the work
                }
                layers.push(child);
            } else if (e.isFile() && isSourceFile(e.name)) {
                loose++;
            }
        }
        if (layers.length === 0 && !containsBoundary(unit.path)) return [unit];   // flat — keep it whole
        if (loose > 0) layers.push({ name: `${unit.name}/(root)`, path: unit.path });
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
export function planMisplacedDocMoves(
    service: { name: string; path: string },
    home: string,
    opts: { skip?: Iterable<string>; boundaries?: Iterable<string> } = {},
): { moves: Array<{ from: string; to: string }>; strayHomes: string[] } {
    const skip = makeSkip(opts.skip);
    const self = path.resolve(service.path);
    const boundaries = new Set([...(opts.boundaries || [])].map((b) => path.resolve(b)));
    const moves: Array<{ from: string; to: string }> = [];
    const strayHomes: string[] = [];
    const isUnitDir = (d: string) =>
        ['file-ledger', 'SCAN-MANIFEST.md', 'UNIT-COMPLETE.md', 'REMAINING.md'].some((m) => fs.existsSync(path.join(d, m)));

    for (const e of readDir(self) || []) {
        if (!e.isDirectory() || e.name.startsWith('.') || skip.has(e.name) || /scan-result/i.test(e.name)) continue;
        const folder = path.join(self, e.name);
        if (boundaries.has(folder)) continue;              // a real nested service owns its home
        const strayHome = path.join(folder, 'scan-results', 'full-validation');
        const oldServices = path.join(strayHome, 'services');
        if (!fs.existsSync(oldServices)) continue;
        strayHomes.push(strayHome);
        const walk = (d: string) => {
            if (isUnitDir(d)) {
                const rel = path.relative(oldServices, d);
                const to = path.join(home, 'services', service.name, rel);
                if (!fs.existsSync(to)) moves.push({ from: d, to });
                return;
            }
            for (const c of readDir(d) || []) if (c.isDirectory()) walk(path.join(d, c.name));
        };
        walk(oldServices);
    }
    return { moves, strayHomes };
}
