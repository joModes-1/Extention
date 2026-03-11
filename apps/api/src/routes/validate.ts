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

function getIgnoreReason(relPath: string): string | null {
  const p = relPath.replace(/\\/g, '/');
  if (p.includes('/node_modules/')) return 'node_modules';
  if (p.includes('/dist/')) return 'dist';
  if (p.includes('/build/')) return 'build';
  if (p.includes('/out/')) return 'out';
  if (p.includes('/coverage/')) return 'coverage';
  if (p.includes('/.next/')) return '.next';
  if (p.includes('/.turbo/')) return '.turbo';
  if (p.includes('/.git/')) return '.git';
  if (p.endsWith('.map')) return '.map';
  if (p.endsWith('.log')) return '.log';
  if (p.endsWith('.lock')) return '.lock';
  if (p.endsWith('package-lock.json')) return 'package-lock.json';
  if (p.endsWith('pnpm-lock.yaml')) return 'pnpm-lock.yaml';
  if (p.endsWith('yarn.lock')) return 'yarn.lock';
  if (p.endsWith('.min.js')) return '.min.js';
  return null;
}

function shouldValidatePath(relPath: string): boolean {
  return getIgnoreReason(relPath) === null;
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

router.use(createBurstLimiter());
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

router.post('/stream', validateRequest(streamingSchema), async (req: any, res, next) => {
  try {
    const { content, fileName, language, preferences } = req.body;

    // Set headers for SSE
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');

    logger.info('Starting streaming validation', {
      fileName,
      contentLength: content.length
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
      userId: req.user?.id || 'anonymous',
      userPlan: req.user?.plan || UserPlan.FREE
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
        typeof validationRequest.fileName === 'string' &&
        validationRequest.fileName.length > 0
      ) {
        const workspaceRoot = path.resolve(process.cwd(), '..', '..');
        const absFile = path.isAbsolute(validationRequest.fileName)
          ? validationRequest.fileName
          : path.resolve(workspaceRoot, validationRequest.fileName);

        if (isSubPath(workspaceRoot, absFile)) {
          validationRequest.content = await safeReadTextFile(absFile, 250_000);
          (validationRequest as any).fileName = absFile;
          (validationRequest as any).virtualFile = false;
        } else {
          (validationRequest as any).virtualFile = true;
        }
      }
    } catch {
      // If anything goes wrong, just fall back to the provided content.
      (validationRequest as any).virtualFile = true;
    }

    if (validationRequest.content.length > 50000) {
      throw new AppError('Content too large for sync validation, use async endpoint', 413, 'CONTENT_TOO_LARGE');
    }

    // Execute validation with authenticated user
    const userPlan = req.user?.plan || UserPlan.PRO;
    const chunkedMode = (validationRequest as { options?: { chunkedMode?: boolean } }).options?.chunkedMode ?? false;
    logger.info('Sync validation request', { chunkedMode, hasOptions: !!(validationRequest as { options?: unknown }).options, userId: req.user?.id });
    
    const result = await orchestrateValidation({
      ...validationRequest,
      userId: req.user?.id || 'anonymous',
      // Use user's plan from JWT token
      userPlan: userPlan,
      mode: 'sync',
      chunkedMode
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
    maxFiles: z.number().int().min(1).max(2000).optional()
  }),
  preferences: ValidationRequestSchema.shape.preferences.optional(),
  workspaceRoot: z.string().optional()
});

const scopedDryRunSchema = z.object({
  scope: scopedSyncSchema.shape.scope,
  workspaceRoot: z.string().optional()
});

router.post('/scoped-sync', validateRequest(scopedSyncSchema), async (req: any, res, next) => {
  try {
    const defaultWorkspaceRoot = path.resolve(process.cwd(), '..', '..');
    const { scope, preferences, workspaceRoot: requestedWorkspaceRoot } = req.body as {
      scope: { mode: 'git-changed' | 'files'; files?: string[]; includeRelated?: boolean; maxDepth?: number; maxFiles?: number };
      preferences?: unknown;
      workspaceRoot?: string;
    };

    let workspaceRoot = defaultWorkspaceRoot;
    if (typeof requestedWorkspaceRoot === 'string' && requestedWorkspaceRoot.length > 0) {
      const resolved = path.resolve(requestedWorkspaceRoot);
      try {
        const stat = await fs.stat(resolved);
        if (stat.isDirectory() && path.isAbsolute(resolved)) {
          workspaceRoot = resolved;
        }
      } catch {
        // ignore invalid override
      }
    }

    const maxDepth = scope.maxDepth ?? 2;
    const maxFiles = scope.maxFiles ?? 500;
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
      .filter((f: string) => shouldValidatePath(f))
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

    const orchestrationPreferences = (() => {
      if (!preferences || typeof preferences !== 'object') return undefined;
      const p = preferences as { maxIssues?: unknown; skipArchitectural?: unknown; privacyMode?: unknown };
      return {
        maxIssues: typeof p.maxIssues === 'number' ? p.maxIssues : undefined,
        skipArchitectural: typeof p.skipArchitectural === 'boolean' ? p.skipArchitectural : undefined,
        privacyMode: p.privacyMode
      };
    })();

    const results = await Promise.all(
      readableFiles.map(async (absFile: string) => {
        const relFile = path.relative(workspaceRoot, absFile).replace(/\\/g, '/');
        try {
          const content = await safeReadTextFile(absFile, 250_000);
          const language = detectLanguageFromFileName(relFile);

          const result = await orchestrateValidation({
            content,
            fileName: absFile,
            language,
            userId: 'anonymous',
            userPlan: UserPlan.PRO,
            mode: 'sync',
            preferences: orchestrationPreferences
          });

          return { fileName: relFile, result };
        } catch (e: any) {
          const message = e?.message ? String(e.message) : 'Failed to validate file';
          return {
            fileName: relFile,
            result: {
              issues: [
                {
                  id: 'scoped-sync-skip',
                  message,
                  severity: 'info',
                  source: 'tooling-context',
                  range: { startLine: 1, startCol: 1, endLine: 1, endCol: 1 },
                  confidence: 0.2,
                  tags: ['tooling-context']
                }
              ],
              summary: undefined,
              stats: undefined
            }
          };
        }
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

router.post('/scoped-dry-run', validateRequest(scopedDryRunSchema), async (req: any, res, next) => {
  try {
    const defaultWorkspaceRoot = path.resolve(process.cwd(), '..', '..');
    const { scope, workspaceRoot: requestedWorkspaceRoot } = req.body as {
      scope: { mode: 'git-changed' | 'files'; files?: string[]; includeRelated?: boolean; maxDepth?: number; maxFiles?: number };
      workspaceRoot?: string;
    };

    let workspaceRoot = defaultWorkspaceRoot;
    if (typeof requestedWorkspaceRoot === 'string' && requestedWorkspaceRoot.length > 0) {
      const resolved = path.resolve(requestedWorkspaceRoot);
      try {
        const stat = await fs.stat(resolved);
        if (stat.isDirectory() && path.isAbsolute(resolved)) {
          workspaceRoot = resolved;
        }
      } catch {
        // ignore invalid override
      }
    }

    const maxDepth = scope.maxDepth ?? 2;
    const maxFiles = scope.maxFiles ?? 500;
    const includeRelated = !!scope.includeRelated;

    let relativeFiles: string[] = [];
    if (scope.mode === 'git-changed') {
      relativeFiles = await getGitChangedFiles(workspaceRoot);
    } else if (scope.mode === 'files') {
      relativeFiles = Array.isArray(scope.files) ? scope.files : [];
    }

    const limitedRelativeFiles = relativeFiles.slice(0, maxFiles);

    const fileReports = await Promise.all(
      limitedRelativeFiles.map(async (raw: string) => {
        const normalized = String(raw).replace(/\\/g, '/');
        const hasParentTraversal = normalized.includes('..');
        const ignoreReason = hasParentTraversal ? 'path_traversal' : getIgnoreReason(normalized);
        const ignored = ignoreReason !== null;

        const absPath = path.resolve(workspaceRoot, normalized);
        const inWorkspace = isSubPath(workspaceRoot, absPath);

        let exists = false;
        let isFile = false;
        let size = 0;
        if (!ignored && inWorkspace) {
          try {
            const stat = await fs.stat(absPath);
            exists = true;
            isFile = stat.isFile();
            size = stat.size;
          } catch {
            exists = false;
          }
        }

        const maxReadBytes = 250_000;
        const wouldRead = !ignored && inWorkspace && exists && isFile && size <= maxReadBytes;
        const wouldSkipLarge = !ignored && inWorkspace && exists && isFile && size > maxReadBytes;

        return {
          input: raw,
          normalized,
          ignored,
          ignoreReason,
          absPath,
          inWorkspace,
          exists,
          isFile,
          size,
          maxReadBytes,
          wouldRead,
          wouldSkipLarge
        };
      })
    );

    const candidates = fileReports.filter(r => !r.ignored && r.inWorkspace);

    res.json({
      success: true,
      data: {
        server: {
          pid: process.pid,
          cwd: process.cwd(),
          runtimeFile: __filename,
          node: process.version,
          workspaceRoot
        },
        meta: {
          scope: {
            mode: scope.mode,
            includeRelated,
            maxDepth,
            maxFiles,
            fileCountInput: relativeFiles.length,
            fileCountReported: limitedRelativeFiles.length,
            fileCountCandidates: candidates.length
          }
        },
        files: fileReports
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

export default router;
