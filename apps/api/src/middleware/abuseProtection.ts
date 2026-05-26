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

    // Check for abuse patterns
    const abuseCheck = await AbuseProtectionService.checkAbuse({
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

    // Register this device
    await AbuseProtectionService.registerDevice({
      userId,
      ipAddress,
      userAgent,
      extensionId
    });

    next();
  } catch (error) {
    // DB unavailable — allow the request through rather than blocking all users
    console.error('[AbuseProtection] Error (allowing request):', error);
    next();
  }
}
