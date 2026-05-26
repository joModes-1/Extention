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
const express_1 = require("express");
const zod_1 = require("zod");
const fs = __importStar(require("fs/promises"));
const path = __importStar(require("path"));
const child_process_1 = require("child_process");
const util_1 = require("util");
const auth_1 = require("../middleware/auth");
const validation_1 = require("../middleware/validation");
const creditCheck_1 = require("../middleware/creditCheck");
const quotaCheck_1 = require("../middleware/quotaCheck");
const abuseProtection_1 = require("../middleware/abuseProtection");
const CreditService_1 = require("../services/CreditService");
const orchestrator_1 = require("../orchestrator");
const services_1 = require("../services");
const errorHandler_1 = require("../middleware/errorHandler");
const types_1 = require("@ai-validator/shared/types");
// MVP: ProgressiveValidator removed - no chunked validation with ModelRotator
const logger_1 = require("../config/logger");
const FileDiscoveryService_1 = require("../services/FileDiscoveryService");
const ValidationStreamManager_1 = require("../services/ValidationStreamManager");
const StreamingService_1 = require("../services/StreamingService");
const UserConcurrencyService_1 = require("../services/UserConcurrencyService");
const router = (0, express_1.Router)();
const execFileAsync = (0, util_1.promisify)(child_process_1.execFile);
function detectLanguageFromFileName(fileName) {
    if (!fileName)
        return undefined;
    const ext = fileName.split('.').pop()?.toLowerCase();
    if (!ext)
        return undefined;
    if (ext === 'ts' || ext === 'tsx')
        return 'typescript';
    if (ext === 'js' || ext === 'jsx' || ext === 'mjs' || ext === 'cjs')
        return 'javascript';
    if (ext === 'py')
        return 'python';
    if (ext === 'java')
        return 'java';
    if (ext === 'go')
        return 'go';
    if (ext === 'rs')
        return 'rust';
    if (ext === 'cpp' || ext === 'cc' || ext === 'cxx')
        return 'cpp';
    if (ext === 'c')
        return 'c';
    if (ext === 'css' || ext === 'scss' || ext === 'sass' || ext === 'less')
        return 'css';
    if (ext === 'md' || ext === 'txt')
        return 'text';
    return undefined;
}
function isSubPath(parent, child) {
    const rel = path.relative(parent, child);
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}
async function safeReadTextFile(filePath, maxBytes, workspaceRoot) {
    try {
        // MAJOR FIX #5/42: Path traversal prevention
        // Resolve to absolute path and validate it's within allowed directory
        const resolvedPath = path.resolve(filePath);
        // If workspaceRoot provided, ensure file is within workspace
        if (workspaceRoot) {
            const resolvedRoot = path.resolve(workspaceRoot);
            if (!isSubPath(resolvedRoot, resolvedPath)) {
                throw new errorHandler_1.AppError(`Access denied: file outside workspace`, 403, 'PATH_TRAVERSAL_BLOCKED');
            }
        }
        // Additional check: reject paths with null bytes or other suspicious patterns
        if (resolvedPath.includes('\0') || /[;|`$()]/.test(resolvedPath)) {
            throw new errorHandler_1.AppError(`Invalid file path: contains suspicious characters`, 400, 'INVALID_PATH');
        }
        const stat = await fs.stat(resolvedPath);
        if (!stat.isFile()) {
            throw new errorHandler_1.AppError(`Not a file: ${path.basename(resolvedPath)}`, 400, 'NOT_A_FILE');
        }
        if (stat.size > maxBytes) {
            throw new errorHandler_1.AppError(`File too large: ${path.basename(resolvedPath)}`, 413, 'FILE_TOO_LARGE');
        }
        return await fs.readFile(resolvedPath, 'utf-8');
    }
    catch (err) {
        if (err instanceof errorHandler_1.AppError)
            throw err;
        if (err.code === 'ENOENT') {
            throw new errorHandler_1.AppError(`File not found: ${path.basename(filePath)}`, 404, 'FILE_NOT_FOUND');
        }
        if (err.code === 'EACCES' || err.code === 'EPERM') {
            throw new errorHandler_1.AppError(`Permission denied: ${path.basename(filePath)}`, 403, 'PERMISSION_DENIED');
        }
        throw new errorHandler_1.AppError(`Failed to read file: ${err?.message || 'Unknown error'}`, 500, 'FILE_READ_ERROR');
    }
}
async function getGitChangedFiles(workspaceRoot) {
    // Security: Validate workspaceRoot to prevent command injection
    if (!workspaceRoot || typeof workspaceRoot !== 'string') {
        throw new errorHandler_1.AppError('Invalid workspaceRoot: must be a non-empty string', 400);
    }
    // Validate path characters - reject suspicious patterns
    const suspiciousPattern = /[;&|`$(){}[\]\\]|(\$\()|(`)/;
    if (suspiciousPattern.test(workspaceRoot)) {
        throw new errorHandler_1.AppError('Invalid workspaceRoot: path contains suspicious characters', 400);
    }
    // Ensure path is absolute and exists
    const resolvedPath = path.resolve(workspaceRoot);
    if (!path.isAbsolute(resolvedPath)) {
        throw new errorHandler_1.AppError('Invalid workspaceRoot: path must be absolute', 400);
    }
    // MAJOR FIX #7/34/84: Verify directory exists and is a git repository before exec
    try {
        const dirStat = await fs.stat(resolvedPath);
        if (!dirStat.isDirectory()) {
            throw new errorHandler_1.AppError('Invalid workspaceRoot: not a directory', 400);
        }
        // Check for .git subdirectory to avoid git execution on non-repos
        const gitDir = path.join(resolvedPath, '.git');
        await fs.access(gitDir).catch(() => {
            throw new errorHandler_1.AppError('Not a git repository', 400);
        });
    }
    catch (err) {
        if (err instanceof errorHandler_1.AppError)
            throw err;
        if (err.code === 'ENOENT') {
            return []; // Directory doesn't exist, return empty
        }
        throw err;
    }
    let stdout = '';
    try {
        ({ stdout } = await execFileAsync('git', ['status', '--porcelain'], { cwd: resolvedPath }));
    }
    catch (err) {
        const message = `${err?.stderr ?? ''}\n${err?.message ?? ''}`.toLowerCase();
        // MAJOR FIX #9: Handle more git error types (not just 'not a git repository')
        const nonRepoErrors = [
            'not a git repository',
            'fatal: not a git repository',
            'fatal: unable to read',
            'error: could not lock',
            'permission denied',
            'eacces',
            'eperm'
        ];
        if (nonRepoErrors.some(e => message.includes(e))) {
            return []; // Return empty for any git-related error, not just 'not a repo'
        }
        throw err;
    }
    const lines = stdout.split(/\r?\n/).filter(Boolean);
    const files = [];
    for (const line of lines) {
        const status = line.slice(0, 2);
        if (status.includes('D'))
            continue;
        let file = line.slice(3).trim();
        if (!file)
            continue;
        if (file.includes('->')) {
            file = file.split('->').pop()?.trim() ?? '';
        }
        if (!file)
            continue;
        files.push(file);
    }
    return files;
}
// Create fresh regex for each call to avoid race conditions on lastIndex
function createImportRegex() {
    return /(import\s+[^;]*?from\s+['"]([^'"]+)['"])|(require\(\s*['"]([^'"]+)['"]\s*\))|(import\(\s*['"]([^'"]+)['"]\s*\))/g;
}
async function resolveRelativeImport(baseDir, spec, workspaceRoot) {
    if (!spec.startsWith('./') && !spec.startsWith('../'))
        return null;
    const resolvedBase = path.resolve(baseDir, spec);
    // MAJOR FIX #10/37/52/70/87: Robust path traversal prevention
    // Use isSubPath helper instead of startsWith which can be bypassed with .. sequences
    const rootDir = workspaceRoot || baseDir;
    const resolvedRoot = path.resolve(rootDir);
    if (!isSubPath(resolvedRoot, resolvedBase)) {
        logger_1.logger.warn(`Path traversal attempt blocked: ${spec} resolved to ${resolvedBase} (outside ${resolvedRoot})`);
        return null;
    }
    const candidates = [];
    const hasExt = path.extname(resolvedBase).length > 0;
    if (hasExt) {
        candidates.push(resolvedBase);
    }
    else {
        candidates.push(`${resolvedBase}.ts`, `${resolvedBase}.tsx`, `${resolvedBase}.js`, `${resolvedBase}.jsx`, `${resolvedBase}.mjs`, `${resolvedBase}.cjs`, `${resolvedBase}.json`);
        candidates.push(path.join(resolvedBase, 'index.ts'), path.join(resolvedBase, 'index.tsx'), path.join(resolvedBase, 'index.js'), path.join(resolvedBase, 'index.jsx'));
    }
    for (const candidate of candidates) {
        try {
            const stat = await fs.stat(candidate);
            if (stat.isFile())
                return candidate;
        }
        catch {
            continue;
        }
    }
    return null;
}
async function expandRelatedFiles(workspaceRoot, initialAbsoluteFiles, maxDepth, maxFiles) {
    const visited = new Set();
    const processing = new Set(); // Track files currently being processed to detect cycles
    const queue = [];
    for (const f of initialAbsoluteFiles) {
        if (!visited.has(f)) {
            visited.add(f);
            queue.push({ file: f, depth: 0 });
        }
    }
    while (queue.length > 0 && visited.size < maxFiles) {
        const { file, depth } = queue.shift();
        if (depth >= maxDepth)
            continue;
        // Cycle detection: skip if already processing this file
        if (processing.has(file)) {
            logger_1.logger.warn(`Circular import detected, skipping: ${file}`);
            continue;
        }
        processing.add(file);
        let content;
        try {
            content = await safeReadTextFile(file, 250_000);
        }
        catch (err) {
            logger_1.logger.error(`Failed to read file ${file}: ${err?.message || 'Unknown error'}`);
            processing.delete(file);
            continue;
        }
        const baseDir = path.dirname(file);
        const importLikeRegex = createImportRegex(); // Fresh regex instance
        let m;
        while ((m = importLikeRegex.exec(content)) !== null && visited.size < maxFiles) {
            const spec = m[2] || m[3] || m[4];
            if (!spec)
                continue;
            const resolved = await resolveRelativeImport(baseDir, spec, workspaceRoot);
            if (!resolved)
                continue;
            if (!isSubPath(workspaceRoot, resolved))
                continue;
            if (visited.has(resolved))
                continue;
            visited.add(resolved);
            queue.push({ file: resolved, depth: depth + 1 });
        }
        processing.delete(file); // Mark as done processing
    }
    return Array.from(visited);
}
// Rate limiting disabled — validations are queued via Agenda with per-user concurrency limits
// File discovery endpoint - Phase 1 of streaming validation
// Fast workspace scan with cost estimation before validation starts
const discoverySchema = zod_1.z.object({
    workspaceRoot: zod_1.z.string().min(1),
    includePattern: zod_1.z.string().optional(),
    maxFiles: zod_1.z.number().int().min(1).max(10000).optional(),
    aiModel: zod_1.z.string().optional() // AI model for cost estimation
});
router.post('/discover', (0, validation_1.validateRequest)(discoverySchema), async (req, res, next) => {
    try {
        const { workspaceRoot, includePattern, maxFiles, aiModel } = req.body;
        logger_1.logger.info('[Discovery] Starting file discovery', { workspaceRoot, aiModel });
        // Fix: Enforce hard upper bound on maxFiles to prevent memory exhaustion
        const MAX_FILES_LIMIT = 5000;
        const effectiveMaxFiles = Math.min(maxFiles || 1000, MAX_FILES_LIMIT);
        const result = await FileDiscoveryService_1.fileDiscoveryService.discover(workspaceRoot, {
            includePattern,
            maxFiles: effectiveMaxFiles,
            aiModel
        });
        // Convert Map to plain object for JSON serialization
        const languagesObj = {};
        result.languages.forEach((count, lang) => {
            languagesObj[lang] = count;
        });
        res.json({
            success: true,
            data: {
                fileCount: result.fileCount,
                totalLines: result.totalLines,
                totalSizeBytes: result.totalSizeBytes,
                estimatedCost: result.estimatedCost,
                estimatedTimeSeconds: result.estimatedTimeSeconds,
                costBreakdown: result.costBreakdown,
                files: result.files.map(f => ({
                    path: f.path,
                    relativePath: f.relativePath,
                    size: f.size,
                    language: f.language,
                    isEntryPoint: f.isEntryPoint,
                    lineCount: f.lineCount
                })),
                largeFiles: result.largeFiles,
                entryPoints: result.entryPoints,
                languages: languagesObj
            }
        });
    }
    catch (error) {
        next(error);
    }
});
// Streaming validation endpoint for chunked progressive validation
const streamingSchema = zod_1.z.object({
    content: zod_1.z.string(),
    fileName: zod_1.z.string().optional(),
    language: zod_1.z.string().optional(),
    preferences: zod_1.z.object({
        severityThreshold: zod_1.z.enum(['error', 'warning', 'info', 'hint']).optional(),
        includeSuggestions: zod_1.z.boolean().optional(),
        maxIssues: zod_1.z.number().int().min(1).max(1000).optional()
    }).optional()
});
router.post('/stream', auth_1.authenticate, abuseProtection_1.abuseProtectionMiddleware, quotaCheck_1.quotaCheckMiddleware, creditCheck_1.checkCreditsMiddleware, (0, validation_1.validateRequest)(streamingSchema), async (req, res, next) => {
    try {
        const { content, fileName, language, preferences } = req.body;
        const userId = req.user.id;
        logger_1.logger.info('Starting streaming validation', {
            fileName,
            contentLength: content.length,
            userId
        });
        // Setup SSE stream using StreamingService
        StreamingService_1.StreamingService.setupStream(res);
        StreamingService_1.StreamingService.sendThinkingStatus(res);
        // MVP: Use standard orchestration instead of ProgressiveValidator
        let result;
        try {
            result = await (0, orchestrator_1.orchestrateValidation)({
                content,
                fileName,
                language,
                preferences,
                mode: 'sync',
                validatorType: types_1.ValidatorType.CODE,
                userId,
                userPlan: req.user.plan
            });
        }
        finally {
            // Deduct ALWAYS after AI completes — even if client disconnected or sendComplete throws.
            // result may be undefined if orchestration itself threw, so guard.
            const streamTokensUsed = result?.stats?.totalTokensUsed ?? 0;
            if (!req.isByok && streamTokensUsed > 0 && req.estimatedCost?.userId) {
                CreditService_1.CreditService.deductActual(req.estimatedCost.userId, streamTokensUsed).catch((err) => logger_1.logger.error('[Stream] Credit deduction failed:', err));
            }
        }
        const streamTokensUsed = result.stats?.totalTokensUsed ?? 0;
        StreamingService_1.StreamingService.sendComplete(res, {
            status: 'complete',
            totalIssues: result.issues.length,
            issues: result.issues.map((issue) => ({
                id: issue.id,
                message: issue.message,
                severity: issue.severity,
                line: issue.range?.startLine,
                source: issue.source,
                suggestedFix: issue.suggestedFix
            }))
        }, {
            creditsUsed: streamTokensUsed,
            processingTime: result.stats?.latencyMs
        });
    }
    catch (error) {
        logger_1.logger.error('Streaming validation error:', error);
        StreamingService_1.StreamingService.sendError(res, error.message || 'Validation failed');
    }
});
// Sync validation - requires authentication to access AI validators
router.post('/sync', auth_1.authenticate, abuseProtection_1.abuseProtectionMiddleware, quotaCheck_1.quotaCheckMiddleware, creditCheck_1.checkCreditsMiddleware, (0, validation_1.validateRequest)(types_1.ValidationRequestSchema), async (req, res, next) => {
    try {
        const validationRequest = req.body;
        // Always prefer reading the full file from disk when a fileName is provided.
        // This ensures local validators see the complete file even if the client only
        // sent a snippet or selection.
        try {
            if (validationRequest.validationScope !== 'selection' &&
                typeof validationRequest.fileName === 'string' &&
                validationRequest.fileName.length > 0) {
                const workspaceRoot = path.resolve(process.cwd(), '..', '..');
                const absFile = path.isAbsolute(validationRequest.fileName)
                    ? validationRequest.fileName
                    : path.resolve(workspaceRoot, validationRequest.fileName);
                if (isSubPath(workspaceRoot, absFile)) {
                    validationRequest.content = await safeReadTextFile(absFile, 250_000);
                }
            }
        }
        catch {
            // If anything goes wrong, just fall back to the provided content.
        }
        const userId = req.user.id;
        const userPlan = req.user.plan;
        logger_1.logger.info('Sync validation request', { userId }); // 1. Enqueue and wait
        const isByok = !!req.isByok;
        if (!(await UserConcurrencyService_1.userConcurrencyService.canEnqueue(userId, isByok, userPlan))) {
            throw new errorHandler_1.AppError('Too many queued jobs — wait for existing jobs to finish.', 429, 'QUEUE_FULL');
        }
        const crypto = require('crypto');
        const requestId = (crypto && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const jobData = {
            ...validationRequest,
            userId,
            userPlan,
            isByok,
            mode: 'sync',
            creditsDeducted: 0,
            requestId
        };
        await services_1.queueService.addJob(jobData);
        // Wait indefinitely for completion by polling. AI jobs may take long.
        let result = null;
        while (true) {
            // eslint-disable-next-line no-await-in-loop
            const status = await services_1.queueService.getJobStatus(requestId);
            if (status === 'completed') {
                // eslint-disable-next-line no-await-in-loop
                result = await services_1.queueService.getJobResult(requestId);
                break;
            }
            if (status === 'failed') {
                // eslint-disable-next-line no-await-in-loop
                const r = await services_1.queueService.getJobResult(requestId);
                throw new errorHandler_1.AppError(r?.error || 'Validation job failed', 500, 'JOB_FAILED');
            }
            // sleep a bit
            // eslint-disable-next-line no-await-in-loop
            await new Promise(resolve => setTimeout(resolve, 200));
        }
        // 2. Deduct credits after job completes
        const totalTokensUsed = result?.stats?.totalTokensUsed ?? 0;
        if (!req.isByok && totalTokensUsed > 0 && req.estimatedCost?.userId) {
            CreditService_1.CreditService.deductActual(req.estimatedCost.userId, totalTokensUsed).catch((err) => logger_1.logger.error('[Sync] Credit deduction failed:', err));
        }
        res.json({ success: true, data: result });
    }
    catch (error) {
        next(error);
    }
});
const scopedSyncSchema = zod_1.z.object({
    scope: zod_1.z.object({
        mode: zod_1.z.enum(['git-changed', 'files']),
        files: zod_1.z.array(zod_1.z.string()).optional(),
        includeRelated: zod_1.z.boolean().optional(),
        maxDepth: zod_1.z.number().int().min(0).max(10).optional(),
        maxFiles: zod_1.z.number().int().min(1).max(100).optional()
    }),
    preferences: types_1.ValidationRequestSchema.shape.preferences.optional()
});
router.post('/scoped-sync', auth_1.authenticate, abuseProtection_1.abuseProtectionMiddleware, quotaCheck_1.quotaCheckMiddleware, creditCheck_1.checkCreditsMiddleware, (0, validation_1.validateRequest)(scopedSyncSchema), async (req, res, next) => {
    try {
        const workspaceRoot = path.resolve(process.cwd(), '..', '..');
        const { scope, preferences } = req.body;
        const maxDepth = scope.maxDepth ?? 2;
        const maxFiles = scope.maxFiles ?? 25;
        const includeRelated = !!scope.includeRelated;
        let relativeFiles = [];
        if (scope.mode === 'git-changed') {
            try {
                relativeFiles = await getGitChangedFiles(workspaceRoot);
            }
            catch (err) {
                throw new errorHandler_1.AppError(`Failed to read git changed files: ${err?.message ?? 'unknown error'}`, 400, 'GIT_STATUS_FAILED');
            }
        }
        else if (scope.mode === 'files') {
            relativeFiles = Array.isArray(scope.files) ? scope.files : [];
        }
        const cleanedRelativeFiles = relativeFiles
            .map((f) => f.replace(/\\/g, '/'))
            .filter((f) => !f.includes('..'))
            .filter((f) => f.length > 0)
            .slice(0, maxFiles);
        if (scope.mode === 'git-changed' && cleanedRelativeFiles.length === 0) {
            res.json({
                success: true,
                data: {
                    files: [],
                    meta: {
                        scope: {
                            mode: scope.mode,
                            includeRelated,
                            maxDepth,
                            maxFiles,
                            fileCount: 0
                        }
                    }
                }
            });
            return;
        }
        const absoluteFiles = cleanedRelativeFiles
            .map((f) => path.resolve(workspaceRoot, f))
            .filter((abs) => isSubPath(workspaceRoot, abs));
        let finalFiles = absoluteFiles;
        if (includeRelated && absoluteFiles.length > 0) {
            finalFiles = await expandRelatedFiles(workspaceRoot, absoluteFiles, maxDepth, maxFiles);
        }
        if (finalFiles.length === 0) {
            if (scope.mode === 'git-changed') {
                res.json({
                    success: true,
                    data: {
                        files: [],
                        meta: {
                            scope: {
                                mode: scope.mode,
                                includeRelated,
                                maxDepth,
                                maxFiles,
                                fileCount: 0
                            }
                        }
                    }
                });
                return;
            }
            throw new errorHandler_1.AppError('No files selected for validation', 400, 'NO_FILES');
        }
        const readableFiles = [];
        for (const absFile of finalFiles) {
            try {
                const stat = await fs.stat(absFile);
                if (stat.isFile())
                    readableFiles.push(absFile);
            }
            catch {
                continue;
            }
        }
        if (readableFiles.length === 0) {
            throw new errorHandler_1.AppError('No readable files selected for validation', 400, 'NO_FILES');
        }
        const results = await Promise.all(readableFiles.map(async (absFile) => {
            const relFile = path.relative(workspaceRoot, absFile).replace(/\\/g, '/');
            const content = await safeReadTextFile(absFile, 250_000);
            const language = detectLanguageFromFileName(relFile);
            const result = await (0, orchestrator_1.orchestrateValidation)({
                content,
                fileName: relFile,
                language,
                userId: req.user.id,
                userPlan: req.user.plan,
                mode: 'sync',
                preferences
            });
            // Per-file deduction so multi-file scoped scans bill correctly.
            // Cache hits report 0 tokens → deductActual no-ops.
            const tokensUsed = result.stats?.totalTokensUsed ?? 0;
            if (!req.isByok && tokensUsed > 0 && req.estimatedCost?.userId) {
                CreditService_1.CreditService.deductActual(req.estimatedCost.userId, tokensUsed).catch((err) => logger_1.logger.error('[ScopedSync] Credit deduction failed:', err));
            }
            return { fileName: relFile, result };
        }));
        res.json({
            success: true,
            data: {
                files: results.map(r => ({
                    fileName: r.fileName,
                    issues: r.result.issues,
                    summary: r.result.summary,
                    stats: r.result.stats
                })),
                meta: {
                    scope: {
                        mode: scope.mode,
                        includeRelated,
                        maxDepth,
                        maxFiles,
                        fileCount: results.length
                    }
                }
            }
        });
    }
    catch (error) {
        next(error);
    }
});
// Async validation
router.post('/async', auth_1.authenticate, abuseProtection_1.abuseProtectionMiddleware, quotaCheck_1.quotaCheckMiddleware, creditCheck_1.checkCreditsMiddleware, (0, validation_1.validateRequest)(types_1.ValidationRequestSchema), async (req, res, next) => {
    try {
        const validationRequest = req.body;
        // Add job to queue, carrying the credits already deducted so the worker
        // can refund them if all retry attempts fail
        const crypto = require('crypto');
        let jobId;
        const isByok = !!req.isByok;
        if (!(await UserConcurrencyService_1.userConcurrencyService.canEnqueue(req.user.id, isByok, req.user.plan))) {
            throw new errorHandler_1.AppError('Too many queued jobs — wait for existing jobs to finish.', 429, 'QUEUE_FULL');
        }
        const requestId = (crypto && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const jobData = {
            ...validationRequest,
            userId: req.user.id,
            userPlan: req.user.plan,
            isByok,
            mode: 'async',
            creditsDeducted: 0,
            requestId
        };
        await services_1.queueService.addJob(jobData);
        jobId = requestId;
        const response = {
            jobId: jobId,
            status: 'queued',
            estimatedTime: 5000
        };
        res.status(202).json({
            success: true,
            data: response
        });
    }
    catch (error) {
        next(error);
    }
});
// Get async validation result
router.get('/result/:jobId', auth_1.authenticate, async (req, res, next) => {
    try {
        const { jobId } = req.params;
        const meta = await services_1.queueService.getJobByRequestId(jobId);
        if (!meta)
            throw new errorHandler_1.AppError('Job not found', 404, 'JOB_NOT_FOUND');
        const jobUserId = meta?.data?.userId;
        if (jobUserId !== req.user.id) {
            throw new errorHandler_1.AppError('Access denied', 403, 'ACCESS_DENIED');
        }
        const state = await services_1.queueService.getJobStatus(jobId);
        const result = await services_1.queueService.getJobResult(jobId);
        res.json({
            success: true,
            data: {
                jobId,
                status: state,
                result: state === 'completed' ? result : null,
                progress: null
            }
        });
    }
    catch (error) {
        next(error);
    }
});
// Batch validation
const batchValidationSchema = zod_1.z.object({
    files: zod_1.z.array(zod_1.z.object({
        fileName: zod_1.z.string(),
        fileType: zod_1.z.string().optional(),
        language: zod_1.z.string().optional(),
        content: zod_1.z.string()
    })).max(100),
    preferences: types_1.ValidationRequestSchema.shape.preferences.optional()
});
router.post('/batch', auth_1.authenticate, abuseProtection_1.abuseProtectionMiddleware, quotaCheck_1.quotaCheckMiddleware, creditCheck_1.checkCreditsMiddleware, (0, validation_1.validateRequest)(batchValidationSchema), async (req, res, next) => {
    try {
        const { files, preferences } = req.body;
        // Create batch job
        const isByok = !!req.isByok;
        const crypto = require('crypto');
        const batchId = `batch_${Date.now()}`;
        const jobIds = [];
        if (!(await UserConcurrencyService_1.userConcurrencyService.canEnqueue(req.user.id, isByok, req.user.plan))) {
            throw new errorHandler_1.AppError('Too many queued jobs — wait for existing jobs to finish.', 429, 'QUEUE_FULL');
        }
        for (const file of files) {
            const requestId = (crypto && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
            const jobData = {
                ...file,
                preferences,
                userId: req.user.id,
                userPlan: req.user.plan,
                isByok,
                mode: 'async',
                batchId,
                requestId
            };
            await services_1.queueService.addJob(jobData);
            jobIds.push(requestId);
        }
        res.status(202).json({
            success: true,
            data: {
                batchId,
                jobIds,
                fileCount: files.length
            }
        });
    }
    catch (error) {
        next(error);
    }
});
// Per-route deduction helper. Fire-and-forget so a credit-write failure can't
// fail an otherwise-successful validation request — billing is best-effort.
function deductCreditsForResult(req, result, source) {
    const tokensUsed = result?.stats?.totalTokensUsed ?? 0;
    if (!req.isByok && tokensUsed > 0 && req.estimatedCost?.userId) {
        CreditService_1.CreditService.deductActual(req.estimatedCost.userId, tokensUsed).catch((err) => logger_1.logger.error(`[${source}] Credit deduction failed:`, err));
    }
}
// Code validation
router.post('/code', auth_1.authenticate, abuseProtection_1.abuseProtectionMiddleware, quotaCheck_1.quotaCheckMiddleware, creditCheck_1.checkCreditsMiddleware, (0, validation_1.validateRequest)(types_1.ValidationRequestSchema), async (req, res, next) => {
    try {
        const validationRequest = {
            ...req.body,
            fileType: 'code'
        };
        const result = await (0, orchestrator_1.orchestrateValidation)({
            ...validationRequest,
            userId: req.user.id,
            userPlan: req.user.plan,
            mode: 'sync',
            validatorType: types_1.ValidatorType.CODE
        });
        deductCreditsForResult(req, result, 'Code');
        res.json({
            success: true,
            data: result
        });
    }
    catch (error) {
        next(error);
    }
});
// Text validation
router.post('/text', auth_1.authenticate, abuseProtection_1.abuseProtectionMiddleware, quotaCheck_1.quotaCheckMiddleware, creditCheck_1.checkCreditsMiddleware, (0, validation_1.validateRequest)(types_1.ValidationRequestSchema), async (req, res, next) => {
    try {
        const validationRequest = {
            ...req.body,
            fileType: 'text'
        };
        const result = await (0, orchestrator_1.orchestrateValidation)({
            ...validationRequest,
            userId: req.user.id,
            userPlan: req.user.plan,
            mode: 'sync',
            validatorType: types_1.ValidatorType.TEXT
        });
        deductCreditsForResult(req, result, 'Text');
        res.json({
            success: true,
            data: result
        });
    }
    catch (error) {
        next(error);
    }
});
// Design validation
router.post('/design', auth_1.authenticate, abuseProtection_1.abuseProtectionMiddleware, quotaCheck_1.quotaCheckMiddleware, creditCheck_1.checkCreditsMiddleware, (0, validation_1.validateRequest)(types_1.ValidationRequestSchema), async (req, res, next) => {
    try {
        const validationRequest = {
            ...req.body,
            fileType: 'design'
        };
        const result = await (0, orchestrator_1.orchestrateValidation)({
            ...validationRequest,
            userId: req.user.id,
            userPlan: req.user.plan,
            mode: 'sync',
            validatorType: types_1.ValidatorType.DESIGN
        });
        deductCreditsForResult(req, result, 'Design');
        res.json({
            success: true,
            data: result
        });
    }
    catch (error) {
        next(error);
    }
});
// ============================================================================
// Phase 3: Streaming Validation Endpoints
// ============================================================================
// Create a streaming validation session
const streamSessionSchema = zod_1.z.object({
    workspaceRoot: zod_1.z.string().min(1),
    filePaths: zod_1.z.array(zod_1.z.string()).min(1),
    userPlan: zod_1.z.enum(['free', 'pro', 'team']).optional(),
    options: zod_1.z.object({
        maxConcurrency: zod_1.z.number().int().min(1).max(10).optional(),
        batchSize: zod_1.z.number().int().min(1).max(50).optional(),
        enablePrioritization: zod_1.z.boolean().optional(),
        cacheValidations: zod_1.z.boolean().optional(),
        stopOnError: zod_1.z.boolean().optional()
    }).optional()
});
router.post('/stream-session', auth_1.authenticate, abuseProtection_1.abuseProtectionMiddleware, quotaCheck_1.quotaCheckMiddleware, creditCheck_1.checkCreditsMiddleware, (0, validation_1.validateRequest)(streamSessionSchema), async (req, res, next) => {
    try {
        const { workspaceRoot, filePaths, options = {} } = req.body;
        const userId = req.user.id;
        // Use the JWT-verified plan, never the body (see /stream-session-files comment).
        const userPlan = req.user.plan;
        logger_1.logger.info('[StreamSession] Creating stream session', { userId, fileCount: filePaths.length });
        // Enrich file metadata using discovery service
        // Don't limit maxFiles here - we need to find all files then filter to requested ones
        const discovery = await FileDiscoveryService_1.fileDiscoveryService.discover(workspaceRoot, {
            maxFiles: 10000 // High limit to ensure we find all requested files
        });
        // Filter to only requested files
        const requestedFiles = discovery.files.filter(f => filePaths.includes(f.path) || filePaths.includes(f.relativePath));
        // Create stream session
        const session = ValidationStreamManager_1.validationStreamManager.createSession(userId, workspaceRoot, requestedFiles, userPlan, {
            maxConcurrency: options.maxConcurrency || 3,
            batchSize: options.batchSize || 5,
            enablePrioritization: options.enablePrioritization ?? true,
            cacheValidations: options.cacheValidations ?? true,
            stopOnError: options.stopOnError ?? false
        }, !!req.isByok);
        res.json({
            success: true,
            data: {
                sessionId: session.sessionId,
                fileCount: requestedFiles.length,
                estimatedCost: discovery.estimatedCost,
                estimatedTimeSeconds: discovery.estimatedTimeSeconds,
                streamUrl: `/api/v1/validate/stream/${session.sessionId}`
            }
        });
    }
    catch (error) {
        next(error);
    }
});
// SSE streaming endpoint for real-time validation progress
router.get('/stream/:sessionId', auth_1.authenticate, async (req, res, next) => {
    try {
        const { sessionId } = req.params;
        const session = ValidationStreamManager_1.validationStreamManager.getSession(sessionId);
        if (!session) {
            return res.status(404).json({ success: false, error: 'Session not found' });
        }
        // Set SSE headers
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        // Send initial connection event
        res.write(`event: connected\n`);
        res.write(`data: ${JSON.stringify({ sessionId, status: session.status })}\n\n`);
        // Keepalive ping every 30 seconds to prevent connection timeout
        const keepaliveInterval = setInterval(() => {
            try {
                res.write(`event: ping\n`);
                res.write(`data: ${JSON.stringify({ timestamp: Date.now() })}\n\n`);
            }
            catch {
                // Client disconnected
                clearInterval(keepaliveInterval);
            }
        }, 30000);
        // Handle client disconnect
        req.on('close', () => {
            clearInterval(keepaliveInterval);
            logger_1.logger.info('[Stream] Client disconnected', { sessionId });
            if (session.status === 'running') {
                ValidationStreamManager_1.validationStreamManager.cancelStream(sessionId);
            }
        });
        // Handle different session states
        if (session.status === 'idle') {
            ValidationStreamManager_1.validationStreamManager.startStream(sessionId, (event) => {
                try {
                    // Write event directly to SSE response
                    res.write(`event: ${event.type}\n`);
                    res.write(`data: ${JSON.stringify(event)}\n\n`);
                    // Close connection if stream is complete
                    if (event.type === 'stream-complete' || event.type === 'stream-error') {
                        clearInterval(keepaliveInterval);
                        res.end();
                    }
                }
                catch (writeError) {
                    // Client likely disconnected, log but don't crash
                    logger_1.logger.debug('[Stream] Write failed, client disconnected?', { sessionId, error: writeError?.message || String(writeError) });
                }
            }).catch((error) => {
                const errorMessage = error?.message || error?.toString() || 'Unknown stream error';
                logger_1.logger.error('[Stream] Failed to start stream', { sessionId, error: errorMessage });
                try {
                    res.write(`event: stream-error\n`);
                    res.write(`data: ${JSON.stringify({ error: errorMessage })}\n\n`);
                    clearInterval(keepaliveInterval);
                    res.end();
                }
                catch {
                    // Response already closed
                }
            });
        }
        else if (session.status === 'running') {
            // Stream already running - cannot reattach, send error
            logger_1.logger.warn('[Stream] Session already running', { sessionId });
            res.write(`event: stream-error\n`);
            res.write(`data: ${JSON.stringify({ error: 'Session already running - cannot reattach' })}\n\n`);
            clearInterval(keepaliveInterval);
            res.end();
        }
        else if (session.status === 'completed') {
            // Stream already completed - send completion
            const results = ValidationStreamManager_1.validationStreamManager.getResults(sessionId);
            res.write(`event: stream-complete\n`);
            res.write(`data: ${JSON.stringify({ sessionId, progress: ValidationStreamManager_1.validationStreamManager.getSessionStatus(sessionId), results })}\n\n`);
            clearInterval(keepaliveInterval);
            res.end();
        }
        else if (session.status === 'error' || session.status === 'cancelled') {
            // Stream in error state
            res.write(`event: stream-error\n`);
            res.write(`data: ${JSON.stringify({ error: session.error || `Session ${session.status}` })}\n\n`);
            clearInterval(keepaliveInterval);
            res.end();
        }
    }
    catch (error) {
        next(error);
    }
});
// Get stream status (for polling fallback)
router.get('/stream/:sessionId/status', async (req, res, next) => {
    try {
        const { sessionId } = req.params;
        const progress = ValidationStreamManager_1.validationStreamManager.getSessionStatus(sessionId);
        const results = ValidationStreamManager_1.validationStreamManager.getResults(sessionId);
        if (!progress) {
            return res.status(404).json({ success: false, error: 'Session not found' });
        }
        res.json({
            success: true,
            data: {
                progress,
                results: results.slice(-10) // Return last 10 results
            }
        });
    }
    catch (error) {
        next(error);
    }
});
// Create a streaming validation session with file contents (for remote API)
const streamSessionFilesSchema = zod_1.z.object({
    files: zod_1.z.array(zod_1.z.object({
        path: zod_1.z.string(),
        relativePath: zod_1.z.string(),
        content: zod_1.z.string(),
        language: zod_1.z.string()
    })).min(1),
    userPlan: zod_1.z.enum(['free', 'pro', 'team']).optional(),
    options: zod_1.z.object({
        maxConcurrency: zod_1.z.number().int().min(1).max(10).optional(),
        batchSize: zod_1.z.number().int().min(1).max(50).optional(),
        enablePrioritization: zod_1.z.boolean().optional(),
        cacheValidations: zod_1.z.boolean().optional(),
        stopOnError: zod_1.z.boolean().optional()
    }).optional()
});
router.post('/stream-session-files', auth_1.authenticate, abuseProtection_1.abuseProtectionMiddleware, quotaCheck_1.quotaCheckMiddleware, creditCheck_1.checkCreditsMiddleware, (0, validation_1.validateRequest)(streamSessionFilesSchema), async (req, res, next) => {
    try {
        const { files, options = {} } = req.body;
        const userId = req.user.id;
        // Use the JWT-verified plan, never the body. A client that sends a higher
        // plan in the body should not unlock higher concurrency limits.
        const userPlan = req.user.plan;
        logger_1.logger.info('[StreamSessionFiles] Creating stream session with file contents', { userId, fileCount: files.length });
        // Convert file contents to discovered file format
        const discoveredFiles = files.map((f) => ({
            path: f.path,
            relativePath: f.relativePath,
            size: Buffer.byteLength(f.content, 'utf8'),
            language: f.language,
            isEntryPoint: /index\.(ts|tsx|js|jsx|mjs)$/i.test(f.relativePath) ||
                /main\.(ts|tsx|js|jsx|mjs)$/i.test(f.relativePath) ||
                /app\.(ts|tsx|js|jsx|mjs)$/i.test(f.relativePath),
            lineCount: f.content.split(/\r?\n/).length,
            lastModified: new Date(),
            content: f.content // Include content for validation
        }));
        // Calculate estimates
        const totalLines = discoveredFiles.reduce((sum, f) => sum + f.lineCount, 0);
        const totalSizeBytes = discoveredFiles.reduce((sum, f) => sum + f.size, 0);
        const estimatedCost = Math.round((totalLines * 0.003 + discoveredFiles.length * 0.5) * 100) / 100;
        const estimatedTimeSeconds = Math.round(discoveredFiles.length * 2.5);
        // Create stream session with workspace root from first file
        const workspaceRoot = files[0]?.path ? files[0].path.replace(files[0].relativePath, '') : '/tmp/workspace';
        const session = ValidationStreamManager_1.validationStreamManager.createSession(userId, workspaceRoot, discoveredFiles, userPlan, {
            maxConcurrency: options.maxConcurrency || 10,
            batchSize: options.batchSize || 5,
            enablePrioritization: options.enablePrioritization ?? true,
            cacheValidations: options.cacheValidations ?? true,
            stopOnError: options.stopOnError ?? false
        }, !!req.isByok);
        res.json({
            success: true,
            data: {
                sessionId: session.sessionId,
                fileCount: discoveredFiles.length,
                estimatedCost,
                estimatedTimeSeconds,
                streamUrl: `/api/v1/validate/stream/${session.sessionId}`
            }
        });
    }
    catch (error) {
        next(error);
    }
});
// Cancel stream endpoint
router.delete('/stream/:sessionId', async (req, res, next) => {
    try {
        const { sessionId } = req.params;
        const cancelled = ValidationStreamManager_1.validationStreamManager.cancelStream(sessionId);
        res.json({
            success: cancelled,
            data: { cancelled }
        });
    }
    catch (error) {
        next(error);
    }
});
exports.default = router;
//# sourceMappingURL=validate.js.map