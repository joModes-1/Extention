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
const rateLimiter_1 = require("../middleware/rateLimiter");
const orchestrator_1 = require("../orchestrator");
const queue_1 = require("../config/queue");
const errorHandler_1 = require("../middleware/errorHandler");
const types_1 = require("@ai-validator/shared/types");
// MVP: ProgressiveValidator removed - no chunked validation with ModelRotator
const logger_1 = require("../config/logger");
const FileDiscoveryService_1 = require("../services/FileDiscoveryService");
const ValidationStreamManager_1 = require("../services/ValidationStreamManager");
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
async function safeReadTextFile(filePath, maxBytes) {
    const stat = await fs.stat(filePath);
    if (stat.size > maxBytes) {
        throw new errorHandler_1.AppError(`File too large: ${path.basename(filePath)}`, 413, 'FILE_TOO_LARGE');
    }
    return fs.readFile(filePath, 'utf-8');
}
async function getGitChangedFiles(workspaceRoot) {
    let stdout = '';
    try {
        ({ stdout } = await execFileAsync('git', ['status', '--porcelain'], { cwd: workspaceRoot }));
    }
    catch (err) {
        const message = `${err?.stderr ?? ''}\n${err?.message ?? ''}`.toLowerCase();
        if (message.includes('not a git repository')) {
            return [];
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
            file = file.split('->').pop().trim();
        }
        if (!file)
            continue;
        files.push(file);
    }
    return files;
}
const importLikeRegex = /(import\s+[^;]*?from\s+['"]([^'"]+)['"])|(require\(\s*['"]([^'"]+)['"]\s*\))|(import\(\s*['"]([^'"]+)['"]\s*\))/g;
async function resolveRelativeImport(baseDir, spec) {
    if (!spec.startsWith('./') && !spec.startsWith('../'))
        return null;
    const resolvedBase = path.resolve(baseDir, spec);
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
        let content;
        try {
            content = await safeReadTextFile(file, 250_000);
        }
        catch {
            continue;
        }
        const baseDir = path.dirname(file);
        importLikeRegex.lastIndex = 0;
        let m;
        while ((m = importLikeRegex.exec(content)) !== null && visited.size < maxFiles) {
            const spec = m[2] || m[3] || m[4];
            if (!spec)
                continue;
            const resolved = await resolveRelativeImport(baseDir, spec);
            if (!resolved)
                continue;
            if (!isSubPath(workspaceRoot, resolved))
                continue;
            if (visited.has(resolved))
                continue;
            visited.add(resolved);
            queue.push({ file: resolved, depth: depth + 1 });
        }
    }
    return Array.from(visited);
}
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
        const result = await FileDiscoveryService_1.fileDiscoveryService.discover(workspaceRoot, {
            includePattern,
            maxFiles: maxFiles || 1000,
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
// Existing routes... 
router.use((0, rateLimiter_1.createRateLimiter)());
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
router.post('/stream', auth_1.authenticate, (0, validation_1.validateRequest)(streamingSchema), async (req, res, next) => {
    try {
        const { content, fileName, language, preferences } = req.body;
        // Set headers for SSE
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        logger_1.logger.info('Starting streaming validation', {
            fileName,
            contentLength: content.length,
            userId: req.user.id
        });
        // Send initial status
        const sendEvent = (event, data) => {
            res.write(`event: ${event}\n`);
            res.write(`data: ${JSON.stringify(data)}\n\n`);
        };
        sendEvent('init', {
            status: 'starting',
            fileName,
            timestamp: Date.now()
        });
        // MVP: Use standard orchestration instead of ProgressiveValidator
        const result = await (0, orchestrator_1.orchestrateValidation)({
            content,
            fileName,
            language,
            preferences,
            mode: 'sync',
            validatorType: types_1.ValidatorType.CODE,
            userId: req.user.id,
            userPlan: req.user.plan
        });
        // Send completion event with all issues
        sendEvent('complete', {
            status: 'complete',
            totalIssues: result.issues.length,
            metadata: result.metadata,
            issues: result.issues.map((issue) => ({
                id: issue.id,
                message: issue.message,
                severity: issue.severity,
                line: issue.range?.startLine,
                source: issue.source,
                suggestedFix: issue.suggestedFix
            })),
            timestamp: Date.now()
        });
        res.end();
    }
    catch (error) {
        // Send error event before closing
        res.write(`event: error\n`);
        res.write(`data: ${JSON.stringify({
            status: 'error',
            error: error.message,
            timestamp: Date.now()
        })}\n\n`);
        res.end();
    }
});
// Sync validation - requires authentication to access AI validators
router.post('/sync', auth_1.authenticate, (0, validation_1.validateRequest)(types_1.ValidationRequestSchema), async (req, res, next) => {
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
        // Execute validation with authenticated user
        const userPlan = req.user.plan;
        logger_1.logger.info('Sync validation request', { userId: req.user.id });
        const result = await (0, orchestrator_1.orchestrateValidation)({
            ...validationRequest,
            userId: req.user.id,
            // Use user's plan from JWT token
            userPlan: userPlan,
            mode: 'sync'
        });
        res.json({
            success: true,
            data: result
        });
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
router.post('/scoped-sync', auth_1.authenticate, (0, validation_1.validateRequest)(scopedSyncSchema), async (req, res, next) => {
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
router.post('/async', auth_1.authenticate, (0, validation_1.validateRequest)(types_1.ValidationRequestSchema), async (req, res, next) => {
    try {
        const validationRequest = req.body;
        // Add job to queue
        const job = await queue_1.validationQueue.add('validate', {
            ...validationRequest,
            userId: req.user.id,
            userPlan: req.user.plan,
            mode: 'async'
        }, {
            priority: req.user.plan === 'free' ? 10 : 1
        });
        const response = {
            jobId: job.id,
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
        const job = await queue_1.validationQueue.getJob(jobId);
        if (!job) {
            throw new errorHandler_1.AppError('Job not found', 404, 'JOB_NOT_FOUND');
        }
        // Check job ownership
        const jobData = job.data;
        if (jobData.userId !== req.user.id) {
            throw new errorHandler_1.AppError('Access denied', 403, 'ACCESS_DENIED');
        }
        const state = await job.getState();
        const result = job.returnvalue;
        res.json({
            success: true,
            data: {
                jobId,
                status: state,
                result: state === 'completed' ? result : null,
                progress: job.progress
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
router.post('/batch', auth_1.authenticate, (0, validation_1.validateRequest)(batchValidationSchema), async (req, res, next) => {
    try {
        const { files, preferences } = req.body;
        // Create batch job
        const jobs = await Promise.all(files.map((file) => queue_1.validationQueue.add('validate', {
            ...file,
            preferences,
            userId: req.user.id,
            userPlan: req.user.plan,
            mode: 'async',
            batchId: `batch_${Date.now()}`
        }, {
            priority: req.user.plan === 'free' ? 10 : 1
        })));
        res.status(202).json({
            success: true,
            data: {
                batchId: jobs[0].data.batchId,
                jobIds: jobs.map(j => j.id),
                fileCount: files.length
            }
        });
    }
    catch (error) {
        next(error);
    }
});
// Code validation
router.post('/code', auth_1.authenticate, (0, validation_1.validateRequest)(types_1.ValidationRequestSchema), async (req, res, next) => {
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
router.post('/text', auth_1.authenticate, (0, validation_1.validateRequest)(types_1.ValidationRequestSchema), async (req, res, next) => {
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
router.post('/design', auth_1.authenticate, (0, validation_1.validateRequest)(types_1.ValidationRequestSchema), async (req, res, next) => {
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
router.post('/stream-session', auth_1.authenticate, (0, validation_1.validateRequest)(streamSessionSchema), async (req, res, next) => {
    try {
        const { workspaceRoot, filePaths, userPlan, options = {} } = req.body;
        const userId = req.user.id;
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
        });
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
router.post('/stream-session-files', auth_1.authenticate, (0, validation_1.validateRequest)(streamSessionFilesSchema), async (req, res, next) => {
    try {
        const { files, userPlan, options = {} } = req.body;
        const userId = req.user.id;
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
        });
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