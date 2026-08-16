// Probe 2: compare deepseek-v4-flash WITH and WITHOUT reasoning, same file + prompt.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

function getOpenRouterKey() {
    const candidates = [
        path.join(os.homedir(), '.cline', 'data', 'settings', 'providers.json'),
        path.join(process.env.APPDATA || '', 'cline', 'data', 'settings', 'providers.json')
    ];
    for (const c of candidates) {
        try {
            const j = JSON.parse(fs.readFileSync(c, 'utf-8'));
            if (j.providers?.openrouter?.settings?.apiKey) return j.providers.openrouter.settings.apiKey;
        } catch {}
    }
    return process.env.OPENROUTER_KEY || '';
}

const SYSTEM = `You are an expert code reviewer: precise, opinionated, and honest.
Review the code snippet and return ONLY a JSON object with an "issues" array.
Each issue: {severity, message, line, column, fixSuggestion, confidence, ruleId, category}
- severity: "critical" (data loss/security), "major" (logic bug), "minor" (correctness), "info" (advisory)
- confidence: "verified" | "confirmed" | "likely" | "speculative"
- category: "security" | "bug" | "api" | "performance" | "error_handling" | "data_integrity" | "style"
STRICT: message under 140 chars, fixSuggestion under 100 chars, max 12 issues, no markdown, no preamble.
If no issues, return {"issues":[]}.`;

async function run(axios, key, extraBody, label) {
    const file = fs.readFileSync(path.join(__dirname, '..', 'benchmark-test-files', 'LocalAIClient.ts'), 'utf-8');
    const body = {
        model: 'deepseek/deepseek-v4-flash',
        messages: [
            { role: 'system', content: SYSTEM },
            { role: 'user', content: `Review file "LocalAIClient.ts" (typescript, 240 lines).\n\`\`\`typescript\n${file}\n\`\`\`` }
        ],
        response_format: { type: 'json_object' },
        max_tokens: 4000,
        ...extraBody
    };
    const t0 = Date.now();
    const resp = await axios.post('https://openrouter.ai/api/v1/chat/completions', body, {
        headers: { 'Authorization': `Bearer ${key}`, 'HTTP-Referer': 'https://villacode.site', 'X-Title': 'Villa Probe2' },
        timeout: 120000
    });
    const ms = Date.now() - t0;
    const choice = resp.data.choices?.[0];
    const usage = resp.data.usage || {};
    console.log(`--- ${label} ---`);
    console.log(`time: ${(ms / 1000).toFixed(1)}s  finish: ${choice?.finish_reason}`);
    console.log(`usage: ${usage.prompt_tokens} in / ${usage.completion_tokens} out (reasoning: ${usage.completion_tokens_details?.reasoning_tokens ?? 0})`);
    const content = choice?.message?.content || '';
    let issues = 0;
    try { issues = (JSON.parse(content.match(/\{[\s\S]*\}/)?.[0] || '{}')?.issues || []).length; } catch {}
    console.log(`content: ${content.length} chars, parsed issues: ${issues}`);
    console.log();
    return { ms, content, usage };
}

(async () => {
    const key = getOpenRouterKey();
    const axios = require('axios');
    const a = await run(axios, key, {}, 'DEFAULT (reasoning on)');
    const b = await run(axios, key, { reasoning: { enabled: false } }, 'REASONING OFF');
    console.log('=== verdict ===');
    console.log(`default: ${(a.ms / 1000).toFixed(1)}s, ${a.usage.completion_tokens} out tok, ${(a.content.match(/"issues"/g) || []).length} issues-marker`);
    console.log(`off:     ${(b.ms / 1000).toFixed(1)}s, ${b.usage.completion_tokens} out tok, ${(b.content.match(/"issues"/g) || []).length} issues-marker`);
})().catch((e) => { console.error('ERR:', e.response?.data || e.message); process.exit(1); });