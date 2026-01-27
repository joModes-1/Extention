import { Router, Request, Response } from 'express';
import { autoFixOrchestrator } from '../orchestrator';
import { authenticate } from '../middleware/auth';
import { logger } from '../config/logger';

const router = Router();

/**
 * Enable auto-fix mode with file watching
 */
router.post('/auto-fix/enable', authenticate, async (req: Request, res: Response) => {
  console.log('\n🌟 [API] POST /auto-fix/enable request received');
  console.log('   Request body:', req.body);
  
  try {
    const { watchPaths = ['.'] } = req.body;
    console.log('   Watch paths:', watchPaths);
    
    await autoFixOrchestrator.initializeAutoMode(watchPaths);
    
    const response = {
      success: true,
      message: 'Auto-fix mode enabled',
      watchPaths
    };
    
    console.log('   ✅ Auto-fix mode enabled successfully');
    res.json(response);
  } catch (error) {
    console.error('   ❌ Failed to enable auto-fix mode:', error);
    logger.error('Failed to enable auto-fix mode:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to enable auto-fix mode'
    });
  }
});

/**
 * Disable auto-fix mode
 */
router.post('/auto-fix/disable', authenticate, async (req: Request, res: Response) => {
  try {
    await autoFixOrchestrator.disableAutoMode();
    
    res.json({
      success: true,
      message: 'Auto-fix mode disabled'
    });
  } catch (error) {
    logger.error('Failed to disable auto-fix mode:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to disable auto-fix mode'
    });
  }
});

/**
 * Get auto-fix status and statistics
 */
router.get('/auto-fix/status', authenticate, async (req: Request, res: Response) => {
  try {
    const stats = autoFixOrchestrator.getStats();
    
    res.json({
      success: true,
      ...stats
    });
  } catch (error) {
    logger.error('Failed to get auto-fix status:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to get status'
    });
  }
});

/**
 * Clear auto-fix queue
 */
router.post('/auto-fix/clear-queue', authenticate, async (req: Request, res: Response) => {
  try {
    autoFixOrchestrator.autoFixEngine.clearQueue();
    
    res.json({
      success: true,
      message: 'Auto-fix queue cleared'
    });
  } catch (error) {
    logger.error('Failed to clear auto-fix queue:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to clear queue'
    });
  }
});

/**
 * Get fix history
 */
router.get('/auto-fix/history', authenticate, async (req: Request, res: Response) => {
  try {
    const { file } = req.query;
    const history = autoFixOrchestrator.autoFixEngine.getHistory(file as string);
    
    res.json({
      success: true,
      history
    });
  } catch (error) {
    logger.error('Failed to get fix history:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to get history'
    });
  }
});

export default router;
