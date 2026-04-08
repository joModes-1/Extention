import { Router } from 'express';
import { z } from 'zod';
import * as fs from 'fs/promises';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { authenticate, AuthRequest } from '../middleware/auth';
import { validateRequest } from '../middleware/validation';
import { createRateLimiter, createBurstLimiter } from '../middleware/rateLimiter';
import { orchestrateValidation } from '../orchestrator';
import { validationQueue } from '../config/queue';
import { getRedisClient } from '../config/redis';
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

const router: ReturnType<typeof Router> = Router();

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

async function safeReadTextFile(filePath: string, maxBytes: number): Promise<string> {
  const stat = await fs.stat(filePath);
  if (stat.size > maxBytes) {
    throw new AppError(`File too large: ${path.basename(filePath)}`, 413, 'FILE_TOO_LARGE');
  }
  return fs.readFile(filePath, 'utf-8');
}

async function getGitChangedFiles(workspaceRoot: string): Promise<string[]> {
  let stdout = '';
  try {
    ({ stdout } = await execFileAsync('git', ['status', '--porcelain'], { cwd: workspaceRoot }));
  } catch (err: any) {
    const message = `${err?.stderr ?? ''}\n${err?.message ?? ''}`.toLowerCase();
    if (message.includes('not a git repository')) {
      return [];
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
      file = file.split('->').pop()!.trim();
    }
    if (!file) continue;
    files.push(file);
  }
  return files;
}

const importLikeRegex = /(import\s+[^;]*?from\s+['"]([^'"]+)['"])|(require\(\s*['"]([^'"]+)['"]\s*\))|(import\(\s*['"]([^'"]+)['"]\s*\))/g;

async function resolveRelativeImport(
  baseDir: string,
  spec: string
): Promise<string | null> {
  if (!spec.startsWith('./') && !spec.startsWith('../')) return null;
  const resolvedBase = path.resolve(baseDir, spec);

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

    let content: string;
    try {
      content = await safeReadTextFile(file, 250_000);
    } catch {
      continue;
    }

    const baseDir = path.dirname(file);
    importLikeRegex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = importLikeRegex.exec(content)) !== null && visited.size < maxFiles) {
      const spec = m[2] || m[3] || m[4];
      if (!spec) continue;
      const resolved = await resolveRelativeImport(baseDir, spec);
      if (!resolved) continue;
      if (!isSubPath(workspaceRoot, resolved)) continue;
      if (visited.has(resolved)) continue;
      visited.add(resolved);
      queue.push({ file: resolved, depth: depth + 1 });
    }
  }

  return Array.from(visited);
}

// File discovery endpoint - Phase 1 of streaming validation
// Fast workspace scan with cost estimation before validation starts
const discoverySchema = z.object({
  workspaceRoot: z.string().min(1),
  includePattern: z.string().optional(),
  maxFiles: z.number().int().min(1).max(10000).optional(),
  aiModel: z.string().optional() // AI model for cost estimation
});

router.post('/discover', validateRequest(discoverySchema), async (req: any, res, next) => {
  try {
    const { workspaceRoot, includePattern, maxFiles, aiModel } = req.body;
    
    logger.info('[Discovery] Starting file discovery', { workspaceRoot, aiModel });
    
    const result = await fileDiscoveryService.discover(workspaceRoot, {
      includePattern,
      maxFiles: maxFiles || 1000,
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

// Existing routes... 
router.use(createRateLimiter());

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

router.post('/stream', authenticate, validateRequest(streamingSchema), async (req: AuthRequest, res, next) => {
  try {
    const { content, fileName, language, preferences } = req.body;

    // Set headers for SSE
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');

    logger.info('Starting streaming validation', {
      fileName,
      contentLength: content.length,
      userId: req.user!.id
    });

    // Send initial status
    const sendEvent = (event: string, data: any) => {
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent('init', {
      status: 'starting',
      fileName,
      timestamp: Date.now()
    });

    // MVP: Use standard orchestration instead of ProgressiveValidator
    const result = await orchestrateValidation({
      content,
      fileName,
      language,
      preferences,
      mode: 'sync',
      validatorType: ValidatorType.CODE,
      userId: req.user!.id,
      userPlan: req.user!.plan
    });

    // Send completion event with all issues
    sendEvent('complete', {
      status: 'complete',
      totalIssues: result.issues.length,
      metadata: (result as any).metadata,
      issues: result.issues.map((issue: any) => ({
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

  } catch (error: any) {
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
router.post('/sync', authenticate, validateRequest(ValidationRequestSchema), async (req: any, res, next) => {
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

    // Execute validation with authenticated user
    const userPlan = req.user!.plan;
    logger.info('Sync validation request', { userId: req.user!.id });
    
    const result = await orchestrateValidation({
      ...validationRequest,
      userId: req.user!.id,
      // Use user's plan from JWT token
      userPlan: userPlan,
      mode: 'sync'
    });

    res.json({
      success: true,
      data: result
    });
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

router.post('/scoped-sync', authenticate, validateRequest(scopedSyncSchema), async (req: AuthRequest, res, next) => {
  try {
    const workspaceRoot = path.resolve(process.cwd(), '..', '..');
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

    const results = await Promise.all(
      readableFiles.map(async (absFile: string) => {
        const relFile = path.relative(workspaceRoot, absFile).replace(/\\/g, '/');
        const content = await safeReadTextFile(absFile, 250_000);
        const language = detectLanguageFromFileName(relFile);

        const result = await orchestrateValidation({
          content,
          fileName: relFile,
          language,
          userId: req.user!.id,
          userPlan: req.user!.plan,
          mode: 'sync',
          preferences
        });

        return { fileName: relFile, result };
      })
    );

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
  } catch (error) {
    next(error);
  }
});

// Async validation
router.post('/async', authenticate, validateRequest(ValidationRequestSchema), async (req: AuthRequest, res, next) => {
  try {
    const validationRequest: ValidationRequest = req.body;

    // Add job to queue
    const job = await validationQueue.add('validate', {
      ...validationRequest,
      userId: req.user!.id,
      userPlan: req.user!.plan,
      mode: 'async'
    }, {
      priority: req.user!.plan === 'free' ? 10 : 1
    });

    const response: AsyncValidationResponse = {
      jobId: job.id!,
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
    
    const job = await validationQueue.getJob(jobId);
    if (!job) {
      throw new AppError('Job not found', 404, 'JOB_NOT_FOUND');
    }

    // Check job ownership
    const jobData = job.data as { userId: string };
    if (jobData.userId !== req.user!.id) {
      throw new AppError('Access denied', 403, 'ACCESS_DENIED');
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

router.post('/batch', authenticate, validateRequest(batchValidationSchema), async (req: AuthRequest, res, next) => {
  try {
    const { files, preferences } = req.body;

    // Create batch job
    const jobs = await Promise.all(
      files.map((file: any) => 
        validationQueue.add('validate', {
          ...file,
          preferences,
          userId: req.user!.id,
          userPlan: req.user!.plan,
          mode: 'async',
          batchId: `batch_${Date.now()}`
        }, {
          priority: req.user!.plan === 'free' ? 10 : 1
        })
      )
    );

    res.status(202).json({
      success: true,
      data: {
        batchId: jobs[0].data.batchId,
        jobIds: jobs.map(j => j.id),
        fileCount: files.length
      }
    });
  } catch (error) {
    next(error);
  }
});

// Code validation
router.post('/code', authenticate, validateRequest(ValidationRequestSchema), async (req: AuthRequest, res, next) => {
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

    res.json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
});

// Text validation
router.post('/text', authenticate, validateRequest(ValidationRequestSchema), async (req: AuthRequest, res, next) => {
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

    res.json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
});

// Design validation
router.post('/design', authenticate, validateRequest(ValidationRequestSchema), async (req: AuthRequest, res, next) => {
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

router.post('/stream-session', authenticate, validateRequest(streamSessionSchema), async (req: AuthRequest, res, next) => {
  try {
    const { workspaceRoot, filePaths, userPlan, options = {} } = req.body;
    const userId = req.user!.id;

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
      }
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

// Get stream status (for polling fallback)
router.get('/stream/:sessionId/status', async (req: any, res, next) => {
  try {
    const { sessionId } = req.params;
    const progress = validationStreamManager.getSessionStatus(sessionId);
    const results = validationStreamManager.getResults(sessionId);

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

router.post('/stream-session-files', authenticate, validateRequest(streamSessionFilesSchema), async (req: AuthRequest, res, next) => {
  try {
    const { files, userPlan, options = {} } = req.body;
    const userId = req.user!.id;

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
      }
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

// Cancel stream endpoint
router.delete('/stream/:sessionId', async (req: any, res, next) => {
  try {
    const { sessionId } = req.params;
    const cancelled = validationStreamManager.cancelStream(sessionId);

    res.json({
      success: cancelled,
      data: { cancelled }
    });
  } catch (error) {
    next(error);
  }
});

export default router;
