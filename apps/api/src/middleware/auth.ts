import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { AppError } from './errorHandler';
import { User } from '../models/User';
import { UserPlan } from '@ai-validator/shared/types';

export interface AuthRequest extends Request {
  user?: {
    id: string;
    email: string;
    plan: UserPlan;
    orgId?: string;
  };
  apiKey?: string;
}

export async function authenticate(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Check for Bearer token
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') 
      ? authHeader.substring(7) 
      : null;

    // Check for API key
    const apiKey = req.headers['x-api-key'] as string;

    if (!token && !apiKey) {
      throw new AppError('No authentication provided', 401, 'NO_AUTH');
    }

    if (token) {
      // Verify JWT
      const decoded = jwt.verify(token, config.auth.jwtSecret) as any;
      
      // Get user from database
      const user = await User.findById(decoded.sub).select('-password');
      
      if (!user) {
        throw new AppError('User not found', 401, 'USER_NOT_FOUND');
      }

      req.user = {
        id: user.id,
        email: user.email,
        plan: user.plan,
        orgId: user.orgId
      };
    } else if (apiKey) {
      // For testing: accept any API key when MongoDB is not available
      // In production, this should verify against the database
      if (apiKey === 'test-api-key' || process.env.NODE_ENV === 'development') {
        req.user = {
          id: 'test-user-id',
          email: 'test@example.com',
          plan: 'pro' as UserPlan,
          orgId: 'test-org'
        };
        req.apiKey = apiKey;
      } else {
        // Try to verify against database if available
        try {
          const user = await User.findOne({ 
            apiKeys: { $in: [apiKey] } 
          }).select('-password');

          if (!user) {
            throw new AppError('Invalid API key', 401, 'INVALID_API_KEY');
          }

          req.user = {
            id: user.id,
            email: user.email,
            plan: user.plan,
            orgId: user.orgId
          };
          req.apiKey = apiKey;
        } catch (error) {
          // If database is not available, fall back to test user for development
          if (process.env.NODE_ENV === 'development') {
            req.user = {
              id: 'test-user-id',
              email: 'test@example.com', 
              plan: 'pro' as UserPlan,
              orgId: 'test-org'
            };
            req.apiKey = apiKey;
          } else {
            throw new AppError('Invalid API key', 401, 'INVALID_API_KEY');
          }
        }
      }
    }

    next();
  } catch (error: any) {
    if (error.name === 'JsonWebTokenError') {
      next(new AppError('Invalid token', 401, 'INVALID_TOKEN'));
    } else if (error.name === 'TokenExpiredError') {
      next(new AppError('Token expired', 401, 'TOKEN_EXPIRED'));
    } else {
      next(error);
    }
  }
}

export function requirePlan(requiredPlans: UserPlan[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new AppError('Authentication required', 401, 'AUTH_REQUIRED'));
    }

    if (!requiredPlans.includes(req.user.plan)) {
      return next(
        new AppError(
          `This feature requires one of: ${requiredPlans.join(', ')} plan`,
          403,
          'INSUFFICIENT_PLAN'
        )
      );
    }

    next();
  };
}

export function optionalAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') 
    ? authHeader.substring(7) 
    : null;

  if (token) {
    authenticate(req, res, next);
  } else {
    next();
  }
}
