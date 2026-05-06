import { Router } from 'express';
import { Validation } from '../models/Validation';
import { ValidationResult } from '../models/ValidationResult';
import { authenticate } from '../middleware/auth';
import { config } from '../config';

const router: ReturnType<typeof Router> = Router();

// Apply authentication middleware to all admin routes (skip in development)
if (config.env !== 'development') {
  router.use(authenticate);
}

// Get dashboard statistics
router.get('/stats', async (req, res) => {
  try {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    
    // Get total validations count
    const totalValidations = await Validation.countDocuments();
    
    // Get today's validations count
    const todayValidations = await Validation.countDocuments({
      startedAt: { $gte: todayStart }
    });
    
    // Get cache hit rate (last 24 hours)
    const last24Hours = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentValidations = await Validation.find({
      startedAt: { $gte: last24Hours }
    });
    
    const cacheHits = recentValidations.filter(v => v.cacheHit).length;
    const cacheHitRate = recentValidations.length > 0 ? cacheHits / recentValidations.length : 0;
    
    // Calculate average latency (last 100 validations)
    const recentLatencies = await Validation.find({ latencyMs: { $exists: true } }, { latencyMs: 1 })
      .sort({ startedAt: -1 })
      .limit(100);
    
    const avgLatency = recentLatencies.length > 0 
      ? Math.round(recentLatencies.reduce((sum, v) => sum + (v.latencyMs || 0), 0) / recentLatencies.length)
      : 0;
    
    // Calculate error rate (last 24 hours)
    const failedValidations = recentValidations.filter(v => v.status === 'failed').length;
    const errorRate = recentValidations.length > 0 ? failedValidations / recentValidations.length : 0;
    
    // Get active users (unique users in last 24 hours)
    const activeUsers = await Validation.distinct('userId', {
      startedAt: { $gte: last24Hours }
    });
    
    const stats = {
      totalValidations,
      todayValidations,
      activeUsers: activeUsers.length,
      cacheHitRate,
      avgLatency,
      errorRate
    };
    
    res.json({
      success: true,
      data: stats
    });
  } catch (error) {
    console.error('Failed to get admin stats:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to get statistics'
    });
  }
});

// Get recent validations
router.get('/validations/recent', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit as string) || 50;
    const offset = parseInt(req.query.offset as string) || 0;
    
    const validations = await Validation.find({})
      .sort({ startedAt: -1 })
      .skip(offset)
      .limit(limit)
      .select({
        fileName: 1,
        language: 1,
        status: 1,
        cacheHit: 1,
        latencyMs: 1,
        startedAt: 1,
        summary: 1
      });
    
    const formattedValidations = validations.map(validation => {
      const totalIssues = validation.summary?.issuesBySeverity 
        ? Object.values(validation.summary.issuesBySeverity).reduce((sum, count) => sum + count, 0)
        : 0;
        
      return {
        id: validation._id,
        fileName: validation.fileName || 'Unknown',
        language: validation.language || 'unknown',
        status: validation.status,
        issueCount: totalIssues,
        cacheHit: validation.cacheHit || false,
        latencyMs: validation.latencyMs || 0,
        createdAt: validation.startedAt
      };
    });
    
    res.json({
      success: true,
      data: formattedValidations,
      pagination: {
        offset,
        limit,
        total: await Validation.countDocuments()
      }
    });
  } catch (error) {
    console.error('Failed to get recent validations:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to get recent validations'
    });
  }
});

// Get validation details by ID
router.get('/validations/:id', async (req, res) => {
  try {
    const validation = await Validation.findById(req.params.id);
    
    if (!validation) {
      return res.status(404).json({
        success: false,
        error: 'Validation not found'
      });
    }
    
    // Also get the issues for this validation
    const issues = await ValidationResult.find({ validationId: validation._id });
    
    res.json({
      success: true,
      data: {
        ...validation.toObject(),
        issues
      }
    });
  } catch (error) {
    console.error('Failed to get validation details:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to get validation details'
    });
  }
});

// Get usage analytics
router.get('/analytics/usage', async (req, res) => {
  try {
    const days = parseInt(req.query.days as string) || 7;
    const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    
    // Aggregate validations by day
    const dailyUsage = await Validation.aggregate([
      {
        $match: {
          startedAt: { $gte: startDate }
        }
      },
      {
        $group: {
          _id: {
            $dateToString: {
              format: "%Y-%m-%d",
              date: "$startedAt"
            }
          },
          count: { $sum: 1 },
          avgLatency: { $avg: "$latencyMs" },
          cacheHits: {
            $sum: { $cond: ["$cacheHit", 1, 0] }
          },
          errors: {
            $sum: { $cond: [{ $eq: ["$status", "failed"] }, 1, 0] }
          }
        }
      },
      {
        $sort: { _id: 1 }
      }
    ]);
    
    res.json({
      success: true,
      data: dailyUsage
    });
  } catch (error) {
    console.error('Failed to get usage analytics:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to get usage analytics'
    });
  }
});

export default router;
