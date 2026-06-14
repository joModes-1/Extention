import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { logger } from '../config/logger';
import { AppError } from './errorHandler';
import { User } from '../models/User';
import { UserPlan, UserRole } from '@ai-validator/shared/types';

// Valid JWT algorithms whitelist
const ALLOWED_ALGORITHMS: jwt.Algorithm[] = ['HS256'];

export interface AuthRequest extends Request {
  user?: {
    id: string;
    email: string;
    plan: UserPlan;
    role: UserRole;
    orgId?: string;
  };
  apiKey?: string;
  isByok?: boolean;
}

export async function authenticate(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  let token: string | undefined;
  try {
    const authHeader = req.headers.authorization;
    // SEC-P2-01: tokens in the URL leak into access/CDN logs, so we do NOT accept
    // ?token= on state-changing requests. BUT Server-Sent Events (EventSource)
    // cannot send an Authorization header — the ONLY way it can authenticate is a
    // query param or cookie. So we allow ?token= for GET requests only (all SSE
    // stream endpoints are GET). POST/PUT/DELETE still require header or cookie.
    const queryToken =
      req.method === 'GET' && typeof req.query?.token === 'string'
        ? (req.query.token as string)
        : undefined;
    token = authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7).trimStart()
      : (req.cookies && typeof req.cookies === 'object' ? req.cookies.accessToken : undefined)
        || queryToken;
    // FIX: Handle x-api-key as string or string[]
    const rawApiKey = req.headers['x-api-key'];
    const apiKey = Array.isArray(rawApiKey) ? rawApiKey[0] : (rawApiKey as string | undefined);

    // Try API key authentication first
    if (apiKey) {
      // FIX: Hash the provided API key before lookup (keys stored hashed)
      const { hashApiKey } = await import('../utils/crypto');
      const hashedKey = hashApiKey(apiKey);
      
      // Migration gate (S-03):
      // - While LEGACY_API_KEYS_MIGRATED is unset: query BOTH arrays so existing
      //   plaintext keys keep working during the migration window.
      // - After running scripts/migrate-api-keys.ts and confirming all users are
      //   migrated, set LEGACY_API_KEYS_MIGRATED=true to drop the plaintext branch.
      const legacyMigrated = process.env.LEGACY_API_KEYS_MIGRATED === 'true';
      const query = legacyMigrated
        ? { apiKeyHashes: { $elemMatch: { hash: hashedKey, revokedAt: { $exists: false } } } }
        : {
            $or: [
              { apiKeys: apiKey },   // legacy plaintext — safe to drop after migration
              { apiKeyHashes: { $elemMatch: { hash: hashedKey, revokedAt: { $exists: false } } } }
            ]
          };
      const user = await User.findOne(query);
      
      if (user) {
        // FIX: Check user status is active
        if ((user as any).status === 'disabled' || (user as any).status === 'deleted') {
          throw new AppError('Account disabled', 403, 'ACCOUNT_DISABLED');
        }
        req.user = {
          id: user.id,
          email: user.email,
          plan: user.plan,
          role: (user as any).role ?? UserRole.USER,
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

    // FIX: Validate JWT secret is configured
    if (!config.auth?.jwtSecret) {
      logger.error('JWT secret not configured');
      throw new AppError('Authentication service unavailable', 500, 'AUTH_CONFIG_ERROR');
    }

    // Verify token with explicit algorithm whitelist
    interface TokenPayload {
      sub: string;
      email: string;
      plan: UserPlan;
      role?: UserRole;
      orgId?: string;
    }
    
    const decoded = jwt.verify(token, config.auth.jwtSecret, {
      algorithms: ALLOWED_ALGORITHMS
    }) as TokenPayload;
    
    // Get user from database to ensure they exist and check status
    const user = await User.findById(decoded.sub);
    if (!user) {
      throw new AppError('User not found', 401, 'USER_NOT_FOUND');
    }
    
    // FIX: Check user account status
    if ((user as any).status === 'disabled' || (user as any).status === 'deleted') {
      throw new AppError('Account disabled', 403, 'ACCOUNT_DISABLED');
    }

    req.user = {
      id: user.id,
      email: user.email,
      plan: user.plan,
      role: (user as any).role ?? UserRole.USER,
      orgId: user.orgId
    };

    next();
  } catch (error: any) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      logger.warn('Authentication failed: Invalid or expired token', {
        errorName: error.name,
        errorMessage: error.message,
        tokenSnippet: token ? `${token.substring(0, 10)}...${token.substring(token.length - 10)}` : 'null',
        path: req.path
      });
      return next(new AppError('Invalid or expired token', 401, 'INVALID_TOKEN'));
    }
    logger.error('Authentication error:', {
      error: error.message,
      stack: error.stack,
      path: req.path
    });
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

export function requireAdmin(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.user) {
    return next(new AppError('Authentication required', 401, 'AUTH_REQUIRED'));
  }
  if (req.user.role !== UserRole.ADMIN) {
    return next(new AppError('Forbidden', 403, 'FORBIDDEN'));
  }
  next();
}

export function optionalAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): void {
  const authHeader = req.headers.authorization;
  // FIX: Safe Bearer token extraction
  const token = authHeader?.startsWith('Bearer ') 
    ? authHeader.slice(7).trimStart() 
    : null;
  // FIX: Handle x-api-key as string or string[]
  const rawApiKey = req.headers['x-api-key'];
  const apiKey = Array.isArray(rawApiKey) ? rawApiKey[0] : (rawApiKey as string | undefined);

  if (token || apiKey) {
    // FIX: Properly await authenticate to catch all errors
    (async () => {
      try {
        await authenticate(req, res, (err) => {
          if (err) {
            logger.warn('optionalAuth: authentication failed', {
              error: err instanceof Error ? err.message : String(err)
            });
            // Clear any partial auth data
            delete req.user;
            delete req.apiKey;
          }
          next();
        });
      } catch (e) {
        logger.warn('optionalAuth: authenticate() threw', { 
          error: e instanceof Error ? e.message : String(e) 
        });
        delete req.user;
        delete req.apiKey;
        next();
      }
    })();
  } else {
    next();
  }
}
