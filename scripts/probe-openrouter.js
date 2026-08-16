// Probe: inspect the RAW OpenRouter response for deepseek-v4-flash with the improved prompt
// to see why the review returns empty content (reasoning tokens? finish_reason?).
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

(async () => {
    const key = getOpenRouterKey();
    const axios = require('axios');
    const file = fs.readFileSync(path.join(__dirname, '..', 'benchmark-test-files', 'LocalAIClient.ts'), 'utf-8');
    const body = {
        model: 'deepseek/deepseek-v4-flash',
        messages: [
            { role: 'system', content: 'You are an expert code reviewer. Return ONLY JSON.' },
            { role: 'user', content: `Review this file. Return {"issues":[...]}. File:\n\`\`\`typescript\n${file}\n\`\`\`` }
        ],
        response_format: { type: 'json_object' },
        max_tokens: 2500
    };
    const resp = await axios.post('https://openrouter.ai/api/v1/chat/completions', body, {
        headers: { 'Authorization': `Bearer ${key}`, 'HTTP-Referer': 'https://villacode.site', 'X-Title': 'Villa Probe' },
        timeout: 120000
    });
    const choice = resp.data.choices?.[0];
    console.log('finish_reason:', choice?.finish_reason);
    console.log('message keys:', Object.keys(choice?.message || {}));
    console.log('content length:', choice?.message?.content?.length ?? 0);
    console.log('content head:', JSON.stringify((choice?.message?.content || '').slice(0, 300)));
    if (choice?.message?.reasoning) console.log('reasoning head:', JSON.stringify(choice.message.reasoning.slice(0, 200)));
    console.log('usage:', JSON.stringify(resp.data.usage));
})().catch((e) => { console.error('ERR:', e.response?.data || e.message); process.exit(1); });