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
const queue_1 = require("../config/queue");
const types_1 = require("@ai-validator/shared/types");
function setupSocketHandlers(io) {
    // Authentication middleware
    io.use(async (socket, next) => {
        try {
            const tokenRaw = socket.handshake.auth?.token ?? socket.handshake.query?.token;
            const token = typeof tokenRaw === 'string' ? tokenRaw : undefined;
            if (!token) {
                return next(new Error('No token provided'));
            }
            const decoded = jsonwebtoken_1.default.verify(token, config_1.config.auth.jwtSecret, {
                algorithms: ['HS256']
            });
            socket.userId = decoded.sub;
            socket.userPlan = decoded.plan;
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
    // Queue event listeners
    setupQueueEventListeners(io);
}
function setupQueueEventListeners(io) {
    // If queue is disabled or not initialized, skip setting up listeners
    if (!queue_1.queueEvents) {
        logger_1.logger.info('Queue events not initialized; skipping WebSocket queue listeners');
        return;
    }
    // Job started
    queue_1.queueEvents.on('active', ({ jobId, prev }) => {
        io.to(`job:${jobId}`).emit(types_1.WebSocketEvent.VALIDATION_STARTED, {
            jobId,
            timestamp: new Date()
        });
    });
    // Job progress
    queue_1.queueEvents.on('progress', ({ jobId, data }) => {
        io.to(`job:${jobId}`).emit(types_1.WebSocketEvent.VALIDATION_PROGRESS, {
            jobId,
            ...(typeof data === 'object' && data !== null ? data : {}),
            timestamp: new Date()
        });
    });
    // Job completed
    queue_1.queueEvents.on('completed', ({ jobId, returnvalue }) => {
        io.to(`job:${jobId}`).emit(types_1.WebSocketEvent.VALIDATION_RESULT, {
            jobId,
            result: returnvalue,
            timestamp: new Date()
        });
    });
    // Job failed
    queue_1.queueEvents.on('failed', ({ jobId, failedReason }) => {
        io.to(`job:${jobId}`).emit('validation.failed', {
            jobId,
            error: failedReason,
            timestamp: new Date()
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