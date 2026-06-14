import { Schema, model, Document } from 'mongoose';

interface FeedbackDocument extends Document {
  userId: string;
  validationId: string;
  issueId: string;
  accepted: boolean;
  rating?: number;
  comment?: string;
  // timestamp removed — it duplicated createdAt (added by timestamps:true), causing
  // two timestamps for the same event that could diverge (DI-P2-01).
}

const feedbackSchema = new Schema<FeedbackDocument>({
  userId:       { type: String, required: true, index: true, ref: 'User' },
  validationId: { type: String, required: true, index: true, ref: 'Validation' },
  issueId:      { type: String, required: true, index: true, ref: 'ValidationResult' },
  accepted: {
    type: Boolean,
    required: true
  },
  rating: {
    type: Number,
    min: 1,
    max: 5
  },
  comment: {
    type: String,
    maxlength: 1000
  }
}, {
  timestamps: true  // provides createdAt and updatedAt automatically
});

feedbackSchema.index({ userId: 1, createdAt: -1 });
feedbackSchema.index({ issueId: 1, accepted: 1 });

export const Feedback = model<FeedbackDocument>('Feedback', feedbackSchema);
