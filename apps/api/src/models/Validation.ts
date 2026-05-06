import { Schema, model, Document } from 'mongoose';
import { UserPlan } from '@ai-validator/shared/types';

interface ValidationDocument extends Document {
  userId: string;
  userPlan?: UserPlan;
  workspaceId?: string;
  fileName?: string;
  fileType?: string;
  language?: string;
  hash: string;
  validatorVersion: string;
  rulesHash?: string;
  mode: 'sync' | 'async';
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';
  startedAt: Date;
  completedAt?: Date;
  latencyMs?: number;
  cacheHit: boolean;
  linesReviewed?: number;
  // FIX: Add TTL for cache invalidation
  expiresAt?: Date;
  costEstimate?: number;
  summary: {
    issuesBySeverity: {
      critical: number;
      major: number;
      minor: number;
      info: number;
    };
    confidenceAvg?: number;
    sources?: string[];
  };
}

const validationSchema = new Schema<ValidationDocument>({
  userId: {
    type: String,
    required: true,
    index: true
  },
  userPlan: {
    type: String,
    enum: Object.values(UserPlan),
    index: true
  },
  workspaceId: String,
  fileName: String,
  fileType: String,
  language: String,
  hash: {
    type: String,
    required: true,
    index: true
  },
  validatorVersion: {
    type: String,
    required: true
  },
  rulesHash: String,
  mode: {
    type: String,
    enum: ['sync', 'async'],
    default: 'sync'
  },
  status: {
    type: String,
    enum: ['queued', 'running', 'succeeded', 'failed', 'canceled'],
    default: 'queued',
    index: true
  },
  startedAt: {
    type: Date,
    default: Date.now,
    index: true
  },
  completedAt: Date,
  latencyMs: Number,
  cacheHit: {
    type: Boolean,
    default: false
  },
  linesReviewed: { type: Number, default: 0 },
  // FIX: TTL field for automatic cache expiration
  expiresAt: {
    type: Date
  },
  costEstimate: Number,
  summary: {
    issuesBySeverity: {
      critical: { type: Number, default: 0 },
      major: { type: Number, default: 0 },
      minor: { type: Number, default: 0 },
      info: { type: Number, default: 0 }
    },
    confidenceAvg: Number,
    sources: [String]
  }
}, {
  timestamps: true
});

// FIX: Pre-save middleware to validate enum values and set TTL
validationSchema.pre('save', function(next) {
  const validModes = ['sync', 'async'];
  const validStatuses = ['queued', 'running', 'succeeded', 'failed', 'canceled'];
  
  // Validate mode enum
  if (this.mode && !validModes.includes(this.mode)) {
    return next(new Error(`Invalid mode: ${this.mode}. Must be one of: ${validModes.join(', ')}`));
  }
  
  // Validate status enum
  if (this.status && !validStatuses.includes(this.status)) {
    return next(new Error(`Invalid status: ${this.status}. Must be one of: ${validStatuses.join(', ')}`));
  }
  
  // Set TTL for cache hits (7 days for cache hits, 30 days for others)
  if (this.isModified('cacheHit') && this.cacheHit && !this.expiresAt) {
    const ttlDays = 7;
    this.expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);
  }
  
  next();
});

// Compound indexes for efficient queries
validationSchema.index({ userId: 1, startedAt: -1 });
validationSchema.index({ hash: 1, validatorVersion: 1, rulesHash: 1 });
validationSchema.index({ status: 1, startedAt: -1 });
// FIX: TTL index for automatic expiration of cache entries
validationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Validation = model<ValidationDocument>('Validation', validationSchema);
