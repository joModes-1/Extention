import { Schema, model, Document } from 'mongoose';

// AR-03: Mongoose model so AnalyticsService persists to MongoDB instead of
// an in-memory Map that is lost on every process restart.
export interface IAnalyticsRecord extends Document {
  userId:        string;
  projectId:     string;
  timestamp:     Date;
  validatorType: string;
  language:      string;
  metrics: {
    totalIssues:     number;
    errorCount:      number;
    warningCount:    number;
    infoCount:       number;
    executionTime:   number;
    fileSize:        number;
    linesAnalyzed:   number;
    cacheHit:        boolean;
  };
  issues: Array<{
    severity:        string;
    rule:            string;
    count:           number;
    fixed:           boolean;
    fixAccepted:     boolean;
    aiConfidence?:   number;
  }>;
  aiMetrics?: {
    provider:    string;
    model:       string;
    confidence:  number;
    tokensUsed:  number;
    cost:        number;
  };
}

const analyticsRecordSchema = new Schema<IAnalyticsRecord>(
  {
    userId:        { type: String, required: true, index: true, ref: 'User' },
    projectId:     { type: String, required: true, index: true },
    timestamp:     { type: Date,   required: true, index: true },
    validatorType: { type: String },
    language:      { type: String },
    metrics: {
      totalIssues:   { type: Number, default: 0 },
      errorCount:    { type: Number, default: 0 },
      warningCount:  { type: Number, default: 0 },
      infoCount:     { type: Number, default: 0 },
      executionTime: { type: Number, default: 0 },
      fileSize:      { type: Number, default: 0 },
      linesAnalyzed: { type: Number, default: 0 },
      cacheHit:      { type: Boolean, default: false }
    },
    issues: [{
      severity:      String,
      rule:          String,
      count:         { type: Number, default: 1 },
      fixed:         { type: Boolean, default: false },
      fixAccepted:   { type: Boolean, default: false },
      aiConfidence:  Number
    }],
    aiMetrics: {
      provider:   String,
      model:      String,
      confidence: Number,
      tokensUsed: Number,
      cost:       Number
    }
  },
  { timestamps: false }
);

// 90-day TTL — analytics older than 3 months are removed automatically
analyticsRecordSchema.index({ timestamp: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });
analyticsRecordSchema.index({ userId: 1, timestamp: -1 });
analyticsRecordSchema.index({ projectId: 1, timestamp: -1 });

export const AnalyticsRecord = model<IAnalyticsRecord>('AnalyticsRecord', analyticsRecordSchema);
