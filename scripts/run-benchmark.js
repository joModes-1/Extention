// Runner: reads the OpenRouter key from Cline's config and runs the benchmark.
// Usage: node scripts/run-benchmark.js [--improved] [--files N] [--all]
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function getOpenRouterKey() {
    // Try Cline's provider settings first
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
    // Try env
    return process.env.OPENROUTER_KEY || process.env.OPENAI_API_KEY || '';
}

const key = getOpenRouterKey();
if (!key) {
    console.error('No OpenRouter key found. Set OPENROUTER_KEY or configure Cline.');
    process.exit(1);
}

const args = process.argv.slice(2);
const result = spawnSync('node', [path.join(__dirname, 'benchmark-review.js'), ...args], {
    stdio: 'inherit',
    env: { ...process.env, OPENROUTER_KEY: key }
});
process.exit(result.status ?? 1);
