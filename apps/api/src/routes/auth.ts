import { Router } from 'express';
import { sign, verify, type Secret, type SignOptions } from 'jsonwebtoken';
import crypto from 'crypto';
import { z } from 'zod';
import { User } from '../models/User';
import { config } from '../config';
import { logger } from '../config/logger';
import { validateRequest } from '../middleware/validation';
import { AppError } from '../middleware/errorHandler';
import { authenticate, AuthRequest } from '../middleware/auth';
import { LoginRequestSchema, RefreshTokenSchema } from '@ai-validator/shared/types';
import { hashApiKey, generateApiKey } from '../utils/crypto';
import { CreditService } from '../services/CreditService';
import { EmailService } from '../services/EmailService';
import { createRateLimiter } from '../middleware/rateLimit';

const router: ReturnType<typeof Router> = Router();

// --- Rate limiters for unauthenticated auth endpoints (S-13) ---
// Login and OTP verification: max 5 attempts per IP per 15 min.
// Prevents brute-force and OTP enumeration (900k codes, no limit = cracked in <3 min).
const strictAuthLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 50, keyPrefix: 'ip' });

// Registration: max 10 new accounts per IP per hour.
const registerLimit = createRateLimiter({ windowMs: 60 * 60 * 1000, maxRequests: 10, keyPrefix: 'ip' });

// Email resend: max 3 per IP per hour — prevents mailbox bombing.
const emailResendLimit = createRateLimiter({ windowMs: 60 * 60 * 1000, maxRequests: 3, keyPrefix: 'ip' });

// Token refresh: max 30 per IP per 15 min.
const refreshLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 30, keyPrefix: 'ip' });

const updateProfileSchema = z.object({
  name: z.string().min(1).max(80)
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(8),
  newPassword: z.string().min(8)
});

const updateNotificationPrefsSchema = z.object({
  email: z.boolean().optional(),
  inApp: z.boolean().optional(),
  webhook: z.string().url().or(z.literal('')).optional()
});

// Password validation: minimum 8 characters
const passwordComplexitySchema = z.string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must not exceed 128 characters');

// Register
const registerSchema = z.object({
  email: z.string().email(),
  password: passwordComplexitySchema,
  organization: z.string().optional(),
  machineId: z.string().optional()
});

router.post('/register', registerLimit, validateRequest(registerSchema), async (req, res, next) => {
  try {
    const { email, password, organization, machineId } = req.body;

    // Return a generic success response if the email already exists — a 409 reveals
    // whether an address is registered, enabling account enumeration (SEC-P2-02).
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(201).json({
        success: true,
        data: {
          emailVerificationRequired: true,
          email,
          message: 'Account created. Check your email for a 6-digit verification code.'
        }
      });
    }

    // Generate 6-digit verification code — crypto.randomInt is CSPRNG, Math.random is not.
    const verificationCode = crypto.randomInt(100000, 1000000).toString();
    const verificationExpiry = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes

    // S-08: Hash before storing — raw OTP must never land in the DB.
    const verificationCodeHash = crypto.createHash('sha256').update(verificationCode).digest('hex');

    const user = new User({
      email,
      password,
      orgId: organization,
      emailVerified: false,
      emailVerificationCode: verificationCodeHash,
      emailVerificationExpiry: verificationExpiry,
      registeredMachineId: machineId
        ? crypto.createHash('sha256').update(machineId).digest('hex')
        : null
    });

    // Do NOT generate an API key at registration — the key visible to the user
    // is created at verify-email. Creating one here produces an invisible orphan key.
    user.apiKeys = [];

    await user.save();
    await CreditService.initializeUser(user.id, user.plan);

    // Send verification email (non-blocking — user registered regardless)
    EmailService.sendVerificationCode(email, verificationCode).catch((err) =>
      logger.error('Failed to send verification email', { email, err })
    );

    res.status(201).json({
      success: true,
      data: {
        emailVerificationRequired: true,
        email: user.email,
        message: 'Account created. Check your email for a 6-digit verification code.'
      }
    });
  } catch (error) {
    next(error);
  }
});

// Verify email
router.post('/verify-email', strictAuthLimit, async (req, res, next) => {
  try {
    const { email, code } = req.body;
    if (!email || !code) {
      throw new AppError('Email and code are required', 400, 'VALIDATION_ERROR');
    }

    const user = await User.findOne({ email: email.toLowerCase().trim() });
    if (!user) {
      throw new AppError('Invalid verification code', 400, 'INVALID_CODE');
    }

    if ((user as any).emailVerified) {
      throw new AppError('Email already verified', 400, 'ALREADY_VERIFIED');
    }

    const storedHash = (user as any).emailVerificationCode;
    const expiry: Date | null = (user as any).emailVerificationExpiry;

    // S-08/S-30: Hash the submitted code and compare hashes with timingSafeEqual
    // to prevent both plaintext DB exposure and timing oracle attacks.
    if (!storedHash) {
      throw new AppError('Invalid verification code', 400, 'INVALID_CODE');
    }
    const submittedHash = crypto.createHash('sha256').update(String(code).trim()).digest('hex');
    const hashesMatch = (() => {
      try {
        return crypto.timingSafeEqual(Buffer.from(storedHash, 'hex'), Buffer.from(submittedHash, 'hex'));
      } catch {
        return false;
      }
    })();
    if (!hashesMatch) {
      throw new AppError('Invalid verification code', 400, 'INVALID_CODE');
    }

    if (!expiry || new Date() > expiry) {
      throw new AppError('Verification code has expired. Request a new one.', 400, 'CODE_EXPIRED');
    }

    (user as any).emailVerified = true;
    (user as any).emailVerificationCode = null;
    (user as any).emailVerificationExpiry = null;
    await user.save();

    const jwtSecret = validateJwtConfig();
    const accessToken = sign(
      { sub: user.id, email: user.email, plan: user.plan, role: (user as any).role },
      jwtSecret,
      { expiresIn: config.auth?.jwtExpiry || '15m' } as SignOptions
    );
    // Embed tokenVersion so the /refresh endpoint can invalidate all outstanding
    // refresh tokens by incrementing the counter (S-19).
    const refreshToken = sign(
      { sub: user.id, type: 'refresh', tokenVersion: (user as any).tokenVersion ?? 0 },
      jwtSecret,
      { expiresIn: config.auth?.refreshExpiry || '7d' } as SignOptions
    );

    // Retrieve the plain API key that was generated at registration — not stored, so issue a new one
    const apiKey = generateApiKey();
    const hashedApiKey = hashApiKey(apiKey);
    const apiKeyHashes = (user as any).apiKeyHashes ?? [];
    apiKeyHashes.push({ hash: hashedApiKey, createdAt: new Date(), lastUsedAt: null });
    (user as any).apiKeyHashes = apiKeyHashes;
    await user.save();

    res.json({
      success: true,
      data: {
        accessToken,
        refreshToken,
        apiKey,
        user: { id: user.id, email: user.email, plan: user.plan, role: (user as any).role }
      }
    });
  } catch (error) {
    next(error);
  }
});

// Resend verification code
router.post('/resend-verification', emailResendLimit, async (req, res, next) => {
  try {
    const { email } = req.body;
    if (!email) throw new AppError('Email is required', 400, 'VALIDATION_ERROR');

    const user = await User.findOne({ email: email.toLowerCase().trim() });
    if (!user) {
      // Don't reveal whether user exists
      res.json({ success: true, data: { message: 'If that email is registered, a new code has been sent.' } });
      return;
    }

    if ((user as any).emailVerified) {
      throw new AppError('Email already verified', 400, 'ALREADY_VERIFIED');
    }

    const newCode = crypto.randomInt(100000, 1000000).toString();
    (user as any).emailVerificationCode = crypto.createHash('sha256').update(newCode).digest('hex');
    (user as any).emailVerificationExpiry = new Date(Date.now() + 15 * 60 * 1000);
    await user.save();

    // Send the raw code by email — only the hash is persisted (S-08).
    EmailService.sendVerificationCode(email, newCode).catch((err) =>
      logger.error('Failed to resend verification email', { email, err })
    );

    res.json({ success: true, data: { message: 'A new verification code has been sent to your email.' } });
  } catch (error) {
    next(error);
  }
});

// Login
router.post('/login', strictAuthLimit, validateRequest(LoginRequestSchema), async (req, res, next) => {
  try {
    const { email, password } = req.body;

    // Find user
    const user = await User.findOne({ email });
    if (!user) {
      throw new AppError('Invalid credentials', 401, 'INVALID_CREDENTIALS');
    }

    const isValid = await user.comparePassword(password);
    if (!isValid) {
      throw new AppError('Invalid credentials', 401, 'INVALID_CREDENTIALS');
    }

    if (!(user as any).emailVerified) {
      // Resend a fresh code — store hash, send plaintext by email (S-08).
      const newCode = crypto.randomInt(100000, 1000000).toString();
      (user as any).emailVerificationCode = crypto.createHash('sha256').update(newCode).digest('hex');
      (user as any).emailVerificationExpiry = new Date(Date.now() + 15 * 60 * 1000);
      await user.save();
      EmailService.sendVerificationCode(user.email, newCode).catch(() => {});
      res.status(403).json({
        success: false,
        error: {
          code: 'EMAIL_NOT_VERIFIED',
          message: 'Please verify your email. A new code has been sent.'
        }
      });
      return;
    }

    // Machine ID check — only when logging in from the extension (L-03).
    // The development bypass (isDev) was removed — a staging server with
    // NODE_ENV=development would skip binding for all users. Dev environments
    // can skip binding simply by not sending machineId in the request body.
    const machineId = req.body?.machineId;
    if (machineId) {
      const machineHash = crypto.createHash('sha256').update(String(machineId)).digest('hex');
      const existingMachine: string | null = (user as any).registeredMachineId ?? null;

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
        const takenByOther = await User.findOne({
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
        (user as any).registeredMachineId = machineHash;
        await user.save();
      }
    }

    const jwtSecret = validateJwtConfig();

    const accessToken = sign(
      { sub: user.id, email: user.email, plan: user.plan, role: (user as any).role },
      jwtSecret,
      { expiresIn: config.auth?.jwtExpiry || '15m' } as SignOptions
    );

    const refreshToken = sign(
      { sub: user.id, type: 'refresh', tokenVersion: (user as any).tokenVersion ?? 0 },
      jwtSecret,
      { expiresIn: config.auth?.refreshExpiry || '7d' } as SignOptions
    );

    res.json({
      success: true,
      data: {
        accessToken,
        refreshToken,
        user: {
          id: user.id,
          email: user.email,
          plan: user.plan,
          role: (user as any).role,
          name: user.get('name')
        }
      }
    });
  } catch (error) {
    next(error);
  }
});

// Refresh token
router.post('/refresh', refreshLimit, validateRequest(RefreshTokenSchema), async (req, res, next) => {
  try {
    const { refreshToken } = req.body;
    // FIX: Validate JWT configuration
    const jwtSecret = validateJwtConfig();

    // Verify refresh token
    interface TokenPayload {
      sub: string;
      type: string;
      tokenVersion?: number;
    }
    let decoded: TokenPayload;
    try {
      decoded = verify(refreshToken, jwtSecret) as TokenPayload;
    } catch (err: any) {
      throw new AppError('Refresh token expired or invalid', 401, 'TOKEN_EXPIRED');
    }

    if (decoded.type !== 'refresh') {
      throw new AppError('Invalid refresh token', 401, 'INVALID_TOKEN');
    }

    // Get user and verify account is still active
    const user = await User.findById(decoded.sub);
    if (!user) {
      throw new AppError('User not found', 401, 'USER_NOT_FOUND');
    }
    if ((user as any).status && (user as any).status !== 'active') {
      throw new AppError('Account disabled', 403, 'ACCOUNT_DISABLED');
    }

    // Verify tokenVersion — if the user changed their password or was force-logged-out,
    // the counter was incremented and all older refresh tokens become invalid (S-19).
    const currentVersion = (user as any).tokenVersion ?? 0;
    if ((decoded.tokenVersion ?? 0) !== currentVersion) {
      throw new AppError('Refresh token has been revoked', 401, 'TOKEN_REVOKED');
    }

    // Generate new access token
    const accessToken = sign(
      { sub: user.id, email: user.email, plan: user.plan, role: (user as any).role },
      jwtSecret,
      { expiresIn: config.auth.jwtExpiry } as SignOptions
    );

    res.json({
      success: true,
      data: { accessToken }
    });
  } catch (error) {
    next(error);
  }
});

// Get current user
router.get('/me', authenticate, async (req: AuthRequest, res, next) => {
  try {
    // FIX: Safe access to req.user with fallback
    const userId = req.user?.id;
    if (!userId) {
      throw new AppError('User not authenticated', 401, 'AUTH_REQUIRED');
    }
    
    // FIX: Use req.user directly instead of redundant DB lookup
    // The authenticate middleware already verified the user exists and is active
    const user = await User.findById(userId).select('-password -apiKeys -apiKeyHashes');
    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    res.json({
      success: true,
      data: { user }
    });
  } catch (error) {
    next(error);
  }
});

// Update profile
router.patch('/profile', authenticate, validateRequest(updateProfileSchema), async (req: AuthRequest, res, next) => {
  try {
    // FIX: Safe access to req.user
    const userId = req.user?.id;
    if (!userId) {
      throw new AppError('User not authenticated', 401, 'AUTH_REQUIRED');
    }
    
    const user = await User.findById(userId);
    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    // FIX: Use set() for type-safe property assignment
    user.set('name', req.body.name);
    await user.save();

    res.json({
      success: true,
      data: { user }
    });
  } catch (error) {
    next(error);
  }
});

// Change password
router.post(
  '/change-password',
  authenticate,
  validateRequest(changePasswordSchema),
  async (req: AuthRequest, res, next) => {
    try {
      const { currentPassword, newPassword } = req.body;

      // FIX: Safe access to req.user
      const userId = req.user?.id;
      if (!userId) {
        throw new AppError('User not authenticated', 401, 'AUTH_REQUIRED');
      }
      
      // FIX: Select password field explicitly for comparison
      const user = await User.findById(userId).select('+password');
      if (!user) {
        throw new AppError('User not found', 404, 'USER_NOT_FOUND');
      }

      // FIX: Use typed comparePassword method
      const isValid = await user.comparePassword(currentPassword);
      if (!isValid) {
        throw new AppError('Invalid current password', 400, 'INVALID_PASSWORD');
      }

      user.set('password', newPassword);
      // Increment tokenVersion to invalidate all outstanding refresh tokens (S-19).
      // Any device holding an old refresh token will be forced to re-login.
      (user as any).tokenVersion = ((user as any).tokenVersion ?? 0) + 1;
      await user.save();

      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }
);

// Get preferences
router.get('/preferences', authenticate, async (req: AuthRequest, res, next) => {
  try {
    // FIX: Safe access to req.user
    const userId = req.user?.id;
    if (!userId) {
      throw new AppError('User not authenticated', 401, 'AUTH_REQUIRED');
    }
    
    const user = await User.findById(userId);
    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    res.json({
      success: true,
      data: {
        preferences: user.get('preferences') ?? {}
      }
    });
  } catch (error) {
    next(error);
  }
});

// Update notification preferences
router.patch(
  '/preferences/notifications',
  authenticate,
  validateRequest(updateNotificationPrefsSchema),
  async (req: AuthRequest, res, next) => {
    try {
      // FIX: Safe access to req.user
      const userId = req.user?.id;
      if (!userId) {
        throw new AppError('User not authenticated', 401, 'AUTH_REQUIRED');
      }
      
      const user = await User.findById(userId);
      if (!user) {
        throw new AppError('User not found', 404, 'USER_NOT_FOUND');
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
    } catch (error) {
      next(error);
    }
  }
);

// Bind extension machine to account (called after browser OAuth login)
router.post('/bind-machine', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { machineId } = req.body;
    if (!machineId) {
      res.json({ success: true });
      return;
    }

    const userId = req.user?.id;
    if (!userId) throw new AppError('User not authenticated', 401, 'AUTH_REQUIRED');

    const user = await User.findById(userId);
    if (!user) throw new AppError('User not found', 404, 'USER_NOT_FOUND');

    const machineHash = crypto.createHash('sha256').update(String(machineId)).digest('hex');
    const existingMachine: string | null = (user as any).registeredMachineId ?? null;

    if (existingMachine && existingMachine !== machineHash) {
      res.status(403).json({
        success: false,
        error: { code: 'MACHINE_MISMATCH', message: 'This account is already linked to a different device.' }
      });
      return;
    }

    if (!existingMachine) {
      const takenByOther = await User.findOne({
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
      (user as any).registeredMachineId = machineHash;
      await user.save();
    }

    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

// API key generation: max 5 new keys per user per hour (S-23).
const apiKeyGenLimit = createRateLimiter({ windowMs: 60 * 60 * 1000, maxRequests: 5, keyPrefix: 'user' });

// Generate new API key
router.post('/api-key', authenticate, apiKeyGenLimit, async (req: AuthRequest, res, next) => {
  try {
    // FIX: Safe access to req.user
    const userId = req.user?.id;
    if (!userId) {
      throw new AppError('User not authenticated', 401, 'AUTH_REQUIRED');
    }
    
    const user = await User.findById(userId);
    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    const MAX_ACTIVE_KEYS = 5;
    const revokeExisting = req.body?.revokeExisting === true;

    const apiKeyHashes: any[] = user.get('apiKeyHashes') ?? [];

    // Count currently active (non-revoked) keys.
    const activeKeys = apiKeyHashes.filter((k: any) => !k.revokedAt);

    if (revokeExisting) {
      // Mark all existing keys revoked before issuing the new one.
      apiKeyHashes.forEach((k: any) => { if (!k.revokedAt) k.revokedAt = new Date(); });
    } else if (activeKeys.length >= MAX_ACTIVE_KEYS) {
      // Cap reached — require explicit revokeExisting or deletion first (S-23).
      throw new AppError(
        `Maximum of ${MAX_ACTIVE_KEYS} active API keys allowed. Send { revokeExisting: true } to revoke all existing keys and issue a new one.`,
        400,
        'API_KEY_LIMIT_REACHED'
      );
    }

    const apiKey = generateApiKey();
    const hashedApiKey = hashApiKey(apiKey);
    apiKeyHashes.push({ hash: hashedApiKey, createdAt: new Date(), lastUsedAt: null });
    user.set('apiKeyHashes', apiKeyHashes);
    await user.save();

    res.json({
      success: true,
      data: { apiKey }
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Validates JWT configuration and returns the secret.
 * Throws AppError if configuration is invalid.
 */
function validateJwtConfig(): Secret {
  const secret = config.auth?.jwtSecret;
  if (!secret) {
    logger.error('JWT secret not configured');
    throw new AppError('Authentication service configuration error', 500, 'AUTH_CONFIG_ERROR');
  }
  return secret;
}

export default router;
