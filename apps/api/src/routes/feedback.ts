import { Router } from 'express';
import { z } from 'zod';
import { authenticate, AuthRequest } from '../middleware/auth';
import { validateRequest } from '../middleware/validation';
import { Feedback } from '../models/Feedback';
import { ValidationResult } from '../models/ValidationResult';
import { AppError } from '../middleware/errorHandler';
import { EmailService } from '../services/EmailService';

const router: ReturnType<typeof Router> = Router();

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
        comment,
        timestamp: new Date()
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

// Get feedback for an issue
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

// Get user's feedback history
router.get('/', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { limit = 100, offset = 0 } = req.query;

    const feedbacks = await Feedback.find({
      userId: req.user!.id
    })
      .sort({ timestamp: -1 })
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

// Get feedback statistics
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

export default router;
