"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.authenticate = authenticate;
exports.requirePlan = requirePlan;
exports.requireAdmin = requireAdmin;
exports.optionalAuth = optionalAuth;
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const config_1 = require("../config");
const logger_1 = require("../config/logger");
const errorHandler_1 = require("./errorHandler");
const User_1 = require("../models/User");
const types_1 = require("@ai-validator/shared/types");
// Valid JWT algorithms whitelist
const ALLOWED_ALGORITHMS = ['HS256'];
async function authenticate(req, res, next) {
    let token;
    try {
        const authHeader = req.headers.authorization;
        const queryToken = typeof req.query?.token === 'string' ? req.query.token : undefined;
        // FIX: Properly extract Bearer token, handling edge cases
        token = authHeader?.startsWith('Bearer ')
            ? authHeader.slice(7).trimStart()
            : (req.cookies && typeof req.cookies === 'object' ? req.cookies.accessToken : undefined)
                || queryToken; // Support token in query param for SSE
        // FIX: Handle x-api-key as string or string[]
        const rawApiKey = req.headers['x-api-key'];
        const apiKey = Array.isArray(rawApiKey) ? rawApiKey[0] : rawApiKey;
        // Try API key authentication first
        if (apiKey) {
            // FIX: Hash the provided API key before lookup (keys stored hashed)
            const { hashApiKey } = await Promise.resolve().then(() => __importStar(require('../utils/crypto')));
            const hashedKey = hashApiKey(apiKey);
            // FIX: Handle both legacy string array and new object format with metadata
            const user = await User_1.User.findOne({
                $or: [
                    // Legacy: plaintext in apiKeys array (will be migrated)
                    { apiKeys: apiKey },
                    // New format: query subdocument array using $elemMatch
                    { apiKeyHashes: { $elemMatch: { hash: hashedKey, revokedAt: { $exists: false } } } }
                ]
            });
            if (user) {
                // FIX: Check user status is active
                if (user.status === 'disabled' || user.status === 'deleted') {
                    throw new errorHandler_1.AppError('Account disabled', 403, 'ACCOUNT_DISABLED');
                }
                req.user = {
                    id: user.id,
                    email: user.email,
                    plan: user.plan,
                    role: user.role ?? types_1.UserRole.USER,
                    orgId: user.orgId
                };
                req.apiKey = apiKey;
                return next();
            }
            // If API key provided but invalid, return error
            throw new errorHandler_1.AppError('Invalid API key', 401, 'INVALID_API_KEY');
        }
        // Fall back to JWT authentication
        if (!token) {
            throw new errorHandler_1.AppError('Authentication required', 401, 'AUTH_REQUIRED');
        }
        // FIX: Validate JWT secret is configured
        if (!config_1.config.auth?.jwtSecret) {
            logger_1.logger.error('JWT secret not configured');
            throw new errorHandler_1.AppError('Authentication service unavailable', 500, 'AUTH_CONFIG_ERROR');
        }
        const decoded = jsonwebtoken_1.default.verify(token, config_1.config.auth.jwtSecret, {
            algorithms: ALLOWED_ALGORITHMS
        });
        // Get user from database to ensure they exist and check status
        const user = await User_1.User.findById(decoded.sub);
        if (!user) {
            throw new errorHandler_1.AppError('User not found', 401, 'USER_NOT_FOUND');
        }
        // FIX: Check user account status
        if (user.status === 'disabled' || user.status === 'deleted') {
            throw new errorHandler_1.AppError('Account disabled', 403, 'ACCOUNT_DISABLED');
        }
        req.user = {
            id: user.id,
            email: user.email,
            plan: user.plan,
            role: user.role ?? types_1.UserRole.USER,
            orgId: user.orgId
        };
        next();
    }
    catch (error) {
        if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
            logger_1.logger.warn('Authentication failed: Invalid or expired token', {
                errorName: error.name,
                errorMessage: error.message,
                tokenSnippet: token ? `${token.substring(0, 10)}...${token.substring(token.length - 10)}` : 'null',
                path: req.path
            });
            return next(new errorHandler_1.AppError('Invalid or expired token', 401, 'INVALID_TOKEN'));
        }
        logger_1.logger.error('Authentication error:', {
            error: error.message,
            stack: error.stack,
            path: req.path
        });
        next(error);
    }
}
function requirePlan(requiredPlans) {
    return (req, res, next) => {
        if (!req.user) {
            return next(new errorHandler_1.AppError('Authentication required', 401, 'AUTH_REQUIRED'));
        }
        if (!requiredPlans.includes(req.user.plan)) {
            return next(new errorHandler_1.AppError(`This feature requires one of: ${requiredPlans.join(', ')} plan`, 403, 'INSUFFICIENT_PLAN'));
        }
        next();
    };
}
function requireAdmin(req, res, next) {
    if (!req.user) {
        return next(new errorHandler_1.AppError('Authentication required', 401, 'AUTH_REQUIRED'));
    }
    if (req.user.role !== types_1.UserRole.ADMIN) {
        return next(new errorHandler_1.AppError('Forbidden', 403, 'FORBIDDEN'));
    }
    next();
}
function optionalAuth(req, res, next) {
    const authHeader = req.headers.authorization;
    // FIX: Safe Bearer token extraction
    const token = authHeader?.startsWith('Bearer ')
        ? authHeader.slice(7).trimStart()
        : null;
    // FIX: Handle x-api-key as string or string[]
    const rawApiKey = req.headers['x-api-key'];
    const apiKey = Array.isArray(rawApiKey) ? rawApiKey[0] : rawApiKey;
    if (token || apiKey) {
        // FIX: Properly await authenticate to catch all errors
        (async () => {
            try {
                await authenticate(req, res, (err) => {
                    if (err) {
                        logger_1.logger.warn('optionalAuth: authentication failed', {
                            error: err instanceof Error ? err.message : String(err)
                        });
                        // Clear any partial auth data
                        delete req.user;
                        delete req.apiKey;
                    }
                    next();
                });
            }
            catch (e) {
                logger_1.logger.warn('optionalAuth: authenticate() threw', {
                    error: e instanceof Error ? e.message : String(e)
                });
                delete req.user;
                delete req.apiKey;
                next();
            }
        })();
    }
    else {
        next();
    }
}
//# sourceMappingURL=auth.js.map