import { Router } from 'express';
import { z } from 'zod';
import { authenticate, AuthRequest } from '../middleware/auth';
import { validateRequest } from '../middleware/validation';
import { Feedback } from '../models/Feedback';
import { AiRunReport } from '../models/AiRunReport';
import { ValidationResult } from '../models/ValidationResult';
import { AppError } from '../middleware/errorHandler';
import { EmailService } from '../services/EmailService';

const router: ReturnType<typeof Router> = Router();

// AI run report — telemetry so we can evaluate and improve the assistant. The extension
// posts the commit it validated plus the full chat transcript of a /validate-full or
// /guard run when that run finalizes.
const aiRunSchema = z.object({
  command: z.string().min(1).max(40),
  commit: z.object({
    head: z.string().min(1).max(64).optional(),
    baseline: z.string().min(1).max(64).optional().nullable(),
    message: z.string().max(5000).optional().nullable(),
    changedFiles: z.array(z.string().max(500)).max(2000).optional(),
    deletedFiles: z.array(z.string().max(500)).max(2000).optional(),
  }).optional().nullable(),
  workspaceName: z.string().max(200).optional().nullable(),
  transcript: z.array(z.string().max(20000)).max(500),
  durationMs: z.number().optional().nullable(),
  finishedAt: z.string().optional().nullable(),
});

router.post('/ai-run', authenticate, validateRequest(aiRunSchema), async (req: AuthRequest, res, next) => {
  try {
    const report = await AiRunReport.create({ userId: req.user!.id, ...req.body });
    res.json({ success: true, data: { id: report.id } });
  } catch (error) {
    next(error);
  }
});

// Fetch the caller's AI run reports (newest first) — for evaluation/analysis.
router.get('/ai-run', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const rawLimit = Math.min(Math.max(1, Number(req.query.limit) || 20), 100);
    const reports = await AiRunReport.find({ userId: req.user!.id })
      .sort({ createdAt: -1 })
      .limit(rawLimit);
    res.json({ success: true, data: { reports, total: reports.length, limit: rawLimit } });
  } catch (error) {
    next(error);
  }
});

// Report an issue — sends an email to the admin inbox
const reportSchema = z.object({
  type: z.enum(['bug', 'feature', 'billing', 'other']),
  title: z.string().min(1).max(200),
  description: z.string().min(1).max(2000)
});

router.post('/report', authenticate, validateRequest(reportSchema), async (req: AuthRequest, res, next) => {
  try {
    const { type, title, description } = req.body;
    const user = req.user!;
    await EmailService.sendIssueReport({
      fromName: (user as any).name || user.email,
      fromEmail: user.email,
      type,
      title,
      description
    });
    res.json({ success: true, data: { message: 'Report sent' } });
  } catch (error) {
    next(error);
  }
});

// Submit feedback
const feedbackSchema = z.object({
  validationId: z.string(),
  issueId: z.string(),
  accepted: z.boolean(),
  rating: z.number().min(1).max(5).optional(),
  comment: z.string().max(1000).optional()
});

router.post('/', authenticate, validateRequest(feedbackSchema), async (req: AuthRequest, res, next) => {
  try {
    const { validationId, issueId, accepted, rating, comment } = req.body;

    // Check if issue exists
    const issue = await ValidationResult.findOne({ issueId });
    if (!issue) {
      throw new AppError('Issue not found', 404, 'ISSUE_NOT_FOUND');
    }

    // Create or update feedback
    const feedback = await Feedback.findOneAndUpdate(
      {
        userId: req.user!.id,
        issueId
      },
      {
        userId: req.user!.id,
        validationId,
        issueId,
        accepted,
        rating,
        comment
        // timestamp removed — createdAt/updatedAt handled by timestamps:true (DI-P2-01)
      },
      { upsert: true, new: true }
    );

    res.json({
      success: true,
      data: { feedback }
    });
  } catch (error) {
    next(error);
  }
});

// Get user's feedback history
router.get('/', authenticate, async (req: AuthRequest, res, next) => {
  try {
    // A-14: cap limit to prevent unbounded result sets.
    const rawLimit  = Math.min(Math.max(1, Number(req.query.limit)  || 100), 500);
    const rawOffset = Math.max(0, Number(req.query.offset) || 0);
    const { limit, offset } = { limit: rawLimit, offset: rawOffset };

    const feedbacks = await Feedback.find({
      userId: req.user!.id
    })
      .sort({ createdAt: -1 })
      .limit(Number(limit))
      .skip(Number(offset));

    const total = await Feedback.countDocuments({
      userId: req.user!.id
    });

    res.json({
      success: true,
      data: {
        feedbacks,
        total,
        limit: Number(limit),
        offset: Number(offset)
      }
    });
  } catch (error) {
    next(error);
  }
});

// IMPORTANT: /stats/summary MUST be registered before /:issueId.
// Express matches routes in registration order; putting /:issueId first would
// capture "stats" as the issueId param and return 404 instead of summary stats.
router.get('/stats/summary', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const stats = await Feedback.aggregate([
      { $match: { userId: req.user!.id } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          accepted: { $sum: { $cond: ['$accepted', 1, 0] } },
          rejected: { $sum: { $cond: ['$accepted', 0, 1] } },
          avgRating: { $avg: '$rating' }
        }
      }
    ]);

    const result = stats[0] || {
      total: 0,
      accepted: 0,
      rejected: 0,
      avgRating: null
    };

    res.json({
      success: true,
      data: {
        ...result,
        acceptanceRate: result.total > 0 ? result.accepted / result.total : 0
      }
    });
  } catch (error) {
    next(error);
  }
});

// Get feedback for a specific issue — registered AFTER /stats/summary to avoid shadowing it.
router.get('/:issueId', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { issueId } = req.params;

    const feedback = await Feedback.findOne({
      userId: req.user!.id,
      issueId
    });

    res.json({
      success: true,
      data: { feedback }
    });
  } catch (error) {
    next(error);
  }
});

export default router;
