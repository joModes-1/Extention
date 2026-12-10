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
import * as fs from 'fs';
import * as path from 'path';
import { discoverServices, splitServiceIntoLayers, listSourceFiles } from './serviceDiscovery';
import { layerCoverage, writeCoverage, type CoverageLayer } from './scanCoverage';

const LAYER_MAX_FILES = 120;
const LAYER_MAX_DEPTH = 3;
/** Files handed to one subagent per dispatch. Keeps each context small; leftovers go in the next wave. */
export const DEFAULT_CHUNK = 40;
export const DEFAULT_WAVE = 4;
/** A guard state not touched for this long belongs to an abandoned run; it must not trap other sessions. */
const STATE_STALE_MS = 60 * 60 * 1000;
const MAX_STALLS = 2;
const MAX_BLOCKS = 40;
/** While a wave is out, the model is legitimately waiting for subagents; do not fight it for this long. */
const WAVE_GRACE_MS = 15 * 60 * 1000;

export interface PlanLayer {
    name: string;
    path: string;
    outDir: string;
    home: string;
    /** Ledger paths are relative to this directory (the repo the layer lives in). */
    base: string;
    files: string[];
}
export interface Plan {
    version: 1;
    root: string;
    scanRoot: string;
    createdAt: string;
    services: Array<{ name: string; rel: string; manifests: string[]; sourceFiles: number; layers: number }>;
    aggregators: string[];
    unowned: { files: number; where: string[] };
    fallback: boolean;
    layers: PlanLayer[];
}
export interface RunState {
    active: boolean;
    phase: 'scan' | 'reduce' | 'done';
    startedAt: string;
    updatedAt: string;
    lastDone: number;
    /** A wave was handed out by `next` and not yet checked by `verify`. */
    pendingWave: boolean;
    /** When the pending wave was handed out. */
    waveAt?: string;
    stalls: number;
    blocks: number;
}

export const scanRootOf = (root: string): string => path.join(root, 'scan-results', 'full-validation');
export const runDirOf = (root: string): string => path.join(scanRootOf(root), '.villa');
const planPath = (root: string) => path.join(runDirOf(root), 'plan.json');
const statePath = (root: string) => path.join(runDirOf(root), 'state.json');

const norm = (p: string) => p.replace(/\\/g, '/');

// ── Small file helpers ────────────────────────────────────────────────────────────────

function readJson<T>(file: string): T | null {
    try { return JSON.parse(fs.readFileSync(file, 'utf-8')) as T; } catch { return null; }
}
function writeJson(file: string, v: unknown): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(v, null, 2), 'utf-8');
}

/** The body of a framework prompt: what sits between BEGIN PROMPT and END PROMPT. */
export function loadPromptBody(file: string): string | null {
    try {
        const raw = fs.readFileSync(file, 'utf-8');
        const b = raw.search(/BEGIN PROMPT/);
        const e = raw.search(/END PROMPT/);
        if (b === -1 || e === -1 || e <= b) return raw.trim();
        return raw.slice(raw.indexOf('\n', b) + 1, e).replace(/=+\s*$/, '').trim();
    } catch { return null; }
}

/** Directory names never to scan: `.validationignore` (one name per line) and VILLA_EXCLUDE (comma list). */
export function readExcludes(root: string): Set<string> {
    const out = new Set<string>();
    const add = (v: string) => {
        const name = v.trim().replace(/^[./]+|[/\\]+$/g, '');
        if (!name || name.startsWith('#')) return;
        const last = name.split(/[/\\]/).filter(Boolean).pop();
        if (last) out.add(last);
    };
    try { for (const line of fs.readFileSync(path.join(root, '.validationignore'), 'utf-8').split(/\r?\n/)) add(line); } catch { /* none */ }
    for (const v of (process.env.VILLA_EXCLUDE || '').split(',')) add(v);
    return out;
}

/** The directory ledger paths are relative to: the nearest enclosing repo root inside the workspace. */
function repoBase(dir: string, root: string): string {
    const top = path.resolve(root);
    let d = path.resolve(dir);
    for (;;) {
        if (fs.existsSync(path.join(d, '.git'))) return d;
        if (d === top) return top;
        const up = path.dirname(d);
        if (up === d || !d.startsWith(top)) return top;
        d = up;
    }
}

// ── plan ──────────────────────────────────────────────────────────────────────────────

export function makePlan(rootIn: string): Plan {
    const root = path.resolve(rootIn);
    const scanRoot = scanRootOf(root);
    const excludes = readExcludes(root);
    const discovery = discoverServices(root, { skip: excludes });
    const homeOf = (svcDir: string) => (path.resolve(svcDir) === root ? scanRoot : path.join(svcDir, 'scan-results', 'full-validation'));
    const layers: PlanLayer[] = [];
    const perService = new Map<string, number>();
    for (const s of discovery.services) {
        const home = homeOf(s.path);
        const ls = splitServiceIntoLayers(s, { skip: excludes, boundaries: discovery.boundaries, maxFiles: LAYER_MAX_FILES, maxDepth: LAYER_MAX_DEPTH });
        for (const l of ls) {
            const base = repoBase(s.path, root);
            const files = listSourceFiles(l.path, {
                skip: excludes, boundaries: discovery.boundaries, recursive: !/\/\(root\)$/.test(l.name), cap: 2000,
            })
                .map((f) => norm(path.relative(base, f)))
                .filter((f) => f && !f.startsWith('..'))
                .sort();
            if (files.length === 0) continue;   // nothing to document here
            layers.push({ name: l.name, path: l.path, outDir: path.join(home, 'services', ...l.name.split('/')), home, base, files });
            perService.set(s.name, (perService.get(s.name) || 0) + 1);
        }
    }
    const plan: Plan = {
        version: 1, root, scanRoot, createdAt: new Date().toISOString(),
        services: discovery.services.map((s) => ({ name: s.name, rel: s.rel, manifests: s.manifests, sourceFiles: s.sourceFiles, layers: perService.get(s.name) || 0 })),
        aggregators: discovery.aggregators.map((a) => norm(path.relative(root, a)) || '.'),
        unowned: discovery.unowned, fallback: discovery.fallback, layers,
    };
    writeJson(planPath(root), plan);
    const now = new Date().toISOString();
    writeJson(statePath(root), { active: true, phase: 'scan', startedAt: now, updatedAt: now, lastDone: 0, pendingWave: false, stalls: 0, blocks: 0 } satisfies RunState);
    return plan;
}

export function loadPlan(root: string): Plan | null {
    return readJson<Plan>(planPath(path.resolve(root)));
}

function touchState(root: string, patch: Partial<RunState>): RunState | null {
    const cur = readJson<RunState>(statePath(root));
    if (!cur) return null;
    const next = { ...cur, ...patch, updatedAt: new Date().toISOString() };
    writeJson(statePath(root), next);
    return next;
}

// ── coverage ──────────────────────────────────────────────────────────────────────────

const toCoverageLayer = (l: PlanLayer): CoverageLayer => ({ name: l.name, outDir: l.outDir, expected: l.files });

export interface PlanCoverage {
    total: number;
    done: number;
    /** Layers still missing files, with the missing list. */
    incomplete: Array<{ layer: PlanLayer; todo: string[] }>;
}

/** Recompute coverage for the whole plan; rewrites COVERAGE.md and the markers of every service home. */
export function computeCoverage(plan: Plan): PlanCoverage {
    const byHome = new Map<string, PlanLayer[]>();
    for (const l of plan.layers) byHome.set(l.home, [...(byHome.get(l.home) || []), l]);
    let total = 0, done = 0;
    const incomplete: PlanCoverage['incomplete'] = [];
    for (const [home, ls] of byHome) {
        const r = writeCoverage(home, ls.map(toCoverageLayer));
        total += r.total; done += r.done;
        for (const lc of r.layers) {
            if (lc.todo.length) incomplete.push({ layer: ls.find((l) => l.name === lc.layer.name)!, todo: lc.todo });
        }
    }
    return { total, done, incomplete };
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 100);

/** Source files touched after the plan was made — a validator must not edit what it validates. */
function touchedSincePlan(plan: Plan): string[] {
    const since = Date.parse(plan.createdAt) + 1000;
    const out: string[] = [];
    for (const l of plan.layers) {
        for (const f of l.files) {
            try { if (fs.statSync(path.join(l.base, f)).mtimeMs > since) out.push(f); } catch { /* deleted */ }
            if (out.length >= 5) return out;
        }
    }
    return out;
}

// ── commands that print ───────────────────────────────────────────────────────────────

export function cmdPlan(root: string): string {
    const plan = makePlan(root);
    const cov = computeCoverage(plan);
    const lines: string[] = [];
    const files = plan.layers.reduce((n, l) => n + l.files.length, 0);
    lines.push(`PLAN  ${plan.services.length} service(s), ${plan.layers.length} layer(s), ${files} source file(s)${plan.fallback ? '  (no manifest found: workspace root taken as one service)' : ''}`);
    for (const s of plan.services) lines.push(`  • ${s.name}${s.rel && s.rel !== s.name ? ` (${s.rel})` : ''} — ${s.manifests.join(' + ') || 'no manifest'}, ${s.sourceFiles} file(s), ${s.layers} layer(s)`);
    if (plan.aggregators.length) lines.push(`  aggregators (no code of their own): ${plan.aggregators.join(', ')}`);
    if (plan.unowned.files) lines.push(`  NOT SCANNED — ${plan.unowned.files} source file(s) belong to no service: ${plan.unowned.where.slice(0, 5).join(', ')}`);
    lines.push(`ALREADY DOCUMENTED  ${cov.done}/${cov.total} files (a re-run keeps real entries and redoes only the missing ones)`);
    lines.push(`NEXT  run: next`);
    return lines.join('\n');
}

export function cmdVerify(root: string): string {
    const plan = loadPlan(root);
    if (!plan) return 'ERROR: no plan found. Run: plan';
    const cov = computeCoverage(plan);
    const prev = readJson<RunState>(statePath(path.resolve(root)));
    // A wave that added no documented file is a stall; two in a row end the scan phase.
    let stalls = prev?.stalls ?? 0;
    if (prev?.pendingWave) stalls = cov.done > prev.lastDone ? 0 : stalls + 1;
    touchState(path.resolve(root), { lastDone: cov.done, pendingWave: false, stalls });
    const lines: string[] = [];
    lines.push(`COVERAGE  ${cov.done}/${cov.total} source files documented (${pct(cov.done, cov.total)}%)`);
    for (const { layer, todo } of cov.incomplete) lines.push(`  ✗ ${layer.name}: ${layer.files.length - todo.length}/${layer.files.length}  — missing e.g. ${todo.slice(0, 3).join(', ')}`);
    const touched = touchedSincePlan(plan);
    if (touched.length) lines.push(`WARNING  source file(s) modified since the plan — the scan must not edit code: ${touched.join(', ')}`);
    if (cov.incomplete.length === 0) {
        lines.push('STATUS: COMPLETE — every source file has a real ledger entry. Next: reduce-brief');
    } else if (stalls >= MAX_STALLS) {
        lines.push(`STATUS: STALLED — ${cov.incomplete.length} layer(s) still have missing files and the last ${stalls} wave(s) added nothing. Stop dispatching. Go to reduce-brief, and report this as PARTIAL, naming the missing files (see COVERAGE.md).`);
    } else {
        lines.push(`STATUS: INCOMPLETE — ${cov.incomplete.length} layer(s) have missing files. Next: next (then dispatch, then verify)`);
    }
    return lines.join('\n');
}
// ── briefs ────────────────────────────────────────────────────────────────────────────

const MAP_ENV = (referencesDir: string) =>
    `## ENVIRONMENT — these lines override anything in the prompt below that conflicts\n` +
    `- You can only Read, Grep, Glob, Write and Edit. There is NO shell: ignore the command allow-list and forbidden-list, never run git or any command, and never modify source code.\n` +
    `- Framework files live in \`${norm(referencesDir)}\` (the "RULES_DIR" the prompt below refers to). Read \`07-issue-taxonomy.md\` there before reporting findings.\n` +
    `- No STYLESHEET PRIVILEGE CHECK section exists here: simply never open, search or document stylesheets (.css .scss .less) or other non-code assets.\n` +
    `- The orchestrator writes UNIT-COMPLETE.md and REMAINING.md itself. Do NOT write either. Ignore the checkpoint, incremental and resume instructions below; this brief IS your resume list.\n` +
    `- Your job is finished when EVERY file in the list below has its own ledger entry at the stated path. An entry counts only if it is real documentation (per-function rows, flaws or "none observed") — a title-only, "PENDING" or placeholder file counts as MISSING and the file will be sent back to you.\n` +
    `- Write each entry with Write at the exact ledger path given. Never write the text of a note that says content was "omitted" or "already applied" into a file.\n` +
    `- After the file entries, append the rows that apply to the fixed discovery notes (structure, database, auth, api, business-logic, frontend, integrations) as the prompt describes; create only those seven names.\n` +
    `- When done, reply with ONE line: how many files you documented and any you could not.\n`;

export function writeLayerBrief(layer: PlanLayer, todo: string[], chunk: number, referencesDir: string, briefDir: string): { file: string; sent: number } | null {
    const mapBody = loadPromptBody(path.join(referencesDir, '04-map-prompt-per-service.md'));
    if (!mapBody) return null;
    const batch = todo.slice(0, chunk);
    fs.mkdirSync(path.join(layer.outDir, 'file-ledger'), { recursive: true });
    fs.mkdirSync(path.join(layer.outDir, 'discovery'), { recursive: true });
    const have = layer.files.length - todo.length;
    const prompt = mapBody
        .replace(/\{\{UNIT_NAME\}\}/g, layer.name)
        .replace(/\{\{UNIT_PATH\}\}/g, norm(layer.path))
        .replace(/\{\{OUTPUT_DIR\}\}/g, norm(layer.outDir))
        .replace(/\{\{RULES_DIR\}\}/g, norm(referencesDir));
    const list = batch.map((f) => `- source: ${norm(path.join(layer.base, f))}\n  ledger: ${norm(path.join(layer.outDir, 'file-ledger', `${f}.md`))}`).join('\n');
    const text =
        `# Layer brief — ${layer.name}\n\n` +
        MAP_ENV(referencesDir) + '\n' +
        `## FILES YOU MUST DOCUMENT NOW (${batch.length} of ${todo.length} still missing in this layer; ${layer.files.length} in total)\n` +
        (have > 0 ? `Real entries for the other ${have} file(s) already exist — leave them alone.\n` : '') +
        `\n${list}\n\n` +
        `## THE SCAN PROMPT\n\n${prompt}\n\n` +
        `## REMINDER\nDocument every file listed above, each at its own ledger path. Do not write UNIT-COMPLETE.md or REMAINING.md. Reply with one line when done.\n`;
    // Briefs live with the run state, not in the docs: the layer folders hold documentation only.
    const file = path.join(briefDir, `${layer.name.replace(/[^\w.-]+/g, '__')}.md`);
    fs.mkdirSync(briefDir, { recursive: true });
    fs.writeFileSync(file, text, 'utf-8');
    return { file, sent: batch.length };
}

export function cmdNext(root: string, referencesDir: string, max = DEFAULT_WAVE, chunk = DEFAULT_CHUNK): string {
    const plan = loadPlan(root);
    if (!plan) return 'ERROR: no plan found. Run: plan';
    const st = readJson<RunState>(statePath(plan.root));
    if (st?.pendingWave) {
        return 'A WAVE IS ALREADY OUT — its subagents may still be working on those layers, and dispatching again would put two agents on the same files. Wait until every dispatched subagent has reported, then run: verify';
    }
    const cov = computeCoverage(plan);
    if (cov.incomplete.length === 0) { touchState(path.resolve(root), {}); return 'NO INCOMPLETE LAYERS. Run: verify'; }
    touchState(path.resolve(root), { pendingWave: true, waveAt: new Date().toISOString(), lastDone: cov.done });
    const lines: string[] = [];
    let n = 0;
    for (const { layer, todo } of cov.incomplete) {
        if (n >= max) break;
        const w = writeLayerBrief(layer, todo, chunk, referencesDir, path.join(runDirOf(plan.root), 'briefs'));
        if (!w) return `ERROR: the MAP prompt was not found in ${referencesDir}`;
        lines.push(`LAYER ${layer.name} | ${todo.length}/${layer.files.length} missing, ${w.sent} in this brief | brief: ${norm(w.file)}`);
        n++;
    }
    const left = cov.incomplete.length - n;
    lines.push(`WAVE  ${n} layer(s) now${left > 0 ? `, ${left} more layer(s) after this wave` : ''}. Dispatch one layer-scanner subagent per LAYER line, all in parallel; each prompt: "Read <brief path> and follow it exactly." Then run: verify`);
    return lines.join('\n');
}

export function cmdReduceBrief(root: string, referencesDir: string): string {
    const plan = loadPlan(root);
    if (!plan) return 'ERROR: no plan found. Run: plan';
    const reduce = loadPromptBody(path.join(referencesDir, '05-reduce-prompt-synthesis.md'));
    if (!reduce) return `ERROR: the REDUCE prompt was not found in ${referencesDir}`;
    const cov = computeCoverage(plan);
    const docDirs = plan.layers.map((l) => l.outDir).filter((d) => fs.existsSync(d));
    const body = reduce
        .replace(/\{\{SCAN_ROOT\}\}/g, norm(plan.scanRoot))
        .replace(/\{\{UNIT_DOC_DIRS\}\}/g, docDirs.length ? docDirs.map((d) => `- ${norm(d)}/`).join('\n') : '- (none — no unit documentation exists yet)')
        .replace(/\{\{UNIT_LIST\}\}/g, plan.layers.map((l) => l.name).join(', '))
        .replace(/\{\{TEMPLATES\}\}/g, norm(path.join(referencesDir, 'templates')))
        .replace(/\{\{RULES_DIR\}\}/g, norm(referencesDir));
    const homes = [...new Set(plan.layers.map((l) => l.home))];
    const text =
        `# Synthesis brief\n\n` +
        `## ENVIRONMENT — these lines override anything in the prompt below that conflicts\n` +
        `- You can only Read, Grep, Glob, Write and Edit. No shell. Never modify application source.\n` +
        `- GROUND TRUTH for completeness is the orchestrator's COVERAGE.md in each of these folders — trust it over any UNIT-COMPLETE.md or REMAINING.md:\n` +
        homes.map((h) => `  - ${norm(path.join(h, 'COVERAGE.md'))}`).join('\n') + '\n' +
        `- Overall: ${cov.done}/${cov.total} source files documented (${pct(cov.done, cov.total)}%)${cov.incomplete.length ? ` — ${cov.incomplete.length} layer(s) INCOMPLETE; say so at the top of your summary and in the deployment-readiness verdict` : ''}.\n` +
        `- Write everything under ${norm(plan.scanRoot)}. Do not write UNIT-COMPLETE.md or REMAINING.md.\n` +
        `- When done, reply with 3-5 lines: deployment verdict, P0/P1/P2 counts, the path of MASTER-BUG-REGISTER.md.\n\n` +
        `## THE SYNTHESIS PROMPT\n\n${body}\n`;
    const file = path.join(runDirOf(plan.root), 'REDUCE-BRIEF.md');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, 'utf-8');
    touchState(plan.root, { phase: 'reduce' });
    return `REDUCE BRIEF  ${norm(file)}\nDispatch ONE synthesizer subagent: "Read ${norm(file)} and follow it exactly." Then run: finish`;
}

export function cmdFinish(root: string, force = false): string {
    const plan = loadPlan(root);
    if (!plan) return 'ERROR: no plan found. Run: plan';
    const cov = computeCoverage(plan);
    const state = readJson<RunState>(statePath(plan.root));
    const stalled = (state?.stalls ?? 0) >= MAX_STALLS;
    const register = path.join(plan.scanRoot, 'MASTER-BUG-REGISTER.md');
    let findings = 0;
    try { findings = new Set(fs.readFileSync(register, 'utf-8').match(/BUG-\d+/g) || []).size; } catch { /* none */ }
    const complete = cov.incomplete.length === 0;
    if (!complete && !stalled && !force) {
        return `NOT FINISHED — ${cov.incomplete.length} layer(s) still have missing files (${cov.done}/${cov.total}). Run: next, dispatch, verify. (If it truly cannot advance, verify reports STALLED.)`;
    }
    if (!fs.existsSync(register) && !force) {
        return `NOT FINISHED — the synthesis has not produced ${norm(register)}. Run: reduce-brief, dispatch the synthesizer, then finish again.`;
    }
    touchState(plan.root, { active: false, phase: 'done' });
    const lines = [complete ? `DONE  complete — ${cov.done}/${cov.total} source files documented (100%).` : `DONE  PARTIAL — ${cov.done}/${cov.total} source files documented (${pct(cov.done, cov.total)}%); ${cov.incomplete.length} layer(s) have missing files.`];
    for (const { layer, todo } of cov.incomplete) lines.push(`  ✗ ${layer.name}: ${todo.length} missing`);
    lines.push(`COVERAGE.md  ${[...new Set(plan.layers.map((l) => norm(path.join(l.home, 'COVERAGE.md'))))].join(', ')}`);
    lines.push(`BUG REGISTER  ${fs.existsSync(register) ? `${norm(register)} (${findings} finding id(s))` : '(not written)'}`);
    if (!complete) lines.push('Run /validate-full again to continue: it keeps the real entries and redoes only the missing files.');
    return lines.join('\n');
}

export function cmdAbort(root: string): string {
    const state = touchState(path.resolve(root), { active: false });
    return state ? 'ABORTED  the run is no longer guarded; documented files are kept.' : 'nothing to abort';
}

// ── Stop hook ─────────────────────────────────────────────────────────────────────────

/**
 * Decide whether the session may end. Returns a block reason, or null to allow. Inert unless a
 * run is active in `cwd` and was touched recently, so it never affects unrelated sessions.
 */
export function guardDecision(cwd: string, scriptPath: string): string | null {
    const root = path.resolve(cwd);
    const state = readJson<RunState>(statePath(root));
    if (!state || !state.active) return null;
    if (Date.now() - Date.parse(state.updatedAt) > STATE_STALE_MS) return null;
    const plan = loadPlan(root);
    if (!plan) return null;
    // A wave is out: the model is waiting for its subagents, not quitting.
    if (state.pendingWave && state.waveAt && Date.now() - Date.parse(state.waveAt) < WAVE_GRACE_MS) return null;
    if (state.blocks >= MAX_BLOCKS) { touchState(root, { active: false }); return null; }
    const cov = computeCoverage(plan);
    const run = (c: string) => `node "${norm(scriptPath)}" ${c}`;
    let reason: string | null = null;
    const stalled = state.stalls >= MAX_STALLS;
    if (cov.incomplete.length > 0 && !stalled) {
        reason = (state.pendingWave ? `A wave was dispatched over ${Math.round((Date.now() - Date.parse(state.waveAt || state.updatedAt)) / 60000)} min ago. Make sure every subagent has reported (or failed), then run \`${run('verify')}\`. ` : '') + `validate-full is NOT finished: ${cov.done} of ${cov.total} source files have a real ledger entry; ${cov.incomplete.length} layer(s) still have missing files (${cov.incomplete.slice(0, 4).map((i) => `${i.layer.name}: ${i.todo.length}`).join(', ')}). ` +
            `Do not report this as done. Run \`${run('next')}\`, dispatch the layer-scanner subagents it lists, then \`${run('verify')}\`.`;
    } else if (state.phase !== 'done') {
        reason = state.phase === 'scan'
            ? `validate-full scan phase is over (${cov.done}/${cov.total} files documented) but the synthesis has not run. Run \`${run('reduce-brief')}\`, dispatch the synthesizer subagent, then \`${run('finish')}\`.`
            : `validate-full synthesis was started but not confirmed. Make sure the synthesizer finished, then run \`${run('finish')}\` and report its output.`;
    }
    if (reason) touchState(root, { blocks: state.blocks + 1 });
    return reason;
}
