// Runs the 6-test quality comparison: 3 big files x {baseline, improved}.
// Usage: node scripts/run-6-test.js
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function getOpenRouterKey() {
    const candidates = [
        path.join(os.homedir(), '.cline', 'data', 'settings', 'providers.json'),
        path.join(process.env.APPDATA || '', 'cline', 'data', 'settings', 'providers.json'),
        path.join(os.homedir(), '.cline', 'providers.json')
    ];
    for (const c of candidates) {
        try {
            const j = JSON.parse(fs.readFileSync(c, 'utf-8'));
            if (j.providers?.openrouter?.settings?.apiKey) return j.providers.openrouter.settings.apiKey;
            if (j.openrouter?.apiKey) return j.openrouter.apiKey;
            if (j.apiKey) return j.apiKey;
        } catch {}
    }
    return process.env.OPENROUTER_KEY || '';
}

const key = getOpenRouterKey();
if (!key) { console.error('No OpenRouter key found.'); process.exit(1); }

// 3 files never benchmarked before, all >250 lines
const files = ['ValidationStreamManager.ts', 'validate.ts', 'normalizationService.ts'];
const modes = ['baseline', 'improved'];

const log = (msg) => console.log(`\n[${new Date().toISOString()}] ${msg}`);

for (const mode of modes) {
    for (const f of files) {
        log(`>>> ${mode.toUpperCase()} on ${f}`);
        const r = spawnSync('node', [
            path.join(__dirname, 'benchmark-review.js'),
            '--file', f,
            ...(mode === 'improved' ? ['--improved'] : [])
        ], {
            stdio: 'inherit',
            env: { ...process.env, OPENROUTER_KEY: key },
            timeout: 900000 // 15 min per run, kills if hung
        });
        if (r.status !== 0) {
            log(`!!! ${mode} on ${f} failed (status ${r.status}, signal ${r.signal || 'none'})`);
        }
    }
}

log('ALL 6 RUNS COMPLETE');
