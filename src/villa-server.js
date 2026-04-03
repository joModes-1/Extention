#!/usr/bin/env node
/**
 * Villa Backend Server - Minimal Cline Integration
 *
 * Single Express server with Cline's core components (StateManager, Controller)
 * for task management via REST API.
 */
import express from 'express';
import cors from 'cors';
import fileUpload from 'express-fileupload';
import { createServer } from 'http';
import * as path from 'path';
// Initialize HostProvider first (required by many core modules)
import { HostProvider } from './hosts/host-provider';
HostProvider.initialize();
import { ClineEndpoint } from "./config";
// Import core modules
import { StateManager } from './core/storage/StateManager';
import { Controller } from './core/controller';
import { Logger } from './shared/services/Logger';
import { createStorageContext } from './shared/storage/storage-context';
import { createCodeReviewRouter } from './core/controller/codeReviewRoutes';
import { createWorkspaceRouter } from './core/controller/workspaceRoutes';
import { WorkspaceExecutionService } from './services/workspace/WorkspaceExecutionService';
const app = express();
const PORT = process.env.VILLA_PORT || 3004;
const HOST = process.env.VILLA_HOST || '0.0.0.0';
// Middleware
app.use(cors({ origin: '*', credentials: true }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(fileUpload({
    limits: { fileSize: 100 * 1024 * 1024 },
    createParentPath: true,
    useTempFiles: true,
    tempFileDir: path.join(process.cwd(), '.villa-uploads'),
}));
// Request logging
app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
        Logger.info(`${req.method} ${req.path} ${res.statusCode} ${Date.now() - start}ms`);
    });
    next();
});
// Global state
let stateManager = null;
let controller = null;
// ============================================
// API Routes
// ============================================
// Health check
app.get('/health', (_req, res) => {
    res.json({
        status: 'ok',
        service: 'villa-backend',
        initialized: !!controller,
        timestamp: new Date().toISOString(),
    });
});
// Get current state
app.get('/api/state', (_req, res) => {
    if (!stateManager) {
        res.status(503).json({ error: 'State manager not initialized' });
        return;
    }
    res.json({
        success: true,
        data: {
            apiConfiguration: stateManager.getApiConfiguration(),
            customInstructions: stateManager.getGlobalStateKey('customInstructions'),
        }
    });
});
// Update API configuration
app.post('/api/state/api-config', (req, res) => {
    if (!stateManager) {
        res.status(503).json({ error: 'State manager not initialized' });
        return;
    }
    try {
        stateManager.setApiConfiguration(req.body);
        res.json({ success: true, message: 'API configuration updated' });
    }
    catch (error) {
        Logger.error('Failed to update API config:', error);
        res.status(500).json({ success: false, error: 'Failed to update configuration' });
    }
});
// Update settings
app.post('/api/state/settings', (req, res) => {
    if (!stateManager) {
        res.status(503).json({ error: 'State manager not initialized' });
        return;
    }
    try {
        stateManager.setGlobalStateBatch(req.body);
        res.json({ success: true, message: 'Settings updated' });
    }
    catch (error) {
        Logger.error('Failed to update settings:', error);
        res.status(500).json({ success: false, error: 'Failed to update settings' });
    }
});
// Create a new task
app.post('/api/tasks', async (req, res) => {
    if (!controller) {
        res.status(503).json({ error: 'Controller not initialized' });
        return;
    }
    const { message, images } = req.body;
    try {
        await controller.initTask(message, images);
        res.json({ success: true, message: 'Task created', taskId: controller.task?.ulid });
    }
    catch (error) {
        Logger.error('Failed to create task:', error);
        res.status(500).json({ success: false, error: 'Failed to create task' });
    }
});
// Send message to current task
app.post('/api/tasks/message', async (req, res) => {
    if (!controller || !controller.task) {
        res.status(400).json({ error: 'No active task' });
        return;
    }
    const { message, images } = req.body;
    try {
        await controller.task.handleWebviewAskResponse('messageResponse', message || '', images || []);
        res.json({ success: true, message: 'Message sent' });
    }
    catch (error) {
        Logger.error('Failed to send message:', error);
        res.status(500).json({ success: false, error: 'Failed to send message' });
    }
});
// Cancel current task
app.post('/api/tasks/cancel', async (_req, res) => {
    if (!controller) {
        res.status(503).json({ error: 'Controller not initialized' });
        return;
    }
    try {
        await controller.cancelTask();
        res.json({ success: true, message: 'Task cancelled' });
    }
    catch (error) {
        Logger.error('Failed to cancel task:', error);
        res.status(500).json({ success: false, error: 'Failed to cancel task' });
    }
});
// Get task history
app.get('/api/tasks/history', (_req, res) => {
    if (!stateManager) {
        res.status(503).json({ error: 'State manager not initialized' });
        return;
    }
    const history = stateManager.getGlobalStateKey('taskHistory') || [];
    res.json({ success: true, data: { history } });
});
// Auth routes (basic stubs)
app.post('/api/auth/login', async (_req, res) => {
    res.json({ success: false, message: 'Auth not yet implemented. Use API tokens.' });
});
app.post('/api/auth/register', async (_req, res) => {
    res.json({ success: false, message: 'Registration not yet implemented' });
});
app.get('/api/auth/profile', async (_req, res) => {
    res.json({ success: false, message: 'Profile not yet implemented' });
});
app.get('/api/auth/providers', (_req, res) => {
    res.json({ success: true, data: { providers: { google: false, github: false, email: true }, hasOAuth: false, requiresEmailAuth: true } });
});
// Stats endpoint
app.get('/api/stats', (_req, res) => {
    res.json({ success: true, data: { totalRepos: 0, totalReviews: 0, totalWorkspaces: 0 } });
});
// Error handling
app.use((err, _req, res, _next) => {
    Logger.error('Server error:', err);
    res.status(500).json({ success: false, error: err.message || 'Internal server error' });
});
// 404 handler
app.use((_req, res) => {
    res.status(404).json({ success: false, error: 'Not found' });
});
// ============================================
// Server Startup
// ============================================
async function main() {
    console.log('╔════════════════════════════════════════════════════════╗');
    console.log('║     Villa Backend Server (Cline Core Integration)      ║');
    console.log('╚════════════════════════════════════════════════════════╝');
    try {
        await ClineEndpoint.initialize(process.cwd());
        // Create real file-based storage context (persists to ~/.cline/data/)
        const storage = createStorageContext({ workspacePath: process.cwd() });
        console.log('[INIT] Initializing StateManager...');
        stateManager = await StateManager.initialize(storage);
        console.log('[INIT] StateManager ready');
        console.log('[INIT] Initializing Controller...');
        controller = new Controller({ stateManager });
        console.log('[INIT] Controller ready');
        // Initialize workspace service
        const workspaceService = new WorkspaceExecutionService();
        workspaceService.initialize().catch((err) => {
            Logger.error('[Server] Failed to initialize workspace service:', err);
        });
        // Mount additional API routes (AFTER controller is ready)
        app.use('/api', createCodeReviewRouter(controller));
        app.use('/api/workspaces', createWorkspaceRouter(workspaceService));
        console.log('[INIT] Additional API routes mounted');
        const server = createServer(app);
        const portNum = parseInt(PORT, 10);
        server.listen(portNum, () => {
            console.log(`\n✓ Server ready!`);
            console.log(`  URL: http://${HOST}:${PORT}`);
            console.log(`  Health: http://${HOST}:${PORT}/health`);
            console.log(`  API:`);
            console.log(`    GET  /api/state           - Get current state`);
            console.log(`    POST /api/state/api-config - Update API config`);
            console.log(`    POST /api/state/settings  - Update settings`);
            console.log(`    POST /api/tasks           - Create new task`);
            console.log(`    POST /api/tasks/message   - Send message to task`);
            console.log(`    POST /api/tasks/cancel    - Cancel current task`);
            console.log(`    GET  /api/tasks/history   - Get task history`);
            console.log('');
        });
        process.on('SIGINT', async () => {
            console.log('\n[SHUTDOWN] Closing server...');
            server.close(() => {
                console.log('[SHUTDOWN] Server closed');
                process.exit(0);
            });
        });
        process.on('SIGTERM', async () => {
            console.log('\n[SHUTDOWN] Closing server...');
            server.close(() => {
                console.log('[SHUTDOWN] Server closed');
                process.exit(0);
            });
        });
    }
    catch (error) {
        console.error('[FATAL] Failed to start server:', error);
        process.exit(1);
    }
}
main();
//# sourceMappingURL=villa-server.js.map