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
const logger_1 = require("../config/logger");
const validation_1 = require("../middleware/validation");
const errorHandler_1 = require("../middleware/errorHandler");
const auth_1 = require("../middleware/auth");
const types_1 = require("@ai-validator/shared/types");
const crypto_2 = require("../utils/crypto");
const CreditService_1 = require("../services/CreditService");
const EmailService_1 = require("../services/EmailService");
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
    organization: zod_1.z.string().optional(),
    machineId: zod_1.z.string().optional()
});
router.post('/register', (0, validation_1.validateRequest)(registerSchema), async (req, res, next) => {
    try {
        const { email, password, organization, machineId } = req.body;
        // Check if user exists
        const existingUser = await User_1.User.findOne({ email });
        if (existingUser) {
            throw new errorHandler_1.AppError('User already exists', 409, 'USER_EXISTS');
        }
        // Generate 6-digit verification code
        const verificationCode = Math.floor(100000 + Math.random() * 900000).toString();
        const verificationExpiry = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes
        const user = new User_1.User({
            email,
            password,
            orgId: organization,
            emailVerified: false,
            emailVerificationCode: verificationCode,
            emailVerificationExpiry: verificationExpiry,
            registeredMachineId: machineId
                ? crypto_1.default.createHash('sha256').update(machineId).digest('hex')
                : null
        });
        const apiKey = (0, crypto_2.generateApiKey)();
        const hashedApiKey = (0, crypto_2.hashApiKey)(apiKey);
        user.apiKeyHashes = [{ hash: hashedApiKey, createdAt: new Date(), lastUsedAt: null }];
        user.apiKeys = [];
        await user.save();
        await CreditService_1.CreditService.initializeUser(user.id, user.plan);
        // Send verification email (non-blocking — user registered regardless)
        EmailService_1.EmailService.sendVerificationCode(email, verificationCode).catch((err) => logger_1.logger.error('Failed to send verification email', { email, err }));
        res.status(201).json({
            success: true,
            data: {
                emailVerificationRequired: true,
                email: user.email,
                message: 'Account created. Check your email for a 6-digit verification code.'
            }
        });
    }
    catch (error) {
        next(error);
    }
});
// Verify email
router.post('/verify-email', async (req, res, next) => {
    try {
        const { email, code } = req.body;
        if (!email || !code) {
            throw new errorHandler_1.AppError('Email and code are required', 400, 'VALIDATION_ERROR');
        }
        const user = await User_1.User.findOne({ email: email.toLowerCase().trim() });
        if (!user) {
            throw new errorHandler_1.AppError('Invalid verification code', 400, 'INVALID_CODE');
        }
        if (user.emailVerified) {
            throw new errorHandler_1.AppError('Email already verified', 400, 'ALREADY_VERIFIED');
        }
        const storedCode = user.emailVerificationCode;
        const expiry = user.emailVerificationExpiry;
        if (!storedCode || storedCode !== String(code).trim()) {
            throw new errorHandler_1.AppError('Invalid verification code', 400, 'INVALID_CODE');
        }
        if (!expiry || new Date() > expiry) {
            throw new errorHandler_1.AppError('Verification code has expired. Request a new one.', 400, 'CODE_EXPIRED');
        }
        user.emailVerified = true;
        user.emailVerificationCode = null;
        user.emailVerificationExpiry = null;
        await user.save();
        const jwtSecret = validateJwtConfig();
        const accessToken = (0, jsonwebtoken_1.sign)({ sub: user.id, email: user.email, plan: user.plan, role: user.role }, jwtSecret, { expiresIn: config_1.config.auth?.jwtExpiry || '15m' });
        const refreshToken = (0, jsonwebtoken_1.sign)({ sub: user.id, type: 'refresh' }, jwtSecret, { expiresIn: config_1.config.auth?.refreshExpiry || '7d' });
        // Retrieve the plain API key that was generated at registration — not stored, so issue a new one
        const apiKey = (0, crypto_2.generateApiKey)();
        const hashedApiKey = (0, crypto_2.hashApiKey)(apiKey);
        const apiKeyHashes = user.apiKeyHashes ?? [];
        apiKeyHashes.push({ hash: hashedApiKey, createdAt: new Date(), lastUsedAt: null });
        user.apiKeyHashes = apiKeyHashes;
        await user.save();
        res.json({
            success: true,
            data: {
                accessToken,
                refreshToken,
                apiKey,
                user: { id: user.id, email: user.email, plan: user.plan, role: user.role }
            }
        });
    }
    catch (error) {
        next(error);
    }
});
// Resend verification code
router.post('/resend-verification', async (req, res, next) => {
    try {
        const { email } = req.body;
        if (!email)
            throw new errorHandler_1.AppError('Email is required', 400, 'VALIDATION_ERROR');
        const user = await User_1.User.findOne({ email: email.toLowerCase().trim() });
        if (!user) {
            // Don't reveal whether user exists
            res.json({ success: true, data: { message: 'If that email is registered, a new code has been sent.' } });
            return;
        }
        if (user.emailVerified) {
            throw new errorHandler_1.AppError('Email already verified', 400, 'ALREADY_VERIFIED');
        }
        const newCode = Math.floor(100000 + Math.random() * 900000).toString();
        user.emailVerificationCode = newCode;
        user.emailVerificationExpiry = new Date(Date.now() + 15 * 60 * 1000);
        await user.save();
        EmailService_1.EmailService.sendVerificationCode(email, newCode).catch((err) => logger_1.logger.error('Failed to resend verification email', { email, err }));
        res.json({ success: true, data: { message: 'A new verification code has been sent to your email.' } });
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
        const isValid = await user.comparePassword(password);
        if (!isValid) {
            throw new errorHandler_1.AppError('Invalid credentials', 401, 'INVALID_CREDENTIALS');
        }
        if (!user.emailVerified) {
            // Resend a fresh code so they can verify
            const newCode = Math.floor(100000 + Math.random() * 900000).toString();
            user.emailVerificationCode = newCode;
            user.emailVerificationExpiry = new Date(Date.now() + 15 * 60 * 1000);
            await user.save();
            EmailService_1.EmailService.sendVerificationCode(user.email, newCode).catch(() => { });
            res.status(403).json({
                success: false,
                error: {
                    code: 'EMAIL_NOT_VERIFIED',
                    message: 'Please verify your email. A new code has been sent.'
                }
            });
            return;
        }
        // Machine ID check — only when logging in from the extension.
        // Skipped in development so multiple accounts can be tested freely.
        const machineId = req.body?.machineId;
        const isDev = process.env.NODE_ENV === 'development';
        if (machineId && !isDev) {
            const machineHash = crypto_1.default.createHash('sha256').update(String(machineId)).digest('hex');
            const existingMachine = user.registeredMachineId ?? null;
            if (existingMachine && existingMachine !== machineHash) {
                res.status(403).json({
                    success: false,
                    error: {
                        code: 'MACHINE_MISMATCH',
                        message: 'This account is already linked to a different device.'
                    }
                });
                return;
            }
            if (!existingMachine) {
                const takenByOther = await User_1.User.findOne({
                    registeredMachineId: machineHash,
                    _id: { $ne: user._id }
                });
                if (takenByOther) {
                    res.status(403).json({
                        success: false,
                        error: {
                            code: 'MACHINE_ALREADY_REGISTERED',
                            message: 'Another account is already linked to this device.'
                        }
                    });
                    return;
                }
                user.registeredMachineId = machineHash;
                await user.save();
            }
        }
        const jwtSecret = validateJwtConfig();
        const accessToken = (0, jsonwebtoken_1.sign)({ sub: user.id, email: user.email, plan: user.plan, role: user.role }, jwtSecret, { expiresIn: config_1.config.auth?.jwtExpiry || '15m' });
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
                    role: user.role,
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
        const accessToken = (0, jsonwebtoken_1.sign)({ sub: user.id, email: user.email, plan: user.plan, role: user.role }, jwtSecret, { expiresIn: config_1.config.auth.jwtExpiry });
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
// Bind extension machine to account (called after browser OAuth login)
router.post('/bind-machine', auth_1.authenticate, async (req, res, next) => {
    try {
        const { machineId } = req.body;
        if (!machineId) {
            res.json({ success: true });
            return;
        }
        const userId = req.user?.id;
        if (!userId)
            throw new errorHandler_1.AppError('User not authenticated', 401, 'AUTH_REQUIRED');
        const user = await User_1.User.findById(userId);
        if (!user)
            throw new errorHandler_1.AppError('User not found', 404, 'USER_NOT_FOUND');
        if (process.env.NODE_ENV === 'development') {
            res.json({ success: true });
            return;
        }
        const machineHash = crypto_1.default.createHash('sha256').update(String(machineId)).digest('hex');
        const existingMachine = user.registeredMachineId ?? null;
        if (existingMachine && existingMachine !== machineHash) {
            res.status(403).json({
                success: false,
                error: { code: 'MACHINE_MISMATCH', message: 'This account is already linked to a different device.' }
            });
            return;
        }
        if (!existingMachine) {
            const takenByOther = await User_1.User.findOne({
                registeredMachineId: machineHash,
                _id: { $ne: user._id }
            });
            if (takenByOther) {
                res.status(403).json({
                    success: false,
                    error: { code: 'MACHINE_ALREADY_REGISTERED', message: 'Another account is already linked to this device.' }
                });
                return;
            }
            user.registeredMachineId = machineHash;
            await user.save();
        }
        res.json({ success: true });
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
        const apiKey = (0, crypto_2.generateApiKey)();
        const hashedApiKey = (0, crypto_2.hashApiKey)(apiKey);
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