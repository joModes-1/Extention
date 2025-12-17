import { Router } from 'express';
import { z } from 'zod';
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

const router = Router();

// Apply rate limiting
router.use(createBurstLimiter());
router.use(createRateLimiter());

// Sync validation
router.post('/sync', validateRequest(ValidationRequestSchema), async (req: any, res, next) => {
  try {
    const validationRequest: ValidationRequest = req.body;
    
    if (validationRequest.content.length > 50000) {
      throw new AppError('Content too large for sync validation, use async endpoint', 413, 'CONTENT_TOO_LARGE');
    }

    // Execute validation
    const result = await orchestrateValidation({
      ...validationRequest,
      userId: 'anonymous',
      userPlan: UserPlan.PRO, // Use PRO plan for testing AI validators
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
    const jobData = job.data as any;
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
