import { Config } from '@ai-validator/shared/types';

// MAJOR FIX #93: Strict NODE_ENV validation with proper typing
type NodeEnv = 'development' | 'production' | 'test';
const validEnvs: NodeEnv[] = ['development', 'production', 'test'];
const rawEnv = process.env.NODE_ENV || 'development';
const env: NodeEnv = validEnvs.includes(rawEnv as NodeEnv) ? (rawEnv as NodeEnv) : 'development';

// Config.env only accepts 'development' | 'staging' | 'production' — map 'test' to 'development'
type ConfigEnv = 'development' | 'staging' | 'production';
const configEnv: ConfigEnv = env === 'test' ? 'development' : env as ConfigEnv;

// MAJOR FIX #95: Production safety check for critical configuration
if (env === 'production') {
  // Validate required production config
  if (!process.env.MONGODB_URI) {
    console.warn('[CONFIG WARNING] MONGODB_URI not set in production - using localhost fallback (NOT RECOMMENDED)');
  }
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    throw new Error('[CONFIG ERROR] JWT_SECRET must be at least 32 characters in production');
  }
}

// MAJOR FIX #94: CORS origins validation
const parseCorsOrigins = (): string[] => {
  if (process.env.CORS_ORIGINS) {
    return process.env.CORS_ORIGINS.split(',').map(o => o.trim()).filter(Boolean);
  }
  // In production, don't default to localhost - require explicit configuration
  if (env === 'production') {
    console.warn('[CONFIG WARNING] CORS_ORIGINS not set in production - this may cause CORS issues');
    return []; // Empty array means no cross-origin allowed
  }
  return ['http://localhost:3000'];
};

export const config: Config = {
  env: configEnv,
  port: parseInt(process.env.PORT || '3001'),
  api: {
    baseUrl: process.env.API_BASE_URL || 'http://localhost:3001',
    version: process.env.API_VERSION || 'v1',
    corsOrigins: parseCorsOrigins()
  },
  auth: {
    // CRITICAL FIX #92: Require JWT_SECRET in production, no default
    jwtSecret: (() => {
      const secret = process.env.JWT_SECRET;
      if (!secret && process.env.NODE_ENV === 'production') {
        throw new Error('JWT_SECRET environment variable is required in production');
      }
      return secret || 'development-only-default-secret-min-32-chars-long';
    })(),
    jwtExpiry: process.env.JWT_EXPIRY || '30m',
    refreshExpiry: process.env.REFRESH_EXPIRY || '7d'
  },
  database: {
    mongoUri: process.env.MONGODB_URI || 'mongodb://localhost:27017/ai_validator',
    dbName: process.env.DB_NAME || 'ai_validator'
  },
  redis: {
    // Use .env values directly for Redis Cloud connection
    host: process.env.REDIS_HOST || 'redis-15687.crce214.us-east-1-3.ec2.cloud.redislabs.com',
    port: parseInt(process.env.REDIS_PORT || '15687'),
    password: process.env.REDIS_PASSWORD || 'H2o685C6Kx6XLsHMIIpyEbsUxTwMSUGr',
    db: parseInt(process.env.REDIS_DB || '0')
  },
  queue: {
    concurrency: parseInt(process.env.QUEUE_CONCURRENCY || '50'),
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
