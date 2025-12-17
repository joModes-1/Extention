import { Schema, model, Document } from 'mongoose';
import { Issue, Severity, ValidatorType, ValidatorSource, IssueType } from '@ai-validator/shared/types';

interface ValidationResultDocument extends Document {
  validationId: string;
  issueId: string;
  source: string; // More flexible to accept any string
  type: string; // More flexible to accept any string
  severity: Severity;
  confidence: number;
  message: string;
  ruleId?: string;
  range: {
    startLine: number;
    startCol: number;
    endLine: number;
    endCol: number;
  };
  suggestedFix?: {
    description: string;
    replacement: string;
    range: {
      startLine: number;
      startCol: number;
      endLine: number;
      endCol: number;
    };
  };
  docsUrl?: string;
  metadata?: Record<string, any>;
  tags?: string[];
}

const validationResultSchema = new Schema<ValidationResultDocument>({
  validationId: {
    type: String,
    required: true,
    index: true
  },
  issueId: {
    type: String,
    required: true,
    unique: true,
    // Generate a unique ID if not provided
    default: () => `issue-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
  },
  source: {
    type: String,
    // Remove strict enum validation to accept any source
    required: true
  },
  type: {
    type: String,
    // Remove strict enum validation to accept any type
    required: true
  },
  severity: {
    type: String,
    enum: Object.values(Severity),
    required: true,
    index: true
  },
  confidence: {
    type: Number,
    min: 0,
    max: 1,
    required: true
  },
  message: {
    type: String,
    required: true
  },
  ruleId: String,
  range: {
    startLine: { type: Number, required: true },
    startCol: { type: Number, required: true },
    endLine: { type: Number, required: true },
    endCol: { type: Number, required: true }
  },
  suggestedFix: {
    description: String,
    replacement: String,
    range: {
      startLine: Number,
      startCol: Number,
      endLine: Number,
      endCol: Number
    }
  },
  docsUrl: String,
  metadata: Schema.Types.Mixed,
  tags: [String]
}, {
  timestamps: true
});

// Indexes for efficient queries
validationResultSchema.index({ validationId: 1, severity: 1 });
validationResultSchema.index({ source: 1, ruleId: 1 });

export const ValidationResult = model<ValidationResultDocument>('ValidationResult', validationResultSchema);
