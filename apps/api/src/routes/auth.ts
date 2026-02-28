import { Router } from 'express';
import { sign, verify, type Secret, type SignOptions } from 'jsonwebtoken';
import crypto from 'crypto';
import { z } from 'zod';
import { User } from '../models/User';
import { config } from '../config';
import { validateRequest } from '../middleware/validation';
import { AppError } from '../middleware/errorHandler';
import { authenticate, AuthRequest } from '../middleware/auth';
import { LoginRequestSchema, RefreshTokenSchema } from '@ai-validator/shared/types';

const router: ReturnType<typeof Router> = Router();

// Register
const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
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

    // Generate API key
    const apiKey = `sk_${crypto.randomBytes(32).toString('hex')}`;
    user.apiKeys = [apiKey];

    await user.save();

    // Generate tokens
    const jwtSecret: Secret = config.auth.jwtSecret;
    const accessToken = sign(
      { sub: user.id, email: user.email, plan: user.plan },
      jwtSecret,
      { expiresIn: config.auth.jwtExpiry } as SignOptions
    );

    const refreshToken = sign(
      { sub: user.id, type: 'refresh' },
      jwtSecret,
      { expiresIn: config.auth.refreshExpiry } as SignOptions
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
          plan: user.plan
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

    // Generate tokens
    const jwtSecret: Secret = config.auth.jwtSecret;
    const accessToken = sign(
      { sub: user.id, email: user.email, plan: user.plan },
      jwtSecret,
      { expiresIn: config.auth.jwtExpiry } as SignOptions
    );

    const refreshToken = sign(
      { sub: user.id, type: 'refresh' },
      jwtSecret,
      { expiresIn: config.auth.refreshExpiry } as SignOptions
    );

    res.json({
      success: true,
      data: {
        accessToken,
        refreshToken,
        user: {
          id: user.id,
          email: user.email,
          plan: user.plan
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
    const jwtSecret: Secret = config.auth.jwtSecret;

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
    const user = await User.findById(req.user!.id);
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

// Generate new API key
router.post('/api-key', authenticate, async (req: AuthRequest, res, next) => {
  try {
    const user = await User.findById(req.user!.id);
    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    const apiKey = `sk_${crypto.randomBytes(32).toString('hex')}`;
    user.apiKeys!.push(apiKey);
    await user.save();

    res.json({
      success: true,
      data: { apiKey }
    });
  } catch (error) {
    next(error);
  }
});

export default router;
