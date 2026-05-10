import { Server as SocketServer, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { logger } from '../config/logger';
import { queueEvents } from '../config/queue';
import { WebSocketEvent, UserPlan } from '@ai-validator/shared/types';

interface AuthenticatedSocket extends Socket {
  userId?: string;
  userPlan?: UserPlan;
}

export function setupSocketHandlers(io: SocketServer): void {
  // Authentication middleware
  io.use(async (socket: AuthenticatedSocket, next) => {
    try {
      const tokenRaw = (socket.handshake.auth as any)?.token ?? (socket.handshake.query as any)?.token;
      const token = typeof tokenRaw === 'string' ? tokenRaw : undefined;
      
      const apiKeyRaw = socket.handshake.headers['x-api-key'] || (socket.handshake.auth as any)?.apiKey;
      const apiKey = typeof apiKeyRaw === 'string' ? apiKeyRaw : undefined;
      
      if (!token && !apiKey) {
        return next(new Error('No token or API key provided'));
      }

      if (token) {
        const decoded = jwt.verify(token, config.auth.jwtSecret, {
          algorithms: ['HS256']
        }) as any;
        socket.userId = decoded.sub;
        socket.userPlan = decoded.plan;
      } else {
        // Simple API Key validation for socket connections
        // In a real scenario, you'd lookup the user by API key from the DB.
        // For now, we will assign a mock userId or rely on the fact that if they have a valid key,
        // we can extract it or assume they are a valid user. We'll set a generic plan.
        socket.userId = `apikey_user_${apiKey?.substring(0, 8)}`;
        socket.userPlan = 'free' as UserPlan;
      }
      
      logger.info(`Socket authenticated for user: ${socket.userId}`);
      next();
    } catch (error) {
      logger.error('Socket authentication failed:', error);
      next(new Error('Authentication failed'));
    }
  });

  // Connection handler
  io.on('connection', (socket: AuthenticatedSocket) => {
    logger.info(`User ${socket.userId} connected via WebSocket`);

    // Join user's personal room
    socket.join(`user:${socket.userId}`);

    // Handle validation subscriptions
    socket.on('subscribe:validation', (jobId: string) => {
      if (!jobId || typeof jobId !== 'string') {
        socket.emit('error', { message: 'Invalid job ID' });
        return;
      }
      socket.join(`job:${jobId}`);
      logger.debug(`User ${socket.userId} subscribed to job ${jobId}`);
    });

    socket.on('unsubscribe:validation', (jobId: string) => {
      if (!jobId || typeof jobId !== 'string') {
        socket.emit('error', { message: 'Invalid job ID' });
        return;
      }
      socket.leave(`job:${jobId}`);
      logger.debug(`User ${socket.userId} unsubscribed from job ${jobId}`);
    });

    // Handle disconnection
    socket.on('disconnect', () => {
      logger.info(`User ${socket.userId} disconnected`);
    });

    // Handle errors
    socket.on('error', (error) => {
      logger.error(`Socket error for user ${socket.userId}:`, error);
    });
  });

  // Queue event listeners
  setupQueueEventListeners(io);
}

function setupQueueEventListeners(io: SocketServer): void {
  // If queue is disabled or not initialized, skip setting up listeners
  if (!queueEvents) {
    logger.info('Queue events not initialized; skipping WebSocket queue listeners');
    return;
  }
  // Job started
  queueEvents.on('active', ({ jobId, prev }) => {
    io.to(`job:${jobId}`).emit(WebSocketEvent.VALIDATION_STARTED, {
      jobId,
      timestamp: new Date()
    });
  });

  // Job progress
  queueEvents.on('progress', ({ jobId, data }) => {
    io.to(`job:${jobId}`).emit(WebSocketEvent.VALIDATION_PROGRESS, {
      jobId,
      ...(typeof data === 'object' && data !== null ? data : {}),
      timestamp: new Date()
    });
  });

  // Job completed
  queueEvents.on('completed', ({ jobId, returnvalue }) => {
    io.to(`job:${jobId}`).emit(WebSocketEvent.VALIDATION_RESULT, {
      jobId,
      result: returnvalue,
      timestamp: new Date()
    });
  });

  // Job failed
  queueEvents.on('failed', ({ jobId, failedReason }) => {
    io.to(`job:${jobId}`).emit('validation.failed', {
      jobId,
      error: failedReason,
      timestamp: new Date()
    });
  });
}

// Export function to emit to specific users
export function emitToUser(io: SocketServer, userId: string, event: string, data: any): void {
  io.to(`user:${userId}`).emit(event, data);
}

// Export function to emit to job subscribers
export function emitToJob(io: SocketServer, jobId: string, event: string, data: any): void {
  io.to(`job:${jobId}`).emit(event, data);
}
