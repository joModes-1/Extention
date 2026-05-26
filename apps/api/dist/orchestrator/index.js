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
Object.defineProperty(exports, "__esModule", { value: true });
exports.validationOrchestrator = exports.enhancedOrchestrator = void 0;
exports.orchestrateValidation = orchestrateValidation;
const types_1 = require("@ai-validator/shared/types");
const utils_1 = require("@ai-validator/shared/utils");
const validators_1 = require("../validators");
const manager_1 = require("../validators/manager");
const config_1 = require("../config");
const logger_1 = require("../config/logger");
const Validation_1 = require("../models/Validation");
const ValidationResult_1 = require("../models/ValidationResult");
const merger_1 = require("./merger");
const runner_1 = require("./runner");
const fileWatcher_1 = require("../services/fileWatcher");
const DiskCache_1 = require("../services/DiskCache");
// Module-level counter for timeout tracking (Fix #30/53)
let timeoutCount = 0;
const reasoner_1 = require("../reasoner");
const events_1 = require("events");
const path = __importStar(require("path"));
const fs = __importStar(require("fs/promises"));
const crypto = __importStar(require("crypto"));
const ModelProvider_1 = require("../models/ModelProvider");
const WorkspaceGraphManager_1 = require("../services/WorkspaceGraphManager");
const VILLA_MAX_CHUNK_CHARS = 40_000; // used only for selection-range (partial) validation
const VILLA_TRUTH_PACK_MAX_CHARS = 4_000;
function clampText(s, maxChars) {
    if (s.length <= maxChars)
        return s;
    return s.slice(0, Math.max(0, maxChars - 20)) + '\n/* …truncated… */\n';
}
// Collapse 3+ consecutive blank lines to 2 — preserves all code and comments, just trims excess whitespace
function normalizeBlankLines(code) {
    return code.replace(/\n{3,}/g, '\n\n');
}
// Build a compact structural map of the file (functions, classes, methods) to prepend as AI context
function buildStructuralSummary(code) {
    const lines = code.split('\n');
    const entries = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const n = i + 1;
        if (/^(?:export\s+)?(?:abstract\s+)?class\s+(\w+)/.test(line)) {
            const m = line.match(/^(?:export\s+)?(?:abstract\s+)?class\s+(\w+)/);
            if (m)
                entries.push(`class ${m[1]} (line ${n})`);
        }
        else if (/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function[\s*]+(\w+)/.test(line)) {
            const m = line.match(/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function[\s*]+(\w+)/);
            if (m)
                entries.push(`function ${m[1]} (line ${n})`);
        }
        else if (/^(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?\(/.test(line)) {
            const m = line.match(/^(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=/);
            if (m)
                entries.push(`const ${m[1]} (line ${n})`);
        }
        else if (/^\s{2,}(?:async\s+)?(\w+)\s*\([^)]*\)\s*(?::\s*\S+\s*)?\{/.test(line)) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('//') && !trimmed.startsWith('*') && !trimmed.startsWith('if') && !trimmed.startsWith('for') && !trimmed.startsWith('while')) {
                const m = line.match(/(?:async\s+)?(\w+)\s*\(/);
                if (m && m[1] !== 'if' && m[1] !== 'for' && m[1] !== 'while' && m[1] !== 'switch') {
                    entries.push(`  .${m[1]} (line ${n})`);
                }
            }
        }
    }
    if (entries.length === 0)
        return '';
    return `VILLA_STRUCTURE:\n${entries.join('\n')}\n`;
}
function extractChunk(content, selectionRanges) {
    if (!selectionRanges || selectionRanges.length === 0) {
        return { chunk: clampText(content, VILLA_MAX_CHUNK_CHARS) };
    }
    const first = selectionRanges[0];
    if (!first || typeof first.start !== 'number' || typeof first.end !== 'number' || first.end <= first.start) {
        logger_1.logger.warn('Invalid selection range - end must be greater than start; using full file', {
            start: first?.start,
            end: first?.end
        });
        return { chunk: clampText(content, VILLA_MAX_CHUNK_CHARS) };
    }
    const start = Math.max(0, Math.min(content.length, first.start));
    const end = Math.max(start, Math.min(content.length, first.end));
    const slice = content.slice(start, end);
    return { chunk: clampText(slice, VILLA_MAX_CHUNK_CHARS), range: { start, end } };
}
function parseImports(code) {
    const imports = new Set();
    const re = /(?:import\s+(?:[^'";]+\s+from\s+)?|import\s*\()\s*['"]([^'"]+)['"]/g;
    let m;
    while ((m = re.exec(code)) !== null) {
        const spec = String(m[1] ?? '').trim();
        if (spec)
            imports.add(spec);
    }
    const reqRe = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
    while ((m = reqRe.exec(code)) !== null) {
        const spec = String(m[1] ?? '').trim();
        if (spec)
            imports.add(spec);
    }
    return Array.from(imports);
}
function guessExportNames(code) {
    const names = new Set();
    const exportFn = /export\s+(?:async\s+)?function\s+([A-Za-z0-9_]+)/g;
    const exportClass = /export\s+class\s+([A-Za-z0-9_]+)/g;
    const exportConst = /export\s+(?:const|let|var)\s+([A-Za-z0-9_]+)/g;
    const exportNamed = /export\s*\{([\s\S]*?)\}\s*(?:from\s*['"][^'"]+['"]\s*)?(?:;|\n|$)/g;
    let m;
    for (const re of [exportFn, exportClass, exportConst]) {
        while ((m = re.exec(code)) !== null) {
            const n = String(m[1] ?? '').trim();
            if (n)
                names.add(n);
        }
    }
    while ((m = exportNamed.exec(code)) !== null) {
        const inner = String(m[1] ?? '');
        for (const part of inner.split(',')) {
            const cleaned = part.trim().split(/\s+as\s+/i)[0]?.trim();
            if (cleaned)
                names.add(cleaned);
        }
    }
    return Array.from(names).slice(0, 40);
}
async function resolveLocalImport(workspaceRoot, fromFile, spec) {
    if (!spec.startsWith('.') && !spec.startsWith('/'))
        return null;
    const baseDir = fromFile && path.isAbsolute(fromFile) ? path.dirname(fromFile) : workspaceRoot;
    const candidates = spec.startsWith('/')
        ? [path.resolve(workspaceRoot, `.${spec}`)]
        : [path.resolve(baseDir, spec)];
    const exts = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json'];
    for (const c of candidates) {
        for (const ext of exts) {
            const p = c.endsWith(ext) ? c : `${c}${ext}`;
            try {
                const stat = await fs.stat(p);
                if (stat.isFile())
                    return p;
            }
            catch (err) {
                if (err && err.code && err.code !== 'ENOENT') {
                    logger_1.logger.warn('resolveLocalImport: failed to stat candidate', {
                        candidate: p,
                        error: err?.message || String(err)
                    });
                }
            }
        }
        // index.*
        for (const ext of ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']) {
            const p = path.join(c, `index${ext}`);
            try {
                const stat = await fs.stat(p);
                if (stat.isFile())
                    return p;
            }
            catch (err) {
                if (err && err.code && err.code !== 'ENOENT') {
                    logger_1.logger.warn('resolveLocalImport: failed to stat index candidate', {
                        candidate: p,
                        error: err?.message || String(err)
                    });
                }
            }
        }
    }
    return null;
}
async function buildTruthPack(workspaceRoot, fileName, content) {
    const imports = parseImports(content);
    const items = [];
    for (const spec of imports.slice(0, 30)) {
        const resolved = await resolveLocalImport(workspaceRoot, fileName, spec);
        let exports;
        if (resolved) {
            try {
                const importedCode = await fs.readFile(resolved, 'utf-8');
                exports = guessExportNames(importedCode);
            }
            catch {
                exports = undefined;
            }
        }
        items.push({ spec, resolved: resolved ? path.relative(workspaceRoot, resolved) : null, exports });
    }
    const truth = {
        workspaceRoot: path.basename(workspaceRoot),
        file: fileName ? (path.isAbsolute(fileName) ? path.relative(workspaceRoot, fileName) : fileName) : undefined,
        imports: items
    };
    return clampText(`VILLA_TRUTH_PACK_JSON:\n${JSON.stringify(truth, null, 2)}\n`, VILLA_TRUTH_PACK_MAX_CHARS);
}
async function buildVillaAiInput(workspaceRoot, options, redactedContent) {
    // FIXED: Always use partial validation when selectionLineRange is provided
    // This enables true incremental validation - only validate changed lines
    // Validate that only one selection method is used
    if (options.selectionRanges?.length && options.selectionLineRange) {
        logger_1.logger.warn('Both selectionRanges and selectionLineRange provided - using selectionRanges only');
    }
    const hasLineRange = options.selectionLineRange || options.selectionRanges?.length;
    // Convert selectionLineRange to selectionRanges if needed (only if selectionRanges not provided)
    let effectiveSelectionRanges = options.selectionRanges;
    if (!effectiveSelectionRanges?.length && options.selectionLineRange) {
        const lines = redactedContent.split('\n');
        const requestedStartLine = Math.max(1, options.selectionLineRange.startLine);
        const requestedEndLine = Math.max(1, options.selectionLineRange.endLine);
        const startLine = Math.max(0, requestedStartLine - 1); // 0-based
        let endLine = Math.min(lines.length, requestedEndLine);
        if (requestedEndLine === requestedStartLine) {
            endLine = Math.min(lines.length, startLine + 1);
        }
        // Calculate character positions from line numbers
        let startChar = 0;
        for (let i = 0; i < startLine; i++) {
            // Only add newline separator if it exists in the original content
            startChar += lines[i].length + (i < lines.length - 1 ? 1 : 0);
        }
        let endChar = startChar;
        for (let i = startLine; i < endLine; i++) {
            // Fix: Only add newline up to the line BEFORE the end of selection, not end of file
            endChar += lines[i].length + (i < endLine - 1 ? 1 : 0);
        }
        // Clamp to content bounds (important when selection ends on last line without trailing newline)
        startChar = Math.max(0, Math.min(redactedContent.length, startChar));
        endChar = Math.max(0, Math.min(redactedContent.length, endChar));
        // Validate range - start must be strictly before end (allow empty selection edge case)
        // Fix: Use > instead of >= to handle single-character selections properly
        if (startChar > endChar) {
            logger_1.logger.warn('Invalid selection range - start > end, using full file', { startChar, endChar });
            effectiveSelectionRanges = undefined;
        }
        else if (startChar === endChar) {
            // Empty selection - this is valid (cursor position), use minimal range
            // MINOR FIX #8: Removed unnecessary warning for valid cursor position
            effectiveSelectionRanges = [{ start: startChar, end: Math.min(startChar + 1, redactedContent.length) }];
        }
        else {
            effectiveSelectionRanges = [{ start: startChar, end: endChar }];
        }
        logger_1.logger.info('Partial validation: converting line range to char range', {
            lineRange: options.selectionLineRange,
            charRange: { start: startChar, end: endChar },
            linesSelected: endLine - startLine,
            totalLines: lines.length
        });
    }
    // If we have a specific range, always use chunk mode (even for small files)
    // This enables incremental validation to save tokens
    if (effectiveSelectionRanges) {
        const truthPack = await buildTruthPack(workspaceRoot, options.fileName, redactedContent);
        const { chunk, range } = extractChunk(redactedContent, effectiveSelectionRanges);
        logger_1.logger.info('Running PARTIAL validation on selected chunk', {
            originalLength: redactedContent.length,
            chunkLength: chunk.length,
            reduction: `${Math.round((1 - chunk.length / redactedContent.length) * 100)}%`,
            charRange: range
        });
        const rangeLine = range ? `VILLA_TARGET_RANGE_CHARS: ${range.start}-${range.end}\n` : '';
        return {
            mode: 'chunk',
            content: `${truthPack}\nVILLA_TARGET_MODE: partial\nVILLA_PARTIAL_CONTEXT: Validating only changed lines. Full file cached.\n${rangeLine}\nVILLA_TARGET_CHUNK:\n${chunk}`
        };
    }
    // No limit — always send the full file. For repo-wide validation the orchestrator
    // slices at the file level, so individual file content is always sent complete.
    const truthPack = await buildTruthPack(workspaceRoot, options.fileName, redactedContent);
    const structureSummary = buildStructuralSummary(redactedContent);
    const fullContent = `${truthPack}\nVILLA_TARGET_MODE: full-file\n${structureSummary}\n${redactedContent}`;
    logger_1.logger.info('[AI Input] full-file (no limit)', {
        fileChars: redactedContent.length,
        promptChars: fullContent.length,
        estimatedInputTokens: Math.ceil(fullContent.length / 4)
    });
    return { mode: 'full', content: fullContent };
}
// ============================================================================
// FILE SLICING FOR LARGE FILES (>1100 lines)
// ============================================================================
const SLICE_THRESHOLD_LINES = 1100; // Files above this get sliced
const SLICE_SIZE_LINES = 1050; // Lines per slice
const SLICE_OVERLAP_LINES = 50; // Context overlap between slices
/**
 * Split file into slices of ~1050 lines with overlap
 */
function sliceFileByLines(content, fileName) {
    const lines = content.split('\n');
    const totalLines = lines.length;
    // Small files: return single slice
    if (totalLines <= SLICE_THRESHOLD_LINES) {
        return [{
                index: 0,
                totalSlices: 1,
                startLine: 1,
                endLine: totalLines,
                content
            }];
    }
    // MAJOR FIX #1: Ensure effectiveOverlap doesn't cause 1-line increments (performance issue)
    // Minimum forward progress should be at least 10% of slice size or 10 lines
    // CRITICAL: Must be at least 1 to guarantee forward progress and prevent infinite loop
    const MIN_PROGRESS = Math.max(1, Math.max(10, Math.floor(SLICE_SIZE_LINES * 0.1)));
    // MAJOR FIX #14/46/64: Hard upper bound to prevent infinite loop
    const MAX_SAFE_OVERLAP = SLICE_SIZE_LINES - MIN_PROGRESS;
    const effectiveOverlap = Math.max(0, Math.min(SLICE_OVERLAP_LINES >= SLICE_SIZE_LINES
        ? Math.max(0, SLICE_SIZE_LINES - MIN_PROGRESS)
        : Math.min(SLICE_OVERLAP_LINES, SLICE_SIZE_LINES - MIN_PROGRESS), MAX_SAFE_OVERLAP));
    if (effectiveOverlap !== SLICE_OVERLAP_LINES) {
        logger_1.logger.warn('Invalid slice overlap configuration; clamping overlap to ensure progress', {
            fileName,
            SLICE_SIZE_LINES,
            SLICE_OVERLAP_LINES,
            effectiveOverlap,
            minProgress: MIN_PROGRESS
        });
    }
    const sliceRanges = [];
    let start0 = 0;
    let iterations = 0;
    const MAX_ITERATIONS = 10000; // MAJOR FIX #14/46/64: Hard limit to prevent infinite loop
    while (start0 < totalLines) {
        iterations++;
        if (iterations > MAX_ITERATIONS) {
            throw new Error(`Slice iteration limit exceeded for ${fileName}. Check SLICE configuration.`);
        }
        const end0 = Math.min(start0 + SLICE_SIZE_LINES, totalLines);
        sliceRanges.push({ start0, end0 });
        if (end0 >= totalLines)
            break;
        const nextStart = Math.max(0, end0 - effectiveOverlap);
        // MAJOR FIX #14/46/64: Ensure forward progress
        if (nextStart <= start0) {
            logger_1.logger.error(`Slice algorithm not making progress at line ${start0}, forcing advance`);
            start0 = end0; // Force progress
        }
        else {
            start0 = nextStart;
        }
    }
    const totalSlices = sliceRanges.length;
    const slices = [];
    for (let i = 0; i < sliceRanges.length; i++) {
        const r = sliceRanges[i];
        const sliceLines = lines.slice(r.start0, r.end0);
        slices.push({
            index: i,
            totalSlices,
            startLine: r.start0 + 1,
            endLine: r.end0,
            content: sliceLines.join('\n')
        });
    }
    return slices;
}
/**
 * Build slice context header with previous findings
 */
function buildSliceContext(slice, fileName, totalLines, importsContext, previousFindings) {
    return [
        `VILLA_CONTEXT_PACK:`,
        `FILE: ${fileName || 'unknown'}`,
        `TOTAL_LINES: ${totalLines}`,
        `SLICE: ${slice.index + 1}/${slice.totalSlices}`,
        `LINE_RANGE: ${slice.startLine}-${slice.endLine}`,
        importsContext ? `IMPORTS: ${importsContext}` : '',
        previousFindings ? `PREVIOUS_FINDINGS: ${previousFindings}` : '',
        `=== SLICE_CONTENT_LINES_${slice.startLine}-${slice.endLine} ===`,
        slice.content
    ].filter(Boolean).join('\n');
}
/**
 * Extract key findings from slice results for context carryover
 */
function extractSliceFindings(results) {
    if (!results?.length)
        return '';
    const allIssues = results.flatMap(r => r.issues || []);
    const findings = [];
    const critical = allIssues.filter(i => i.severity === 'critical').length;
    const major = allIssues.filter(i => i.severity === 'major').length;
    if (critical > 0)
        findings.push(`${critical} critical`);
    if (major > 0)
        findings.push(`${major} major`);
    // Extract mentioned symbols
    const symbols = new Set();
    for (const issue of allIssues.slice(0, 20)) {
        const match = issue.message?.match(/(?:function|class|method)\s+['"]?([A-Za-z0-9_]+)/i);
        if (match)
            symbols.add(match[1]);
    }
    if (symbols.size > 0) {
        findings.push(`symbols: ${Array.from(symbols).slice(0, 5).join(', ')}`);
    }
    return findings.join('; ') || 'No issues';
}
/**
 * Run validation on slices sequentially with context carryover
 */
async function runSlicedValidation(validators, content, options, context, fileName) {
    const slices = sliceFileByLines(content, fileName);
    const totalLines = content.split('\n').length;
    logger_1.logger.info(`File sliced into ${slices.length} slices`, {
        totalLines,
        sliceSize: SLICE_SIZE_LINES,
        threshold: SLICE_THRESHOLD_LINES
    });
    const allResults = [];
    let previousFindings = '';
    // Extract imports once for all slices
    const imports = parseImports(content).slice(0, 10).join(', ');
    for (let i = 0; i < slices.length; i++) {
        const slice = slices[i];
        logger_1.logger.info(`Processing slice ${i + 1}/${slices.length}`, {
            lines: `${slice.startLine}-${slice.endLine}`
        });
        try {
            const sliceInput = buildSliceContext(slice, fileName || 'unknown', totalLines, imports, previousFindings);
            const runnerInput = {
                content: sliceInput,
                fileName: options.fileName,
                language: options.language,
                options: {
                    maxIssues: Math.ceil((options.preferences?.maxIssues || 200) / slices.length)
                }
            };
            // Run validators on this slice
            const sliceResults = await (0, runner_1.runValidators)(validators, runnerInput, context, {
                priorityMode: true,
                layeredMode: false,
                chunkedMode: false,
                sequential: false,
                userPlan: context.userPlan
            });
            // Adjust line numbers and tag with slice info
            for (const result of sliceResults) {
                for (const issue of result.issues || []) {
                    if (!issue.metadata)
                        issue.metadata = {};
                    issue.metadata.sliceIndex = i;
                    issue.metadata.sliceRange = `${slice.startLine}-${slice.endLine}`;
                    // Make line numbers absolute
                    if (issue.range?.start?.line !== undefined) {
                        issue.range.start.line += slice.startLine - 1;
                    }
                    if (issue.range?.end?.line !== undefined) {
                        issue.range.end.line += slice.startLine - 1;
                    }
                }
            }
            allResults.push(...sliceResults);
            // Update findings for next slice context
            previousFindings = extractSliceFindings(sliceResults);
            logger_1.logger.info(`Slice ${i + 1} complete`, {
                issues: sliceResults.reduce((sum, r) => sum + (r.issues?.length || 0), 0)
            });
        }
        catch (sliceError) {
            // Log slice failure but continue with other slices
            logger_1.logger.error(`Slice ${i + 1}/${slices.length} failed for ${fileName || 'unknown'}`, {
                error: sliceError instanceof Error ? sliceError.message : String(sliceError),
                lines: `${slice.startLine}-${slice.endLine}`
            });
            // Add error result for this slice so it's tracked
            allResults.push({
                issues: [{
                        id: `slice-error-${i}-${Date.now()}`,
                        severity: 'info',
                        message: `Validation failed for lines ${slice.startLine}-${slice.endLine}: ${sliceError instanceof Error ? sliceError.message : String(sliceError)}`,
                        source: 'slicer',
                        ruleId: 'slice-validation-failed',
                        range: {
                            start: { line: slice.startLine - 1, character: 0 },
                            end: { line: slice.endLine - 1, character: 0 }
                        },
                        metadata: {
                            sliceIndex: i,
                            sliceRange: `${slice.startLine}-${slice.endLine}`,
                            isSliceError: true,
                            error: sliceError instanceof Error ? sliceError.message : String(sliceError)
                        }
                    }],
                metadata: {
                    validatorId: 'slicer',
                    validatorName: 'FileSlicer',
                    error: true,
                    sliceIndex: i
                }
            });
            // Continue with next slice instead of failing entirely
            continue;
        }
    }
    return allResults;
}
/**
 * Check if file needs slicing
 */
function shouldSliceFile(content) {
    return content.split('\n').length > SLICE_THRESHOLD_LINES;
}
const registry = (0, validators_1.getValidatorRegistry)();
// Global validation orchestrator instance (MVP: removed auto-fix capabilities)
class EnhancedOrchestrator extends events_1.EventEmitter {
    fileWatcher;
    normalizationService;
    aiReasoningService;
    isAutoMode = false;
    rateLimits = {
        free: { rpm: 10, burst: 20 },
        pro: { rpm: 60, burst: 120 },
        team: { rpm: 120, burst: 240 },
        enterprise: { rpm: 500, burst: 1000 },
        byok: { rpm: 60, burst: 120 } // BYOK users get pro-level throughput
    };
    requestCounts = new Map();
    lastRateLimitCleanupMinute = 0;
    pendingValidations = new Map();
    validationChains = new Map();
    validationChainSeq = new Map();
    VALIDATION_DEBOUNCE_MS = 500; // Debounce rapid changes
    constructor() {
        super();
        logger_1.logger.info('Initializing Enhanced Orchestrator (MVP - validation only)');
        this.normalizationService = new reasoner_1.NormalizationService();
        this.aiReasoningService = new reasoner_1.AIReasoningService();
        this.setupEventHandlers();
        logger_1.logger.info('Enhanced Orchestrator initialization complete');
    }
    async initializeAutoMode(watchPaths) {
        logger_1.logger.info('Initializing auto-validation mode', { watchPaths });
        if (this.isAutoMode) {
            logger_1.logger.warn('Already in auto mode, skipping initialization');
            return;
        }
        logger_1.logger.info('Creating file watcher...');
        this.fileWatcher = new fileWatcher_1.FileWatcherService();
        await this.fileWatcher.start({
            paths: watchPaths,
            ignored: ['**/node_modules/**', '**/.git/**', '**/dist/**']
        });
        // Handle AI-generated code changes (with debounce/queue)
        this.fileWatcher.on('ai:change', (change) => {
            const file = change?.file;
            const content = change?.content;
            const aiTool = change?.aiTool;
            if (typeof file !== 'string' || typeof content !== 'string') {
                logger_1.logger.warn('Ignoring ai:change event with invalid payload');
                return;
            }
            const allowedTools = new Set(['windsurf', 'cursor', 'copilot', 'other']);
            if (typeof aiTool !== 'string' || !allowedTools.has(aiTool)) {
                logger_1.logger.warn('Ignoring ai:change event with untrusted aiTool', { aiTool });
                return;
            }
            const secret = process.env.AI_CHANGE_SECRET;
            if (secret && typeof change?.signature === 'string') {
                try {
                    // MAJOR FIX #2: HMAC with domain separation and length-prefixing to prevent length extension
                    // Format: HMAC(key, domain || length || '\0' || data || length || '\0' || data...)
                    // The null byte (\0) ensures the boundary cannot be spoofed by appending data
                    const fileLen = Buffer.byteLength(file, 'utf8');
                    const aiToolLen = Buffer.byteLength(aiTool, 'utf8');
                    const contentLen = Buffer.byteLength(content, 'utf8');
                    // Domain separation prefix prevents cross-protocol attacks
                    const domain = Buffer.from('ai-change-v1');
                    // Build payload with explicit length-prefixing and null delimiters
                    const payload = Buffer.concat([
                        domain,
                        Buffer.from(`file:${fileLen}\0`),
                        Buffer.from(file, 'utf8'),
                        Buffer.from(`tool:${aiToolLen}\0`),
                        Buffer.from(aiTool, 'utf8'),
                        Buffer.from(`content:${contentLen}\0`),
                        Buffer.from(content, 'utf8')
                    ]);
                    const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
                    // MINOR FIX #10: Use timing-safe comparison to prevent timing attacks
                    const providedSig = Buffer.from(change.signature || '', 'hex');
                    const expectedSig = Buffer.from(expected, 'hex');
                    if (providedSig.length !== expectedSig.length || !crypto.timingSafeEqual(providedSig, expectedSig)) {
                        logger_1.logger.warn('Ignoring ai:change event with invalid signature', { file, aiTool });
                        return;
                    }
                }
                catch {
                    logger_1.logger.warn('Ignoring ai:change event due to signature validation error', { file, aiTool });
                    return;
                }
            }
            logger_1.logger.info(`AI change detected in ${file} by ${aiTool}`);
            this.debouncedAutoValidation(change, 'ai-generated');
        });
        // Handle human code changes (with debounce/queue)
        this.fileWatcher.on('human:change', (change) => {
            logger_1.logger.info(`Human change detected in ${change.file}`);
            this.debouncedAutoValidation(change, 'human');
        });
        logger_1.logger.info('Starting file watcher and enabling auto-validation mode...');
        await this.fileWatcher.start();
        this.isAutoMode = true;
        this.emit('autoMode:enabled');
        logger_1.logger.info('Auto-validation mode enabled with file watching');
    }
    async disableAutoMode() {
        if (!this.isAutoMode)
            return;
        if (this.fileWatcher) {
            await this.fileWatcher.stop();
            this.fileWatcher = undefined;
        }
        this.isAutoMode = false;
        this.emit('autoMode:disabled');
        logger_1.logger.info('Auto-validation mode disabled');
    }
    debouncedAutoValidation(change, source = 'ai-generated') {
        const filePath = change.file;
        const now = Date.now();
        // Cancel any pending validation for this file
        const existing = this.pendingValidations.get(filePath);
        if (existing) {
            clearTimeout(existing.timeout);
            this.pendingValidations.delete(filePath);
        }
        // Set up new debounced validation
        const timeout = setTimeout(async () => {
            this.pendingValidations.delete(filePath);
            const previous = this.validationChains.get(filePath) || Promise.resolve();
            const next = previous
                .catch((err) => {
                // Log chain errors instead of silently swallowing
                if (err)
                    logger_1.logger.warn('Previous validation in chain failed', { filePath, error: err.message });
                return undefined;
            })
                .then(() => this.handleAutoValidation(change, source))
                .catch((err) => {
                // Log validation errors for debugging
                logger_1.logger.error('Auto-validation failed', { filePath, source, error: err.message });
                // Fix #17/40: Don't re-throw - handle error locally to prevent unhandled rejection
                // The error is already logged, and cleanup will happen in finally
                return undefined; // Return undefined to allow chain to continue
            });
            // Atomically increment seq to prevent race conditions
            const seq = (this.validationChainSeq.get(filePath) || 0) + 1;
            this.validationChainSeq.set(filePath, seq);
            this.validationChains.set(filePath, next);
            // Fix: Use seq capture in closure to ensure cleanup happens for correct entry
            const capturedSeq = seq;
            // Fix #18/41: Improve cleanup race condition handling with double-check pattern
            const cleanup = () => {
                // Double-check pattern: verify both seq and chain match
                const currentSeq = this.validationChainSeq.get(filePath);
                const currentChain = this.validationChains.get(filePath);
                if (currentSeq === capturedSeq && currentChain === next) {
                    this.validationChains.delete(filePath);
                    this.validationChainSeq.delete(filePath);
                    logger_1.logger.debug('Cleaned up validation chain', { filePath, seq: capturedSeq });
                }
                else if (currentSeq !== capturedSeq && currentSeq !== undefined) {
                    // A newer validation has started, don't cleanup (it will cleanup itself)
                    logger_1.logger.debug('Skipping cleanup - newer validation exists', { filePath, capturedSeq, currentSeq });
                }
                // If currentSeq is undefined, chain was already cleaned up - no action needed
            };
            next.then(cleanup, cleanup); // Cleanup on both success and error
            await next;
        }, this.VALIDATION_DEBOUNCE_MS);
        this.pendingValidations.set(filePath, { timeout, timestamp: now });
        // Cleanup old entries (files not changed in last 30 seconds)
        const staleKeys = [];
        for (const [key, value] of this.pendingValidations.entries()) {
            if (now - value.timestamp > 30000) {
                staleKeys.push(key);
            }
        }
        for (const key of staleKeys) {
            const v = this.pendingValidations.get(key);
            if (v)
                clearTimeout(v.timeout);
            this.pendingValidations.delete(key);
        }
    }
    async handleAutoValidation(change, source = 'ai-generated') {
        logger_1.logger.info('Starting auto-validation...');
        logger_1.logger.info('   Source:', source);
        logger_1.logger.info('   File:', change.file);
        try {
            const options = {
                content: change.content || '',
                fileName: change.file,
                language: this.detectLanguage(change.file),
                userId: 'auto-system', // System user for auto-validation
                userPlan: types_1.UserPlan.PRO, // Use pro plan for auto-validation
                mode: 'sync',
                source: source,
                aiTool: change.aiTool,
                preferences: {
                    maxIssues: 50,
                    privacyMode: 'third-party-allowed'
                }
            };
            logger_1.logger.info('Validation options:', {
                language: options.language,
                mode: options.mode,
                source: options.source
            });
            const result = await orchestrateValidation(options);
            logger_1.logger.info('Validation complete:', {
                totalIssues: result.issues.length,
                issuesBySeverity: result.summary?.countsBySeverity,
                executionTime: result.stats?.latencyMs,
                tokensUsed: result.stats?.totalTokensUsed ?? result.stats?.tokensUsed
            });
            // Log issues found (MVP: no auto-fix, just report)
            if (result.issues.length > 0) {
                logger_1.logger.info('Issues found:', {
                    issueCount: result.issues.length
                });
            }
            else {
                logger_1.logger.info('No issues found');
            }
            this.emit('autoValidation:complete', {
                file: change.file,
                issues: result.issues.length,
                source,
                hasFixes: result.issues.filter(i => i.suggestedFix).length
            });
        }
        catch (error) {
            logger_1.logger.error('Error during validation:', error);
            logger_1.logger.error(`Auto-validation failed for ${change.file}:`, error);
            this.emit('autoValidation:error', { file: change.file, error });
        }
    }
    detectLanguage(fileName) {
        const ext = fileName.split('.').pop()?.toLowerCase();
        const langMap = {
            'js': 'javascript',
            'jsx': 'javascript',
            'ts': 'typescript',
            'tsx': 'typescript',
            'py': 'python',
            'java': 'java',
            'go': 'go',
            'rs': 'rust',
            'cpp': 'cpp',
            'c': 'c'
        };
        return langMap[ext || ''] || 'javascript';
    }
    setupEventHandlers() {
    }
    checkRateLimit(userPlan) {
        this._cleanupRateLimitIfNeeded();
        const plan = this.rateLimits[userPlan] ? userPlan : types_1.UserPlan.FREE;
        const limit = this.rateLimits[plan].rpm;
        const now = Date.now();
        const minute = Math.floor(now / 60000);
        const minuteMap = this.requestCounts.get(minute) || new Map();
        const count = minuteMap.get(plan) || 0;
        if (count >= limit) {
            return false;
        }
        minuteMap.set(plan, count + 1);
        this.requestCounts.set(minute, minuteMap);
        return true;
    }
    // Fix #19/42: Safer cleanup pattern - collect keys first, then delete
    // Fix #20/43: Periodic cleanup to prevent unbounded growth during idle periods
    lastRateLimitCleanupTime = 0;
    RATE_LIMIT_CLEANUP_INTERVAL_MS = 60000; // 1 minute
    _cleanupRateLimitIfNeeded() {
        const now = Date.now();
        if (now - this.lastRateLimitCleanupTime < this.RATE_LIMIT_CLEANUP_INTERVAL_MS) {
            return; // Not time for cleanup yet
        }
        this.lastRateLimitCleanupTime = now;
        const currentMinute = Math.floor(now / 60000);
        const keysToDelete = [];
        // Collect keys to delete first (safer than deleting during iteration)
        for (const [m, _] of this.requestCounts.entries()) {
            if (currentMinute - m > 5) {
                keysToDelete.push(m);
            }
        }
        // Now delete the collected keys
        for (const m of keysToDelete) {
            this.requestCounts.delete(m);
        }
        // Dynamic size limit: keep at most 50 entries
        const MAX_RATE_LIMIT_ENTRIES = 50;
        if (this.requestCounts.size > MAX_RATE_LIMIT_ENTRIES) {
            const sortedMinutes = Array.from(this.requestCounts.keys()).sort((a, b) => a - b);
            const toRemove = this.requestCounts.size - MAX_RATE_LIMIT_ENTRIES;
            let removed = 0;
            for (let i = 0; i < sortedMinutes.length && removed < toRemove; i++) {
                const m = sortedMinutes[i];
                // Keep current and previous minute for rate calculations
                if (m === currentMinute || m === currentMinute - 1)
                    continue;
                this.requestCounts.delete(m);
                removed++;
            }
        }
    }
    getStats() {
        return {
            autoMode: this.isAutoMode,
            watcherStats: this.fileWatcher?.getStatus()
        };
    }
}
// Global instance
exports.enhancedOrchestrator = new EnhancedOrchestrator();
exports.validationOrchestrator = exports.enhancedOrchestrator;
async function orchestrateValidation(options) {
    logger_1.logger.info('Starting validation', {
        mode: options.mode || 'sync',
        source: options.source || 'manual',
        file: options.fileName || 'N/A',
        scope: options.validationScope || (options.selectionRanges?.length ? 'selection' : 'full_file'),
        contentLength: options.content?.length,
        selectionLineRange: options.selectionLineRange,
        multiFileMode: options.multiFileMode,
        fileListCount: options.fileList?.length
    });
    const startTime = Date.now();
    // BUILD WORKSPACE GRAPH for multi-file validation
    let workspaceGraphSummary = null;
    if (options.multiFileMode && options.fileList && options.fileList.length > 0) {
        logger_1.logger.info('Building workspace graph for multi-file validation', {
            fileCount: options.fileList.length
        });
        const workspaceGraphManager = (0, WorkspaceGraphManager_1.getWorkspaceGraphManager)(process.cwd());
        // Add all files to workspace graph
        for (const file of options.fileList) {
            if (file.content) {
                await workspaceGraphManager.updateFile(file.path, file.content);
            }
        }
        workspaceGraphSummary = workspaceGraphManager.getGraphSummary();
        logger_1.logger.info('Workspace graph built', {
            totalFiles: workspaceGraphSummary.totalFiles,
            totalNodes: workspaceGraphSummary.totalNodes,
            totalEdges: workspaceGraphSummary.totalEdges,
            nodesByKind: workspaceGraphSummary.nodesByKind,
            edgesByKind: workspaceGraphSummary.edgesByKind
        });
    }
    try {
        const effectivePrivacyMode = 'third-party-allowed';
        // 1. Redact sensitive data, then normalize whitespace
        const { content: rawRedacted, redactionCount } = (0, utils_1.redactSensitiveData)(options.content, { redactEmails: false, redactPhones: true });
        const redactedContent = normalizeBlankLines(rawRedacted);
        if (redactionCount > 0) {
            logger_1.logger.info(`Redacted ${redactionCount} sensitive items from content`);
        }
        // 2. Generate cache key
        const contentHash = (0, utils_1.hashContent)(options.multiFileMode && options.fileList ? JSON.stringify(options.fileList) : redactedContent, options.language, '1.0.2', // validator version
        undefined, // rules hash
        effectivePrivacyMode);
        const cacheKey = (0, utils_1.generateCacheKey)(contentHash);
        // 3. Determine which validators to run (moved up to define variables before cache check)
        const validatorType = options.validatorType || detectValidatorType(options);
        const allInstances = manager_1.validatorManager.getValidators();
        // Fetch stored provider API key (needed for cache salting)
        let storedApiKey;
        let storedModel;
        let storedProvider;
        let storedBaseUrl;
        const aiValidatorsAll = allInstances.filter(v => v.manifest.capabilities?.requiresNetwork);
        // Only FREE plan users can supply their own API key (BYOK); paid plans always use backend credentials
        const isFreeUser = !options.userPlan || options.userPlan === types_1.UserPlan.FREE;
        if (isFreeUser && aiValidatorsAll.length > 0 && options.userId) {
            try {
                const providers = await ModelProvider_1.ModelProvider.find({ userId: options.userId }).sort({ updatedAt: -1 });
                const priorityOrder = ['openrouter', 'openai', 'anthropic', 'google', 'azure', 'custom'];
                let provider = providers.find(p => priorityOrder.includes(p.provider));
                if (!provider && providers.length > 0) {
                    provider = providers[0];
                }
                if (provider) {
                    storedApiKey = provider.apiKey;
                    storedModel = provider.defaultModel;
                    storedProvider = provider.provider;
                    storedBaseUrl = provider.baseUrl || (provider.provider === 'openrouter' ? 'https://openrouter.ai/api/v1' : undefined);
                }
            }
            catch (e) {
                logger_1.logger.error('Failed to fetch stored provider', { userId: options.userId, error: e });
            }
        }
        // Fall back to platform-level provider env vars for non-BYOK users
        if (!storedApiKey && process.env.PLATFORM_API_KEY) {
            storedApiKey = process.env.PLATFORM_API_KEY;
            storedProvider = process.env.PLATFORM_PROVIDER || 'openrouter';
            storedBaseUrl = process.env.PLATFORM_BASE_URL || 'https://openrouter.ai/api/v1';
            storedModel = storedModel || process.env.PLATFORM_MODEL || 'anthropic/claude-3.5-sonnet';
        }
        // 4. Check cache (after variables are defined)
        const skipCache = Boolean(options.skipCache);
        // FIX: Add cache versioning to invalidate stale results when AI models or validators change
        const CACHE_VERSION = 'v1'; // Bump this when deploying validator rule changes or AI model updates
        const cacheSalt = (0, utils_1.hashContent)(JSON.stringify({
            CACHE_VERSION,
            validatorType,
            preferences: options.preferences,
            model: storedModel,
            baseUrl: storedBaseUrl,
            privacyMode: effectivePrivacyMode,
            // Fix: Include user plan to prevent cache poisoning (free vs pro results)
            userPlan: options.userPlan || 'free',
            // Include validation scope to prevent selection vs full-file cache mismatch
            scope: options.validationScope || 'full'
        }));
        const saltedCacheKey = (0, utils_1.generateCacheKey)(`${contentHash}:${cacheSalt}`);
        // Check disk cache — IDE-agnostic, persists across restarts and Redis downtime
        let cachedResult = null;
        if (!skipCache) {
            cachedResult = await DiskCache_1.DiskCache.get(saltedCacheKey);
            if (cachedResult) {
                logger_1.logger.info(`Disk cache hit for key: ${saltedCacheKey}`, {
                    scope: options.validationScope || (options.selectionRanges?.length ? 'selection' : 'full_file'),
                    contentLength: options.content?.length
                });
                cachedResult.stats.cacheHit = true;
                cachedResult.stats.latencyMs = Date.now() - startTime;
                await logValidation(options, cachedResult, contentHash, true);
                return cachedResult;
            }
        }
        // 5. Filter validators to run
        const requestedLanguageRaw = options.language || 'javascript';
        const requestedLanguage = requestedLanguageRaw;
        const normalizedRequestedLanguage = (() => {
            const l = String(requestedLanguageRaw || '').toLowerCase();
            if (l === 'typescriptreact' || l === 'tsx')
                return 'typescript';
            if (l === 'javascriptreact' || l === 'jsx')
                return 'javascript';
            return l;
        })();
        const skipArchitectural = options.preferences?.skipArchitectural !== false; // default true (skip)
        const instancesToRun = allInstances.filter(v => {
            // Skip architectural validators (DependencyCruiser) unless explicitly enabled
            if (skipArchitectural && v.manifest.name?.toLowerCase().includes('dependency')) {
                return false;
            }
            const supportedLanguages = v.manifest?.capabilities?.supportedLanguages;
            if (supportedLanguages && Array.isArray(supportedLanguages)) {
                // Wildcard '*' means all languages are supported (used by AI validators)
                if (supportedLanguages.includes('*')) {
                    return true;
                }
                // normalizedRequestedLanguage is already lowercase, no need to convert again
                const supportedLower = supportedLanguages.map((x) => String(x).toLowerCase());
                // Accept exact match
                const matches = supportedLower.includes(normalizedRequestedLanguage);
                if (!matches)
                    return false;
            }
            // If the request explicitly specifies fileType, don't run non-matching validators.
            // Most validators don't declare a fileType, so we only restrict when a validator
            // explicitly declares supportedFileTypes.
            const supportedFileTypes = v.manifest?.capabilities?.supportedFileTypes;
            if (options.fileType && supportedFileTypes && Array.isArray(supportedFileTypes)) {
                return supportedFileTypes.includes(options.fileType);
            }
            return true;
        });
        if (instancesToRun.length === 0) {
            logger_1.logger.warn(`No validator instances found for type: ${validatorType}, language: ${options.language}`);
        }
        else {
            logger_1.logger.info(`Running ${instancesToRun.length} validators for type: ${validatorType}, language: ${options.language}`);
        }
        // 5. Build runner input/context and execute validators
        // MULTI-FILE MODE (MVP): Run validators per-file. Do not build a combined multi-file blob.
        let validatorResults = [];
        if (options.multiFileMode && options.fileList && options.fileList.length > 0) {
            logger_1.logger.info('Multi-file mode: running validators per-file (MVP - no combined blob)');
            // Split validators into local (no network) and AI (requires network)
            const localValidators = instancesToRun.filter(v => !v.manifest.capabilities?.requiresNetwork);
            const aiValidators = instancesToRun.filter(v => v.manifest.capabilities?.requiresNetwork);
            logger_1.logger.info(`Validator split: ${localValidators.length} local, ${aiValidators.length} AI`);
            // 5a. Run validators on each individual file with concurrency limit
            // Fix #21/44: Use iterative processing instead of recursion to prevent stack overflow
            const perFileResults = [];
            const MAX_CONCURRENT_FILES = 5; // Prevent resource exhaustion
            const fileQueue = [...options.fileList];
            while (fileQueue.length > 0) {
                const batch = fileQueue.splice(0, MAX_CONCURRENT_FILES);
                if (batch.length === 0)
                    break;
                // Fix #27/50: Proper queue processing with controlled concurrency
                await Promise.all(batch.map(async (file) => {
                    if (!file.content)
                        return;
                    const fileInput = {
                        content: normalizeBlankLines(file.content),
                        fileName: file.name,
                        language: file.language || options.language,
                        options: { maxIssues: options.preferences?.maxIssues || 200 }
                    };
                    const fileContext = {
                        userId: options.userId,
                        privacyMode: effectivePrivacyMode,
                        preferences: options.preferences,
                        workspaceRoot: path.resolve(process.cwd(), '..', '..'),
                        multiFileMode: false, // Validators run in single-file mode
                        fileList: undefined,
                        model: storedModel,
                        provider: storedProvider,
                        baseUrl: storedBaseUrl,
                        apiKey: storedApiKey
                    };
                    logger_1.logger.info(`Running ${instancesToRun.length} validators on ${file.name}`);
                    try {
                        const fileResults = await (0, runner_1.runValidators)(instancesToRun, fileInput, fileContext, {
                            priorityMode: true,
                            layeredMode: false,
                            chunkedMode: false,
                            userPlan: options.userPlan
                        });
                        // Tag issues with file attribution
                        for (const result of fileResults) {
                            for (const issue of result.issues) {
                                if (!issue.metadata)
                                    issue.metadata = {};
                                issue.metadata.fileName = file.name;
                                issue.metadata.filePath = file.path;
                            }
                            result.metadata = {
                                ...(result.metadata || {}),
                                fileName: file.name,
                                filePath: file.path
                            };
                        }
                        perFileResults.push(...fileResults);
                    }
                    catch (fileError) {
                        logger_1.logger.error(`Failed to validate file ${file.name}`, { error: fileError?.message });
                        // Continue processing other files
                    }
                }));
                // Next batch will be processed in the while loop iteration
            }
            validatorResults = [...perFileResults];
        }
        else {
            // STANDARD SINGLE-FILE MODE
            const workspaceRoot = path.resolve(process.cwd(), '..', '..');
            const localValidators = instancesToRun.filter(v => !v.manifest.capabilities?.requiresNetwork);
            const aiValidators = instancesToRun.filter(v => v.manifest.capabilities?.requiresNetwork);
            const runnerInput = {
                content: redactedContent,
                fileName: options.fileName,
                language: options.language,
                options: {
                    maxIssues: options.preferences?.maxIssues || 200
                }
            };
            const runnerContext = {
                userId: options.userId,
                fileName: options.fileName,
                workspaceRoot,
                multiFileMode: options.multiFileMode,
                fileList: options.fileList,
                model: storedModel,
                provider: storedProvider,
                baseUrl: storedBaseUrl,
                apiKey: storedApiKey,
                preferences: options.preferences,
                privacyMode: effectivePrivacyMode
            };
            const isByok = !!storedApiKey;
            logger_1.logger.info('Orchestration options', {
                chunkedMode: options.chunkedMode,
                layeredMode: false,
                userPlan: options.userPlan,
                isByok,
                fileName: options.fileName
            });
            // Run local validators on full content (they don't need slicing)
            const localResults = await (0, runner_1.runValidators)(localValidators, runnerInput, runnerContext, {
                priorityMode: true,
                layeredMode: false,
                chunkedMode: false,
                sequential: false,
                userPlan: options.userPlan
            });
            // For AI validators: use slicing for large files, Villa AI for small files
            let aiResults;
            if (shouldSliceFile(redactedContent)) {
                logger_1.logger.info('Large file detected - using slice mode for AI validators', {
                    lines: redactedContent.split('\n').length,
                    threshold: SLICE_THRESHOLD_LINES
                });
                aiResults = await runSlicedValidation(aiValidators, redactedContent, options, runnerContext, options.fileName);
            }
            else {
                const villaAi = await buildVillaAiInput(workspaceRoot, options, redactedContent);
                const aiInput = {
                    ...runnerInput,
                    content: villaAi.content
                };
                aiResults = await (0, runner_1.runValidators)(aiValidators, aiInput, runnerContext, {
                    priorityMode: true,
                    layeredMode: false,
                    chunkedMode: false,
                    sequential: false,
                    userPlan: options.userPlan
                });
            }
            validatorResults = [...localResults, ...aiResults];
        }
        logger_1.logger.info('Validator run summary', {
            validators: validatorResults.map(r => ({
                id: r.metadata?.validatorId,
                name: r.metadata?.validatorName,
                issues: r.issues?.length ?? 0,
                ms: r.metadata?.executionTime,
                tokensUsed: r.metadata?.tokensUsed,
                error: r.metadata?.error
            })),
            totalTokensUsed: calculateTokensUsed(validatorResults)
        });
        // 6. Extract raw unmerged issues (for AI Fix Engine)
        const rawIssues = validatorResults.flatMap(r => r.issues);
        // 7. Merge results (for UI display)
        const mergedIssues = (0, merger_1.mergeResults)(validatorResults);
        const sortedIssues = (0, utils_1.sortIssues)(mergedIssues);
        logger_1.logger.info(`Merged ${mergedIssues.length} issues for UI display`);
        // 8. Normalization and AI Reasoning Layer
        let normalizedIssues = mergedIssues;
        let curatedActions = [];
        try {
            // Fix: Destructure safely with defaults to prevent undefined issues on partial failure
            const normalizationResult = await exports.enhancedOrchestrator.normalizationService.normalizeAndBuildGraph(validatorResults);
            const ni = normalizationResult?.normalizedIssues ?? mergedIssues;
            const graph = normalizationResult?.graph ?? { nodes: [], edges: [] };
            normalizedIssues = ni;
            // Only run reasoning if we have valid normalized issues
            if (graph && normalizedIssues.length > 0) {
                curatedActions = await exports.enhancedOrchestrator.aiReasoningService.reason(normalizedIssues, graph);
            }
            else {
                curatedActions = [];
            }
            logger_1.logger.info(`AI Reasoner curated ${curatedActions.length} actions`);
        }
        catch (reasoningError) {
            logger_1.logger.error('Normalization/AI reasoning failed, using merged issues:', reasoningError);
            // Continue with merged issues instead of crashing
            normalizedIssues = mergedIssues;
            curatedActions = [];
        }
        // 9. Calculate confidence
        const confidence = (0, utils_1.calculateConfidence)(normalizedIssues);
        // 10. Filter by priority if needed
        const maxIssues = options.preferences?.maxIssues || 100;
        const sortedNormalizedIssues = (0, utils_1.sortIssues)(normalizedIssues);
        const filteredIssues = (0, utils_1.filterIssuesByPriority)(sortedNormalizedIssues, maxIssues);
        logger_1.logger.info('Issue counts', {
            rawIssues: rawIssues.length,
            mergedIssues: mergedIssues.length,
            returnedIssues: filteredIssues.length,
            maxIssues
        });
        // Slice first then map to avoid memory spike with large issue lists
        const issuesToLog = filteredIssues.slice(0, 200).map((i, idx) => ({
            idx,
            severity: i.severity,
            source: i.source,
            ruleId: i.ruleId,
            message: i.message,
            range: i.range,
            confidence: i.confidence,
            mergedCount: i.metadata?.mergedCount,
            sources: i.metadata?.sources
        }));
        logger_1.logger.info('Merged issues (returned to UI)', { issues: issuesToLog });
        // 11. Generate summary
        const summary = generateSummary(filteredIssues, confidence);
        // 12. Calculate stats
        const stats = {
            cacheHit: false,
            latencyMs: Date.now() - startTime,
            validatorsRun: instancesToRun.map(v => v.manifest?.name || 'unknown'),
            aiCalls: validatorResults.filter(r => r.metadata?.tokensUsed).length,
            creditsUsed: calculateCreditsUsed(validatorResults),
            totalTokensUsed: calculateTokensUsed(validatorResults)
        };
        const result = {
            issues: filteredIssues, // Merged issues for UI display
            rawIssues, // Unmerged issues for AI Fix Engine (CRITICAL!)
            summary,
            stats,
            meta: {
                validatorVersion: '1.0.0',
                rulesHash: 'default'
            },
            validationComplete: true, // All layers have completed at this point
            layersCompleted: 'all' // Could be more specific if layered mode was used
        };
        // 13. Credits already deducted atomically by middleware - no double deduction
        // The CreditService.reserveAndDeduct() in checkCreditsMiddleware ensures
        // TOCTOU-safe credit handling. Log the usage for tracking only.
        if (options.userId && stats.totalTokensUsed) {
            logger_1.logger.info(`Validation completed for user ${options.userId}. Tokens used: ${stats.totalTokensUsed}`);
        }
        // 14. Log to database
        try {
            await logValidation(options, result, contentHash, false);
        }
        catch (logError) {
            logger_1.logger.error('Failed to log validation to database:', logError);
            // Continue without failing the entire request
        }
        // 15. Write to disk cache — shared across all IDEs, persists across restarts
        try {
            const baseTtl = getCacheTTL(validatorType);
            // Use a short TTL for 0-issue AI results: if parsing silently failed, we don't
            // want to serve the empty result for 2 hours. Re-validate after 10 minutes.
            const ttl = (filteredIssues.length === 0 && (stats.aiCalls ?? 0) > 0) ? 600 : baseTtl;
            await DiskCache_1.DiskCache.set(saltedCacheKey, result, ttl);
            logger_1.logger.info(`Disk cache written for key: ${saltedCacheKey}, TTL: ${ttl}s`);
        }
        catch (cacheError) {
            logger_1.logger.error('Failed to write disk cache:', cacheError);
        }
        return result;
    }
    catch (error) {
        logger_1.logger.error('Orchestration error:', error);
        throw error;
    }
}
function detectValidatorType(options) {
    // Check file extension
    if (options.fileName) {
        const ext = options.fileName.split('.').pop()?.toLowerCase();
        const codeExtensions = ['js', 'ts', 'jsx', 'tsx', 'py', 'java', 'c', 'cpp', 'cs', 'go', 'rb', 'php'];
        const textExtensions = ['md', 'txt', 'rst', 'doc', 'docx'];
        const designExtensions = ['html', 'css', 'scss', 'sass', 'less'];
        if (codeExtensions.includes(ext || ''))
            return types_1.ValidatorType.CODE;
        if (textExtensions.includes(ext || ''))
            return types_1.ValidatorType.TEXT;
        if (designExtensions.includes(ext || ''))
            return types_1.ValidatorType.DESIGN;
    }
    // Check content patterns
    // Fix #29/52: Add null/type check before accessing content
    const content = typeof options.content === 'string'
        ? options.content.slice(0, 1000)
        : ''; // Check first 1000 chars
    if (/^<!DOCTYPE|<html|<head|<body/i.test(content))
        return types_1.ValidatorType.DESIGN;
    if (/function|class|const|let|var|import|export|def|if|for|while/i.test(content))
        return types_1.ValidatorType.CODE;
    return types_1.ValidatorType.TEXT; // Default to text
}
function generateSummary(issues, confidence) {
    const countsBySeverity = {
        critical: 0,
        major: 0,
        minor: 0,
        info: 0
    };
    const sources = new Set();
    let securityCount = 0;
    let accessibilityCount = 0;
    let performanceCount = 0;
    // MINOR FIX #12: Add null-safety check for issues array
    if (issues && Array.isArray(issues)) {
        for (const issue of issues) {
            countsBySeverity[issue.severity]++;
            sources.add(issue.source);
            if (issue.tags?.includes('security'))
                securityCount++;
            if (issue.tags?.includes('accessibility'))
                accessibilityCount++;
            if (issue.tags?.includes('performance'))
                performanceCount++;
        }
    }
    return {
        countsBySeverity,
        topSources: Array.from(sources).slice(0, 3),
        confidenceAvg: confidence,
        securityCount,
        accessibilityCount,
        performanceCount
    };
}
function getCacheTTL(validatorType) {
    switch (validatorType) {
        case 'code':
            return config_1.config.cache.ttl.security;
        case 'text':
        case 'design':
            return config_1.config.cache.ttl.ai;
        default:
            return config_1.config.cache.ttl.default;
    }
}
function calculateCreditsUsed(results) {
    // Fractional credits from actual AI token counts (2000 tokens = 1 credit).
    // Display should floor() this value so balance only decreases.
    let tokens = 0;
    for (const result of results) {
        const t = result.metadata?.tokensUsed;
        const n = t !== undefined ? Number(t) : 0;
        tokens += Number.isFinite(n) ? n : 0;
    }
    return tokens / 2000;
}
function calculateTokensUsed(results) {
    let tokens = 0;
    for (const result of results) {
        // Use nullish coalescing to avoid NaN from undefined
        const resultTokens = result.metadata?.tokensUsed;
        const asNumber = (resultTokens !== undefined && resultTokens !== null) ? Number(resultTokens) : 0;
        tokens += Number.isFinite(asNumber) ? asNumber : 0;
    }
    return tokens;
}
async function logValidation(options, result, hash, cacheHit) {
    try {
        if (!options.userId) {
            logger_1.logger.warn('Skipping validation logging: missing userId');
            return;
        }
        // Import mongoose to check connection state
        const mongoose = require('mongoose');
        if (mongoose.connection.readyState !== 1) {
            logger_1.logger.warn('Skipping validation logging: database not connected');
            return;
        }
        const validation = new Validation_1.Validation({
            userId: options.userId,
            userPlan: options.userPlan,
            fileName: options.fileName,
            fileType: options.fileType,
            language: options.language,
            hash,
            validatorVersion: result.meta?.validatorVersion || '1.0.0',
            rulesHash: result.meta?.rulesHash,
            linesReviewed: options.content ? options.content.split('\n').length : 0,
            mode: options.mode,
            status: 'succeeded',
            startedAt: new Date(Date.now() - (result.stats.latencyMs || 0)),
            completedAt: new Date(),
            latencyMs: result.stats.latencyMs,
            cacheHit,
            costEstimate: result.stats.creditsUsed,
            summary: {
                issuesBySeverity: result.summary.countsBySeverity,
                confidenceAvg: result.summary.confidenceAvg,
                sources: result.summary.topSources
            }
        });
        // Race with timeout to prevent Mongo buffering from blocking validation
        // MAJOR FIX #6: Use strong reference with cleanup instead of WeakRef
        // WeakRef creates race condition where GC could collect between deref() and use
        const saveState = { completed: false, timeoutId: null };
        const clearSaveTimeout = () => {
            if (saveState.timeoutId) {
                clearTimeout(saveState.timeoutId);
                saveState.timeoutId = null;
            }
        };
        const saveWithTimeout = Promise.race([
            validation
                .save()
                .then((doc) => {
                saveState.completed = true;
                clearSaveTimeout();
                return doc;
            })
                .catch((err) => {
                saveState.completed = true;
                clearSaveTimeout();
                throw err;
            }),
            new Promise((_, reject) => {
                saveState.timeoutId = setTimeout(() => {
                    if (!saveState.completed) {
                        // MAJOR FIX #19/51/69: Clear timeout before rejecting to prevent race
                        clearSaveTimeout();
                        reject(new Error('DB validation.save() timeout after 10000ms'));
                    }
                }, 10000);
            })
        ]);
        try {
            await saveWithTimeout;
        }
        catch (saveError) {
            clearSaveTimeout();
            // Distinguish timeout from other failures for better debugging
            if (saveError.message?.includes('timeout')) {
                // Fix #30/53: Use module-level counter with periodic reset instead of function property
                timeoutCount = Math.min(1000, timeoutCount + 1);
                const count = timeoutCount;
                logger_1.logger.warn('Validation document save timed out - continuing without logging', { count });
                // Reset counter periodically to prevent unbounded growth
                if (timeoutCount >= 1000) {
                    timeoutCount = 0;
                }
                if (count % 10 === 0) {
                    logger_1.logger.error('DB logging is repeatedly timing out (every 10th timeout)', { count });
                }
            }
            else {
                throw saveError;
            }
        }
        // Save individual results (sample for performance)
        // Configurable limit to prevent memory issues with large result sets
        const parsedMax = process.env.MAX_INDIVIDUAL_RESULTS
            ? parseInt(process.env.MAX_INDIVIDUAL_RESULTS, 10)
            : NaN;
        const maxIndividualResults = Number.isFinite(parsedMax) && parsedMax >= 0 ? parsedMax : 100;
        if (maxIndividualResults > 0 && result.issues.length > 0 && result.issues.length <= maxIndividualResults) {
            const resultDocs = result.issues.map((issue, index) => ({
                validationId: validation.id,
                issueId: issue.id || `${issue.source}-${Date.now()}-${index}-${Math.random().toString(36).substr(2, 9)}`,
                ...issue
            }));
            // Use bulk write with upsert to handle duplicates, also with timeout
            // Bug fix: Proper timeout cleanup to prevent memory leaks
            try {
                let insertTimeoutId = null;
                let insertCompleted = false;
                const clearInsertTimeout = () => {
                    if (insertTimeoutId) {
                        clearTimeout(insertTimeoutId);
                        insertTimeoutId = null;
                    }
                };
                // MAJOR FIX #27: Clear timeout in both race participants
                const insertWithTimeout = Promise.race([
                    ValidationResult_1.ValidationResult.insertMany(resultDocs, { ordered: false })
                        .then((docs) => {
                        insertCompleted = true;
                        clearInsertTimeout();
                        return docs;
                    })
                        .catch((err) => {
                        insertCompleted = true;
                        clearInsertTimeout();
                        throw err;
                    }),
                    new Promise((_, reject) => {
                        insertTimeoutId = setTimeout(() => {
                            if (!insertCompleted) {
                                clearInsertTimeout(); // MAJOR FIX #27: Clear timeout on timeout path too
                                reject(new Error('DB insertMany timeout'));
                            }
                        }, 2000);
                    })
                ]);
                await insertWithTimeout;
            }
            catch (error) {
                if (error.code === 11000) {
                    logger_1.logger.warn('Duplicate key error inserting validation results (ignored)', { validationId: validation.id });
                }
                else if (error.message?.includes('timeout')) {
                    logger_1.logger.warn('InsertMany timed out, continuing without saving individual results');
                }
                else {
                    throw error;
                }
            }
        }
    }
    catch (error) {
        logger_1.logger.warn('Failed to log validation (non-fatal):', error);
        // Don't throw - logging failures shouldn't break validation
    }
}
//# sourceMappingURL=index.js.map