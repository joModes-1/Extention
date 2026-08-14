import { Schema, model, Document } from 'mongoose';

interface AiRunReportDocument extends Document {
  userId: string;
  command: string;
  commit: {
    head?: string;
    baseline?: string;
    message?: string;
    changedFiles?: string[];
    deletedFiles?: string[];
  };
  workspaceName?: string;
  transcript: string[];
  durationMs?: number;
  finishedAt?: Date;
}

const aiRunReportSchema = new Schema<AiRunReportDocument>({
  userId:       { type: String, required: true, index: true, ref: 'User' },
  command:      { type: String, required: true },
  commit: {
    head:         String,
    baseline:     String,
    message:      String,
    changedFiles: [String],
    deletedFiles: [String],
  },
  workspaceName: String,
  transcript:    { type: [String], default: [] },
  durationMs:    Number,
  finishedAt:    Date,
}, {
  timestamps: true  // provides createdAt and updatedAt automatically
});

aiRunReportSchema.index({ userId: 1, createdAt: -1 });
aiRunReportSchema.index({ command: 1, createdAt: -1 });

export const AiRunReport = model<AiRunReportDocument>('AiRunReport', aiRunReportSchema);
