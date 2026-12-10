/**
 * The orchestrator behind the villa-validate Claude Code plugin: plan → next → verify → guard.
 * Real directory trees in a temp dir; the "subagents" are simulated by writing ledger entries.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { cmdPlan, cmdNext, cmdVerify, cmdReduceBrief, cmdFinish, cmdAbort, guardDecision, loadPlan, scanRootOf, writeLayerBrief } from '../src/chat/validateCli';
import { ledgerEntryFilled } from '../src/chat/scanCoverage';

const REFS = path.resolve(__dirname, '..', '..', '..', '..', 'docs-system', 'reverse-scan');   // out/tests/test → extension root
const refsDir = (() => {
    // out/tests/test/ → ../../../docs-system/reverse-scan
    const p = path.resolve(__dirname, '..', '..', '..', 'docs-system', 'reverse-scan');
    return fs.existsSync(p) ? p : REFS;
})();

function repo(): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'villa-val-'));
    const w = (rel: string, body = '') => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); };
    w('backend/requirements.txt', 'django');
    for (const f of ['models', 'views', 'urls']) w(`backend/app/${f}.py`, 'x = 1');
    w('backend/manage.py', 'print(1)');
    w('frontend/package.json', JSON.stringify({ name: 'f', dependencies: {} }));
    for (const f of ['App', 'Home']) w(`frontend/src/${f}.js`, 'export default 1');
    w('frontend/node_modules/x/index.js', 'ignored');
    return root;
}
const REAL = (name: string) => `# ${name}\n\n| fn | inputs | outputs |\n|---|---|---|\n| doThing() | a | b |\n\nFlaws: none observed\n`;
function document(layer: { outDir: string }, base: string, files: string[]) {
    for (const f of files) {
        const p = path.join(layer.outDir, 'file-ledger', `${f}.md`);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, REAL(f));
    }
    void base;
}

test('plan finds the services and lists every real source file', () => {
    const root = repo();
    const out = cmdPlan(root);
    const plan = loadPlan(root)!;
    assert.deepEqual(plan.services.map((s) => s.name).sort(), ['backend', 'frontend']);
    const all = plan.layers.flatMap((l) => l.files).sort();
    assert.deepEqual(all, ['backend/app/models.py', 'backend/app/urls.py', 'backend/app/views.py', 'backend/manage.py', 'frontend/src/App.js', 'frontend/src/Home.js']);
    assert.match(out, /2 service\(s\)/);
    assert.ok(!all.some((f) => f.includes('node_modules')));
});

test('a layer is only done when every file has a REAL entry; stubs, placeholders and a lying UNIT-COMPLETE do not count', () => {
    const root = repo();
    cmdPlan(root);
    const plan = loadPlan(root)!;
    const be = plan.layers.filter((l) => l.name.startsWith('backend'));
    const lay = be[0];
    // The old failure modes, one per file.
    const f = lay.files;
    const put = (rel: string, body: string) => { const p = path.join(lay.outDir, 'file-ledger', `${rel}.md`); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); };
    put(f[0], '# x\nStatus: PENDING\nDocumented: NO\n');
    if (f[1]) put(f[1], '[2719 chars — already applied to scan-results/x.md]');
    if (f[2]) put(f[2], 'tiny');
    fs.writeFileSync(path.join(lay.outDir, 'UNIT-COMPLETE.md'), '# done\n');
    for (const rel of f.slice(0, 3)) assert.equal(ledgerEntryFilled(lay.outDir, rel), false, rel);
    const out = cmdVerify(root);
    assert.match(out, /STATUS: INCOMPLETE/);
    assert.equal(fs.existsSync(path.join(lay.outDir, 'UNIT-COMPLETE.md')), false, 'a lying marker is removed');
    assert.ok(fs.existsSync(path.join(lay.outDir, 'REMAINING.md')));
    const cov = fs.readFileSync(path.join(lay.home, 'COVERAGE.md'), 'utf-8');
    assert.match(cov, /INCOMPLETE/);
    assert.match(cov, /0 of \d+ source files documented|\d+ of \d+ source files documented/);
});

test('next hands out briefs for incomplete layers only, and a verified layer drops out', () => {
    const root = repo();
    cmdPlan(root);
    const plan = loadPlan(root)!;
    let out = cmdNext(root, refsDir);
    assert.equal((out.match(/^LAYER /gm) || []).length, plan.layers.length);
    const briefFile = /brief: (.*)$/m.exec(out)![1].trim();
    assert.ok(briefFile.includes(path.join('.villa', 'briefs')) || briefFile.includes('.villa/briefs'), 'briefs live with the run state');
    assert.equal(fs.existsSync(path.join(plan.layers[0].outDir, 'BRIEF.md')), false, 'no brief inside the docs');
    const brief = fs.readFileSync(briefFile, 'utf-8');
    assert.match(brief, /FILES YOU MUST DOCUMENT NOW/);
    assert.match(brief, /ledger: .*file-ledger\//);
    assert.ok(!/\{\{[A-Z_]+\}\}/.test(brief), 'no unsubstituted placeholders');
    assert.match(brief, /NO shell/);
    // Document the first layer completely.
    document(plan.layers[0], plan.layers[0].base, plan.layers[0].files);
    assert.match(cmdNext(root, refsDir), /WAVE IS ALREADY OUT/, 'no second dispatch while a wave is pending');
    cmdVerify(root);
    out = cmdNext(root, refsDir);
    assert.ok(!out.includes(`LAYER ${plan.layers[0].name} `), 'finished layer is not re-dispatched');
});

test('brief chunks a big layer and shrinks as files get documented', () => {
    const root = repo();
    cmdPlan(root);
    const plan = loadPlan(root)!;
    const lay = plan.layers.find((l) => l.files.length >= 3)!;
    const r1 = writeLayerBrief(lay, lay.files, 2, refsDir, path.join(root, 'b'))!;
    assert.equal(r1.sent, 2);
    document(lay, lay.base, lay.files.slice(0, 2));
    const todo = lay.files.slice(2);
    const r2 = writeLayerBrief(lay, todo, 2, refsDir, path.join(root, 'b'))!;
    assert.equal(r2.sent, todo.length);
    assert.match(fs.readFileSync(r2.file, 'utf-8'), /Real entries for the other 2 file\(s\) already exist/);
});

test('full flow: COMPLETE only when all files are covered, finish needs the synthesis, guard blocks until then', () => {
    const root = repo();
    cmdPlan(root);
    const plan = loadPlan(root)!;
    const script = path.join(root, 'validate.js');

    assert.ok(guardDecision(root, script)?.includes('NOT finished'), 'guard blocks an unfinished scan');
    for (const l of plan.layers.slice(0, -1)) document(l, l.base, l.files);
    assert.match(cmdVerify(root), /STATUS: INCOMPLETE/);
    assert.match(cmdFinish(root), /NOT FINISHED/);

    const last = plan.layers[plan.layers.length - 1];
    document(last, last.base, last.files);
    const v = cmdVerify(root);
    assert.match(v, /STATUS: COMPLETE/);
    assert.match(v, /6\/6/);
    assert.ok(fs.existsSync(path.join(last.outDir, 'UNIT-COMPLETE.md')));
    assert.ok(!fs.existsSync(path.join(last.outDir, 'REMAINING.md')));

    assert.ok(guardDecision(root, script)?.includes('synthesis'), 'scan done but synthesis missing: still blocked');
    assert.match(cmdFinish(root), /synthesis has not produced/);
    const rb = cmdReduceBrief(root, refsDir);
    assert.match(rb, /REDUCE BRIEF/);
    const reduceBrief = fs.readFileSync(path.join(plan.scanRoot, '.villa', 'REDUCE-BRIEF.md'), 'utf-8');
    assert.ok(!/\{\{[A-Z_]+\}\}/.test(reduceBrief), 'no unsubstituted placeholders');
    assert.match(reduceBrief, /6\/6 source files documented/);

    fs.writeFileSync(path.join(plan.scanRoot, 'MASTER-BUG-REGISTER.md'), '# register\n### BUG-001 x\n### BUG-002 y\n');
    const fin = cmdFinish(root);
    assert.match(fin, /DONE\s+complete — 6\/6/);
    assert.match(fin, /2 finding id/);
    assert.equal(guardDecision(root, script), null, 'guard releases after finish');
});

test('two waves with no progress end the scan phase as STALLED, and the result is reported partial', () => {
    const root = repo();
    cmdPlan(root);
    const plan = loadPlan(root)!;
    document(plan.layers[0], plan.layers[0].base, plan.layers[0].files);
    cmdVerify(root);
    cmdNext(root, refsDir); cmdVerify(root);          // wave 1: nothing added
    cmdNext(root, refsDir);
    assert.match(cmdVerify(root), /STATUS: STALLED/);  // wave 2: nothing added
    fs.writeFileSync(path.join(plan.scanRoot, 'MASTER-BUG-REGISTER.md'), '# r\n');
    assert.match(cmdFinish(root), /DONE\s+PARTIAL/);
});

test('guard is inert without a run, after abort, and for a stale run', () => {
    const root = repo();
    assert.equal(guardDecision(root, 'x'), null, 'no run');
    cmdPlan(root);
    assert.ok(guardDecision(root, 'x'));
    cmdAbort(root);
    assert.equal(guardDecision(root, 'x'), null, 'aborted');
    cmdPlan(root);
    const sp = path.join(plan(root).scanRoot, '.villa', 'state.json');
    const st = JSON.parse(fs.readFileSync(sp, 'utf-8'));
    st.updatedAt = new Date(Date.now() - 2 * 3600_000).toISOString();
    fs.writeFileSync(sp, JSON.stringify(st));
    assert.equal(guardDecision(root, 'x'), null, 'stale run must not trap other sessions');
});
function plan(root: string) { return loadPlan(root)!; }

test('verify warns when a source file was edited after the plan', () => {
    const root = repo();
    cmdPlan(root);
    const p = path.join(root, 'backend', 'app', 'views.py');
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(p, later, later);
    assert.match(cmdVerify(root), /WARNING .*views\.py/);
});

test('scanRootOf matches the extension layout', () => {
    assert.equal(scanRootOf('/r'), path.join('/r', 'scan-results', 'full-validation'));
});

test('guard lets the model wait for a recent wave, but not an abandoned one', () => {
    const root = repo();
    cmdPlan(root);
    cmdNext(root, refsDir);
    assert.equal(guardDecision(root, 'x'), null, 'a wave just went out: the model is waiting, not quitting');
    const sp = path.join(plan(root).scanRoot, '.villa', 'state.json');
    const st = JSON.parse(fs.readFileSync(sp, 'utf-8'));
    st.waveAt = new Date(Date.now() - 20 * 60_000).toISOString();
    fs.writeFileSync(sp, JSON.stringify(st));
    const reason = guardDecision(root, 'x');
    assert.ok(reason && /wave was dispatched/.test(reason) && /verify/.test(reason));
});
