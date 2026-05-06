import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import morgan from 'morgan';
import { createServer } from 'http';
import { Server as SocketServer } from 'socket.io';
import { connectDatabase } from './config/database';
import { connectRedis } from './config/redis';
import { initializeQueue } from './config/queue';
import { logger } from './config/logger';
import { errorHandler } from './middleware/errorHandler';
import { setupRoutes } from './routes';
import { setupSocketHandlers } from './websocket';
import { loadValidators } from './validators';
import { validatorManager } from './validators/manager';
import { config } from './config';

async function startServer() {
  try {
    // Initialize Express app
    const app = express();
    const httpServer = createServer(app);
    
    // Initialize Socket.IO
    const io = new SocketServer(httpServer, {
      cors: {
        origin: config.api.corsOrigins,
        methods: ['GET', 'POST']
      }
    });

    const disableDb = process.env.DISABLE_DATABASE === 'true';
    const disableRedis = process.env.DISABLE_REDIS === 'true';
    const disableQueue = process.env.DISABLE_QUEUE === 'true';

    // Connect to database
    if (!disableDb) {
      try {
        await connectDatabase();
        logger.info('✅ Database connected');
      } catch (error) {
        logger.warn('⚠️ MongoDB connection failed, continuing without database:', error);
      }
    } else {
      logger.info('Skipping database initialization');
    }

    // Connect to Redis with timeout
    if (!disableRedis) {
      try {
        const redisConnectPromise = connectRedis();
        const timeoutPromise = new Promise((_, reject) => 
          setTimeout(() => reject(new Error('Redis connection timeout')), 5000)
        );
        await Promise.race([redisConnectPromise, timeoutPromise]);
      } catch (error: any) {
        logger.warn('⚠️ Redis connection failed, continuing without Redis:', error.message);
      }
    } else {
      logger.info('Skipping Redis initialization');
    }

    // Initialize queue (optional, can continue without it)
    if (!disableQueue && !disableRedis) {
      try {
        await initializeQueue();
      } catch (error: any) {
        logger.warn('⚠️ Queue initialization failed, continuing without queue:', error.message);
      }
    } else {
      logger.info('Skipping queue initialization');
    }

    // Load validator plugins and cache validator instances
    await loadValidators();
    await validatorManager.initialize();


    // Middleware
    app.use(helmet());
    app.use(cors({
      origin: config.api.corsOrigins,
      credentials: true
    }));
    app.use(compression());
    app.use(express.json({ limit: '10mb' }));
    app.use(express.urlencoded({ extended: true, limit: '10mb' }));
    
    // Logging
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

    // Setup routes
    setupRoutes(app);

    // Setup WebSocket handlers
    setupSocketHandlers(io);

    // Error handler (must be last)
    app.use(errorHandler);

    // Start server
    const PORT = config.port;
    httpServer.listen(PORT, () => {
      logger.info(`🚀 Server running on http://localhost:${PORT}`);
      logger.info(`📡 WebSocket server ready`);
      logger.info(`🔐 Environment: ${config.env}`);
    });

    // Graceful shutdown
    process.on('SIGTERM', async () => {
      logger.info('SIGTERM received, shutting down gracefully...');
      httpServer.close(() => {
        logger.info('HTTP server closed');
      });
      // Close database connections
      // await closeDatabase();
      // await closeRedis();
      process.exit(0);
    });

  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
}

startServer();
