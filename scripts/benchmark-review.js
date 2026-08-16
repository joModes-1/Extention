// Benchmark harness for the Villa Code review pipeline.
// Measures the EXACT LocalAIClient path (BYOK) used by `/review file1, file2`.
// Usage:
//   node scripts/benchmark-review.js                     # dry-run: estimates prompt size only
//   OPENROUTER_KEY=sk-or-v1-... node scripts/benchmark-review.js  # live: calls OpenRouter
//   OPENROUTER_KEY=... node scripts/benchmark-review.js --improved  # test improved prompt
//   OPENROUTER_KEY=... node scripts/benchmark-review.js --files 3   # test with 3 files
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

// Configuration
const TEST_DIR = path.join(__dirname, '..', 'benchmark-test-files');
const RESULTS_DIR = path.join(TEST_DIR, 'results');
const CACHE_FILE = path.join(__dirname, '..', '.validation-state.json');
const CACHE_DIR = path.join(__dirname, '..', 'node_modules', '.cache', 'villa-validation');

// ====== Current production prompt (copy of LocalAIClient.buildPrompt) ======
function buildPromptBaseline(fileName, language, content) {
    return `Please review the following ${language} code in file "${fileName}":
\`\`\`${language}
${content}
\`\`\`
Provide a professional review with actionable issues.`;
}

const SYSTEM_PROMPT_BASELINE = `You are an expert software engineer and security researcher.
Review the following code and identify bugs, security vulnerabilities, and performance issues.
Return your response ONLY as a JSON object in this format:
{
  "issues": [
    {
      "severity": "critical" | "major" | "minor" | "info",
      "message": "Detailed description",
      "line": 1,
      "column": 1,
      "source": "Villa-Local",
      "ruleId": "optional-id"
    }
  ]
}`;

// ====== Improved prompt ======
function buildPromptImproved(fileName, language, content) {
    const lines = content.split('\n').length;
    const MAX_PROMPT_CHARS = 15000; // ~3750 tokens — stay under context budget
    let body = content;
    if (body.length > MAX_PROMPT_CHARS) {
        // Truncate the MIDDLE: keep the first 40% and last 30% of the file.
        // This preserves imports/setup (head) and the main logic (tail).
        const headLen = Math.round(MAX_PROMPT_CHARS * 0.55);
        const tailLen = Math.round(MAX_PROMPT_CHARS * 0.35);
        body = content.slice(0, headLen)
            + `\n\n/* ... [TRUNCATED ${content.length - headLen - tailLen} chars / ~${Math.round((content.length - headLen - tailLen) / 100)} lines] ... */\n\n`
            + content.slice(content.length - tailLen);
    }
    return `Review the file "${fileName}" (${language}, ${lines} lines).

STRICT OUTPUT RULES (violating these will break the response):
- Return ONLY a JSON object. No markdown, no code fences, no preamble, no trailing text.
- Every issue message must be ONE sentence, under 140 characters.
- fixSuggestion must be under 100 characters.
- Report at most the 12 most important issues.

Focus on issues that matter. Ignore opinion and style. Prioritise:
1. Security (SQL injection, XSS, auth bypass, hardcoded secrets, path traversal)
2. Logic bugs (off-by-one, null pointer, race, state machine, infinite loop)
3. Data integrity (unvalidated input, unsafe deserialisation, data loss)
4. API / contract breaks (wrong return type, missing error handling)
5. Performance (N+1 query, O(n^2) hot path, blocking I/O in async, memory leak)
6. Error handling (swallowed exceptions, silent failure, no recovery path)

\`\`\`${language}
${body}
\`\`\`

Each issue: {severity, message, line, fixSuggestion, confidence, category}.
severity: critical > major > minor > info. confidence: verified/confirmed/likely/speculative.
category: security/bug/api/performance/error_handling/data_integrity/style.
Be honest about what you cannot verify statically.`;
}

const SYSTEM_PROMPT_IMPROVED = `You are an expert code reviewer: precise, opinionated, and honest.
Review the code snippet and return ONLY a JSON object with an "issues" array.
Each issue: {severity, message, line, column, fixSuggestion, confidence, ruleId, category}
- severity: "critical" (data loss/security), "major" (logic bug), "minor" (correctness), "info" (advisory)
- confidence: "verified" (I'm certain), "confirmed" (strong evidence), "likely" (good signal), "speculative" (weak signal)
- line: exact line number if known, else 1
- category: "security" | "bug" | "api" | "performance" | "error_handling" | "data_integrity" | "style"
If no issues, return {"issues":[]}.`;

// ====== Token estimation ======
const TOKENS_PER_CHAR = 1 / 4; // ~4 chars per token for code
function estimateTokens(text) {
    return Math.round(text.length * TOKENS_PER_CHAR);
}

// ====== OpenRouter API call ======
async function callOpenRouter(system, user, mode) {
    const apiKey = process.env.OPENROUTER_KEY;
    if (!apiKey) {
        return { mode, promptTokens: estimateTokens(system + user), completionTokens: 0, totalTokens: estimateTokens(system + user), issues: [], usage: null, wallTimeMs: 0 };
    }
    const t0 = Date.now();
    const axios = require('axios');
    const body = {
        model: 'deepseek/deepseek-v4-flash',
        messages: [
            { role: 'system', content: system },
            { role: 'user', content: user }
        ],
        response_format: { type: 'json_object' }
    };
    // Improved mode: (1) cap output so the model can't ramble, (2) disable hidden
    // reasoning tokens — measured 7.4× faster (41.6s → 5.6s) with equal issue count.
    if (mode === 'improved') {
        body.max_tokens = 2500;
        body.reasoning = { enabled: false };
    }
    const resp = await axios.post('https://openrouter.ai/api/v1/chat/completions', body, {
        headers: {
            'Authorization': `Bearer ${apiKey}`,
            'HTTP-Referer': 'https://villacode.site',
            'X-Title': 'Villa Code Benchmark'
        },
        timeout: 120000 // 2 min — don't hang forever (the AI found this bug!)
    });
    const wallTimeMs = Date.now() - t0;
    const choice = resp.data.choices[0].message.content;
    const usage = resp.data.usage || {};
    const promptTokens = usage.prompt_tokens || 0;
    const completionTokens = usage.completion_tokens || 0;
    const totalTokens = usage.total_tokens || (promptTokens + completionTokens);
    return { mode, promptTokens, completionTokens, totalTokens, response: choice, usage, wallTimeMs };
}

// ====== JSON parsing (tolerant) ======
function parseResponse(content, fileName) {
    if (!content) return { issues: [] };
    try {
        const jsonMatch = content.match(/\{[\s\S]*\}/);
        const jsonStr = jsonMatch ? jsonMatch[0] : content;
        const parsed = JSON.parse(jsonStr);
        const issues = (parsed.issues || []).map((i) => ({
            ...i,
            fileName,
            range: i.range || { startLine: i.line || 1, startCol: i.column || 1, endLine: i.line || 1, endCol: i.column || 1 }
        }));
        return { issues };
    } catch {
        return { issues: [], parseError: 'Failed to parse AI response as JSON' };
    }
}

// ====== Cache clearing ======
function clearCache() {
    let cleared = [];
    // 1) validation-state.json
    if (fs.existsSync(CACHE_FILE)) { fs.rmSync(CACHE_FILE, { force: true }); cleared.push(CACHE_FILE); }
    // 2) node_modules/.cache/villa-validation
    if (fs.existsSync(CACHE_DIR)) { fs.rmSync(CACHE_DIR, { recursive: true, force: true }); cleared.push(CACHE_DIR); }
    // 3) .validation-state.json in workspace subtrees
    const wsDirs = ['extensions/vscode/', 'system-validation/', 'apps/api/', 'benchmark-test-files/'];
    for (const d of wsDirs) {
        const dd = path.join(__dirname, '..', d);
        if (fs.existsSync(dd)) {
            const vf = path.join(dd, '.validation-state.json');
            if (fs.existsSync(vf)) { fs.rmSync(vf, { force: true }); cleared.push(vf); }
        }
    }
    return cleared;
}

// ====== Cost estimation ======
const MODEL_PRICING = {
    'deepseek/deepseek-v4-flash': { input: 0.00015, output: 0.0006, description: 'DeepSeek V4 Flash' },
    default: { input: 0.003, output: 0.012, description: 'Default (Sonnet-level)' }
};
function estimateCost(tokens, dir) {
    const p = MODEL_PRICING['deepseek/deepseek-v4-flash'] || MODEL_PRICING.default;
    return dir === 'input' ? (tokens / 1000) * p.input : (tokens / 1000) * p.output;
}

// ====== Main ======
async function main() {
    const args = process.argv.slice(2);
    const useImproved = args.includes('--improved');
    const numFiles = args.includes('--files') ? parseInt(args[args.indexOf('--files') + 1], 10) || 1 : 1;
    const isDryRun = !process.env.OPENROUTER_KEY;

    // Pick test files (sorted by size, take requested number)
    const allFiles = fs.readdirSync(TEST_DIR).filter((f) => f.endsWith('.ts')).sort((a, b) => {
        return fs.statSync(path.join(TEST_DIR, a)).size - fs.statSync(path.join(TEST_DIR, b)).size;
    });
    const selected = allFiles.slice(0, numFiles);

    // Clear cache
    const cleared = clearCache();
    console.log(`=== Villa Code Review Pipeline Benchmark ===`);
    console.log(`Mode:            ${useImproved ? 'IMPROVED prompt' : 'BASELINE prompt'}`);
    console.log(`Files:           ${numFiles} (${selected.join(', ')})`);
    console.log(`Dry run:         ${isDryRun ? 'YES (no API key — estimating prompt size only)' : 'NO (calling OpenRouter)'}`);
    if (cleared.length > 0) console.log(`Cache cleared:   ${cleared.length} item(s)`);
    console.log();

    // Build results
    const results = [];
    for (const f of selected) {
        const abs = path.join(TEST_DIR, f);
        const content = fs.readFileSync(abs, 'utf-8');
        const lines = content.split('\n').length;
        const lang = 'typescript';
        const fileName = f;

        const buildPrompt = useImproved ? buildPromptImproved : buildPromptBaseline;
        const systemPrompt = useImproved ? SYSTEM_PROMPT_IMPROVED : SYSTEM_PROMPT_BASELINE;
        const userPrompt = buildPrompt(fileName, lang, content);

        const { mode, promptTokens, completionTokens, totalTokens, response, usage, wallTimeMs } = await callOpenRouter(systemPrompt, userPrompt, useImproved ? 'improved' : 'baseline');

        let issues = [];
        let parseError = null;
        if (response) {
            ({ issues, parseError } = parseResponse(response, fileName));
        }

        const estPrompt = estimateTokens(systemPrompt + userPrompt);
        const estCompletion = Math.round(estPrompt * 0.3); // typical review output ratio
        const result = {
            file: { name: fileName, lines, bytes: content.length },
            mode,
            dryRun: isDryRun,
            timing: { wallTimeMs: wallTimeMs || 0, wallTimeSec: (wallTimeMs / 1000).toFixed(2) },
            tokens: {
                prompt: promptTokens || estPrompt,
                completion: completionTokens || estCompletion,
                total: totalTokens || (promptTokens + completionTokens) || (estPrompt + estCompletion),
                estimated: isDryRun || !usage
            },
            cost: {
                input: estimateCost(promptTokens || estPrompt, 'input'),
                output: estimateCost(completionTokens || estCompletion, 'output'),
                total: (estimateCost(promptTokens || estPrompt, 'input') + estimateCost(completionTokens || estCompletion, 'output'))
            },
            issues: {
                count: issues.length,
                bySeverity: {},
                byCategory: {},
                byConfidence: {},
                items: issues.slice(0, 20) // only first 20 in result file
            },
            response: response ? response.slice(0, 500) : null,
            parseError,
            timestamp: new Date().toISOString()
        };

        // Tally issues
        for (const iss of issues) {
            const sev = iss.severity || 'unknown';
            const cat = iss.category || 'unknown';
            const conf = iss.confidence || 'unknown';
            result.issues.bySeverity[sev] = (result.issues.bySeverity[sev] || 0) + 1;
            result.issues.byCategory[cat] = (result.issues.byCategory[cat] || 0) + 1;
            result.issues.byConfidence[conf] = (result.issues.byConfidence[conf] || 0) + 1;
        }

        results.push(result);

        // Print per-file summary
        const label = `[${f}]`;
        const timeStr = isDryRun ? 'DRY RUN' : `${result.timing.wallTimeSec}s`;
        const tokenStr = `${result.tokens.total} tok (${result.tokens.prompt} in / ${result.tokens.completion} out)`;
        const costStr = `$${result.cost.total.toFixed(5)}`;
        const issueStr = `${result.issues.count} issues`;
        console.log(`${label.padEnd(30)} ${timeStr.padEnd(12)} ${tokenStr.padEnd(30)} ${costStr.padEnd(12)} ${issueStr}`);
        if (result.issues.count > 0) {
            const sev = Object.entries(result.issues.bySeverity).map(([k, v]) => `${k}:${v}`).join(' ');
            const cat = Object.entries(result.issues.byCategory).map(([k, v]) => `${k}:${v}`).join(' ');
            console.log(`  severity: ${sev}`);
            console.log(`  category: ${cat}`);
        }
        if (result.parseError) console.log(`  ⚠ parse error: ${result.parseError}`);
        if (result.response) {
            // Show first issue as sample
            if (result.issues.items.length > 0) {
                const s = result.issues.items[0];
                console.log(`  sample: [${s.severity}] L${s.line} ${s.message?.slice(0, 100)}`);
            }
        }
    }

    // Store results
    if (!fs.existsSync(RESULTS_DIR)) fs.mkdirSync(RESULTS_DIR, { recursive: true });
    const tag = useImproved ? 'improved' : 'baseline';
    const resultFile = path.join(RESULTS_DIR, `${tag}-${numFiles}f-${Date.now()}.json`);
    fs.writeFileSync(resultFile, JSON.stringify(results, null, 2), 'utf-8');
    console.log(`\nResults saved to ${resultFile}`);

    // Summary
    if (results.length > 0) {
        const totalTime = results.reduce((s, r) => s + r.timing.wallTimeMs, 0);
        const totalTokens = results.reduce((s, r) => s + r.tokens.total, 0);
        const totalCost = results.reduce((s, r) => s + r.cost.total, 0);
        const totalIssues = results.reduce((s, r) => s + r.issues.count, 0);
        console.log(`\n--- Summary ---`);
        console.log(`Total time:     ${(totalTime / 1000).toFixed(2)}s`);
        console.log(`Total tokens:   ${totalTokens}`);
        console.log(`Total cost:     $${totalCost.toFixed(5)}`);
        console.log(`Total issues:   ${totalIssues}`);
        console.log(`Avg per file:   ${(totalTime / 1000 / results.length).toFixed(2)}s / ${(totalTokens / results.length).toFixed(0)} tok / $${(totalCost / results.length).toFixed(5)}`);
    }

    // Write latest result link
    const latest = path.join(RESULTS_DIR, `latest-${tag}.json`);
    fs.writeFileSync(latest, JSON.stringify(results, null, 2), 'utf-8');
    console.log(`Latest result:  ${latest}`);
}

main().catch((err) => { console.error('Benchmark error:', err); process.exit(1); });