"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.setupSocketHandlers = setupSocketHandlers;
exports.emitToUser = emitToUser;
exports.emitToJob = emitToJob;
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const config_1 = require("../config");
const logger_1 = require("../config/logger");
function setupSocketHandlers(io) {
    // Authentication middleware
    io.use(async (socket, next) => {
        try {
            const tokenRaw = socket.handshake.auth?.token ?? socket.handshake.query?.token;
            const token = typeof tokenRaw === 'string' ? tokenRaw : undefined;
            const apiKeyRaw = socket.handshake.headers['x-api-key'] || socket.handshake.auth?.apiKey;
            const apiKey = typeof apiKeyRaw === 'string' ? apiKeyRaw : undefined;
            if (!token && !apiKey) {
                return next(new Error('No token or API key provided'));
            }
            if (token) {
                const decoded = jsonwebtoken_1.default.verify(token, config_1.config.auth.jwtSecret, {
                    algorithms: ['HS256']
                });
                socket.userId = decoded.sub;
                socket.userPlan = decoded.plan;
            }
            else {
                // Simple API Key validation for socket connections
                socket.userId = `apikey_user_${apiKey?.substring(0, 8)}`;
                socket.userPlan = 'free';
            }
            logger_1.logger.info(`Socket authenticated for user: ${socket.userId}`);
            next();
        }
        catch (error) {
            logger_1.logger.error('Socket authentication failed:', error);
            next(new Error('Authentication failed'));
        }
    });
    // Connection handler
    io.on('connection', (socket) => {
        logger_1.logger.info(`User ${socket.userId} connected via WebSocket`);
        // Join user's personal room
        socket.join(`user:${socket.userId}`);
        // Handle validation subscriptions
        socket.on('subscribe:validation', (jobId) => {
            if (!jobId || typeof jobId !== 'string') {
                socket.emit('error', { message: 'Invalid job ID' });
                return;
            }
            socket.join(`job:${jobId}`);
            logger_1.logger.debug(`User ${socket.userId} subscribed to job ${jobId}`);
        });
        socket.on('unsubscribe:validation', (jobId) => {
            if (!jobId || typeof jobId !== 'string') {
                socket.emit('error', { message: 'Invalid job ID' });
                return;
            }
            socket.leave(`job:${jobId}`);
            logger_1.logger.debug(`User ${socket.userId} unsubscribed from job ${jobId}`);
        });
        // Handle disconnection
        socket.on('disconnect', () => {
            logger_1.logger.info(`User ${socket.userId} disconnected`);
        });
        // Handle errors
        socket.on('error', (error) => {
            logger_1.logger.error(`Socket error for user ${socket.userId}:`, error);
        });
    });
}
// Export function to emit to specific users
function emitToUser(io, userId, event, data) {
    io.to(`user:${userId}`).emit(event, data);
}
// Export function to emit to job subscribers
function emitToJob(io, jobId, event, data) {
    io.to(`job:${jobId}`).emit(event, data);
}
//# sourceMappingURL=index.js.map