#!/usr/bin/env node
/**
 * Villa Backend Server - Minimal Cline Integration
 * 
 * Single Express server with Cline's core components (StateManager, Controller)
 * for task management via REST API.
 */

import express, { Request, Response, NextFunction } from 'express';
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
import { getSavedClineMessages } from './core/storage/disk';
import * as crypto from 'crypto';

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
app.use((req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();
  res.on('finish', () => {
    Logger.info(`${req.method} ${req.path} ${res.statusCode} ${Date.now() - start}ms`);
  });
  next();
});

// Global state
let stateManager: StateManager | null = null;
let controller: Controller | null = null;

// ============================================
// API Routes
// ============================================

// Health check
app.get('/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'villa-backend',
    initialized: !!controller,
    timestamp: new Date().toISOString(),
  });
});

// Get current state
app.get('/api/state', (_req: Request, res: Response) => {
  if (!stateManager) {
    res.status(503).json({ error: 'State manager not initialized' });
    return;
  }
  res.json({
    success: true,
    data: {
      apiConfiguration: stateManager.getApiConfiguration(),
      customInstructions: stateManager.getGlobalStateKey('customInstructions' as any),
    }
  });
});

// Update API configuration
app.post('/api/state/api-config', (req: Request, res: Response) => {
  if (!stateManager) {
    res.status(503).json({ error: 'State manager not initialized' });
    return;
  }
  try {
    stateManager.setApiConfiguration(req.body);
    res.json({ success: true, message: 'API configuration updated' });
  } catch (error) {
    Logger.error('Failed to update API config:', error);
    res.status(500).json({ success: false, error: 'Failed to update configuration' });
  }
});

// Update settings
app.post('/api/state/settings', (req: Request, res: Response) => {
  if (!stateManager) {
    res.status(503).json({ error: 'State manager not initialized' });
    return;
  }
  try {
    stateManager.setGlobalStateBatch(req.body);
    res.json({ success: true, message: 'Settings updated' });
  } catch (error) {
    Logger.error('Failed to update settings:', error);
    res.status(500).json({ success: false, error: 'Failed to update settings' });
  }
});

// Create a new task
app.post('/api/tasks', async (req: Request, res: Response) => {
  if (!controller) {
    res.status(503).json({ error: 'Controller not initialized' });
    return;
  }
  const { message, images } = req.body;
  try {
    await controller.initTask(message, images);
    res.json({ success: true, message: 'Task created', taskId: controller.task?.ulid });
  } catch (error) {
    Logger.error('Failed to create task:', error);
    res.status(500).json({ success: false, error: 'Failed to create task' });
  }
});

// Send message to current task
app.post('/api/tasks/message', async (req: Request, res: Response) => {
  if (!controller || !controller.task) {
    res.status(400).json({ error: 'No active task' });
    return;
  }
  const { message, images } = req.body;
  try {
    await controller.task.handleWebviewAskResponse('messageResponse', message || '', images || []);
    res.json({ success: true, message: 'Message sent' });
  } catch (error) {
    Logger.error('Failed to send message:', error);
    res.status(500).json({ success: false, error: 'Failed to send message' });
  }
});

// Cancel current task
app.post('/api/tasks/cancel', async (_req: Request, res: Response) => {
  if (!controller) {
    res.status(503).json({ error: 'Controller not initialized' });
    return;
  }
  try {
    await controller.cancelTask();
    res.json({ success: true, message: 'Task cancelled' });
  } catch (error) {
    Logger.error('Failed to cancel task:', error);
    res.status(500).json({ success: false, error: 'Failed to cancel task' });
  }
});

// Get task history
app.get('/api/tasks/history', (_req: Request, res: Response) => {
  if (!stateManager) {
    res.status(503).json({ error: 'State manager not initialized' });
    return;
  }
  const history = stateManager.getGlobalStateKey('taskHistory' as any) || [];
  res.json({ success: true, data: { history } });
});

// Get task messages (UI messages) for a specific taskId
app.get('/api/tasks/:taskId/messages', async (req: Request, res: Response) => {
	try {
		const taskId = String(req.params.taskId)
		const messages = await getSavedClineMessages(taskId)
		res.json({ success: true, data: { messages } })
	} catch (error) {
		Logger.error('Failed to get task messages:', error)
		res.status(500).json({
			success: false,
			error: error instanceof Error ? error.message : 'Failed to get task messages',
		})
	}
})

// Auth routes (simple JWT-based)
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const users: Map<string, { email: string; passwordHash: string; name: string }> = new Map();
const sessions: Map<string, { userId: string; email: string; name: string }> = new Map();

function generateToken(payload: object): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${signature}`;
}

function verifyToken(token: string): any {
  const [header, body, signature] = token.split('.');
  if (!header || !body || !signature) return null;
  const expectedSig = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
  if (signature !== expectedSig) return null;
  return JSON.parse(Buffer.from(body, 'base64url').toString());
}

app.post('/api/auth/register', async (req: Request, res: Response) => {
  const { email, password, name } = req.body;
  if (!email || !password) {
    res.status(400).json({ success: false, message: 'Email and password required' });
    return;
  }
  if (users.has(email)) {
    res.status(409).json({ success: false, message: 'User already exists' });
    return;
  }
  const passwordHash = crypto.createHash('sha256').update(password).digest('hex');
  const userId = crypto.randomUUID();
  users.set(email, { email, passwordHash, name: name || email.split('@')[0] });
  const token = generateToken({ userId, email, name: name || email.split('@')[0] });
  sessions.set(token, { userId, email, name: name || email.split('@')[0] });
  res.json({ success: true, user: { id: userId, email, name: name || email.split('@')[0] }, token, sessionId: token, expiresAt: Date.now() + 24 * 60 * 60 * 1000 });
});

app.post('/api/auth/login', async (req: Request, res: Response) => {
  const { email, password } = req.body;
  if (!email || !password) {
    res.status(400).json({ success: false, message: 'Email and password required' });
    return;
  }
  const user = users.get(email);
  const passwordHash = crypto.createHash('sha256').update(password).digest('hex');
  if (!user || user.passwordHash !== passwordHash) {
    res.status(401).json({ success: false, message: 'Invalid credentials' });
    return;
  }
  const token = generateToken({ userId: email, email, name: user.name });
  sessions.set(token, { userId: email, email, name: user.name });
  res.json({ success: true, user: { id: email, email, name: user.name }, token, sessionId: token, expiresAt: Date.now() + 24 * 60 * 60 * 1000 });
});

app.get('/api/auth/profile', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ success: false, message: 'No token provided' });
    return;
  }
  const token = authHeader.slice(7);
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ success: false, message: 'Invalid token' });
    return;
  }
  res.json({ success: true, user: { id: payload.userId, email: payload.email, name: payload.name } });
});

app.post('/api/auth/logout', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    sessions.delete(authHeader.slice(7));
  }
  res.json({ success: true, message: 'Logged out' });
});

app.get('/api/auth/providers', (_req: Request, res: Response) => {
  res.json({ success: true, data: { providers: { google: false, github: false, email: true }, hasOAuth: false, requiresEmailAuth: true }});
});

// Stats endpoint
app.get('/api/stats', (_req: Request, res: Response) => {
  res.json({ success: true, data: { totalRepos: 0, totalReviews: 0, totalWorkspaces: 0 } });
});

// Platform status endpoint
app.get('/api/platform/status', (_req: Request, res: Response) => {
  res.json({ 
    success: true, 
    data: { 
      status: 'healthy',
      version: '1.0.0',
      features: {
        githubClone: true,
        zipUpload: true,
        codeReview: true,
        workspaces: true
      }
    } 
  });
});

// Repos list endpoint (stub - returns empty list, actual repos served by codeReviewRouter)
app.get('/api/repos', (_req: Request, res: Response) => {
  res.json({ success: true, data: { repositories: [] } });
});

// Error handling - moved inside main()
// app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
//   Logger.error('Server error:', err);
//   res.status(500).json({ success: false, error: err.message || 'Internal server error' });
// });

// 404 handler - moved inside main()
// app.use((_req: Request, res: Response) => {
//   res.status(404).json({ success: false, error: 'Not found' });
// });

// ============================================
// Server Startup
// ============================================

async function main() {
  console.log('╔════════════════════════════════════════════════════════╗');
  console.log('║     Villa Backend Server (Cline Core Integration)      ║');
  console.log('╚════════════════════════════════════════════════════════╝');
  
  try {
    await ClineEndpoint.initialize(process.cwd())
    
    // Create real file-based storage context (persists to ~/.cline/data/)
    const storage = createStorageContext({ workspacePath: process.cwd() });
    
    console.log('[INIT] Initializing StateManager...');
    stateManager = await StateManager.initialize(storage);
    console.log('[INIT] StateManager ready');
    
    console.log('[INIT] Initializing Controller...');
    controller = new Controller({ stateManager } as any);
    console.log('[INIT] Controller ready');
    
    // Initialize workspace service
    const workspaceService = new WorkspaceExecutionService();
    workspaceService.initialize().catch((err: Error) => {
      Logger.error('[Server] Failed to initialize workspace service:', err);
    });
    
    // Mount additional API routes (AFTER controller is ready)
    const codeReviewRouter = createCodeReviewRouter(controller);
    app.use('/api', codeReviewRouter);
    app.use('/api/workspaces', createWorkspaceRouter(workspaceService));
    
    console.log('[INIT] Additional API routes mounted');
    
    // Error handling - MUST be after all routes
    app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
      Logger.error('Server error:', err);
      res.status(500).json({ success: false, error: err.message || 'Internal server error' });
    });

    // 404 handler - MUST be after all routes
    app.use((_req: Request, res: Response) => {
      res.status(404).json({ success: false, error: 'Not found' });
    });
    
    // Log all registered routes
    console.log('[INIT] Registered routes:');
    codeReviewRouter.stack.forEach((r: any) => {
      if (r.route) {
        const methods = Object.keys(r.route.methods).join(',').toUpperCase();
        console.log(`  ${methods} /api${r.route.path}`);
      }
    });
    
    // Direct test route for clone (temporary debug)
    app.post('/api/repos/github/clone-test', async (req: Request, res: Response) => {
      console.log('[TEST] Clone endpoint hit directly');
      res.json({ success: true, message: 'Test endpoint works' });
    });
    
    const server = createServer(app);
    const portNum = parseInt(PORT as string, 10);
    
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
    
  } catch (error) {
    console.error('[FATAL] Failed to start server:', error);
    process.exit(1);
  }
}

main();
