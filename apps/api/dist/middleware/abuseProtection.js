"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.abuseProtectionMiddleware = abuseProtectionMiddleware;
const AbuseProtectionService_1 = require("../services/AbuseProtectionService");
/**
 * Middleware to check for device fingerprinting and abuse patterns
 */
async function abuseProtectionMiddleware(req, res, next) {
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
        const extensionId = req.headers['x-extension-id'];
        // Check for abuse patterns
        const abuseCheck = await AbuseProtectionService_1.AbuseProtectionService.checkAbuse({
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
        await AbuseProtectionService_1.AbuseProtectionService.registerDevice({
            userId,
            ipAddress,
            userAgent,
            extensionId
        });
        next();
    }
    catch (error) {
        // DB unavailable — allow the request through rather than blocking all users
        console.error('[AbuseProtection] Error (allowing request):', error);
        next();
    }
}
//# sourceMappingURL=abuseProtection.js.map