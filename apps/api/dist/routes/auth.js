"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const jsonwebtoken_1 = require("jsonwebtoken");
const zod_1 = require("zod");
const User_1 = require("../models/User");
const config_1 = require("../config");
const logger_1 = require("../config/logger");
const validation_1 = require("../middleware/validation");
const errorHandler_1 = require("../middleware/errorHandler");
const auth_1 = require("../middleware/auth");
const types_1 = require("@ai-validator/shared/types");
const crypto_1 = require("../utils/crypto");
const router = (0, express_1.Router)();
const updateProfileSchema = zod_1.z.object({
    name: zod_1.z.string().min(1).max(80)
});
const changePasswordSchema = zod_1.z.object({
    currentPassword: zod_1.z.string().min(8),
    newPassword: zod_1.z.string().min(8)
});
const updateNotificationPrefsSchema = zod_1.z.object({
    email: zod_1.z.boolean().optional(),
    inApp: zod_1.z.boolean().optional(),
    webhook: zod_1.z.string().url().or(zod_1.z.literal('')).optional()
});
// Password validation: minimum 8 characters
const passwordComplexitySchema = zod_1.z.string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password must not exceed 128 characters');
// Register
const registerSchema = zod_1.z.object({
    email: zod_1.z.string().email(),
    password: passwordComplexitySchema,
    organization: zod_1.z.string().optional()
});
router.post('/register', (0, validation_1.validateRequest)(registerSchema), async (req, res, next) => {
    try {
        const { email, password, organization } = req.body;
        // Check if user exists
        const existingUser = await User_1.User.findOne({ email });
        if (existingUser) {
            throw new errorHandler_1.AppError('User already exists', 409, 'USER_EXISTS');
        }
        // Create user
        const user = new User_1.User({
            email,
            password,
            orgId: organization
        });
        // Generate API key - FIX: Use secure generation and hash for storage
        const apiKey = (0, crypto_1.generateApiKey)();
        const hashedApiKey = (0, crypto_1.hashApiKey)(apiKey);
        // Store both hashed key and metadata for new format
        user.apiKeyHashes = [{
                hash: hashedApiKey,
                createdAt: new Date(),
                lastUsedAt: null
            }];
        // Keep legacy array for backward compatibility during migration
        user.apiKeys = [];
        await user.save();
        // FIX: Validate JWT configuration
        const jwtSecret = validateJwtConfig();
        const accessToken = (0, jsonwebtoken_1.sign)({ sub: user.id, email: user.email, plan: user.plan }, jwtSecret, { expiresIn: config_1.config.auth?.jwtExpiry || '15m' });
        const refreshToken = (0, jsonwebtoken_1.sign)({ sub: user.id, type: 'refresh' }, jwtSecret, { expiresIn: config_1.config.auth?.refreshExpiry || '7d' });
        res.status(201).json({
            success: true,
            data: {
                accessToken,
                refreshToken,
                apiKey,
                user: {
                    id: user.id,
                    email: user.email,
                    plan: user.plan,
                    name: user.get('name')
                }
            }
        });
    }
    catch (error) {
        next(error);
    }
});
// Login
router.post('/login', (0, validation_1.validateRequest)(types_1.LoginRequestSchema), async (req, res, next) => {
    try {
        const { email, password } = req.body;
        // Find user
        const user = await User_1.User.findOne({ email });
        if (!user) {
            throw new errorHandler_1.AppError('Invalid credentials', 401, 'INVALID_CREDENTIALS');
        }
        // Check password
        const isValid = await user.comparePassword(password);
        if (!isValid) {
            throw new errorHandler_1.AppError('Invalid credentials', 401, 'INVALID_CREDENTIALS');
        }
        // FIX: Validate JWT configuration
        const jwtSecret = validateJwtConfig();
        const accessToken = (0, jsonwebtoken_1.sign)({ sub: user.id, email: user.email, plan: user.plan }, jwtSecret, { expiresIn: config_1.config.auth?.jwtExpiry || '15m' });
        const refreshToken = (0, jsonwebtoken_1.sign)({ sub: user.id, type: 'refresh' }, jwtSecret, { expiresIn: config_1.config.auth?.refreshExpiry || '7d' });
        res.json({
            success: true,
            data: {
                accessToken,
                refreshToken,
                user: {
                    id: user.id,
                    email: user.email,
                    plan: user.plan,
                    name: user.get('name')
                }
            }
        });
    }
    catch (error) {
        next(error);
    }
});
// Refresh token
router.post('/refresh', (0, validation_1.validateRequest)(types_1.RefreshTokenSchema), async (req, res, next) => {
    try {
        const { refreshToken } = req.body;
        // FIX: Validate JWT configuration
        const jwtSecret = validateJwtConfig();
        const decoded = (0, jsonwebtoken_1.verify)(refreshToken, jwtSecret);
        if (decoded.type !== 'refresh') {
            throw new errorHandler_1.AppError('Invalid refresh token', 401, 'INVALID_TOKEN');
        }
        // Get user
        const user = await User_1.User.findById(decoded.sub);
        if (!user) {
            throw new errorHandler_1.AppError('User not found', 401, 'USER_NOT_FOUND');
        }
        // Generate new access token
        const accessToken = (0, jsonwebtoken_1.sign)({ sub: user.id, email: user.email, plan: user.plan }, jwtSecret, { expiresIn: config_1.config.auth.jwtExpiry });
        res.json({
            success: true,
            data: { accessToken }
        });
    }
    catch (error) {
        next(error);
    }
});
// Get current user
router.get('/me', auth_1.authenticate, async (req, res, next) => {
    try {
        // FIX: Safe access to req.user with fallback
        const userId = req.user?.id;
        if (!userId) {
            throw new errorHandler_1.AppError('User not authenticated', 401, 'AUTH_REQUIRED');
        }
        // FIX: Use req.user directly instead of redundant DB lookup
        // The authenticate middleware already verified the user exists and is active
        const user = await User_1.User.findById(userId).select('-password -apiKeys -apiKeyHashes');
        if (!user) {
            throw new errorHandler_1.AppError('User not found', 404, 'USER_NOT_FOUND');
        }
        res.json({
            success: true,
            data: { user }
        });
    }
    catch (error) {
        next(error);
    }
});
// Update profile
router.patch('/profile', auth_1.authenticate, (0, validation_1.validateRequest)(updateProfileSchema), async (req, res, next) => {
    try {
        // FIX: Safe access to req.user
        const userId = req.user?.id;
        if (!userId) {
            throw new errorHandler_1.AppError('User not authenticated', 401, 'AUTH_REQUIRED');
        }
        const user = await User_1.User.findById(userId);
        if (!user) {
            throw new errorHandler_1.AppError('User not found', 404, 'USER_NOT_FOUND');
        }
        // FIX: Use set() for type-safe property assignment
        user.set('name', req.body.name);
        await user.save();
        res.json({
            success: true,
            data: { user }
        });
    }
    catch (error) {
        next(error);
    }
});
// Change password
router.post('/change-password', auth_1.authenticate, (0, validation_1.validateRequest)(changePasswordSchema), async (req, res, next) => {
    try {
        const { currentPassword, newPassword } = req.body;
        // FIX: Safe access to req.user
        const userId = req.user?.id;
        if (!userId) {
            throw new errorHandler_1.AppError('User not authenticated', 401, 'AUTH_REQUIRED');
        }
        // FIX: Select password field explicitly for comparison
        const user = await User_1.User.findById(userId).select('+password');
        if (!user) {
            throw new errorHandler_1.AppError('User not found', 404, 'USER_NOT_FOUND');
        }
        // FIX: Use typed comparePassword method
        const isValid = await user.comparePassword(currentPassword);
        if (!isValid) {
            throw new errorHandler_1.AppError('Invalid current password', 400, 'INVALID_PASSWORD');
        }
        // FIX: Use set() for type-safe assignment - pre-save hook will hash
        user.set('password', newPassword);
        await user.save();
        res.json({
            success: true
        });
    }
    catch (error) {
        next(error);
    }
});
// Get preferences
router.get('/preferences', auth_1.authenticate, async (req, res, next) => {
    try {
        // FIX: Safe access to req.user
        const userId = req.user?.id;
        if (!userId) {
            throw new errorHandler_1.AppError('User not authenticated', 401, 'AUTH_REQUIRED');
        }
        const user = await User_1.User.findById(userId);
        if (!user) {
            throw new errorHandler_1.AppError('User not found', 404, 'USER_NOT_FOUND');
        }
        res.json({
            success: true,
            data: {
                preferences: user.get('preferences') ?? {}
            }
        });
    }
    catch (error) {
        next(error);
    }
});
// Update notification preferences
router.patch('/preferences/notifications', auth_1.authenticate, (0, validation_1.validateRequest)(updateNotificationPrefsSchema), async (req, res, next) => {
    try {
        // FIX: Safe access to req.user
        const userId = req.user?.id;
        if (!userId) {
            throw new errorHandler_1.AppError('User not authenticated', 401, 'AUTH_REQUIRED');
        }
        const user = await User_1.User.findById(userId);
        if (!user) {
            throw new errorHandler_1.AppError('User not found', 404, 'USER_NOT_FOUND');
        }
        // FIX: Use get/set for type-safe access
        const prefs = user.get('preferences') ?? {};
        const current = prefs.notifications ?? {};
        const nextPrefs = {
            ...current,
            ...req.body
        };
        user.set('preferences', {
            ...prefs,
            notifications: nextPrefs
        });
        await user.save();
        res.json({
            success: true,
            data: {
                notifications: nextPrefs
            }
        });
    }
    catch (error) {
        next(error);
    }
});
// Generate new API key
router.post('/api-key', auth_1.authenticate, async (req, res, next) => {
    try {
        // FIX: Safe access to req.user
        const userId = req.user?.id;
        if (!userId) {
            throw new errorHandler_1.AppError('User not authenticated', 401, 'AUTH_REQUIRED');
        }
        const user = await User_1.User.findById(userId);
        if (!user) {
            throw new errorHandler_1.AppError('User not found', 404, 'USER_NOT_FOUND');
        }
        // FIX: Generate secure API key and store hash only
        const apiKey = (0, crypto_1.generateApiKey)();
        const hashedApiKey = (0, crypto_1.hashApiKey)(apiKey);
        // Add to new format with metadata
        const apiKeyHashes = user.get('apiKeyHashes') ?? [];
        apiKeyHashes.push({
            hash: hashedApiKey,
            createdAt: new Date(),
            lastUsedAt: null
        });
        user.set('apiKeyHashes', apiKeyHashes);
        await user.save();
        res.json({
            success: true,
            data: { apiKey }
        });
    }
    catch (error) {
        next(error);
    }
});
/**
 * Validates JWT configuration and returns the secret.
 * Throws AppError if configuration is invalid.
 */
function validateJwtConfig() {
    const secret = config_1.config.auth?.jwtSecret;
    if (!secret) {
        logger_1.logger.error('JWT secret not configured');
        throw new errorHandler_1.AppError('Authentication service configuration error', 500, 'AUTH_CONFIG_ERROR');
    }
    return secret;
}
exports.default = router;
//# sourceMappingURL=auth.js.map