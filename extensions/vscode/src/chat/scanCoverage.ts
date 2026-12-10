/**
 * Scan completeness — vscode-free, shared by the extension's /validate-full and the
 * standalone Claude Code plugin (plugins/villa-validate).
 *
 * The rule: a layer is finished when EVERY one of its real source files has a real ledger
 * entry on disk. Not when the agent says so (UNIT-COMPLETE.md), not when a baseline moved,
 * not when "no PENDING stubs" remain. Everything else (markers, COVERAGE.md) is derived
 * from this check, never the other way round.
 */
import * as fs from 'fs';
import * as path from 'path';
import { isWritePlaceholder } from '../agent/agentTools';

/**
 * Is this file's ledger entry REAL documentation? Not missing, not a "PENDING" stub left
 * by an older build, not an entry still carrying a "Documented: NO" changed-lines block,
 * not the history placeholder a model once copied back into a file instead of its
 * findings ("[2719 chars — already applied to …]"), and not a near-empty file.
 */
export function ledgerEntryFilled(outDir: string, rel: string): boolean {
    let body = '';
    try { body = fs.readFileSync(path.join(outDir, 'file-ledger', `${rel}.md`), 'utf-8'); } catch { return false; }
    if (/Status:\s*DELETED/i.test(body)) return false;
    if (/Documented:\s*NO/i.test(body) || /Status:\s*PENDING/i.test(body)) return false;
    if (isWritePlaceholder(body)) return false;
    return body.replace(/\s+/g, ' ').trim().length >= 80;
}

export interface CoverageLayer {
    name: string;
    /** Where this layer's docs live: <home>/services/<name>. */
    outDir: string;
    /** Ledger-relative paths of every source file the layer must cover. */
    expected: string[];
}

export interface LayerCoverage { layer: CoverageLayer; todo: string[]; done: number }

export function layerCoverage(layer: CoverageLayer): LayerCoverage {
    const todo = layer.expected.filter((f) => !ledgerEntryFilled(layer.outDir, f));
    return { layer, todo, done: layer.expected.length - todo.length };
}

export interface HomeCoverage { total: number; done: number; layers: LayerCoverage[] }

/**
 * Recompute coverage for the layers of ONE service home, rewrite `<home>/COVERAGE.md`, and
 * keep each layer's markers honest: UNIT-COMPLETE.md only while nothing is missing (with the
 * real count), REMAINING.md only while something is (the real list, never a stale one).
 * Never throws — a report must not break a scan.
 */
export function writeCoverage(home: string, layers: CoverageLayer[]): HomeCoverage {
    const results = layers.map(layerCoverage);
    const total = results.reduce((n, r) => n + r.layer.expected.length, 0);
    const done = results.reduce((n, r) => n + r.done, 0);
    try {
        const rows: string[] = [];
        const gaps: string[] = [];
        for (const r of results) {
            const { layer, todo } = r;
            const exp = layer.expected.length;
            const pct = exp ? Math.round((r.done / exp) * 100) : 100;
            rows.push(`| ${layer.name} | ${exp} | ${r.done} | ${pct}% | ${todo.length === 0 ? 'complete' : `${todo.length} missing`} |`);
            if (todo.length) gaps.push(`### ${layer.name} — ${todo.length} missing\n\n` + todo.map((f) => `- ${f}`).join('\n'));
            const completeP = path.join(layer.outDir, 'UNIT-COMPLETE.md');
            const remainP = path.join(layer.outDir, 'REMAINING.md');
            if (!fs.existsSync(layer.outDir)) continue;
            if (todo.length === 0) {
                let cur = ''; try { cur = fs.readFileSync(completeP, 'utf-8'); } catch { /* none */ }
                if (!cur.includes(`All ${exp} source file(s)`)) {
                    fs.writeFileSync(completeP, `# UNIT-COMPLETE (written by the orchestrator)\n\nAll ${exp} source file(s) of ${layer.name} have a real ledger entry.\n`, 'utf-8');
                }
                fs.rmSync(remainP, { force: true });
            } else {
                fs.rmSync(completeP, { force: true });
                fs.writeFileSync(remainP,
                    `# REMAINING (written by the orchestrator)\n\n${r.done} of ${exp} source file(s) have a real ledger entry. Still missing:\n\n` +
                    todo.map((f) => `- ${f}`).join('\n') + '\n', 'utf-8');
            }
        }
        fs.mkdirSync(home, { recursive: true });
        const pctAll = total ? Math.round((done / total) * 100) : 100;
        fs.writeFileSync(path.join(home, 'COVERAGE.md'),
            `# COVERAGE (written by the orchestrator — ${new Date().toISOString()})\n\n` +
            `Computed from the real source files, not from ledger file counts. A file counts only if its ledger entry exists and is a real, filled entry (not PENDING, DELETED, a placeholder or empty).\n\n` +
            `**${done} of ${total} source files documented (${pctAll}%)**${done === total ? ' — complete' : ' — INCOMPLETE'}\n\n` +
            `| Layer | Source files | Documented | Coverage | Status |\n|---|---|---|---|---|\n${rows.join('\n')}\n\n` +
            (gaps.length ? `## Missing\n\n${gaps.join('\n\n')}\n` : ''), 'utf-8');
    } catch { /* coverage is a report; never break a scan for it */ }
    return { total, done, layers: results };
}
