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
    // TEMPORARY: Always authenticate as test user (no real auth required)
    req.user = {
      id: 'test-user-id',
      email: 'test@example.com',
      plan: 'pro' as UserPlan,
      orgId: 'test-org'
    };
    req.apiKey = 'test-api-key';
    
    next();
  } catch (error: any) {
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
