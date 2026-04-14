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

const router: ReturnType<typeof Router> = Router();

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
  organization: z.string().optional()
});

router.post('/register', validateRequest(registerSchema), async (req, res, next) => {
  try {
    const { email, password, organization } = req.body;

    // Check if user exists
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      throw new AppError('User already exists', 409, 'USER_EXISTS');
    }

    // Create user
    const user = new User({
      email,
      password,
      orgId: organization
    });

    // Generate API key - FIX: Use secure generation and hash for storage
    const apiKey = generateApiKey();
    const hashedApiKey = hashApiKey(apiKey);
    // Store both hashed key and metadata for new format
    (user as any).apiKeyHashes = [{ 
      hash: hashedApiKey, 
      createdAt: new Date(),
      lastUsedAt: null 
    }];
    // Keep legacy array for backward compatibility during migration
    user.apiKeys = [];

    await user.save();

    // FIX: Validate JWT configuration
    const jwtSecret = validateJwtConfig();
    
    const accessToken = sign(
      { sub: user.id, email: user.email, plan: user.plan },
      jwtSecret,
      { expiresIn: config.auth?.jwtExpiry || '15m' } as SignOptions
    );

    const refreshToken = sign(
      { sub: user.id, type: 'refresh' },
      jwtSecret,
      { expiresIn: config.auth?.refreshExpiry || '7d' } as SignOptions
    );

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
  } catch (error) {
    next(error);
  }
});

// Login
router.post('/login', validateRequest(LoginRequestSchema), async (req, res, next) => {
  try {
    const { email, password } = req.body;

    // Find user
    const user = await User.findOne({ email });
    if (!user) {
      throw new AppError('Invalid credentials', 401, 'INVALID_CREDENTIALS');
    }

    // Check password
    const isValid = await user.comparePassword(password);
    if (!isValid) {
      throw new AppError('Invalid credentials', 401, 'INVALID_CREDENTIALS');
    }

    // FIX: Validate JWT configuration
    const jwtSecret = validateJwtConfig();
    
    const accessToken = sign(
      { sub: user.id, email: user.email, plan: user.plan },
      jwtSecret,
      { expiresIn: config.auth?.jwtExpiry || '15m' } as SignOptions
    );

    const refreshToken = sign(
      { sub: user.id, type: 'refresh' },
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
          name: user.get('name')
        }
      }
    });
  } catch (error) {
    next(error);
  }
});

// Refresh token
router.post('/refresh', validateRequest(RefreshTokenSchema), async (req, res, next) => {
  try {
    const { refreshToken } = req.body;
    // FIX: Validate JWT configuration
    const jwtSecret = validateJwtConfig();

    // Verify refresh token
    interface TokenPayload {
      sub: string;
      type: string;
    }
    const decoded = verify(refreshToken, jwtSecret) as TokenPayload;
    
    if (decoded.type !== 'refresh') {
      throw new AppError('Invalid refresh token', 401, 'INVALID_TOKEN');
    }

    // Get user
    const user = await User.findById(decoded.sub);
    if (!user) {
      throw new AppError('User not found', 401, 'USER_NOT_FOUND');
    }

    // Generate new access token
    const accessToken = sign(
      { sub: user.id, email: user.email, plan: user.plan },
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

      // FIX: Use set() for type-safe assignment - pre-save hook will hash
      user.set('password', newPassword);
      await user.save();

      res.json({
        success: true
      });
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

// Generate new API key
router.post('/api-key', authenticate, async (req: AuthRequest, res, next) => {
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

    // FIX: Generate secure API key and store hash only
    const apiKey = generateApiKey();
    const hashedApiKey = hashApiKey(apiKey);
    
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
