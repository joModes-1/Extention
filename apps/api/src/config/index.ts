import { Config } from '@ai-validator/shared/types';

type NodeEnv = 'development' | 'production' | 'test';
const validEnvs: NodeEnv[] = ['development', 'production', 'test'];
const rawEnv = process.env.NODE_ENV || 'development';
const env: NodeEnv = validEnvs.includes(rawEnv as NodeEnv) ? (rawEnv as NodeEnv) : 'development';

type ConfigEnv = 'development' | 'staging' | 'production';
const configEnv: ConfigEnv = env === 'test' ? 'development' : env as ConfigEnv;

// CORS: empty array makes cors() reflect every Origin with credentials — worst possible config.
// Throw in production if unset; use sensible dev defaults otherwise.
const parseCorsOrigins = (): string[] => {
  if (process.env.CORS_ORIGINS) {
    return process.env.CORS_ORIGINS.split(',').map(o => o.trim()).filter(Boolean);
  }
  if (env === 'production') {
    throw new Error('[STARTUP] CORS_ORIGINS must be configured in production');
  }
  return ['http://localhost:3000', 'http://localhost:3002'];
};

export const config: Config = {
  env: configEnv,
  // Default 3000 — matches render.yaml, README, and dashboard NEXT_PUBLIC_API_URL default.
  port: parseInt(process.env.PORT || '3000'),
  api: {
    baseUrl: process.env.API_BASE_URL || 'http://localhost:3000',
    version: process.env.API_VERSION || 'v1',
    corsOrigins: parseCorsOrigins()
  },
  auth: {
    // Require JWT_SECRET unconditionally — a known committed default allows token forgery in any env.
    jwtSecret: (() => {
      const secret = process.env.JWT_SECRET;
      if (!secret || secret.length < 32) {
        throw new Error('JWT_SECRET must be set and at least 32 characters (all environments)');
      }
      return secret;
    })(),
    jwtExpiry: process.env.JWT_EXPIRY || '30m',
    refreshExpiry: process.env.REFRESH_EXPIRY || '7d'
  },
  database: {
    mongoUri: (() => {
      const uri = process.env.MONGODB_URI;
      if (!uri && env === 'production') {
        throw new Error('MONGODB_URI must be set in production');
      }
      return uri || 'mongodb://localhost:27017/ai_validator';
    })(),
    dbName: process.env.DB_NAME || 'ai_validator'
  },
  queue: {
    // Accept QUEUE_CONCURRENCY or AGENDA_CONCURRENCY; default 5 matches all deployment configs.
    concurrency: parseInt(process.env.QUEUE_CONCURRENCY || process.env.AGENDA_CONCURRENCY || '5'),
    maxJobs: parseInt(process.env.MAX_JOBS || '100'),
    retryAttempts: parseInt(process.env.RETRY_ATTEMPTS || '3')
  },
  ai: {
    anthropic: process.env.ANTHROPIC_API_KEY ? {
      apiKey: process.env.ANTHROPIC_API_KEY,
      model: process.env.ANTHROPIC_MODEL || 'claude-3-opus-20240229'
    } : undefined,
    
  },
  rateLimits: {
    free: {
      rpm: parseInt(process.env.RATE_LIMIT_FREE || '10'),
      burst: parseInt(process.env.RATE_LIMIT_FREE || '10') * 2
    },
    pro: {
      rpm: parseInt(process.env.RATE_LIMIT_PRO || '60'),
      burst: parseInt(process.env.RATE_LIMIT_PRO || '60') * 2
    },
    team: {
      rpm: parseInt(process.env.RATE_LIMIT_TEAM || '120'),
      burst: parseInt(process.env.RATE_LIMIT_TEAM || '120') * 2
    },
    enterprise: {
      rpm: parseInt(process.env.RATE_LIMIT_ENTERPRISE || '500'),
      burst: parseInt(process.env.RATE_LIMIT_ENTERPRISE || '500') * 2
    }
  },
  cache: {
    ttl: {
      default: parseInt(process.env.CACHE_TTL_DEFAULT || '86400'),
      security: parseInt(process.env.CACHE_TTL_SECURITY || '7200'),
      ai: parseInt(process.env.CACHE_TTL_AI || '21600')
    }
  },
  features: {
    aiValidation: true,
    batchValidation: true,
    realtimeUpdates: true,
    selfHosting: true
  }
};
