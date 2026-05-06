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
const zod_1 = require("zod");
const path = __importStar(require("path"));
const auth_1 = require("../middleware/auth");
const validation_1 = require("../middleware/validation");
const rateLimiter_1 = require("../middleware/rateLimiter");
const autonomousOrchestrator_1 = require("../orchestrator/autonomousOrchestrator");
const types_1 = require("@ai-validator/shared/types");
const logger_1 = require("../config/logger");
const router = (0, express_1.Router)();
/**
 * Autonomous Validation Schema
 * User provides intent, AI discovers files and validates autonomously
 */
const autonomousValidationSchema = zod_1.z.object({
    intent: zod_1.z.string().min(5).max(500).describe('The issue or concern to investigate (e.g., "find race condition in auth flow")'),
    workspaceRoot: zod_1.z.string().optional().describe('Workspace root path (defaults to server workspace)'),
    entryHint: zod_1.z.string().optional().describe('Optional hint for where to start exploration'),
    preferences: zod_1.z.object({
        maxFiles: zod_1.z.number().int().min(1).max(50).optional().default(25),
        maxDepth: zod_1.z.number().int().min(1).max(10).optional().default(5),
        confidenceThreshold: zod_1.z.number().min(0.5).max(0.99).optional().default(0.85),
        privacyMode: zod_1.z.enum(['local-only', 'third-party-allowed']).optional().default('third-party-allowed'),
        maxIssues: zod_1.z.number().int().min(1).max(100).optional().default(50)
    }).optional()
});
/**
 * POST /validate/autonomous
 * Intent-driven autonomous validation
 * The AI will discover files, reason about them, and decide when to stop
 */
router.use((0, rateLimiter_1.createBurstLimiter)());
router.use((0, rateLimiter_1.createRateLimiter)());
router.post('/autonomous', auth_1.authenticate, (0, validation_1.validateRequest)(autonomousValidationSchema), async (req, res, next) => {
    try {
        const { intent, workspaceRoot, entryHint, preferences } = req.body;
        // Resolve workspace root
        const effectiveWorkspaceRoot = workspaceRoot
            ? path.resolve(workspaceRoot)
            : path.resolve(process.cwd(), '..', '..');
        logger_1.logger.info('Autonomous validation request', {
            userId: req.user.id,
            intent: intent.substring(0, 100),
            workspaceRoot: effectiveWorkspaceRoot
        });
        // Subscribe to events for real-time updates (optional streaming)
        const explorationEvents = [];
        autonomousOrchestrator_1.autonomousOrchestrator.on('autonomous:start', (data) => {
            explorationEvents.push({ type: 'start', data, timestamp: Date.now() });
        });
        autonomousOrchestrator_1.autonomousOrchestrator.on('autonomous:file', (data) => {
            explorationEvents.push({ type: 'file', data, timestamp: Date.now() });
        });
        autonomousOrchestrator_1.autonomousOrchestrator.on('autonomous:terminate', (data) => {
            explorationEvents.push({ type: 'terminate', data, timestamp: Date.now() });
        });
        // Run autonomous validation
        const result = await autonomousOrchestrator_1.autonomousOrchestrator.validate({
            intent,
            workspaceRoot: effectiveWorkspaceRoot,
            entryHint,
            userId: req.user.id,
            userPlan: req.user.plan || types_1.UserPlan.PRO,
            preferences
        });
        // Build response
        const response = {
            success: true,
            data: {
                ...result,
                exploration: {
                    intent,
                    filesExplored: result.meta?.explorationData?.filesExplored || 0,
                    confidence: result.meta?.explorationData?.confidence || 0,
                    terminatedReason: result.meta?.explorationData?.terminatedReason || 'unknown',
                    reasoningTrace: result.meta?.explorationData?.reasoningTrace || [],
                    events: explorationEvents
                }
            }
        };
        res.json(response);
    }
    catch (error) {
        next(error);
    }
});
/**
 * POST /validate/autonomous/stream
 * Streaming version for real-time exploration updates
 */
const streamingAutonomousSchema = zod_1.z.object({
    intent: zod_1.z.string().min(5).max(500),
    workspaceRoot: zod_1.z.string().optional(),
    entryHint: zod_1.z.string().optional(),
    preferences: zod_1.z.object({
        maxFiles: zod_1.z.number().int().min(1).max(50).optional().default(25),
        maxDepth: zod_1.z.number().int().min(1).max(10).optional().default(5),
        confidenceThreshold: zod_1.z.number().min(0.5).max(0.99).optional().default(0.85),
        privacyMode: zod_1.z.enum(['local-only', 'third-party-allowed']).optional().default('third-party-allowed'),
        maxIssues: zod_1.z.number().int().min(1).max(100).optional().default(50)
    }).optional()
});
router.post('/autonomous/stream', auth_1.authenticate, (0, validation_1.validateRequest)(streamingAutonomousSchema), async (req, res, next) => {
    try {
        const { intent, workspaceRoot, entryHint, preferences } = req.body;
        // Set headers for SSE
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        const sendEvent = (event, data) => {
            res.write(`event: ${event}\n`);
            res.write(`data: ${JSON.stringify(data)}\n\n`);
        };
        // Send initial event
        sendEvent('init', {
            status: 'starting',
            intent: intent.substring(0, 100),
            timestamp: Date.now()
        });
        // Subscribe to all events
        autonomousOrchestrator_1.autonomousOrchestrator.on('autonomous:start', (data) => {
            sendEvent('exploration:start', data);
        });
        autonomousOrchestrator_1.autonomousOrchestrator.on('autonomous:seeds', (data) => {
            sendEvent('discovery:seeds', data);
        });
        autonomousOrchestrator_1.autonomousOrchestrator.on('autonomous:file', (data) => {
            sendEvent('file:explored', data);
        });
        autonomousOrchestrator_1.autonomousOrchestrator.on('autonomous:terminate', (data) => {
            sendEvent('exploration:terminate', data);
        });
        autonomousOrchestrator_1.autonomousOrchestrator.on('validation:complete', (data) => {
            sendEvent('validation:complete', data);
        });
        // Resolve workspace root
        const effectiveWorkspaceRoot = workspaceRoot
            ? path.resolve(workspaceRoot)
            : path.resolve(process.cwd(), '..', '..');
        // Run validation
        const result = await autonomousOrchestrator_1.autonomousOrchestrator.validate({
            intent,
            workspaceRoot: effectiveWorkspaceRoot,
            entryHint,
            userId: req.user.id,
            userPlan: req.user.plan || types_1.UserPlan.PRO,
            preferences
        });
        // Send final result
        sendEvent('complete', {
            status: 'complete',
            issues: result.issues,
            summary: result.summary,
            stats: result.stats,
            exploration: {
                filesExplored: result.meta?.explorationData?.filesExplored || 0,
                confidence: result.meta?.explorationData?.confidence || 0,
                terminatedReason: result.meta?.explorationData?.terminatedReason || 'unknown',
                reasoningTrace: result.meta?.explorationData?.reasoningTrace || []
            },
            timestamp: Date.now()
        });
        res.end();
    }
    catch (error) {
        // Send error event
        res.write(`event: error\n`);
        res.write(`data: ${JSON.stringify({
            status: 'error',
            error: error.message,
            timestamp: Date.now()
        })}\n\n`);
        res.end();
    }
});
/**
 * GET /validate/autonomous/status/:id
 * Get status of an ongoing autonomous validation (for long-running operations)
 */
router.get('/autonomous/status/:id', auth_1.authenticate, async (req, res, next) => {
    try {
        // This would require job tracking for truly async operations
        // For now, return a placeholder
        res.json({
            success: true,
            data: {
                status: 'not_implemented',
                message: 'Async job tracking not yet implemented for autonomous validation'
            }
        });
    }
    catch (error) {
        next(error);
    }
});
exports.default = router;
//# sourceMappingURL=autonomous.js.map