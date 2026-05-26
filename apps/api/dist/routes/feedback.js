"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const zod_1 = require("zod");
const auth_1 = require("../middleware/auth");
const validation_1 = require("../middleware/validation");
const Feedback_1 = require("../models/Feedback");
const ValidationResult_1 = require("../models/ValidationResult");
const errorHandler_1 = require("../middleware/errorHandler");
const EmailService_1 = require("../services/EmailService");
const router = (0, express_1.Router)();
// Report an issue — sends an email to the admin inbox
const reportSchema = zod_1.z.object({
    type: zod_1.z.enum(['bug', 'feature', 'billing', 'other']),
    title: zod_1.z.string().min(1).max(200),
    description: zod_1.z.string().min(1).max(2000)
});
router.post('/report', auth_1.authenticate, (0, validation_1.validateRequest)(reportSchema), async (req, res, next) => {
    try {
        const { type, title, description } = req.body;
        const user = req.user;
        await EmailService_1.EmailService.sendIssueReport({
            fromName: user.name || user.email,
            fromEmail: user.email,
            type,
            title,
            description
        });
        res.json({ success: true, data: { message: 'Report sent' } });
    }
    catch (error) {
        next(error);
    }
});
// Submit feedback
const feedbackSchema = zod_1.z.object({
    validationId: zod_1.z.string(),
    issueId: zod_1.z.string(),
    accepted: zod_1.z.boolean(),
    rating: zod_1.z.number().min(1).max(5).optional(),
    comment: zod_1.z.string().max(1000).optional()
});
router.post('/', auth_1.authenticate, (0, validation_1.validateRequest)(feedbackSchema), async (req, res, next) => {
    try {
        const { validationId, issueId, accepted, rating, comment } = req.body;
        // Check if issue exists
        const issue = await ValidationResult_1.ValidationResult.findOne({ issueId });
        if (!issue) {
            throw new errorHandler_1.AppError('Issue not found', 404, 'ISSUE_NOT_FOUND');
        }
        // Create or update feedback
        const feedback = await Feedback_1.Feedback.findOneAndUpdate({
            userId: req.user.id,
            issueId
        }, {
            userId: req.user.id,
            validationId,
            issueId,
            accepted,
            rating,
            comment,
            timestamp: new Date()
        }, { upsert: true, new: true });
        res.json({
            success: true,
            data: { feedback }
        });
    }
    catch (error) {
        next(error);
    }
});
// Get feedback for an issue
router.get('/:issueId', auth_1.authenticate, async (req, res, next) => {
    try {
        const { issueId } = req.params;
        const feedback = await Feedback_1.Feedback.findOne({
            userId: req.user.id,
            issueId
        });
        res.json({
            success: true,
            data: { feedback }
        });
    }
    catch (error) {
        next(error);
    }
});
// Get user's feedback history
router.get('/', auth_1.authenticate, async (req, res, next) => {
    try {
        const { limit = 100, offset = 0 } = req.query;
        const feedbacks = await Feedback_1.Feedback.find({
            userId: req.user.id
        })
            .sort({ timestamp: -1 })
            .limit(Number(limit))
            .skip(Number(offset));
        const total = await Feedback_1.Feedback.countDocuments({
            userId: req.user.id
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
    }
    catch (error) {
        next(error);
    }
});
// Get feedback statistics
router.get('/stats/summary', auth_1.authenticate, async (req, res, next) => {
    try {
        const stats = await Feedback_1.Feedback.aggregate([
            { $match: { userId: req.user.id } },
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
    }
    catch (error) {
        next(error);
    }
});
exports.default = router;
//# sourceMappingURL=feedback.js.map