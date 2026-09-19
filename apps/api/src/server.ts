import dotenv from 'dotenv';
import path from 'path';

// Load package-local settings first, then fill missing values from the workspace
// root so `pnpm dev:api` works when the shared .env lives at the repository root.
dotenv.config();
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import morgan from 'morgan';
import { createServer } from 'http';
import { Server as SocketServer } from 'socket.io';
import { connectDatabase, closeDatabase } from './config/database';
import { logger } from './config/logger';
import { errorHandler } from './middleware/errorHandler';
import { setupRoutes } from './routes';
import { setupSocketHandlers } from './websocket';
import { loadValidators } from './validators';
import { validatorManager } from './validators/manager';
import { config } from './config';
import { DiskCache } from './services/DiskCache';

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection:', reason);
});

async function startServer() {
  try {
    const app = express();
    const httpServer = createServer(app);

    const io = new SocketServer(httpServer, {
      cors: {
        origin: config.api.corsOrigins,
        methods: ['GET', 'POST']
      }
    });

    // Middleware — all synchronous, set up before listen
    app.use(helmet());
    app.use(cors({
      origin: config.api.corsOrigins,
      credentials: true
    }));
    app.use(compression());

    // GitHub webhook MUST receive the raw bytes exactly as GitHub sent them —
    // any re-serialization changes the byte order of JSON keys and breaks HMAC
    // verification (S-21 / SEC-P1-05). Register raw parser for this path BEFORE
    // the global express.json() so the body stream isn't pre-drained.
    app.use('/api/github-pr/webhook', express.raw({ type: 'application/json', limit: '10mb' }));

    // Paddle webhook signature verification (HMAC over the exact raw bytes Paddle
    // sent) requires the same raw-body treatment — mount before express.json().
    app.use('/api/v1/payments/paddle/webhook', express.raw({ type: 'application/json', limit: '2mb' }));

    app.use(express.json({ limit: '10mb' }));
    app.use(express.urlencoded({ extended: true, limit: '10mb' }));
    app.use(morgan('combined', {
      stream: { write: (message) => logger.info(message.trim()) }
    }));

    // Health check
    app.get('/health', (req, res) => {
      res.json({
        status: 'healthy',
        version: config.api.version,
        uptime: process.uptime(),
        timestamp: new Date().toISOString()
      });
    });

    setupRoutes(app);
    setupSocketHandlers(io);
    // Terminal 404 — mounted AFTER the route table, BEFORE errorHandler. Without it an
    // unmatched route fell through to Express's default HTML error page, so a client that
    // parses `error.code` on every response got a JSON syntax error instead of a clean 404.
    app.use((req, res) => {
      res.status(404).json({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: `Cannot ${req.method} ${req.path}`,
        },
      });
    });
    app.use(errorHandler);

    // Bind port FIRST — before any async I/O — so Render's port scanner succeeds
    // within seconds of process start rather than after the 20-30s DB connect.
    const PORT = config.port;
    httpServer.listen(PORT, () => {
      logger.info(`🚀 Server running on http://localhost:${PORT}`);
      logger.info(`📡 WebSocket server ready`);
      logger.info(`🔐 Environment: ${config.env}`);
    });

    // Database, disk cache, and validators all init in the background.
    // Routes that need the DB will fail gracefully (Mongoose buffers ops briefly,
    // then returns an error) during the short window before connection is ready.
    const disableDb = process.env.DISABLE_DATABASE === 'true';

    const dbInit = disableDb
      ? Promise.resolve(logger.info('Skipping database initialization'))
      : (async () => {
          for (let attempt = 1; attempt <= 3; attempt++) {
            try {
              await connectDatabase();
              logger.info('✅ Database connected');
              return;
            } catch (err: any) {
              if (attempt < 3 && (err?.code === 'ETIMEOUT' || err?.code === 'ENOTFOUND')) {
                logger.warn(`DB connect attempt ${attempt} failed (${err.code}), retrying in 3s...`);
                await new Promise(r => setTimeout(r, 3000));
              } else {
                throw err;
              }
            }
          }
        })();

    dbInit.catch((err) => {
      logger.error('Database connection failed, exiting:', err);
      process.exit(1);
    });

    DiskCache.init()
      .then(() => loadValidators())
      .then(() => validatorManager.initialize())
      .then(() => logger.info('✅ Validators loaded'))
      .catch((err) => logger.error('Background init failed:', err));

    const shutdown = async (signal: string) => {
      logger.info(`${signal} received, shutting down gracefully...`);
      httpServer.close(() => logger.info('HTTP server closed'));
      await Promise.allSettled([closeDatabase()]);
      process.exit(0);
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));

  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
}

startServer();
