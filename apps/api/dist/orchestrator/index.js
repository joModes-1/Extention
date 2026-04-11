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
const redis_1 = require("../config/redis");
const config_1 = require("../config");
const logger_1 = require("../config/logger");
const Validation_1 = require("../models/Validation");
const ValidationResult_1 = require("../models/ValidationResult");
const merger_1 = require("./merger");
const runner_1 = require("./runner");
const fileWatcher_1 = require("../services/fileWatcher");
const reasoner_1 = require("../reasoner");
const events_1 = require("events");
const path = __importStar(require("path"));
const fs = __importStar(require("fs/promises"));
const ModelProvider_1 = require("../models/ModelProvider");
const WorkspaceGraphManager_1 = require("../services/WorkspaceGraphManager");
const VILLA_FULL_FILE_MAX_CHARS = 8_000;
const VILLA_MAX_CHUNK_CHARS = 6_000;
const VILLA_TRUTH_PACK_MAX_CHARS = 4_000;
function clampText(s, maxChars) {
    if (s.length <= maxChars)
        return s;
    return s.slice(0, Math.max(0, maxChars - 20)) + '\n/* …truncated… */\n';
}
function extractChunk(content, selectionRanges) {
    if (!selectionRanges || selectionRanges.length === 0) {
        return { chunk: clampText(content, VILLA_MAX_CHUNK_CHARS) };
    }
    const first = selectionRanges[0];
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
    const exportNamed = /export\s*\{([^}]+)\}/g;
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
            catch {
                // ignore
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
            catch {
                // ignore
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
    const hasLineRange = options.selectionLineRange || options.selectionRanges?.length;
    // Convert selectionLineRange to selectionRanges if needed
    let effectiveSelectionRanges = options.selectionRanges;
    if (!effectiveSelectionRanges && options.selectionLineRange) {
        const lines = redactedContent.split('\n');
        const startLine = Math.max(0, options.selectionLineRange.startLine - 1); // 0-based
        const endLine = Math.min(lines.length, options.selectionLineRange.endLine);
        // Calculate character positions from line numbers
        let startChar = 0;
        for (let i = 0; i < startLine; i++) {
            startChar += lines[i].length + 1; // +1 for newline
        }
        let endChar = startChar;
        for (let i = startLine; i < endLine; i++) {
            endChar += lines[i].length + 1;
        }
        effectiveSelectionRanges = [{ start: startChar, end: endChar }];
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
    // No selection range - use standard full file or chunk based on size
    const isSmall = redactedContent.length <= VILLA_FULL_FILE_MAX_CHARS;
    const truthPack = await buildTruthPack(workspaceRoot, options.fileName, redactedContent);
    if (isSmall) {
        return {
            mode: 'full',
            content: `${truthPack}\nVILLA_TARGET_MODE: full-file\n\n${redactedContent}`
        };
    }
    const { chunk, range } = extractChunk(redactedContent, effectiveSelectionRanges);
    const rangeLine = range ? `VILLA_TARGET_RANGE_CHARS: ${range.start}-${range.end}\n` : '';
    return {
        mode: 'chunk',
        content: `${truthPack}\nVILLA_TARGET_MODE: chunk\n${rangeLine}\nVILLA_TARGET_CHUNK:\n${chunk}`
    };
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
    const slices = [];
    const effectiveSliceSize = SLICE_SIZE_LINES - SLICE_OVERLAP_LINES;
    const totalSlices = Math.ceil((totalLines - SLICE_OVERLAP_LINES) / effectiveSliceSize);
    for (let i = 0; i < totalSlices; i++) {
        const startLine = i * effectiveSliceSize;
        const endLine = Math.min(startLine + SLICE_SIZE_LINES, totalLines);
        const sliceLines = lines.slice(startLine, endLine);
        slices.push({
            index: i,
            totalSlices,
            startLine: startLine + 1,
            endLine,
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
            // Build context-rich input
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
        enterprise: { rpm: 500, burst: 1000 }
    };
    requestCounts = new Map();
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
        // Handle AI-generated code changes
        this.fileWatcher.on('ai:change', async (change) => {
            logger_1.logger.info(`AI change detected in ${change.file} by ${change.aiTool}`);
            await this.handleAutoValidation(change);
        });
        // Handle human code changes  
        this.fileWatcher.on('human:change', async (change) => {
            logger_1.logger.info(`Human change detected in ${change.file}`);
            await this.handleAutoValidation(change, 'human');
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
        const limit = this.rateLimits[userPlan].rpm;
        const now = Date.now();
        const minute = Math.floor(now / 60000);
        const key = `${userPlan}-${minute}`;
        const count = this.requestCounts.get(key) || 0;
        if (count >= limit) {
            return false;
        }
        this.requestCounts.set(key, count + 1);
        // Clean old entries - limit map size to prevent memory leak
        if (this.requestCounts.size > 20) {
            const keysToDelete = [];
            for (const [k, _] of this.requestCounts) {
                const keyMinute = parseInt(k.split('-')[1]);
                if (minute - keyMinute > 2) {
                    keysToDelete.push(k);
                }
            }
            // Delete old keys
            for (const k of keysToDelete) {
                this.requestCounts.delete(k);
            }
        }
        return true;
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
    const redis = await (0, redis_1.getRedisClient)();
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
        // 1. Redact sensitive data
        const { content: redactedContent, redactionCount } = (0, utils_1.redactSensitiveData)(options.content, { redactEmails: false, redactPhones: true });
        if (redactionCount > 0) {
            logger_1.logger.info(`Redacted ${redactionCount} sensitive items from content`);
        }
        // 2. Generate cache key
        const contentHash = (0, utils_1.hashContent)(redactedContent, options.language, '1.0.2', // validator version
        undefined, // rules hash
        effectivePrivacyMode);
        const cacheKey = (0, utils_1.generateCacheKey)(contentHash);
        // 3. Check cache
        const skipCache = Boolean(options.skipCache);
        const cached = (!skipCache && redis)
            ? await redis.get(cacheKey)
            : null;
        if (cached && !skipCache) {
            logger_1.logger.info(`Cache hit for key: ${cacheKey}`, {
                scope: options.validationScope || (options.selectionRanges?.length ? 'selection' : 'full_file'),
                contentLength: options.content?.length,
                selectionLineRange: options.selectionLineRange
            });
            const cachedResult = JSON.parse(cached);
            cachedResult.stats.cacheHit = true;
            cachedResult.stats.latencyMs = Date.now() - startTime;
            // Log to database
            await logValidation(options, cachedResult, contentHash, true);
            return cachedResult;
        }
        // 4. Determine which validators to run
        const validatorType = options.validatorType || detectValidatorType(options);
        const allInstances = manager_1.validatorManager.getValidators();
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
                const supportedLower = supportedLanguages.map((x) => String(x).toLowerCase());
                const requestedLower = String(requestedLanguage).toLowerCase();
                // Accept exact match OR match after normalizing react variants to their base language
                const matches = supportedLower.includes(requestedLower) ||
                    supportedLower.includes(normalizedRequestedLanguage);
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
        // Fetch stored provider API key to pass as context (validator will use as fallback if .env fails)
        let storedApiKey;
        let storedModel;
        let storedProvider;
        let storedBaseUrl;
        const aiValidatorsAll = instancesToRun.filter(v => v.manifest.capabilities?.requiresNetwork);
        logger_1.logger.info('AI validators requiring network', { count: aiValidatorsAll.length, userId: options.userId });
        if (aiValidatorsAll.length > 0) {
            try {
                // Fetch any configured provider (prioritize: openrouter, openai, anthropic, google, azure, custom)
                const providers = await ModelProvider_1.ModelProvider.find({ userId: options.userId }).sort({ updatedAt: -1 });
                logger_1.logger.info('ModelProvider query result', { userId: options.userId, count: providers.length });
                // Priority order: openrouter (most flexible), openai, anthropic, google, azure, custom
                const priorityOrder = ['openrouter', 'openai', 'anthropic', 'google', 'azure', 'custom'];
                let provider = providers.find(p => priorityOrder.includes(p.provider));
                // If no priority provider found, use the first available
                if (!provider && providers.length > 0) {
                    provider = providers[0];
                }
                if (provider) {
                    storedApiKey = provider.apiKey;
                    storedModel = provider.defaultModel;
                    storedProvider = provider.provider;
                    // For OpenRouter, default to their API endpoint if baseUrl not set
                    storedBaseUrl = provider.baseUrl || (provider.provider === 'openrouter' ? 'https://openrouter.ai/api/v1' : undefined);
                    logger_1.logger.info('Found stored provider key for user', {
                        userId: options.userId,
                        provider: provider.provider,
                        model: provider.defaultModel,
                        baseUrl: storedBaseUrl
                    });
                }
                else {
                    logger_1.logger.warn('No stored provider found for user', { userId: options.userId });
                }
            }
            catch (e) {
                logger_1.logger.error('Failed to fetch stored provider for user', { userId: options.userId, error: e });
            }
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
            // 5a. Run validators on each individual file
            const perFileResults = [];
            for (const file of options.fileList) {
                if (!file.content)
                    continue;
                const fileInput = {
                    content: file.content,
                    fileName: file.name,
                    language: options.language,
                    options: { maxIssues: options.preferences?.maxIssues || 200 }
                };
                const fileContext = {
                    userId: options.userId,
                    privacyMode: effectivePrivacyMode,
                    preferences: options.preferences,
                    workspaceRoot: path.resolve(process.cwd(), '..', '..'),
                    multiFileMode: false, // Validators run in single-file mode
                    fileList: undefined,
                    apiKey: storedApiKey, // Pass stored provider key for fallback
                    model: storedModel, // Pass stored provider model selection
                    provider: storedProvider, // Pass provider type (openai, anthropic, openrouter, etc.)
                    baseUrl: storedBaseUrl // Pass custom base URL for OpenRouter/custom providers
                };
                logger_1.logger.info(`Running ${instancesToRun.length} validators on ${file.name}`);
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
                privacyMode: effectivePrivacyMode,
                preferences: options.preferences,
                workspaceRoot,
                multiFileMode: options.multiFileMode,
                fileList: options.fileList,
                apiKey: storedApiKey, // Pass stored provider key to validators
                model: storedModel, // Pass stored provider model selection
                provider: storedProvider, // Pass provider type (openai, anthropic, openrouter, etc.)
                baseUrl: storedBaseUrl, // Pass custom base URL for OpenRouter/custom providers
                workspaceGraphSummary // Pass workspace graph for AI context
            };
            logger_1.logger.info('Orchestration options', {
                chunkedMode: options.chunkedMode,
                layeredMode: false,
                userPlan: options.userPlan,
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
                // Small file - use Villa AI input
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
            const { normalizedIssues: ni, graph } = await exports.enhancedOrchestrator.normalizationService.normalizeAndBuildGraph(validatorResults);
            normalizedIssues = ni;
            curatedActions = await exports.enhancedOrchestrator.aiReasoningService.reason(normalizedIssues, graph);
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
        logger_1.logger.info('Merged issues (returned to UI)', {
            issues: filteredIssues.slice(0, 200).map((i, idx) => ({
                idx,
                severity: i.severity,
                source: i.source,
                ruleId: i.ruleId,
                message: i.message,
                range: i.range,
                confidence: i.confidence,
                mergedCount: i.metadata?.mergedCount,
                sources: i.metadata?.sources
            }))
        });
        // 11. Generate summary
        const summary = generateSummary(filteredIssues, confidence);
        // 12. Calculate stats
        const stats = {
            cacheHit: false,
            latencyMs: Date.now() - startTime,
            validatorsRun: instancesToRun.map(v => v.manifest?.name || 'unknown'),
            aiCalls: validatorResults.filter(r => r.metadata?.tokensUsed).length,
            costEstimate: calculateCostEstimate(validatorResults),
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
        // 13. Cache result (if Redis is available)
        if (redis) {
            const ttl = getCacheTTL(validatorType);
            await redis.setEx(cacheKey, ttl, JSON.stringify(result));
            logger_1.logger.info(`Cached result with key: ${cacheKey}, TTL: ${ttl}s`);
        }
        // 14. Log to database
        try {
            await logValidation(options, result, contentHash, false);
        }
        catch (logError) {
            logger_1.logger.error('Failed to log validation to database:', logError);
            // Continue without failing the entire request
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
    const content = options.content.slice(0, 1000); // Check first 1000 chars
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
function calculateCostEstimate(results) {
    // Backwards-compatible field for billing/analytics.
    // UI/logging should prefer tokensUsed.
    let cost = 0;
    for (const result of results) {
        if (result.metadata?.tokensUsed) {
            cost += (result.metadata.tokensUsed / 1000) * 0.01;
        }
    }
    return cost;
}
function calculateTokensUsed(results) {
    let tokens = 0;
    for (const result of results) {
        tokens += Number(result.metadata?.tokensUsed) || 0;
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
            fileName: options.fileName,
            fileType: options.fileType,
            language: options.language,
            hash,
            validatorVersion: result.meta?.validatorVersion || '1.0.0',
            rulesHash: result.meta?.rulesHash,
            mode: options.mode,
            status: 'succeeded',
            startedAt: new Date(Date.now() - result.stats.latencyMs),
            completedAt: new Date(),
            latencyMs: result.stats.latencyMs,
            cacheHit,
            costEstimate: result.stats.costEstimate,
            summary: {
                issuesBySeverity: result.summary.countsBySeverity,
                confidenceAvg: result.summary.confidenceAvg,
                sources: result.summary.topSources
            }
        });
        // Race with timeout to prevent Mongo buffering from blocking validation
        const saveWithTimeout = Promise.race([
            validation.save(),
            new Promise((_, reject) => setTimeout(() => reject(new Error('DB save timeout')), 2000))
        ]);
        await saveWithTimeout;
        // Save individual results (sample for performance)
        if (result.issues.length > 0 && result.issues.length <= 100) {
            const resultDocs = result.issues.map((issue, index) => ({
                validationId: validation.id,
                issueId: issue.id || `${issue.source}-${Date.now()}-${index}-${Math.random().toString(36).substr(2, 9)}`,
                ...issue
            }));
            // Use bulk write with upsert to handle duplicates, also with timeout
            try {
                const insertWithTimeout = Promise.race([
                    ValidationResult_1.ValidationResult.insertMany(resultDocs, { ordered: false }),
                    new Promise((_, reject) => setTimeout(() => reject(new Error('DB insertMany timeout')), 2000))
                ]);
                await insertWithTimeout;
            }
            catch (error) {
                // Ignore duplicate key errors and timeouts
                if (error.code !== 11000 && !error.message?.includes('timeout')) {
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