import { Schema, model, Document } from 'mongoose';

interface ValidationDocument extends Document {
  userId: string;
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

// Compound indexes for efficient queries
validationSchema.index({ userId: 1, startedAt: -1 });
validationSchema.index({ hash: 1, validatorVersion: 1, rulesHash: 1 });
validationSchema.index({ status: 1, startedAt: -1 });

export const Validation = model<ValidationDocument>('Validation', validationSchema);
