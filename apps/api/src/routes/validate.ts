import { Router } from 'express';
import { z } from 'zod';
import * as fs from 'fs/promises';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { authenticate, AuthRequest } from '../middleware/auth';
import { validateRequest } from '../middleware/validation';
import { createRateLimiter, createBurstLimiter } from '../middleware/rateLimiter';
import { checkCreditsMiddleware } from '../middleware/creditCheck';
import { quotaCheckMiddleware } from '../middleware/quotaCheck';
import { getPlanLimits } from '../config/plans';
import { abuseProtectionMiddleware } from '../middleware/abuseProtection';
import { CreditService } from '../services/CreditService';
import { orchestrateValidation } from '../orchestrator';
import { queueService } from '../services';
import { AppError } from '../middleware/errorHandler';
import { 
  ValidationRequestSchema,
  ValidationRequest,
  AsyncValidationResponse,
  ValidatorType,
  UserPlan
} from '@ai-validator/shared/types';
import { hashContent, generateCacheKey } from '@ai-validator/shared/utils';
// MVP: ProgressiveValidator removed - no chunked validation with ModelRotator
import { logger } from '../config/logger';
import { fileDiscoveryService } from '../services/FileDiscoveryService';
import { validationStreamManager } from '../services/ValidationStreamManager';
import { StreamingService } from '../services/StreamingService';
import { userConcurrencyService } from '../services/UserConcurrencyService';

const router: ReturnType<typeof Router> = Router();

// Instantiate the plan-aware rate limiters (A-12 / D-12).
// createRateLimiter/createBurstLimiter were imported but never instantiated.
// Applied after authenticate so req.user.plan is available for per-plan limits.
const validateRateLimit = createRateLimiter();
const validateBurstLimit = createBurstLimiter();

const execFileAsync = promisify(execFile);

function detectLanguageFromFileName(fileName: string | undefined): string | undefined {
  if (!fileName) return undefined;
  const ext = fileName.split('.').pop()?.toLowerCase();
  if (!ext) return undefined;
  if (ext === 'ts' || ext === 'tsx') return 'typescript';
  if (ext === 'js' || ext === 'jsx' || ext === 'mjs' || ext === 'cjs') return 'javascript';
  if (ext === 'py') return 'python';
  if (ext === 'java') return 'java';
  if (ext === 'go') return 'go';
  if (ext === 'rs') return 'rust';
  if (ext === 'cpp' || ext === 'cc' || ext === 'cxx') return 'cpp';
  if (ext === 'c') return 'c';
  if (ext === 'css' || ext === 'scss' || ext === 'sass' || ext === 'less') return 'css';
  if (ext === 'md' || ext === 'txt') return 'text';
  return undefined;
}

function isSubPath(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function safeReadTextFile(filePath: string, maxBytes: number, workspaceRoot?: string): Promise<string> {
  try {
    // MAJOR FIX #5/42: Path traversal prevention
    // Resolve to absolute path and validate it's within allowed directory
    const resolvedPath = path.resolve(filePath);
    
    // If workspaceRoot provided, ensure file is within workspace
    if (workspaceRoot) {
      const resolvedRoot = path.resolve(workspaceRoot);
      if (!isSubPath(resolvedRoot, resolvedPath)) {
        throw new AppError(`Access denied: file outside workspace`, 403, 'PATH_TRAVERSAL_BLOCKED');
      }
    }
    
    // Additional check: reject paths with null bytes or other suspicious patterns
    if (resolvedPath.includes('\0') || /[;|`$()]/.test(resolvedPath)) {
      throw new AppError(`Invalid file path: contains suspicious characters`, 400, 'INVALID_PATH');
    }
    
    const stat = await fs.stat(resolvedPath);
    if (!stat.isFile()) {
      throw new AppError(`Not a file: ${path.basename(resolvedPath)}`, 400, 'NOT_A_FILE');
    }
    if (stat.size > maxBytes) {
      throw new AppError(`File too large: ${path.basename(resolvedPath)}`, 413, 'FILE_TOO_LARGE');
    }
    return await fs.readFile(resolvedPath, 'utf-8');
  } catch (err: any) {
    if (err instanceof AppError) throw err;
    if (err.code === 'ENOENT') {
      throw new AppError(`File not found: ${path.basename(filePath)}`, 404, 'FILE_NOT_FOUND');
    }
    if (err.code === 'EACCES' || err.code === 'EPERM') {
      throw new AppError(`Permission denied: ${path.basename(filePath)}`, 403, 'PERMISSION_DENIED');
    }
    throw new AppError(`Failed to read file: ${err?.message || 'Unknown error'}`, 500, 'FILE_READ_ERROR');
  }
}

async function getGitChangedFiles(workspaceRoot: string): Promise<string[]> {
  // Security: Validate workspaceRoot to prevent command injection
  if (!workspaceRoot || typeof workspaceRoot !== 'string') {
    throw new AppError('Invalid workspaceRoot: must be a non-empty string', 400);
  }
  
  // Validate path characters - reject suspicious patterns
  const suspiciousPattern = /[;&|`$(){}[\]\\]|(\$\()|(`)/;
  if (suspiciousPattern.test(workspaceRoot)) {
    throw new AppError('Invalid workspaceRoot: path contains suspicious characters', 400);
  }
  
  // Ensure path is absolute and exists
  const resolvedPath = path.resolve(workspaceRoot);
  if (!path.isAbsolute(resolvedPath)) {
    throw new AppError('Invalid workspaceRoot: path must be absolute', 400);
  }
  
  // MAJOR FIX #7/34/84: Verify directory exists and is a git repository before exec
  try {
    const dirStat = await fs.stat(resolvedPath);
    if (!dirStat.isDirectory()) {
      throw new AppError('Invalid workspaceRoot: not a directory', 400);
    }
    // Check for .git subdirectory to avoid git execution on non-repos
    const gitDir = path.join(resolvedPath, '.git');
    await fs.access(gitDir).catch(() => {
      throw new AppError('Not a git repository', 400);
    });
  } catch (err: any) {
    if (err instanceof AppError) throw err;
    if (err.code === 'ENOENT') {
      return []; // Directory doesn't exist, return empty
    }
    throw err;
  }
  
  let stdout = '';
  try {
    ({ stdout } = await execFileAsync('git', ['status', '--porcelain'], { cwd: resolvedPath }));
  } catch (err: any) {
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
  const files: string[] = [];
  for (const line of lines) {
    const status = line.slice(0, 2);
    if (status.includes('D')) continue;

    let file = line.slice(3).trim();
    if (!file) continue;
    if (file.includes('->')) {
      file = file.split('->').pop()?.trim() ?? '';
    }
    if (!file) continue;
    files.push(file);
  }
  return files;
}

// Create fresh regex for each call to avoid race conditions on lastIndex
function createImportRegex(): RegExp {
  return /(import\s+[^;]*?from\s+['"]([^'"]+)['"])|(require\(\s*['"]([^'"]+)['"]\s*\))|(import\(\s*['"]([^'"]+)['"]\s*\))/g;
}

async function resolveRelativeImport(
  baseDir: string,
  spec: string,
  workspaceRoot?: string
): Promise<string | null> {
  if (!spec.startsWith('./') && !spec.startsWith('../')) return null;
  const resolvedBase = path.resolve(baseDir, spec);
  
  // MAJOR FIX #10/37/52/70/87: Robust path traversal prevention
  // Use isSubPath helper instead of startsWith which can be bypassed with .. sequences
  const rootDir = workspaceRoot || baseDir;
  const resolvedRoot = path.resolve(rootDir);
  if (!isSubPath(resolvedRoot, resolvedBase)) {
    logger.warn(`Path traversal attempt blocked: ${spec} resolved to ${resolvedBase} (outside ${resolvedRoot})`);
    return null;
  }

  const candidates: string[] = [];
  const hasExt = path.extname(resolvedBase).length > 0;
  if (hasExt) {
    candidates.push(resolvedBase);
  } else {
    candidates.push(
      `${resolvedBase}.ts`,
      `${resolvedBase}.tsx`,
      `${resolvedBase}.js`,
      `${resolvedBase}.jsx`,
      `${resolvedBase}.mjs`,
      `${resolvedBase}.cjs`,
      `${resolvedBase}.json`
    );
    candidates.push(
      path.join(resolvedBase, 'index.ts'),
      path.join(resolvedBase, 'index.tsx'),
      path.join(resolvedBase, 'index.js'),
      path.join(resolvedBase, 'index.jsx')
    );
  }

  for (const candidate of candidates) {
    try {
      const stat = await fs.stat(candidate);
      if (stat.isFile()) return candidate;
    } catch {
      continue;
    }
  }

  return null;
}

async function expandRelatedFiles(
  workspaceRoot: string,
  initialAbsoluteFiles: string[],
  maxDepth: number,
  maxFiles: number
): Promise<string[]> {
  const visited = new Set<string>();
  const processing = new Set<string>(); // Track files currently being processed to detect cycles
  const queue: Array<{ file: string; depth: number }> = [];

  for (const f of initialAbsoluteFiles) {
    if (!visited.has(f)) {
      visited.add(f);
      queue.push({ file: f, depth: 0 });
    }
  }

  while (queue.length > 0 && visited.size < maxFiles) {
    const { file, depth } = queue.shift()!;
    if (depth >= maxDepth) continue;
    
    // Cycle detection: skip if already processing this file
    if (processing.has(file)) {
      logger.warn(`Circular import detected, skipping: ${file}`);
      continue;
    }
    processing.add(file);

    let content: string;
    try {
      content = await safeReadTextFile(file, 250_000);
    } catch (err: any) {
      logger.error(`Failed to read file ${file}: ${err?.message || 'Unknown error'}`);
      processing.delete(file);
      continue;
    }

    const baseDir = path.dirname(file);
    const importLikeRegex = createImportRegex(); // Fresh regex instance
    let m: RegExpExecArray | null;
    while ((m = importLikeRegex.exec(content)) !== null && visited.size < maxFiles) {
      const spec = m[2] || m[3] || m[4];
      if (!spec) continue;
      const resolved = await resolveRelativeImport(baseDir, spec, workspaceRoot);
      if (!resolved) continue;
      if (!isSubPath(workspaceRoot, resolved)) continue;
      if (visited.has(resolved)) continue;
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
const discoverySchema = z.object({
  workspaceRoot: z.string().min(1),
  includePattern: z.string().optional(),
  maxFiles: z.number().int().min(1).max(10000).optional(),
  aiModel: z.string().optional() // AI model for cost estimation
});

// authenticate is required — this endpoint scans the server filesystem and must
// never be accessible without a valid user session (S-11 / SEC-P0-11).
router.post('/discover', authenticate, validateRequest(discoverySchema), async (req: AuthRequest, res, next) => {
  try {
    const { workspaceRoot, includePattern, maxFiles, aiModel } = req.body;

    // Path containment: reject any root that escapes the configured workspace base.
    const allowedBase = process.env.ALLOWED_WORKSPACE_BASE;
    if (allowedBase) {
      const resolved = path.resolve(workspaceRoot);
      if (!resolved.startsWith(path.resolve(allowedBase))) {
        return next(new AppError('Workspace path not allowed', 400, 'INVALID_WORKSPACE_PATH'));
      }
    }

    logger.info('[Discovery] Starting file discovery', { workspaceRoot, aiModel, userId: req.user!.id });
    
    // Fix: Enforce hard upper bound on maxFiles to prevent memory exhaustion
    const MAX_FILES_LIMIT = 5000;
    const effectiveMaxFiles = Math.min(maxFiles || 1000, MAX_FILES_LIMIT);
    
    const result = await fileDiscoveryService.discover(workspaceRoot, {
      includePattern,
      maxFiles: effectiveMaxFiles,
      aiModel
    });

    // Convert Map to plain object for JSON serialization
    const languagesObj: Record<string, number> = {};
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
  } catch (error) {
    next(error);
  }
});

// Streaming validation endpoint for chunked progressive validation
const streamingSchema = z.object({
  content: z.string(),
  fileName: z.string().optional(),
  language: z.string().optional(),
  preferences: z.object({
    severityThreshold: z.enum(['error', 'warning', 'info', 'hint']).optional(),
    includeSuggestions: z.boolean().optional(),
    maxIssues: z.number().int().min(1).max(1000).optional()
  }).optional()
});

router.post('/stream', authenticate, validateRateLimit, validateBurstLimit, abuseProtectionMiddleware, quotaCheckMiddleware, checkCreditsMiddleware, validateRequest(streamingSchema), async (req: AuthRequest, res, next) => {
  try {
    const { content, fileName, language, preferences } = req.body;
    const userId = req.user!.id;

    logger.info('Starting streaming validation', {
      fileName,
      contentLength: content.length,
      userId
    });

    // Setup SSE stream using StreamingService
    StreamingService.setupStream(res);
    StreamingService.sendThinkingStatus(res);

    // MVP: Use standard orchestration instead of ProgressiveValidator
    let result: any;
    try {
      result = await orchestrateValidation({
        content,
        fileName,
        language,
        preferences,
        mode: 'sync',
        validatorType: ValidatorType.CODE,
        userId,
        userPlan: req.user!.plan
      });
    } finally {
      // Deduct ALWAYS after AI completes — even if client disconnected or sendComplete throws.
      // result may be undefined if orchestration itself threw, so guard.
      // Skip on cache hits: no AI call was made, so charging again double-bills.
      const streamTokensUsed = (result as any)?.stats?.totalTokensUsed ?? 0;
      const streamInTok = (result as any)?.stats?.totalInputTokens ?? 0;
      const streamOutTok = (result as any)?.stats?.totalOutputTokens ?? 0;
      const streamFromCache = !!(result as any)?.stats?.cacheHit;
      if (!(req as any).isByok && !streamFromCache && streamTokensUsed > 0 && (req as any).estimatedCost?.userId) {
        const uid = (req as any).estimatedCost.userId;
        const p = (streamInTok + streamOutTok > 0)
          ? CreditService.deductActual(uid, streamInTok, streamOutTok)
          : CreditService.deductActual(uid, streamTokensUsed, 0);
        p.catch((err: unknown) => logger.error('[Stream] Credit deduction failed:', err));
      }
    }

    const streamTokensUsed = result.stats?.totalTokensUsed ?? 0;
    StreamingService.sendComplete(res, {
      status: 'complete',
      totalIssues: result.issues.length,
      issues: result.issues.map((issue: any) => ({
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

  } catch (error: any) {
    logger.error('Streaming validation error:', error);
    StreamingService.sendError(res, error.message || 'Validation failed');
  }
});

// Sync validation - requires authentication to access AI validators
router.post('/sync', authenticate, validateRateLimit, validateBurstLimit, abuseProtectionMiddleware, quotaCheckMiddleware, checkCreditsMiddleware, validateRequest(ValidationRequestSchema), async (req: any, res, next) => {
  try {
    const validationRequest: ValidationRequest = req.body;

    // Always prefer reading the full file from disk when a fileName is provided.
    // This ensures local validators see the complete file even if the client only
    // sent a snippet or selection.
    try {
      if (
        (validationRequest as any).validationScope !== 'selection' &&
        typeof validationRequest.fileName === 'string' &&
        validationRequest.fileName.length > 0
      ) {
        const workspaceRoot = path.resolve(process.cwd(), '..', '..');
        const absFile = path.isAbsolute(validationRequest.fileName)
          ? validationRequest.fileName
          : path.resolve(workspaceRoot, validationRequest.fileName);

        if (isSubPath(workspaceRoot, absFile)) {
          validationRequest.content = await safeReadTextFile(absFile, 250_000);
        }
      }
    } catch {
      // If anything goes wrong, just fall back to the provided content.
    }

    const userId = req.user!.id;
    const userPlan = req.user!.plan;
    logger.info('Sync validation request', { userId });    // 1. Enqueue and wait
    const isByok = !!(req as AuthRequest).isByok;

    if (!(await userConcurrencyService.canEnqueue(userId, isByok, userPlan))) {
      throw new AppError('Too many queued jobs — wait for existing jobs to finish.', 429, 'QUEUE_FULL');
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
    } as any;

    await queueService.addJob(jobData);

    // Poll for completion with a 120-second hard ceiling.
    // An unbounded while(true) here ties up an HTTP worker indefinitely and
    // exhausts the connection limit under moderate load (API-P0-02).
    const MAX_WAIT_MS = 120_000;
    const pollStart = Date.now();
    let result: any = null;
    while (true) {
      if (Date.now() - pollStart > MAX_WAIT_MS) {
        // Job is still running — tell the client to poll /validate/result/:jobId
        return res.status(202).json({
          success: false,
          data: { jobId: requestId, message: 'Job still processing — poll GET /validate/result/:jobId' }
        });
      }
      // eslint-disable-next-line no-await-in-loop
      const status = await queueService.getJobStatus(requestId);
      if (status === 'completed') {
        // eslint-disable-next-line no-await-in-loop
        result = await queueService.getJobResult(requestId);
        break;
      }
      if (status === 'failed') {
        // eslint-disable-next-line no-await-in-loop
        const r = await queueService.getJobResult(requestId);
        throw new AppError(r?.error || 'Validation job failed', 500, 'JOB_FAILED');
      }
      // null means the job document is gone — cleaned up before completing (L-06).
      // Don't spin for 120s; fail fast so the client knows immediately.
      if (status === null) {
        throw new AppError(
          'Validation job not found — it may have been cleaned up. Retry the request.',
          404,
          'JOB_NOT_FOUND'
        );
      }
      // eslint-disable-next-line no-await-in-loop
      await new Promise(resolve => setTimeout(resolve, 200));
    }

    // Do NOT deduct credits here. This job goes through the worker queue and
    // worker.ts already calls CreditService.deductActual after orchestration.
    // Deducting here too is what caused the double-billing on /sync jobs (DI-P0-01).
    // Direct-execution paths (/stream, /scoped-sync, /code, /text, /design) are
    // exempt from this rule — they never touch the worker queue.

    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
});

const scopedSyncSchema = z.object({
  scope: z.object({
    mode: z.enum(['git-changed', 'files']),
    files: z.array(z.string()).optional(),
    includeRelated: z.boolean().optional(),
    maxDepth: z.number().int().min(0).max(10).optional(),
    maxFiles: z.number().int().min(1).max(100).optional()
  }),
  preferences: ValidationRequestSchema.shape.preferences.optional()
});

router.post('/scoped-sync', authenticate, validateRateLimit, validateBurstLimit, abuseProtectionMiddleware, quotaCheckMiddleware, checkCreditsMiddleware, validateRequest(scopedSyncSchema), async (req: AuthRequest, res, next) => {
  try {
    // L-14: workspaceRoot was hardcoded to process.cwd()/../.. which is wrong on
    // any deployment where the process isn't started from apps/api/.
    // Use WORKSPACE_ROOT env var or the body-provided path (validated below).
    const workspaceRoot = path.resolve(
      process.env.WORKSPACE_ROOT || req.body?.workspaceRoot || process.cwd()
    );
    const { scope, preferences } = req.body as { scope: { mode: 'git-changed' | 'files'; files?: string[]; includeRelated?: boolean; maxDepth?: number; maxFiles?: number }; preferences?: unknown };

    const maxDepth = scope.maxDepth ?? 2;
    const maxFiles = scope.maxFiles ?? 25;
    const includeRelated = !!scope.includeRelated;

    let relativeFiles: string[] = [];
    if (scope.mode === 'git-changed') {
      try {
        relativeFiles = await getGitChangedFiles(workspaceRoot);
      } catch (err: any) {
        throw new AppError(
          `Failed to read git changed files: ${err?.message ?? 'unknown error'}`,
          400,
          'GIT_STATUS_FAILED'
        );
      }
    } else if (scope.mode === 'files') {
      relativeFiles = Array.isArray(scope.files) ? scope.files : [];
    }

    const cleanedRelativeFiles = relativeFiles
      .map((f: string) => f.replace(/\\/g, '/'))
      .filter((f: string) => !f.includes('..'))
      .filter((f: string) => f.length > 0)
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
      .map((f: string) => path.resolve(workspaceRoot, f))
      .filter((abs: string) => isSubPath(workspaceRoot, abs));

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
      throw new AppError('No files selected for validation', 400, 'NO_FILES');
    }

     const readableFiles: string[] = [];
     for (const absFile of finalFiles) {
       try {
         const stat = await fs.stat(absFile);
         if (stat.isFile()) readableFiles.push(absFile);
       } catch {
         continue;
       }
     }

     if (readableFiles.length === 0) {
       throw new AppError('No readable files selected for validation', 400, 'NO_FILES');
     }

    // L-18: Promise.all fired all files concurrently with no cap — could blast the
    // AI provider with N parallel calls. Use a plan-aware worker pool instead.
    const scopeConcurrency = (['pro', 'team', 'enterprise'] as string[]).includes(req.user!.plan) ? 5 : 3;
    const fileQueue = [...readableFiles];
    const resultMap = new Map<string, { fileName: string; result: any }>();

    const runScopedWorker = async () => {
      while (fileQueue.length > 0) {
        const absFile = fileQueue.shift()!;
        const relFile = path.relative(workspaceRoot, absFile).replace(/\\/g, '/');
        const content = await safeReadTextFile(absFile, 250_000);
        const language = detectLanguageFromFileName(relFile);
        const result = await orchestrateValidation({
          content, fileName: relFile, language,
          userId: req.user!.id, userPlan: req.user!.plan,
          mode: 'sync', preferences
        });
        const tokensUsed = result.stats?.totalTokensUsed ?? 0;
        const inTok = result.stats?.totalInputTokens ?? 0;
        const outTok = result.stats?.totalOutputTokens ?? 0;
        const fromCache = !!result.stats?.cacheHit;
        if (!req.isByok && !fromCache && tokensUsed > 0 && req.estimatedCost?.userId) {
          const uid = req.estimatedCost.userId;
          const p = (inTok + outTok > 0)
            ? CreditService.deductActual(uid, inTok, outTok)
            : CreditService.deductActual(uid, tokensUsed, 0);
          p.catch((err: unknown) => logger.error('[ScopedSync] Credit deduction failed:', err));
        }
        resultMap.set(absFile, { fileName: relFile, result });
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(scopeConcurrency, readableFiles.length) }, runScopedWorker)
    );

    const results = readableFiles.map((absFile: string) => resultMap.get(absFile) ?? { fileName: absFile, result: null });

    res.json({
      success: true,
      data: {
        files: results.map(r => ({
          fileName: r.fileName,
          issues: r.result?.issues ?? [],
          summary: r.result?.summary,
          stats: r.result?.stats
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
  } catch (error) {
    next(error);
  }
});

// Async validation
router.post('/async', authenticate, validateRateLimit, validateBurstLimit, abuseProtectionMiddleware, quotaCheckMiddleware, checkCreditsMiddleware, validateRequest(ValidationRequestSchema), async (req: AuthRequest, res, next) => {
  try {
    const validationRequest: ValidationRequest = req.body;

    // Add job to queue, carrying the credits already deducted so the worker
    // can refund them if all retry attempts fail
    const crypto = require('crypto');
    let jobId: string | undefined;

    const isByok = !!req.isByok;

    if (!(await userConcurrencyService.canEnqueue(req.user!.id, isByok, req.user!.plan))) {
      throw new AppError('Too many queued jobs — wait for existing jobs to finish.', 429, 'QUEUE_FULL');
    }

    const requestId = (crypto && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const jobData = {
      ...validationRequest,
      userId: req.user!.id,
      userPlan: req.user!.plan,
      isByok,
      mode: 'async',
      creditsDeducted: 0,
      requestId
    } as any;
    await queueService.addJob(jobData);
    jobId = requestId;

    const response: AsyncValidationResponse = {
      jobId: jobId!,
      status: 'queued',
      estimatedTime: 5000
    };

    res.status(202).json({
      success: true,
      data: response
    });
  } catch (error) {
    next(error);
  }
});

// Get async validation result
router.get('/result/:jobId', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { jobId } = req.params;
    const meta = await queueService.getJobByRequestId(jobId);
    if (!meta) throw new AppError('Job not found', 404, 'JOB_NOT_FOUND');
    const jobUserId = meta?.data?.userId;
    if (jobUserId !== req.user!.id) {
      throw new AppError('Access denied', 403, 'ACCESS_DENIED');
    }

    const state = await queueService.getJobStatus(jobId);
    const result = await queueService.getJobResult(jobId);

    // On failure, surface the worker's real failReason so the client can show
    // WHY the job failed instead of a generic "Job failed during polling".
    const failError =
      state === 'failed'
        ? ((result as any)?.error || (meta as any)?.failReason || 'Job failed')
        : undefined;

    res.json({
      success: true,
      data: {
        jobId,
        status: state,
        result: state === 'completed' ? result : null,
        error: failError,
        progress: null
      }
    });
  } catch (error) {
    next(error);
  }
});

// Batch validation
const batchValidationSchema = z.object({
  files: z.array(z.object({
    fileName: z.string(),
    fileType: z.string().optional(),
    language: z.string().optional(),
    content: z.string()
  })).max(100),
  preferences: ValidationRequestSchema.shape.preferences.optional()
});

router.post('/batch', authenticate, validateRateLimit, validateBurstLimit, abuseProtectionMiddleware, quotaCheckMiddleware, checkCreditsMiddleware, validateRequest(batchValidationSchema), async (req: AuthRequest, res, next) => {
  try {
    const { files, preferences } = req.body;

    // Create batch job
    const isByok = !!req.isByok;
    const crypto = require('crypto');
    const batchId = `batch_${Date.now()}`;
    const jobIds: string[] = [];

    if (!(await userConcurrencyService.canEnqueue(req.user!.id, isByok, req.user!.plan))) {
      throw new AppError('Too many queued jobs — wait for existing jobs to finish.', 429, 'QUEUE_FULL');
    }

    // Build all job payloads first, then enqueue in parallel — avoids N sequential
    // DB round-trips (one addJob per file in a loop was A-10 / API-P0-03).
    const jobPayloads: Array<{ requestId: string; data: any }> = files.map((file: any) => {
      const requestId = (crypto && crypto.randomUUID)
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      return {
        requestId,
        data: {
          ...file,
          preferences,
          userId: req.user!.id,
          userPlan: req.user!.plan,
          isByok,
          mode: 'async',
          batchId,
          requestId
        } as any
      };
    });

    await Promise.all(jobPayloads.map(({ data }) => queueService.addJob(data)));
    jobIds.push(...jobPayloads.map(({ requestId }) => requestId));

    res.status(202).json({
      success: true,
      data: {
        batchId,
        jobIds,
        fileCount: files.length
      }
    });
  } catch (error) {
    next(error);
  }
});

// Per-route deduction helper. Fire-and-forget so a credit-write failure can't
// fail an otherwise-successful validation request — billing is best-effort.
function deductCreditsForResult(req: AuthRequest, result: any, source: string): void {
  const tokensUsed = result?.stats?.totalTokensUsed ?? 0;
  const inTok = result?.stats?.totalInputTokens ?? 0;
  const outTok = result?.stats?.totalOutputTokens ?? 0;
  // Skip deduction on cache hits — orchestrateValidation preserves the original
  // run's totalTokensUsed but flags stats.cacheHit; no AI call happened on this
  // request, so charging again double-bills for a single real validation.
  const fromCache = !!result?.stats?.cacheHit;
  if (!req.isByok && !fromCache && tokensUsed > 0 && req.estimatedCost?.userId) {
    const uid = req.estimatedCost.userId;
    const _p = (inTok + outTok > 0)
      ? CreditService.deductActual(uid, inTok, outTok)
      : CreditService.deductActual(uid, tokensUsed, 0);
    _p.catch((err: unknown) =>
      logger.error(`[${source}] Credit deduction failed:`, err)
    );
  }
}

// Code validation
router.post('/code', authenticate, validateRateLimit, validateBurstLimit, abuseProtectionMiddleware, quotaCheckMiddleware, checkCreditsMiddleware, validateRequest(ValidationRequestSchema), async (req: AuthRequest, res, next) => {
  try {
    const validationRequest: ValidationRequest = {
      ...req.body,
      fileType: 'code'
    };

    const result = await orchestrateValidation({
      ...validationRequest,
      userId: req.user!.id,
      userPlan: req.user!.plan,
      mode: 'sync',
      validatorType: ValidatorType.CODE
    });

    deductCreditsForResult(req, result, 'Code');

    res.json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
});

// Text validation
router.post('/text', authenticate, validateRateLimit, validateBurstLimit, abuseProtectionMiddleware, quotaCheckMiddleware, checkCreditsMiddleware, validateRequest(ValidationRequestSchema), async (req: AuthRequest, res, next) => {
  try {
    const validationRequest: ValidationRequest = {
      ...req.body,
      fileType: 'text'
    };

    const result = await orchestrateValidation({
      ...validationRequest,
      userId: req.user!.id,
      userPlan: req.user!.plan,
      mode: 'sync',
      validatorType: ValidatorType.TEXT
    });

    deductCreditsForResult(req, result, 'Text');

    res.json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
});

// Design validation
router.post('/design', authenticate, validateRateLimit, validateBurstLimit, abuseProtectionMiddleware, quotaCheckMiddleware, checkCreditsMiddleware, validateRequest(ValidationRequestSchema), async (req: AuthRequest, res, next) => {
  try {
    const validationRequest: ValidationRequest = {
      ...req.body,
      fileType: 'design'
    };

    const result = await orchestrateValidation({
      ...validationRequest,
      userId: req.user!.id,
      userPlan: req.user!.plan,
      mode: 'sync',
      validatorType: ValidatorType.DESIGN
    });

    deductCreditsForResult(req, result, 'Design');

    res.json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
});

// ============================================================================
// Phase 3: Streaming Validation Endpoints
// ============================================================================

// Create a streaming validation session
const streamSessionSchema = z.object({
  workspaceRoot: z.string().min(1),
  filePaths: z.array(z.string()).min(1),
  userPlan: z.enum(['free', 'pro', 'team']).optional(),
  options: z.object({
    maxConcurrency: z.number().int().min(1).max(10).optional(),
    batchSize: z.number().int().min(1).max(50).optional(),
    enablePrioritization: z.boolean().optional(),
    cacheValidations: z.boolean().optional(),
    stopOnError: z.boolean().optional()
  }).optional()
});

router.post('/stream-session', authenticate, validateRateLimit, validateBurstLimit, abuseProtectionMiddleware, quotaCheckMiddleware, checkCreditsMiddleware, validateRequest(streamSessionSchema), async (req: AuthRequest, res, next) => {
  try {
    const { workspaceRoot, filePaths, options = {} } = req.body;
    const userId = req.user!.id;
    // Use the JWT-verified plan, never the body (see /stream-session-files comment).
    const userPlan = req.user!.plan;

    logger.info('[StreamSession] Creating stream session', { userId, fileCount: filePaths.length });

    // Enrich file metadata using discovery service
    // Don't limit maxFiles here - we need to find all files then filter to requested ones
    const discovery = await fileDiscoveryService.discover(workspaceRoot, {
      maxFiles: 10000 // High limit to ensure we find all requested files
    });

    // Filter to only requested files
    const requestedFiles = discovery.files.filter(f => 
      filePaths.includes(f.path) || filePaths.includes(f.relativePath)
    );

    // Create stream session
    const session = validationStreamManager.createSession(
      userId,
      workspaceRoot,
      requestedFiles,
      userPlan as UserPlan,
      {
        maxConcurrency: options.maxConcurrency || 3,
        batchSize: options.batchSize || 5,
        enablePrioritization: options.enablePrioritization ?? true,
        cacheValidations: options.cacheValidations ?? true,
        stopOnError: options.stopOnError ?? false
      },
      !!req.isByok
    );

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
  } catch (error) {
    next(error);
  }
});

// SSE streaming endpoint for real-time validation progress
router.get('/stream/:sessionId', authenticate, async (req: any, res, next) => {
  try {
    const { sessionId } = req.params;
    const session = validationStreamManager.getSession(sessionId);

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
      } catch {
        // Client disconnected
        clearInterval(keepaliveInterval);
      }
    }, 30000);

    // Handle client disconnect
    req.on('close', () => {
      clearInterval(keepaliveInterval);
      logger.info('[Stream] Client disconnected', { sessionId });
      if (session.status === 'running') {
        validationStreamManager.cancelStream(sessionId);
      }
    });

    // Handle different session states
    if (session.status === 'idle') {
      validationStreamManager.startStream(sessionId, (event) => {
        try {
          // Write event directly to SSE response
          res.write(`event: ${event.type}\n`);
          res.write(`data: ${JSON.stringify(event)}\n\n`);

          // Close connection if stream is complete
          if (event.type === 'stream-complete' || event.type === 'stream-error') {
            clearInterval(keepaliveInterval);
            res.end();
          }
        } catch (writeError: any) {
          // Client likely disconnected, log but don't crash
          logger.debug('[Stream] Write failed, client disconnected?', { sessionId, error: writeError?.message || String(writeError) });
        }
      }).catch((error: any) => {
        const errorMessage = error?.message || error?.toString() || 'Unknown stream error';
        logger.error('[Stream] Failed to start stream', { sessionId, error: errorMessage });
        try {
          res.write(`event: stream-error\n`);
          res.write(`data: ${JSON.stringify({ error: errorMessage })}\n\n`);
          clearInterval(keepaliveInterval);
          res.end();
        } catch {
          // Response already closed
        }
      });
    } else if (session.status === 'running') {
      // Stream already running - cannot reattach, send error
      logger.warn('[Stream] Session already running', { sessionId });
      res.write(`event: stream-error\n`);
      res.write(`data: ${JSON.stringify({ error: 'Session already running - cannot reattach' })}\n\n`);
      clearInterval(keepaliveInterval);
      res.end();
    } else if (session.status === 'completed') {
      // Stream already completed - send completion
      const results = validationStreamManager.getResults(sessionId);
      res.write(`event: stream-complete\n`);
      res.write(`data: ${JSON.stringify({ sessionId, progress: validationStreamManager.getSessionStatus(sessionId), results })}\n\n`);
      clearInterval(keepaliveInterval);
      res.end();
    } else if (session.status === 'error' || session.status === 'cancelled') {
      // Stream in error state
      res.write(`event: stream-error\n`);
      res.write(`data: ${JSON.stringify({ error: session.error || `Session ${session.status}` })}\n\n`);
      clearInterval(keepaliveInterval);
      res.end();
    }

  } catch (error) {
    next(error);
  }
});

// Get stream status — requires auth + ownership check (S-12 / SEC-P0-12).
// An unauthenticated caller who guesses a sessionId can read another user's
// validation output including proprietary code findings.
router.get('/stream/:sessionId/status', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { sessionId } = req.params;

    const session = validationStreamManager.getSession(sessionId);
    if (!session) {
      return res.status(404).json({ success: false, error: 'Session not found' });
    }
    if (session.userId !== req.user!.id) {
      return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Forbidden' } });
    }

    const progress = validationStreamManager.getSessionStatus(sessionId);
    const results = validationStreamManager.getResults(sessionId);

    res.json({
      success: true,
      data: {
        progress,
        results: results.slice(-10)
      }
    });
  } catch (error) {
    next(error);
  }
});

// Create a streaming validation session with file contents (for remote API)
const streamSessionFilesSchema = z.object({
  files: z.array(z.object({
    path: z.string(),
    relativePath: z.string(),
    content: z.string(),
    language: z.string()
  })).min(1),
  userPlan: z.enum(['free', 'pro', 'team']).optional(),
  options: z.object({
    maxConcurrency: z.number().int().min(1).max(10).optional(),
    batchSize: z.number().int().min(1).max(50).optional(),
    enablePrioritization: z.boolean().optional(),
    cacheValidations: z.boolean().optional(),
    stopOnError: z.boolean().optional()
  }).optional()
});

router.post('/stream-session-files', authenticate, validateRateLimit, validateBurstLimit, abuseProtectionMiddleware, quotaCheckMiddleware, checkCreditsMiddleware, validateRequest(streamSessionFilesSchema), async (req: AuthRequest, res, next) => {
  try {
    const { files, options = {} } = req.body;
    const userId = req.user!.id;
    // Use the JWT-verified plan, never the body. A client that sends a higher
    // plan in the body should not unlock higher concurrency limits.
    const userPlan = req.user!.plan;

    logger.info('[StreamSessionFiles] Creating stream session with file contents', { userId, fileCount: files.length });

    // Convert file contents to discovered file format
    const discoveredFiles = files.map((f: any) => ({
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
    const totalLines = discoveredFiles.reduce((sum: number, f: any) => sum + f.lineCount, 0);
    const totalSizeBytes = discoveredFiles.reduce((sum: number, f: any) => sum + f.size, 0);
    const estimatedCost = Math.round((totalLines * 0.003 + discoveredFiles.length * 0.5) * 100) / 100;
    const estimatedTimeSeconds = Math.round(discoveredFiles.length * 2.5);

    // Create stream session with workspace root from first file
    const workspaceRoot = files[0]?.path ? files[0].path.replace(files[0].relativePath, '') : '/tmp/workspace';
    const session = validationStreamManager.createSession(
      userId,
      workspaceRoot,
      discoveredFiles,
      userPlan as UserPlan,
      {
        maxConcurrency: options.maxConcurrency || 10,
        batchSize: options.batchSize || 5,
        enablePrioritization: options.enablePrioritization ?? true,
        cacheValidations: options.cacheValidations ?? true,
        stopOnError: options.stopOnError ?? false
      },
      !!req.isByok
    );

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
  } catch (error) {
    next(error);
  }
});

// Cancel stream — requires auth + ownership check (S-12 / SEC-P0-12).
router.delete('/stream/:sessionId', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { sessionId } = req.params;

    const session = validationStreamManager.getSession(sessionId);
    if (!session) {
      return res.status(404).json({ success: false, error: 'Session not found' });
    }
    if (session.userId !== req.user!.id) {
      return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Forbidden' } });
    }

    const cancelled = validationStreamManager.cancelStream(sessionId);
    res.json({ success: cancelled, data: { cancelled } });
  } catch (error) {
    next(error);
  }
});

export default router;
