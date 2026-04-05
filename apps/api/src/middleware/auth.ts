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
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') 
      ? authHeader.substring(7) 
      : req.cookies?.accessToken
      || req.query?.token as string; // Support token in query param for SSE
    const apiKey = req.headers['x-api-key'] as string;

    // Try API key authentication first
    if (apiKey) {
      const user = await User.findOne({ apiKeys: apiKey });
      if (user) {
        req.user = {
          id: user.id,
          email: user.email,
          plan: user.plan,
          orgId: user.orgId
        };
        req.apiKey = apiKey;
        return next();
      }
      // If API key provided but invalid, return error
      throw new AppError('Invalid API key', 401, 'INVALID_API_KEY');
    }

    // Fall back to JWT authentication
    if (!token) {
      throw new AppError('Authentication required', 401, 'AUTH_REQUIRED');
    }

    // Verify token
    interface TokenPayload {
      sub: string;
      email: string;
      plan: UserPlan;
      orgId?: string;
    }
    
    const decoded = jwt.verify(token, config.auth.jwtSecret) as TokenPayload;
    
    // Get user from database to ensure they exist
    const user = await User.findById(decoded.sub);
    if (!user) {
      throw new AppError('User not found', 401, 'USER_NOT_FOUND');
    }

    req.user = {
      id: user.id,
      email: user.email,
      plan: user.plan,
      orgId: user.orgId
    };
    
    next();
  } catch (error: any) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      return next(new AppError('Invalid or expired token', 401, 'INVALID_TOKEN'));
    }
    next(error);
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
  const apiKey = req.headers['x-api-key'] as string;

  if (token || apiKey) {
    // Try authentication, but don't fail if it doesn't work
    authenticate(req, res, (err) => {
      if (err) {
        // Clear any partial auth data
        delete req.user;
        delete req.apiKey;
      }
      next();
    });
  } else {
    next();
  }
}
