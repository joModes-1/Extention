import { Request, Response, NextFunction } from 'express';
import { AuthRequest } from './auth';
import { AbuseProtectionService } from '../services/AbuseProtectionService';

/**
 * Middleware to check for device fingerprinting and abuse patterns
 */
export async function abuseProtectionMiddleware(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      res.status(401).json({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Authentication required' }
      });
      return;
    }

    const userId = req.user.id;
    const ipAddress = req.ip || req.socket.remoteAddress || 'unknown';
    const userAgent = req.headers['user-agent'] || 'unknown';
    const extensionId = req.headers['x-extension-id'] as string;

    // checkAndRegisterDevice is the atomic version — it checks the device limit and
    // registers in one operation, eliminating the TOCTOU window that existed when
    // checkAbuse() and registerDevice() were called separately (R-04 / SEC-P1-03).
    const abuseCheck = await AbuseProtectionService.checkAndRegisterDevice({
      userId,
      ipAddress,
      userAgent,
      extensionId
    });

    if (!abuseCheck.allowed) {
      res.status(403).json({
        success: false,
        error: {
          code: 'ABUSE_DETECTED',
          message: abuseCheck.reason || 'Access blocked due to abuse detection'
        }
      });
      return;
    }

    next();
  } catch (error) {
    // DB unavailable — allow the request through rather than blocking all users
    console.error('[AbuseProtection] Error (allowing request):', error);
    next();
  }
}
