import { Server as SocketServer, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { logger } from '../config/logger';
import { WebSocketEvent, UserPlan } from '@ai-validator/shared/types';
import { User } from '../models/User';
import { hashApiKey } from '../utils/crypto';

interface AuthenticatedSocket extends Socket {
  userId?: string;
  userPlan?: UserPlan;
}

export function setupSocketHandlers(io: SocketServer): void {
  // Authentication middleware
  io.use(async (socket: AuthenticatedSocket, next) => {
    try {
      // Read token from handshake.auth only — query param fallback removed (SEC-P2-01).
      // socket.handshake.query.token would appear in the HTTP upgrade request URL
      // and therefore in access logs and reverse-proxy logs.
      const tokenRaw = (socket.handshake.auth as any)?.token;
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
        // API key path — must do a real DB lookup (S-04).
        // The previous code accepted ANY string and assigned a synthetic userId,
        // which means unauthenticated clients could impersonate real users.
        const hashed = hashApiKey(apiKey!);
        const user = await User.findOne({
          $or: [
            // Legacy plaintext keys (will be removed once migration runs).
            { apiKeys: apiKey },
            // Current hashed format.
            { apiKeyHashes: { $elemMatch: { hash: hashed, revokedAt: { $exists: false } } } }
          ]
        });

        if (!user) {
          return next(new Error('Invalid API key'));
        }
        if ((user as any).status === 'disabled' || (user as any).status === 'deleted') {
          return next(new Error('Account disabled'));
        }

        socket.userId = user.id;
        socket.userPlan = user.plan as UserPlan;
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
}

// Export function to emit to specific users
export function emitToUser(io: SocketServer, userId: string, event: string, data: any): void {
  io.to(`user:${userId}`).emit(event, data);
}

// Export function to emit to job subscribers
export function emitToJob(io: SocketServer, jobId: string, event: string, data: any): void {
  io.to(`job:${jobId}`).emit(event, data);
}
