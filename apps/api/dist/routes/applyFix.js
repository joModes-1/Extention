"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const orchestrator_1 = require("../orchestrator");
const logger_1 = require("../config/logger");
const path = __importStar(require("path"));
const router = (0, express_1.Router)();
/**
 * Apply fixes to a file using AI-powered Fix Engine
 * POST /api/v1/apply-fix
 */
router.post('/', async (req, res) => {
    try {
        const { filePath, issues, content, // Optional: actual file content from editor (avoids reading from disk)
        mode = 'sequential', // 'sequential' or 'individual'
        source = 'dashboard' } = req.body;
        if (!filePath || !issues || !Array.isArray(issues)) {
            return res.status(400).json({
                success: false,
                error: 'Missing required fields: filePath, issues'
            });
        }
        console.log('\n🤖 [AI-FIX] AI-powered fix application requested');
        console.log('   File:', filePath);
        console.log('   Issues to fix:', issues.length);
        console.log('   Content provided:', content ? 'YES (from editor)' : 'NO (will read from disk)');
        console.log('   Mode:', mode);
        console.log('   Source:', source);
        // Get fixable issues
        const fixableIssues = issues.filter(issue => issue.suggestedFix);
        if (fixableIssues.length === 0) {
            return res.status(400).json({
                success: false,
                error: 'No fixable issues provided'
            });
        }
        console.log('   Fixable issues:', fixableIssues.length);
        // Apply fixes using AI Fix Engine (intelligent AI-powered fixes)
        const aiFixEngine = orchestrator_1.enhancedOrchestrator.autoFixEngine; // AIFixEngine instance
        if (!aiFixEngine) {
            return res.status(500).json({
                success: false,
                error: 'AI Fix Engine not available'
            });
        }
        // Set to auto mode for immediate application
        aiFixEngine.setMode('auto');
        // Convert to absolute path if needed and normalize for the platform
        let absolutePath = path.isAbsolute(filePath) ? filePath : path.join(process.cwd(), filePath);
        // Normalize the path to handle Windows backslashes correctly
        absolutePath = path.normalize(absolutePath);
        // Log the path transformation for debugging
        console.log('   Original path:', filePath);
        console.log('   Normalized path:', absolutePath);
        console.log('   Path exists:', require('fs').existsSync(absolutePath));
        // Queue fixes with high priority (AI will process immediately)
        // Pass content if provided to avoid reading from disk
        aiFixEngine.queueFixes(absolutePath, fixableIssues, 10, source, content);
        // Wait for fixes to be applied with timeout
        const result = await new Promise((resolve, reject) => {
            let timeout;
            const cleanup = () => {
                clearTimeout(timeout);
                aiFixEngine.removeListener('fixesApplied', onApplied);
                aiFixEngine.removeListener('error', onError);
                aiFixEngine.removeListener('noFixesApplied', onNoFixes);
            };
            // Handle connection close (client disconnect)
            req.on('close', () => {
                cleanup();
                reject(new Error('Connection closed'));
            });
            const onApplied = (data) => {
                if (data.file === absolutePath) {
                    cleanup();
                    resolve(data);
                }
            };
            const onNoFixes = (data) => {
                if (data.file === absolutePath) {
                    cleanup();
                    resolve({ file: absolutePath, count: 0, skipped: data.skipped || 0 });
                }
            };
            const onError = (error) => {
                if (error.file === absolutePath) {
                    cleanup();
                    reject(new Error(error.error || 'Fix application failed'));
                }
            };
            // Add timeout to prevent hanging (increased for complex fixes)
            timeout = setTimeout(() => {
                cleanup();
                console.warn(`   ⚠️ Fix operation timed out after 60 seconds for ${absolutePath}`);
                resolve({ file: absolutePath, count: 0, skipped: fixableIssues.length, timeout: true });
            }, 60000); // 60 second timeout for complex AI processing
            aiFixEngine.on('fixesApplied', onApplied);
            aiFixEngine.on('noFixesApplied', onNoFixes);
            aiFixEngine.on('error', onError);
        });
        // Get the ACTUAL number of fixes applied (not attempted)
        const actualFixesApplied = result.count || 0;
        const skippedFixes = result.skipped || (fixableIssues.length - actualFixesApplied);
        console.log('   ✅ Fix operation complete');
        console.log('   Result:', result);
        console.log(`   Attempted: ${fixableIssues.length}, Applied: ${actualFixesApplied}, Skipped: ${skippedFixes}`);
        if (actualFixesApplied === 0 && fixableIssues.length > 0) {
            console.warn('   ⚠️ WARNING: No fixes were actually applied! Check AutoFixEngine logs for blocked fixes.');
        }
        // Get fix statistics from AI engine
        const stats = aiFixEngine.getStatistics();
        const history = aiFixEngine.getHistory(absolutePath);
        logger_1.logger.info(`Applied ${actualFixesApplied}/${fixableIssues.length} fixes to ${filePath}`, {
            source,
            fixesAttempted: fixableIssues.length,
            fixesApplied: actualFixesApplied,
            fixesSkipped: skippedFixes,
            totalFixed: stats.totalFixed
        });
        res.json({
            success: actualFixesApplied > 0, // Only success if fixes were actually applied
            data: {
                filePath: absolutePath,
                originalPath: filePath,
                fixesApplied: actualFixesApplied, // Report ACTUAL fixes, not attempted
                fixesAttempted: fixableIssues.length,
                fixesSkipped: skippedFixes,
                statistics: stats,
                recentHistory: history.slice(-5), // Last 5 fixes for this file
                message: actualFixesApplied > 0
                    ? `Successfully applied ${actualFixesApplied}/${fixableIssues.length} fixes to ${filePath}`
                    : `No fixes applied. ${skippedFixes} fixes were blocked or skipped.`
            }
        });
    }
    catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        logger_1.logger.error('Fix application failed', {
            error: errorMessage,
            filePath: req.body.filePath,
            source: req.body.source
        });
        console.error('❌ [APPLY-FIX] Failed:', errorMessage);
        res.status(500).json({
            success: false,
            error: errorMessage
        });
    }
});
/**
 * Get AI Fix Engine status and statistics
 * GET /api/v1/apply-fix/status
 */
router.get('/status', async (req, res) => {
    try {
        const aiFixEngine = orchestrator_1.enhancedOrchestrator.autoFixEngine; // This is actually AIFixEngine
        if (!aiFixEngine) {
            return res.status(500).json({
                success: false,
                error: 'AI Fix Engine not available'
            });
        }
        const queueStatus = aiFixEngine.getQueueStatus();
        const statistics = aiFixEngine.getStatistics();
        res.json({
            success: true,
            data: {
                queueStatus,
                statistics,
                isReady: true
            }
        });
    }
    catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        res.status(500).json({
            success: false,
            error: errorMessage
        });
    }
});
/**
 * Get fix history for a specific file
 * GET /api/v1/apply-fix/history/:filePath
 */
router.get('/history/*', async (req, res) => {
    try {
        const filePath = req.params['0']; // Get full path including slashes
        const aiFixEngine = orchestrator_1.enhancedOrchestrator.autoFixEngine; // This is actually AIFixEngine
        if (!aiFixEngine) {
            return res.status(500).json({
                success: false,
                error: 'AI Fix Engine not available'
            });
        }
        const history = aiFixEngine.getHistory(filePath);
        res.json({
            success: true,
            data: {
                filePath,
                history,
                totalFixes: history.length
            }
        });
    }
    catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        res.status(500).json({
            success: false,
            error: errorMessage
        });
    }
});
exports.default = router;
//# sourceMappingURL=applyFix.js.map