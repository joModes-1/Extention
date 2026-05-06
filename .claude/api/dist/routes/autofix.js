"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const orchestrator_1 = require("../orchestrator");
const auth_1 = require("../middleware/auth");
const logger_1 = require("../config/logger");
const router = (0, express_1.Router)();
/**
 * Enable auto-fix mode with file watching
 */
router.post('/auto-fix/enable', auth_1.authenticate, async (req, res) => {
    console.log('\n🌟 [API] POST /auto-fix/enable request received');
    console.log('   Request body:', req.body);
    try {
        const { watchPaths = ['.'] } = req.body;
        console.log('   Watch paths:', watchPaths);
        await orchestrator_1.autoFixOrchestrator.initializeAutoMode(watchPaths);
        const response = {
            success: true,
            message: 'Auto-fix mode enabled',
            watchPaths
        };
        console.log('   ✅ Auto-fix mode enabled successfully');
        res.json(response);
    }
    catch (error) {
        console.error('   ❌ Failed to enable auto-fix mode:', error);
        logger_1.logger.error('Failed to enable auto-fix mode:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to enable auto-fix mode'
        });
    }
});
/**
 * Disable auto-fix mode
 */
router.post('/auto-fix/disable', auth_1.authenticate, async (req, res) => {
    try {
        await orchestrator_1.autoFixOrchestrator.disableAutoMode();
        res.json({
            success: true,
            message: 'Auto-fix mode disabled'
        });
    }
    catch (error) {
        logger_1.logger.error('Failed to disable auto-fix mode:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to disable auto-fix mode'
        });
    }
});
/**
 * Get auto-fix status and statistics
 */
router.get('/auto-fix/status', auth_1.authenticate, async (req, res) => {
    try {
        const stats = orchestrator_1.autoFixOrchestrator.getStats();
        res.json({
            success: true,
            ...stats
        });
    }
    catch (error) {
        logger_1.logger.error('Failed to get auto-fix status:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to get status'
        });
    }
});
/**
 * Clear auto-fix queue
 */
router.post('/auto-fix/clear-queue', auth_1.authenticate, async (req, res) => {
    try {
        orchestrator_1.autoFixOrchestrator.autoFixEngine.clearQueue();
        res.json({
            success: true,
            message: 'Auto-fix queue cleared'
        });
    }
    catch (error) {
        logger_1.logger.error('Failed to clear auto-fix queue:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to clear queue'
        });
    }
});
/**
 * Get fix history
 */
router.get('/auto-fix/history', auth_1.authenticate, async (req, res) => {
    try {
        const { file } = req.query;
        const history = orchestrator_1.autoFixOrchestrator.autoFixEngine.getHistory(file);
        res.json({
            success: true,
            history
        });
    }
    catch (error) {
        logger_1.logger.error('Failed to get fix history:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to get history'
        });
    }
});
exports.default = router;
//# sourceMappingURL=autofix.js.map