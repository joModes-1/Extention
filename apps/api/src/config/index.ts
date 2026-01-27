import { Config } from '@ai-validator/shared/types';

export const config: Config = {
  env: (process.env.NODE_ENV as any) || 'development',
  port: parseInt(process.env.PORT || '3001'),
  api: {
    baseUrl: process.env.API_BASE_URL || 'http://localhost:3001',
    version: process.env.API_VERSION || 'v1',
    corsOrigins: process.env.CORS_ORIGINS?.split(',') || ['http://localhost:3000']
  },
  auth: {
    jwtSecret: process.env.JWT_SECRET || 'default-secret-change-this',
    jwtExpiry: process.env.JWT_EXPIRY || '30m',
    refreshExpiry: process.env.REFRESH_EXPIRY || '7d'
  },
  database: {
    mongoUri: process.env.MONGODB_URI || 'mongodb://localhost:27017/ai_validator',
    dbName: process.env.DB_NAME || 'ai_validator'
  },
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379'),
    password: process.env.REDIS_PASSWORD,
    db: parseInt(process.env.REDIS_DB || '0')
  },
  queue: {
    concurrency: parseInt(process.env.QUEUE_CONCURRENCY || '5'),
    maxJobs: parseInt(process.env.MAX_JOBS || '100'),
    retryAttempts: parseInt(process.env.RETRY_ATTEMPTS || '3')
  },
  ai: {
    openai: process.env.OPENAI_API_KEY ? {
      apiKey: process.env.OPENAI_API_KEY,
      model: process.env.OPENAI_MODEL || 'gpt-4-turbo-preview',
      maxTokens: parseInt(process.env.OPENAI_MAX_TOKENS || '2000'),
      temperature: parseFloat(process.env.OPENAI_TEMPERATURE || '0.3')
    } : undefined,
    anthropic: process.env.ANTHROPIC_API_KEY ? {
      apiKey: process.env.ANTHROPIC_API_KEY,
      model: process.env.ANTHROPIC_MODEL || 'claude-3-opus-20240229'
    } : undefined,
    gemini: process.env.GEMINI_API_KEY ? {
      apiKey: process.env.GEMINI_API_KEY,
      model: process.env.GEMINI_MODEL || 'gemini-pro'
    } : undefined,
    groq: process.env.GROQ_API_KEY ? {
      apiKey: process.env.GROQ_API_KEY,
      model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
      maxTokens: parseInt(process.env.GROQ_MAX_TOKENS || '4000'),
      temperature: parseFloat(process.env.GROQ_TEMPERATURE || '0.3')
    } : undefined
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
    aiValidation: process.env.FEATURE_AI_VALIDATION === 'true',
    batchValidation: process.env.FEATURE_BATCH_VALIDATION === 'true',
    realtimeUpdates: process.env.FEATURE_REALTIME_UPDATES === 'true',
    selfHosting: process.env.FEATURE_SELF_HOSTING === 'true'
  }
};
