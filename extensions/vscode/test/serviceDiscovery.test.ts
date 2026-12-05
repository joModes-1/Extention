/**
 * /validate-full service discovery: services are where dependencies are declared, not folders.
 * Each test builds a real directory tree in a temp dir.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { discoverServices, splitServiceIntoLayers, listSourceFiles, planMisplacedDocMoves } from '../src/chat/serviceDiscovery';

/** Create a tree: keys are relative paths, values file contents. */
function tree(files: Record<string, string>, name = 'ws'): string {
    const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'villa-svc-')), name);
    for (const [rel, body] of Object.entries(files)) {
        const p = path.join(root, rel);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, body);
    }
    return root;
}
const PKG = JSON.stringify({ name: 'x', dependencies: {} });
const many = (dir: string, n: number, ext = 'php') =>
    Object.fromEntries(Array.from({ length: n }, (_, i) => [`${dir}/F${i}.${ext}`, '<?php']));
const rels = (root: string, ps: string[]) => ps.map((p) => path.relative(root, p).split(path.sep).join('/')).sort();
const split = (s: { name: string; path: string }, boundaries: string[], maxFiles = 120) =>
    splitServiceIntoLayers(s, { boundaries, maxFiles, maxDepth: 3 });

test('Laravel repo (composer.json + package.json at root) is ONE service, not one per folder', () => {
    const root = tree({
        'composer.json': '{}', 'package.json': JSON.stringify({ private: true, scripts: { dev: 'vite' } }),
        'artisan': '', 'vite.config.js': 'export default {}',
        'app/Models/User.php': '<?php', 'app/Http/Controllers/A.php': '<?php',
        'config/app.php': '<?php', 'routes/web.php': '<?php', 'database/migrations/m.php': '<?php',
        'tests/Feature/T.php': '<?php', 'bootstrap/app.php': '<?php', 'public/index.php': '<?php',
        'vendor/laravel/framework/composer.json': '{}', 'vendor/laravel/framework/src/X.php': '<?php',
        'node_modules/vite/package.json': PKG, 'storage/framework/views/v.php': '<?php',
    }, 'core-service');
    const d = discoverServices(root);
    assert.equal(d.services.length, 1);
    const [svc] = d.services;
    assert.equal(svc.name, 'core-service');
    assert.equal(svc.path, root);
    assert.deepEqual(svc.manifests, ['composer.json', 'package.json']);
    assert.equal(svc.sourceFiles, 9);   // vendor, node_modules and storage are not source
    assert.equal(d.unowned.files, 0);

    const layers = split(svc, d.boundaries).map((l) => l.name).sort();
    assert.deepEqual(layers, [
        'core-service/(root)', 'core-service/app', 'core-service/bootstrap', 'core-service/config',
        'core-service/database', 'core-service/public', 'core-service/routes', 'core-service/tests',
    ]);
});

test('monorepo apps/api + apps/worker + apps/dashboard → three services; code-less workspace root is an aggregator', () => {
    const root = tree({
        'package.json': JSON.stringify({ name: 'mono', private: true, workspaces: ['apps/*'] }),
        'turbo.json': '{}',
        'apps/api/package.json': PKG, 'apps/api/src/index.ts': '', 'apps/api/src/routes/a.ts': '',
        'apps/worker/package.json': PKG, 'apps/worker/src/jobs.ts': '',
        'apps/dashboard/package.json': PKG, 'apps/dashboard/pages/index.tsx': '',
        'apps/dashboard/node_modules/react/package.json': PKG,
    });
    const d = discoverServices(root);
    assert.deepEqual(d.services.map((s) => s.name), ['apps-api', 'apps-dashboard', 'apps-worker']);
    assert.deepEqual(d.services.map((s) => s.rel), ['apps/api', 'apps/dashboard', 'apps/worker']);
    assert.deepEqual(rels(root, d.aggregators), ['']);
    assert.equal(d.unowned.files, 0);
    const api = d.services[0];
    // Layers are named under their service, so its docs land in apps/api/scan-results/….
    assert.deepEqual(split(api, d.boundaries).map((l) => l.name), ['apps-api/src']);
});

test('services/* microservices each with composer.json; root scripts without a manifest are reported, not scanned', () => {
    const root = tree({
        'services/core-service/composer.json': '{}', 'services/core-service/app/A.php': '<?php',
        'services/finance-service/composer.json': '{}', 'services/finance-service/app/B.php': '<?php',
        'services/empty-notes/README.md': '# notes',
        'load-testing/requirements.txt': 'locust', 'load-testing/locustfile.py': '',
        'generate_collections.py': '', 'scripts/deploy.php': '<?php', 'docs/x.md': '',
    });
    const d = discoverServices(root);
    assert.deepEqual(d.services.map((s) => s.name), ['load-testing', 'services-core-service', 'services-finance-service']);
    assert.equal(d.unowned.files, 2);
    assert.ok(d.unowned.where.some((w) => w.startsWith('scripts/')));
    assert.ok(d.unowned.where.some((w) => w.startsWith('(root files)')));
    assert.equal(d.fallback, false);
});

test('a root project with its own code AND nested packages: the root never swallows a nested service', () => {
    const root = tree({
        'package.json': JSON.stringify({ name: 'root', scripts: { build: 'x' } }),
        'scripts/build.js': '', 'index.js': '',
        'packages/ui/package.json': PKG, 'packages/ui/src/Button.tsx': '',
        'packages/shared.ts': '',                                  // loose code beside the nested package
        'tools/gen/package.json': PKG, 'tools/gen/main.ts': '',
    }, 'app');
    const d = discoverServices(root);
    assert.deepEqual(d.services.map((s) => s.name), ['app', 'packages-ui', 'tools-gen']);
    const rootSvc = d.services.find((s) => s.rel === '')!;
    assert.equal(rootSvc.sourceFiles, 3);                          // index.js, scripts/build.js, packages/shared.ts
    const layers = split(rootSvc, d.boundaries);
    assert.deepEqual(layers.map((l) => l.name).sort(), ['app/(root)', 'app/packages/(root)', 'app/scripts']);
    // Seeding uses the same walker — no file of a nested service leaks into the root's layers.
    const seeded = layers.flatMap((l) => listSourceFiles(l.path, { boundaries: d.boundaries, recursive: !l.name.endsWith('/(root)') }));
    assert.deepEqual(rels(root, seeded), ['index.js', 'packages/shared.ts', 'scripts/build.js']);
});

test('no manifest anywhere → the workspace root is one service', () => {
    const root = tree({ 'src/a.php': '<?php', 'lib/b.php': '<?php' }, 'plain');
    const d = discoverServices(root);
    assert.equal(d.fallback, true);
    assert.deepEqual(d.services.map((s) => [s.name, s.rel]), [['plain', '']]);
    assert.deepEqual(d.boundaries, []);
});

test('marker package.json, fixtures, virtualenvs and build output do not create services', () => {
    const root = tree({
        'go.mod': 'module x', 'main.go': '', 'internal/a.go': '',
        'internal/esm/package.json': JSON.stringify({ type: 'module' }), 'internal/esm/x.js': '',
        'testdata/proj/package.json': PKG, 'testdata/proj/i.js': '',
        'test/fixtures/app/composer.json': '{}', 'test/fixtures/app/a.php': '<?php',
        'venv/pyvenv.cfg': 'home = /usr', 'venv/lib/python3/site.py': '', 'venv/requirements.txt': '',
        'rust/Cargo.toml': '[package]', 'rust/src/lib.rs': '', 'rust/target/debug/build/gen.rs': '',
        'dotnet/Api.csproj': '<Project/>', 'dotnet/Program.cs': '', 'dotnet/obj/Gen.cs': '', 'dotnet/bin/x.cs': '',
    }, 'svc');
    const d = discoverServices(root);
    assert.deepEqual(d.services.map((s) => s.name).sort(), ['dotnet', 'rust', 'svc']);
    const rootSvc = d.services.find((s) => s.rel === '')!;
    // main.go, internal/a.go, internal/esm/x.js, testdata/proj/i.js, test/fixtures/app/a.php — fixtures stay with their parent
    assert.equal(rootSvc.sourceFiles, 5);
    assert.equal(d.services.find((s) => s.rel === 'rust')!.sourceFiles, 1);
    assert.equal(d.services.find((s) => s.rel === 'dotnet')!.sourceFiles, 1);
});

test('names stay compatible with earlier runs: backend/services/x → backend-x; collisions get a suffix', () => {
    const root = tree({
        'backend/services/billing/composer.json': '{}', 'backend/services/billing/a.php': '<?php',
        'backend/billing/composer.json': '{}', 'backend/billing/b.php': '<?php',
        'frontend/package.json': PKG, 'frontend/app.vue': '',
    });
    const names = discoverServices(root).services.map((s) => `${s.rel}=${s.name}`);
    assert.deepEqual(names, ['backend/billing=backend-billing', 'backend/services/billing=backend-billing-2', 'frontend=frontend']);
});

test('user excludes (scanExclude / .validationignore names) are honoured', () => {
    const root = tree({
        'apps/api/package.json': PKG, 'apps/api/a.ts': '',
        'vendored-lib/package.json': PKG, 'vendored-lib/x.ts': '',
    });
    assert.deepEqual(discoverServices(root, { skip: ['vendored-lib'] }).services.map((s) => s.name), ['apps-api']);
});

test('big layers split further; a directory holding a nested service is always split around it', () => {
    const root = tree({
        'composer.json': '{}',
        ...many('app/Http/Controllers', 60), ...many('app/Http/Middleware', 40), ...many('app/Models', 10),
        'modules/billing/composer.json': '{}', ...many('modules/billing/src', 3),
        'modules/Helpers.php': '<?php',
    }, 'big');
    const d = discoverServices(root);
    assert.deepEqual(d.services.map((s) => s.name), ['big', 'modules-billing']);
    // 110 files fit one layer; modules/ is split around the nested billing service whatever its size.
    const layers = split(d.services.find((s) => s.rel === '')!, d.boundaries).map((l) => l.name).sort();
    assert.deepEqual(layers, ['big/app', 'big/modules/(root)']);
    // With a lower cap app splits, then Http splits again.
    const finer = split(d.services.find((s) => s.rel === '')!, d.boundaries, 60).map((l) => l.name).sort();
    assert.deepEqual(finer, ['big/app/Http/Controllers', 'big/app/Http/Middleware', 'big/app/Models', 'big/modules/(root)']);
});

test('docs written under the old folder-as-service layout are planned into the service home', () => {
    const root = tree({
        'composer.json': '{}', 'app/A.php': '<?php',
        'app/scan-results/full-validation/.validation-state.json': '{"commit":"abc1234"}',
        'app/scan-results/full-validation/services/app/Http/Controllers/file-ledger/x.md': 'done',
        'app/scan-results/full-validation/services/app/Http/Controllers/UNIT-COMPLETE.md': 'ok',
        'app/scan-results/full-validation/services/app/Models/SCAN-MANIFEST.md': 'Head: abc1234',
        'scan-results/full-validation/services/core/app/Models/SCAN-MANIFEST.md': 'already here',
    }, 'core');
    const home = path.join(root, 'scan-results', 'full-validation');
    const plan = planMisplacedDocMoves({ name: 'core', path: root }, home);
    assert.deepEqual(rels(root, plan.strayHomes), ['app/scan-results/full-validation']);
    assert.deepEqual(plan.moves.map((m) => [path.relative(root, m.from), path.relative(root, m.to)].map((p) => p.split(path.sep).join('/'))), [
        ['app/scan-results/full-validation/services/app/Http/Controllers', 'scan-results/full-validation/services/core/app/Http/Controllers'],
        // app/Models is NOT moved: its target already exists and is never overwritten.
    ]);
});
