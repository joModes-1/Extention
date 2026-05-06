"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const helmet_1 = __importDefault(require("helmet"));
const compression_1 = __importDefault(require("compression"));
const morgan_1 = __importDefault(require("morgan"));
const http_1 = require("http");
const socket_io_1 = require("socket.io");
const database_1 = require("./config/database");
const redis_1 = require("./config/redis");
const queue_1 = require("./config/queue");
const logger_1 = require("./config/logger");
const errorHandler_1 = require("./middleware/errorHandler");
const routes_1 = require("./routes");
const websocket_1 = require("./websocket");
const validators_1 = require("./validators");
const manager_1 = require("./validators/manager");
const config_1 = require("./config");
const DiskCache_1 = require("./services/DiskCache");
process.on('unhandledRejection', (reason) => {
    logger_1.logger.error('Unhandled promise rejection:', reason);
});
async function startServer() {
    try {
        // Initialize Express app
        const app = (0, express_1.default)();
        const httpServer = (0, http_1.createServer)(app);
        // Initialize Socket.IO
        const io = new socket_io_1.Server(httpServer, {
            cors: {
                origin: config_1.config.api.corsOrigins,
                methods: ['GET', 'POST']
            }
        });
        const disableDb = process.env.DISABLE_DATABASE === 'true';
        const disableRedis = process.env.DISABLE_REDIS === 'true';
        const disableQueue = process.env.DISABLE_QUEUE === 'true';
        let redisReady = false;
        // Connect to database — required before serving traffic (retry up to 3x for DNS blips)
        if (!disableDb) {
            let dbConnected = false;
            for (let attempt = 1; attempt <= 3; attempt++) {
                try {
                    await (0, database_1.connectDatabase)();
                    logger_1.logger.info('✅ Database connected');
                    dbConnected = true;
                    break;
                }
                catch (err) {
                    if (attempt < 3 && (err?.code === 'ETIMEOUT' || err?.code === 'ENOTFOUND')) {
                        logger_1.logger.warn(`DB connect attempt ${attempt} failed (${err.code}), retrying in 3s...`);
                        await new Promise(r => setTimeout(r, 3000));
                    }
                    else {
                        throw err;
                    }
                }
            }
        }
        else {
            logger_1.logger.info('Skipping database initialization');
        }
        // Connect to Redis with timeout
        if (!disableRedis) {
            try {
                const client = await (0, redis_1.connectRedis)();
                redisReady = !!client?.isReady;
            }
            catch (error) {
                logger_1.logger.warn('⚠️ Redis connection failed, continuing without Redis:', error.message);
            }
        }
        else {
            logger_1.logger.info('Skipping Redis initialization');
        }
        // Initialize disk cache (always available, IDE-agnostic)
        await DiskCache_1.DiskCache.init();
        // Initialize queue (optional, can continue without it)
        if (!disableQueue && !disableRedis && redisReady) {
            try {
                await (0, queue_1.initializeQueue)();
            }
            catch (error) {
                logger_1.logger.warn('⚠️ Queue initialization failed, continuing without queue:', error.message);
            }
        }
        else {
            logger_1.logger.info('Skipping queue initialization');
        }
        // Load validator plugins and cache validator instances
        await (0, validators_1.loadValidators)();
        await manager_1.validatorManager.initialize();
        // Middleware
        app.use((0, helmet_1.default)());
        app.use((0, cors_1.default)({
            origin: config_1.config.api.corsOrigins,
            credentials: true
        }));
        app.use((0, compression_1.default)());
        app.use(express_1.default.json({ limit: '10mb' }));
        app.use(express_1.default.urlencoded({ extended: true, limit: '10mb' }));
        // Logging
        app.use((0, morgan_1.default)('combined', {
            stream: { write: (message) => logger_1.logger.info(message.trim()) }
        }));
        // Health check
        app.get('/health', (req, res) => {
            res.json({
                status: 'healthy',
                version: config_1.config.api.version,
                uptime: process.uptime(),
                timestamp: new Date().toISOString()
            });
        });
        // Setup routes
        (0, routes_1.setupRoutes)(app);
        // Setup WebSocket handlers
        (0, websocket_1.setupSocketHandlers)(io);
        // Error handler (must be last)
        app.use(errorHandler_1.errorHandler);
        // Start server
        const PORT = config_1.config.port;
        httpServer.listen(PORT, () => {
            logger_1.logger.info(`🚀 Server running on http://localhost:${PORT}`);
            logger_1.logger.info(`📡 WebSocket server ready`);
            logger_1.logger.info(`🔐 Environment: ${config_1.config.env}`);
        });
        // Graceful shutdown
        const shutdown = async (signal) => {
            logger_1.logger.info(`${signal} received, shutting down gracefully...`);
            httpServer.close(() => logger_1.logger.info('HTTP server closed'));
            await Promise.allSettled([
                (0, queue_1.closeQueue)(),
                (0, database_1.closeDatabase)(),
                (0, redis_1.closeRedis)()
            ]);
            process.exit(0);
        };
        process.on('SIGTERM', () => shutdown('SIGTERM'));
        process.on('SIGINT', () => shutdown('SIGINT'));
    }
    catch (error) {
        logger_1.logger.error('Failed to start server:', error);
        process.exit(1);
    }
}
startServer();
//# sourceMappingURL=server.js.map