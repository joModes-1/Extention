"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const jsonwebtoken_1 = require("jsonwebtoken");
const crypto_1 = __importDefault(require("crypto"));
const zod_1 = require("zod");
const User_1 = require("../models/User");
const config_1 = require("../config");
const validation_1 = require("../middleware/validation");
const errorHandler_1 = require("../middleware/errorHandler");
const auth_1 = require("../middleware/auth");
const types_1 = require("@ai-validator/shared/types");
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
// Register
const registerSchema = zod_1.z.object({
    email: zod_1.z.string().email(),
    password: zod_1.z.string().min(8),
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
        // Generate API key
        const apiKey = `sk_${crypto_1.default.randomBytes(32).toString('hex')}`;
        user.apiKeys = [apiKey];
        await user.save();
        // Generate tokens
        const jwtSecret = config_1.config.auth.jwtSecret;
        const accessToken = (0, jsonwebtoken_1.sign)({ sub: user.id, email: user.email, plan: user.plan }, jwtSecret, { expiresIn: config_1.config.auth.jwtExpiry });
        const refreshToken = (0, jsonwebtoken_1.sign)({ sub: user.id, type: 'refresh' }, jwtSecret, { expiresIn: config_1.config.auth.refreshExpiry });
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
                    name: user.name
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
        // Generate tokens
        const jwtSecret = config_1.config.auth.jwtSecret;
        const accessToken = (0, jsonwebtoken_1.sign)({ sub: user.id, email: user.email, plan: user.plan }, jwtSecret, { expiresIn: config_1.config.auth.jwtExpiry });
        const refreshToken = (0, jsonwebtoken_1.sign)({ sub: user.id, type: 'refresh' }, jwtSecret, { expiresIn: config_1.config.auth.refreshExpiry });
        res.json({
            success: true,
            data: {
                accessToken,
                refreshToken,
                user: {
                    id: user.id,
                    email: user.email,
                    plan: user.plan,
                    name: user.name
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
        const jwtSecret = config_1.config.auth.jwtSecret;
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
        const user = await User_1.User.findById(req.user.id);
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
        const user = await User_1.User.findById(req.user.id);
        if (!user) {
            throw new errorHandler_1.AppError('User not found', 404, 'USER_NOT_FOUND');
        }
        user.name = req.body.name;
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
        const user = await User_1.User.findById(req.user.id);
        if (!user) {
            throw new errorHandler_1.AppError('User not found', 404, 'USER_NOT_FOUND');
        }
        const isValid = await user.comparePassword(currentPassword);
        if (!isValid) {
            throw new errorHandler_1.AppError('Invalid current password', 400, 'INVALID_PASSWORD');
        }
        user.password = newPassword;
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
        const user = await User_1.User.findById(req.user.id);
        if (!user) {
            throw new errorHandler_1.AppError('User not found', 404, 'USER_NOT_FOUND');
        }
        res.json({
            success: true,
            data: {
                preferences: user.preferences ?? {}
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
        const user = await User_1.User.findById(req.user.id);
        if (!user) {
            throw new errorHandler_1.AppError('User not found', 404, 'USER_NOT_FOUND');
        }
        const prefs = user.preferences ?? {};
        const current = prefs.notifications ?? {};
        const nextPrefs = {
            ...current,
            ...req.body
        };
        user.preferences = {
            ...prefs,
            notifications: nextPrefs
        };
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
        const user = await User_1.User.findById(req.user.id);
        if (!user) {
            throw new errorHandler_1.AppError('User not found', 404, 'USER_NOT_FOUND');
        }
        const apiKey = `sk_${crypto_1.default.randomBytes(32).toString('hex')}`;
        user.apiKeys.push(apiKey);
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
exports.default = router;
//# sourceMappingURL=auth.js.map