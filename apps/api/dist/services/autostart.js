"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AIFixEngine = void 0;
// AI-Powered Fix Engine - Smart context-aware code fixing
const events_1 = require("events");
const fs = __importStar(require("fs/promises"));
const axios_1 = __importDefault(require("axios"));
class AIFixEngine extends events_1.EventEmitter {
    config;
    totalCost = 0;
    totalTokensEstimated = 0;
    fixHistory = new Map();
    isProcessing = false;
    mode = 'manual';
    pendingFixes = new Map();
    constructor(config = {}) {
        super();
        this.config = {
            provider: config.provider || 'groq',
            model: config.model || this.getDefaultModel(config.provider || 'groq'),
            maxTokens: config.maxTokens || 4000,
            temperature: config.temperature || 0.3,
            apiKey: config.apiKey || process.env.GROQ_API_KEY || process.env.AI_API_KEY,
            apiUrl: config.apiUrl || this.getDefaultApiUrl(config.provider || 'groq'),
            costLimit: config.costLimit || 0.10,
            ...config
        };
    }
    setMode(mode) {
        this.mode = mode;
        console.log(`⚙️ [AIFixEngine] Mode set to '${mode}'`);
    }
    getDefaultModel(provider) {
        switch (provider) {
            case 'openai':
                return 'gpt-4-turbo-preview';
            case 'anthropic':
                return 'claude-3-opus-20240229';
            case 'groq':
                return 'llama-3.3-70b-versatile';
            default:
                return 'mixtral-8x7b-32768';
        }
    }
    getDefaultApiUrl(provider) {
        switch (provider) {
            case 'openai':
                return 'https://api.openai.com/v1/chat/completions';
            case 'anthropic':
                return 'https://api.anthropic.com/v1/messages';
            case 'groq':
                return 'https://api.groq.com/openai/v1/chat/completions';
            default:
                return 'https://api.groq.com/openai/v1/chat/completions';
        }
    }
    estimateCost(tokens) {
        // Real Groq pricing (as of 2024) - Input/Output combined average
        const costPer1kTokens = {
            'gpt-4-turbo-preview': 0.01,
            'gpt-3.5-turbo': 0.001,
            'claude-3-opus-20240229': 0.015,
            'claude-3-sonnet-20240229': 0.003,
            'mixtral-8x7b-32768': 0.00027, // $0.27 per 1M tokens
            'llama2-70b-4096': 0.00070, // $0.70 per 1M tokens
            'llama-3.1-8b-instant': 0.00005, // $0.05 per 1M tokens
            'deepseek-r1-distill-llama-70b': 0.00014, // $0.14 per 1M tokens
            'llama-3.3-70b-versatile': 0.00059, // $0.59 per 1M tokens
        };
        const rate = costPer1kTokens[this.config.model || ''] || 0;
        return (tokens / 1000) * rate;
    }
    async applyAIFixes(request) {
        const { file, content, issues, language } = request;
        console.log(`\n🤖 [AI Fix Engine] Applying AI-powered fixes to ${file}`);
        console.log(`   Provider: ${this.config.provider}`);
        console.log(`   Model: ${this.config.model}`);
        console.log(`   Issues to fix: ${issues.length}`);
        // Log all issues received from validators
        console.log(`\n📋 [AI Fix Engine] Issues received from validators:`);
        issues.forEach((issue, idx) => {
            console.log(`   ${idx + 1}. Line ${issue.range?.startLine}: ${issue.message}`);
            if (issue.suggestedFix) {
                const fixPreview = typeof issue.suggestedFix === 'string'
                    ? issue.suggestedFix
                    : JSON.stringify(issue.suggestedFix);
                console.log(`      Validator suggested fix: ${fixPreview.substring(0, 100)}`);
            }
            console.log(`      Severity: ${issue.severity || 'unknown'}`);
            console.log(`      Source: ${issue.source || 'unknown'}`);
        });
        console.log(``);
        // Check if file content seems wrong (empty or single line when we have many issues)
        const lines = content.split('\n');
        const maxIssueLine = Math.max(...issues.map(i => i.range?.startLine || 0).filter(l => l > 0));
        if (lines.length <= 1 && maxIssueLine > 1) {
            console.error(`   ❌ FILE CONTENT MISMATCH DETECTED!`);
            console.error(`   File has ${lines.length} lines but issues reference line ${maxIssueLine}`);
            console.error(`   The file may have been cleared or not saved properly.`);
            console.error(`   Please ensure the file contains the actual code before applying fixes.`);
            return {
                success: false,
                file,
                error: `File content mismatch: File has ${lines.length} lines but issues reference line ${maxIssueLine}. The file may be empty or not saved.`
            };
        }
        try {
            const prompt = this.buildFixPrompt(content, issues, language);
            // Check if we have direct fixes from validators (no API key needed)
            let isUsingDirectFixes = false;
            try {
                const parsed = JSON.parse(prompt);
                if (Array.isArray(parsed) && parsed.length > 0) {
                    isUsingDirectFixes = true;
                    console.log(`   ✅ Using ${parsed.length} direct fixes from validators (no API key needed)`);
                }
            }
            catch {
                // Not JSON, will need API
            }
            // Only check for API key if we're not using direct fixes
            if (!isUsingDirectFixes && !this.config.apiKey) {
                console.log(`   ⚠️ No API key configured for ${this.config.provider}`);
                console.log(`   💡 Set GROQ_API_KEY env variable (Get free key at https://console.groq.com)`);
                return {
                    success: false,
                    file,
                    error: `No API key configured for ${this.config.provider}. Set GROQ_API_KEY env variable.`
                };
            }
            // Only calculate cost if we're using AI API
            let estimatedCost = 0;
            let inputTokens = 0;
            let outputTokens = 0;
            let totalTokens = 0;
            if (!isUsingDirectFixes) {
                inputTokens = Math.ceil(prompt.length / 4); // Rough estimate: 4 chars per token
                outputTokens = Math.ceil(content.length / 4); // Estimate output similar to input
                totalTokens = inputTokens + outputTokens;
                estimatedCost = this.estimateCost(totalTokens);
                if (estimatedCost > this.config.costLimit) {
                    console.log(`   ⚠️ Estimated tokens ${totalTokens.toLocaleString()} exceed configured limit (cost limit guard active)`);
                    return {
                        success: false,
                        file,
                        error: `Estimated cost exceeds limit`
                    };
                }
                console.log(`   Tokens estimate:`);
                console.log(`      Input tokens: ${inputTokens.toLocaleString()}`);
                console.log(`      Output tokens: ~${outputTokens.toLocaleString()}`);
                console.log(`      Total tokens: ~${totalTokens.toLocaleString()}`);
            }
            else {
                console.log(`   Tokens: 0 (using direct fixes from validators)`);
            }
            const startTime = Date.now();
            const aiResponse = await this.callAIAPI(prompt);
            const duration = Date.now() - startTime;
            console.log(`   ⏱️ AI fix completed in ${duration}ms`);
            console.log(`\n📤 [AI Fix Engine] Raw AI response (first 500 chars):`);
            console.log(aiResponse.substring(0, 500));
            console.log(``);
            if (!aiResponse) {
                throw new Error('AI returned empty response');
            }
            // Try to parse JSON response with line-by-line fixes
            let fixedContent;
            try {
                const fixes = this.parseAIFixes(aiResponse);
                console.log(`   📝 AI returned ${fixes.length} line fixes`);
                // Log each fix the AI wants to apply
                console.log(`\n🔧 [AI Fix Engine] Fixes AI wants to apply:`);
                fixes.forEach((fix, idx) => {
                    console.log(`   ${idx + 1}. Line ${fix.line}:`);
                    console.log(`      Original: "${fix.original}"`);
                    console.log(`      Fixed: "${fix.fixed}"`);
                });
                console.log(``);
                if (fixes.length === 0) {
                    // No fixes from AI - this is not an error, just means AI found nothing to fix
                    console.log(`   ℹ️ AI found no issues to fix in the code`);
                    return {
                        success: true,
                        file,
                        fixedContent: content, // Return original content unchanged
                        issuesFixed: 0,
                        cost: estimatedCost,
                        model: this.config.model
                    };
                }
                // CRITICAL: Validate fixes before applying to prevent corruption
                console.log(`\n🔍 [AI Fix Engine] Validating ${fixes.length} fixes before applying...`);
                const validFixes = this.validateFixes(fixes, content, language);
                console.log(`   ✅ ${validFixes.length}/${fixes.length} fixes passed validation`);
                if (validFixes.length === 0) {
                    console.log(`   ⚠️ All fixes were invalid - returning original content`);
                    return {
                        success: false,
                        file,
                        error: 'All proposed fixes failed syntax validation',
                        issuesFixed: 0,
                        cost: estimatedCost
                    };
                }
                // Apply only validated fixes to original content line-by-line
                fixedContent = this.applyLineFixes(content, validFixes);
                // Validate that fixes were actually applied
                if (fixedContent === content) {
                    console.warn(`   ⚠️ No changes made to file - fixes didn't match any lines`);
                    console.warn(`   Original has ${content.split('\n').length} lines`);
                    console.warn(`   This usually means empty 'original' fields in fixes`);
                    return {
                        success: true,
                        file,
                        fixedContent: content, // Return original unchanged
                        issuesFixed: 0,
                        cost: estimatedCost,
                        model: this.config.model
                    };
                }
            }
            catch (parseError) {
                // Fallback: AI didn't return JSON, treat response as full fixed file
                console.warn(`   ⚠️ JSON parsing failed, using full-file response as fallback`);
                fixedContent = this.cleanAIResponse(aiResponse, language);
            }
            // Critical validation: prevent file corruption
            const originalLines = content.split('\n').length;
            const fixedLines = fixedContent.split('\n').length;
            // If file was drastically reduced (>50% line loss), don't write it
            if (fixedLines < originalLines * 0.5 && originalLines > 5) {
                console.error(`   ❌ CORRUPTION DETECTED: File would shrink from ${originalLines} to ${fixedLines} lines`);
                console.error(`   Refusing to write corrupted content`);
                throw new Error(`File corruption prevented: ${originalLines} lines → ${fixedLines} lines`);
            }
            if (!this.validateFixedContent(content, fixedContent)) {
                throw new Error('AI response validation failed');
            }
            await fs.writeFile(file, fixedContent, 'utf-8');
            const result = {
                success: true,
                file,
                fixedContent: fixedContent,
                issuesFixed: issues.length,
                cost: estimatedCost,
                model: this.config.model
            };
            this.addToHistory(file, result);
            this.totalCost += estimatedCost;
            console.log(`   ✅ Successfully applied ${issues.length} fixes using AI`);
            if (!isUsingDirectFixes) {
                console.log(`   Tokens used (estimated): ~${totalTokens.toLocaleString()}`);
            }
            // Track approximate token usage for display
            if (!isUsingDirectFixes) {
                this.totalTokensEstimated += totalTokens;
            }
            // Emit both events for compatibility
            this.emit('aiFixesApplied', result);
            this.emit('fixesApplied', {
                file,
                count: issues.length,
                source: 'ai-engine'
            });
            return result;
        }
        catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unknown error';
            console.error(`   ❌ AI fix failed: ${errorMessage}`);
            this.emit('error', {
                file,
                error: errorMessage
            });
            return {
                success: false,
                file,
                error: errorMessage
            };
        }
    }
    buildFixPrompt(content, issues, language) {
        const lines = content.split('\n');
        // Build issue list with actual code context
        const issuesWithContext = issues.map((issue, idx) => {
            let desc = `${idx + 1}. ${issue.message}`;
            if (issue.range) {
                const lineNum = issue.range.startLine;
                desc += ` (Line ${lineNum})`;
                // Add the actual problematic line
                const lineIndex = lineNum - 1;
                if (lineIndex >= 0 && lineIndex < lines.length) {
                    desc += `\n   Current: "${lines[lineIndex].trim()}"`;
                }
            }
            return desc;
        }).join('\n\n');
        // ALWAYS ask AI to generate fixes (don't use hardcoded validator fixes)
        const numberedLines = lines.map((line, idx) => `${idx + 1}: ${line}`).join('\n');
        // Filter issues to only those with valid line numbers that exist in the file
        const issuesWithLines = issues.filter(issue => {
            if (!issue.range || issue.range.startLine <= 0)
                return false;
            const lineIndex = issue.range.startLine - 1;
            if (lineIndex >= lines.length) {
                console.warn(`   ⚠️ Skipping issue for line ${issue.range.startLine} (file has ${lines.length} lines)`);
                console.warn(`      Issue: ${issue.message}`);
                return false;
            }
            return true;
        });
        if (issuesWithLines.length === 0) {
            console.log(`   ⚠️ No issues with valid line numbers to fix`);
            console.log(`   ℹ️ All ${issues.length} issues were for lines that don't exist in the file`);
            return '[]'; // Return empty array
        }
        return `You are an intelligent code fixer. Analyze and fix the issues below.

Return a JSON array with your fixes:
[
  {"line": <number>, "original": "<exact current line>", "fixed": "<corrected line>"}
]

ISSUES FOUND:
${issuesWithContext}

CODE:
${numberedLines}

Analyze the code and issues. Apply your knowledge to fix them correctly. Return ONLY the JSON array.`;
    }
    async callAIAPI(prompt) {
        // Check if prompt is already JSON (direct fixes from suggestedFix)
        try {
            const parsed = JSON.parse(prompt);
            if (Array.isArray(parsed)) {
                console.log(`   📝 Bypassing AI API - using ${parsed.length} direct fixes`);
                return prompt; // Return the JSON directly
            }
        }
        catch {
            // Not JSON, continue with AI API call
        }
        // Debug API key
        if (!this.config.apiKey) {
            throw new Error('❌ No API key configured! Set GROQ_API_KEY environment variable.');
        }
        console.log(`🔑 [AI Fix Engine] Using API key: ${this.config.apiKey.substring(0, 10)}...`);
        console.log(`🌐 [AI Fix Engine] API URL: ${this.config.apiUrl}`);
        console.log(`🤖 [AI Fix Engine] Model: ${this.config.model}`);
        console.log(`📝 [AI Fix Engine] Prompt length: ${prompt.length} chars`);
        // Check prompt length - Groq has limits
        if (prompt.length > 30000) {
            throw new Error(`❌ Prompt too long (${prompt.length} chars). Max 30,000 chars for Groq.`);
        }
        const headers = {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${this.config.apiKey}`
        };
        let requestBody;
        if (this.config.provider === 'anthropic') {
            requestBody = {
                model: this.config.model,
                max_tokens: this.config.maxTokens,
                temperature: this.config.temperature,
                messages: [{
                        role: 'user',
                        content: prompt
                    }]
            };
            headers['anthropic-version'] = '2023-06-01';
            headers['x-api-key'] = this.config.apiKey;
            delete headers['Authorization'];
        }
        else {
            requestBody = {
                model: this.config.model,
                messages: [
                    {
                        role: 'system',
                        content: 'You are an expert code fixer. Return only fixed code without explanations.'
                    },
                    {
                        role: 'user',
                        content: prompt
                    }
                ],
                max_tokens: this.config.maxTokens,
                temperature: this.config.temperature
            };
        }
        try {
            const response = await axios_1.default.post(this.config.apiUrl, requestBody, {
                headers,
                timeout: 30000
            });
            if (this.config.provider === 'anthropic') {
                return response.data.content[0].text;
            }
            else {
                return response.data.choices[0].message.content;
            }
        }
        catch (error) {
            console.error('❌ [AI Fix Engine] API call failed:');
            console.error('   Status:', error.response?.status);
            console.error('   Status Text:', error.response?.statusText);
            console.error('   Response:', error.response?.data);
            console.error('   Request URL:', this.config.apiUrl);
            console.error('   Request Body:', JSON.stringify(requestBody, null, 2));
            if (error.response?.status === 400) {
                throw new Error(`❌ Bad Request (400): ${error.response?.data?.error?.message || 'Invalid API request'}`);
            }
            else if (error.response?.status === 401) {
                throw new Error(`❌ Unauthorized (401): Invalid API key. Get a free key at https://console.groq.com/`);
            }
            else if (error.response?.status === 429) {
                throw new Error(`❌ Rate Limited (429): Too many requests. Try again later.`);
            }
            else {
                throw new Error(`❌ API Error (${error.response?.status || 'Unknown'}): ${error.message}`);
            }
        }
    }
    parseAIFixes(response) {
        try {
            console.log(`   📥 Raw AI response (first 1000 chars):\n${response.substring(0, 1000)}`);
            // Remove markdown code blocks if present
            let cleaned = response.replace(/^```[\w]*\n/, '').replace(/\n```$/, '').trim();
            // Try to find JSON array in the response
            const jsonMatch = cleaned.match(/\[\s*{[\s\S]*}\s*\]/);
            if (jsonMatch) {
                cleaned = jsonMatch[0];
            }
            else {
                console.warn('   ⚠️ No JSON array pattern found, trying to parse whole response');
            }
            const fixes = JSON.parse(cleaned);
            if (!Array.isArray(fixes)) {
                throw new Error('Response is not an array');
            }
            console.log(`   ✅ Parsed ${fixes.length} fixes from AI response`);
            if (fixes.length === 0) {
                console.warn('   ⚠️ WARNING: AI returned empty array []');
                console.warn('   This means AI thinks no fixes are needed or misunderstood the prompt');
            }
            return fixes;
        }
        catch (error) {
            console.error('   ❌ Failed to parse AI JSON response:', error);
            console.error('   Response:', response.substring(0, 500));
            throw new Error(`Invalid JSON response from AI: ${error}`);
        }
    }
    validateFixes(fixes, content, language) {
        const lines = content.split('\n');
        const validFixes = [];
        const isJavaScriptLike = !language || ['javascript', 'typescript', 'jsx', 'tsx'].includes(language);
        for (const fix of fixes) {
            const lineIndex = fix.line - 1;
            let isValid = true;
            let reason = '';
            // Check 1: Line must exist
            if (lineIndex < 0 || lineIndex >= lines.length) {
                isValid = false;
                reason = `Line ${fix.line} out of bounds (file has ${lines.length} lines)`;
            }
            // Check 2: Original and fixed must be different
            else if (fix.original.trim() === fix.fixed.trim()) {
                isValid = false;
                reason = 'Original and fixed are identical';
            }
            // Check 3: Don't add content to empty lines (usually errors)
            else if (!fix.original || fix.original.trim() === '') {
                // Special case: Allow single punctuation fixes for missing commas
                if (fix.fixed && fix.fixed.trim() === ',') {
                    // This is likely a misunderstood comma fix - reject it
                    isValid = false;
                    reason = 'Cannot add standalone comma to empty line - fix the previous line instead';
                }
                else if (fix.fixed && fix.fixed.trim() !== '') {
                    isValid = false;
                    reason = 'Trying to add content to empty line (likely error)';
                }
            }
            // Check 4: JavaScript-specific syntax validation
            else if (isJavaScriptLike) {
                const currentLine = lines[lineIndex]?.trim() || '';
                const fixedTrimmed = fix.fixed.trim();
                const originalTrimmed = fix.original.trim();
                // CRITICAL: Never remove 'return' keyword
                if (originalTrimmed.startsWith('return ') && !fixedTrimmed.startsWith('return')) {
                    isValid = false;
                    reason = 'Fix removes return keyword - this breaks code logic';
                }
                // Detect if we're inside an object (check surrounding context)
                const isInObject = this.isInsideObject(lines, lineIndex);
                // Rule: Don't use semicolons in object properties
                if (isInObject && fixedTrimmed.match(/:\s*[^;]+;\s*$/)) {
                    isValid = false;
                    reason = 'Semicolon not allowed in object property (use comma)';
                }
                // Rule: Don't add standalone commas
                if (fixedTrimmed === ',' || fixedTrimmed === ';') {
                    isValid = false;
                    reason = 'Standalone punctuation is invalid';
                }
                // Rule: Check for common syntax errors
                if (fixedTrimmed.includes(';;') || fixedTrimmed.includes(',,')) {
                    isValid = false;
                    reason = 'Double punctuation detected';
                }
                // Rule: Don't create standalone expressions from return statements
                if ((fixedTrimmed === 'true;' || fixedTrimmed === 'false;' || fixedTrimmed === 'null;' || fixedTrimmed === 'undefined;')
                    && originalTrimmed.startsWith('return')) {
                    isValid = false;
                    reason = 'Cannot convert return statement to standalone expression';
                }
            }
            if (isValid) {
                validFixes.push(fix);
            }
            else {
                console.log(`   ❌ Rejected fix for line ${fix.line}: ${reason}`);
                console.log(`      Original: "${fix.original}"`);
                console.log(`      Fixed: "${fix.fixed}"`);
            }
        }
        return validFixes;
    }
    isInsideObject(lines, lineIndex) {
        // Look backwards for opening brace
        let braceCount = 0;
        let foundObjectStart = false;
        for (let i = lineIndex; i >= Math.max(0, lineIndex - 10); i--) {
            const line = lines[i].trim();
            // Count braces
            for (const char of line) {
                if (char === '{') {
                    braceCount++;
                    // Check if it's an object literal (e.g., const obj = {, return {, etc.)
                    if (lines[i].match(/=\s*{|return\s*{|:\s*{/)) {
                        foundObjectStart = true;
                    }
                }
                if (char === '}')
                    braceCount--;
            }
            if (foundObjectStart && braceCount > 0) {
                return true;
            }
        }
        return false;
    }
    applyLineFixes(content, fixes) {
        const lines = content.split('\n');
        let appliedCount = 0;
        for (const fix of fixes) {
            const lineIndex = fix.line - 1; // Convert to 0-indexed
            if (lineIndex < 0 || lineIndex >= lines.length) {
                console.warn(`   ⚠️ Line ${fix.line} out of bounds (file has ${lines.length} lines), skipping`);
                continue;
            }
            const currentLine = lines[lineIndex];
            // Strip line number prefix if AI accidentally included it (e.g., "1: var a=10")
            let originalText = fix.original.replace(/^\d+:\s*/, '').trim();
            let fixedText = fix.fixed.replace(/^\d+:\s*/, '').trim();
            // Handle empty original field - use current line content instead
            if (!originalText || originalText.length === 0) {
                console.warn(`   ⚠️ Line ${fix.line}: Empty 'original' field, using current line content`);
                originalText = currentLine.trim();
                // If we have a fix to apply, apply it regardless
                if (fixedText && fixedText.length > 0) {
                    const indentation = currentLine.match(/^\s*/)?.[0] || '';
                    lines[lineIndex] = indentation + fixedText;
                    appliedCount++;
                    console.log(`   ✓ Line ${fix.line}: Applied fix despite empty original`);
                    continue;
                }
            }
            // CORRUPTION FIX: Don't match empty lines
            if (!currentLine.trim() || currentLine.trim().length === 0) {
                console.warn(`   ⚠️ Line ${fix.line}: Skipping empty line to prevent corruption`);
                continue;
            }
            // Validate the fix doesn't break code
            if (originalText.includes('return ') && !fixedText.includes('return')) {
                console.warn(`   ❌ Line ${fix.line}: Rejected - fix removes 'return' keyword`);
                console.warn(`      Original: "${originalText}"`);
                console.warn(`      Fixed would be: "${fixedText}"`);
                continue;
            }
            // Verify the original matches (trimmed comparison)
            if (currentLine.trim() === originalText) {
                // Preserve indentation from original line
                const indentation = currentLine.match(/^\s*/)?.[0] || '';
                lines[lineIndex] = indentation + fixedText;
                appliedCount++;
                console.log(`   ✓ Line ${fix.line}: Applied fix`);
            }
            else {
                console.warn(`   ⚠️ Line ${fix.line}: Original doesn't match`);
                console.warn(`      Expected: "${originalText}"`);
                console.warn(`      Found: "${currentLine.trim()}"`);
            }
        }
        console.log(`   Applied ${appliedCount}/${fixes.length} fixes`);
        return lines.join('\n');
    }
    cleanAIResponse(response, language) {
        // Remove markdown code blocks if present
        response = response.replace(/^```[\w]*\n/, '').replace(/\n```$/, '');
        return response.trim();
    }
    validateFixedContent(original, fixed) {
        if (!fixed || fixed.length === 0) {
            return false;
        }
        if (fixed.includes('Here is the fixed code') ||
            fixed.includes('The fixed code is') ||
            fixed.startsWith('To fix')) {
            return false;
        }
        const sizeDiff = Math.abs(original.length - fixed.length) / original.length;
        if (sizeDiff > 0.5 && fixed.length < original.length * 0.5) {
            console.log(`   ⚠️ Fixed content is ${(sizeDiff * 100).toFixed(0)}% different in size`);
        }
        return true;
    }
    addToHistory(file, result) {
        if (!this.fixHistory.has(file)) {
            this.fixHistory.set(file, []);
        }
        this.fixHistory.get(file).push(result);
        const history = this.fixHistory.get(file);
        if (history.length > 10) {
            history.shift();
        }
    }
    getStatistics() {
        const stats = {
            totalCost: this.totalCost,
            totalTokensEstimated: this.totalTokensEstimated,
            totalFiles: this.fixHistory.size,
            totalFixes: 0,
            successRate: 0,
            averageCost: 0
        };
        let successCount = 0;
        for (const history of this.fixHistory.values()) {
            stats.totalFixes += history.length;
            successCount += history.filter(r => r.success).length;
        }
        if (stats.totalFixes > 0) {
            stats.successRate = (successCount / stats.totalFixes) * 100;
            stats.averageCost = this.totalCost / stats.totalFixes;
        }
        return stats;
    }
    getHistory(file) {
        if (file) {
            return this.fixHistory.get(file) || [];
        }
        const allHistory = [];
        for (const history of this.fixHistory.values()) {
            allHistory.push(...history);
        }
        return allHistory;
    }
    clearHistory() {
        this.fixHistory.clear();
        this.totalCost = 0;
        this.totalTokensEstimated = 0;
    }
    // Main method to queue and process fixes
    queueFixes(file, issues, priority = 5, source = 'manual', content) {
        console.log(`🤖 [AIFixEngine] Queuing fixes for ${file}`);
        console.log(`   Total issues: ${issues.length}`);
        console.log(`   Priority: ${priority}`);
        console.log(`   Source: ${source}`);
        console.log(`   Content provided: ${content ? 'YES (from editor)' : 'NO (will read from disk)'}`);
        // AI Fix Engine processes immediately, no queue needed
        if (this.mode === 'auto' || priority >= 8) {
            this.processFile(file, issues, source, content);
        }
        else {
            console.log(`   ⏸️ Manual mode - waiting for explicit trigger`);
            // Store for manual processing if needed
            this.emit('fixesQueued', { file, count: issues.length });
        }
    }
    // Get current processing status
    getQueueStatus() {
        return {
            queueSize: 0, // AI processes immediately, no queue
            isProcessing: this.isProcessing,
            mode: this.mode,
            totalTokensEstimated: this.totalTokensEstimated,
            filesProcessed: this.fixHistory.size
        };
    }
    // Clear any pending operations
    clearQueue() {
        console.log('📭 [AIFixEngine] Clearing state');
        this.isProcessing = false;
    }
    async processFile(file, issues, source, providedContent) {
        if (this.isProcessing) {
            console.log(`   ⚠️ Already processing, queueing for later`);
            this.pendingFixes.set(file, issues);
            return;
        }
        this.isProcessing = true;
        try {
            // Use provided content if available, otherwise read from disk
            const content = providedContent || await fs.readFile(file, 'utf-8');
            if (providedContent) {
                console.log(`   ✅ Using content from editor (${content.length} chars)`);
            }
            else {
                console.log(`   📁 Reading content from disk (${content.length} chars)`);
            }
            const ext = file.split('.').pop() || '';
            const languageMap = {
                'js': 'javascript',
                'ts': 'typescript',
                'jsx': 'javascript',
                'tsx': 'typescript',
                'py': 'python',
                'java': 'java',
                'cpp': 'c++',
                'c': 'c',
                'go': 'go',
                'rs': 'rust'
            };
            const language = languageMap[ext] || ext;
            const result = await this.applyAIFixes({
                file,
                content,
                issues,
                language
            });
            if (result.success) {
                this.emit('fixesApplied', {
                    file,
                    count: result.issuesFixed || 0,
                    source
                });
            }
            else {
                this.emit('noFixesApplied', {
                    file,
                    skipped: issues.length,
                    source
                });
            }
        }
        catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unknown error';
            this.emit('error', {
                file,
                error: errorMessage
            });
        }
        finally {
            this.isProcessing = false;
            // Process any pending fixes
            if (this.pendingFixes.size > 0) {
                const firstEntry = Array.from(this.pendingFixes.entries())[0];
                if (firstEntry) {
                    const [nextFile, nextIssues] = firstEntry;
                    this.pendingFixes.delete(nextFile);
                    console.log(`   🔄 Processing pending fixes for ${nextFile}`);
                    this.processFile(nextFile, nextIssues, source);
                }
            }
        }
    }
}
exports.AIFixEngine = AIFixEngine;
//# sourceMappingURL=autostart.js.map