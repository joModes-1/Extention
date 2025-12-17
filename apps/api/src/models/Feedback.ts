import { Schema, model, Document } from 'mongoose';

interface FeedbackDocument extends Document {
  userId: string;
  validationId: string;
  issueId: string;
  accepted: boolean;
  rating?: number;
  comment?: string;
  timestamp: Date;
}

const feedbackSchema = new Schema<FeedbackDocument>({
  userId: {
    type: String,
    required: true,
    index: true
  },
  validationId: {
    type: String,
    required: true,
    index: true
  },
  issueId: {
    type: String,
    required: true,
    index: true
  },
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
  },
  timestamp: {
    type: Date,
    default: Date.now,
    index: true
  }
}, {
  timestamps: true
});

// Compound indexes
feedbackSchema.index({ userId: 1, timestamp: -1 });
feedbackSchema.index({ issueId: 1, accepted: 1 });

export const Feedback = model<FeedbackDocument>('Feedback', feedbackSchema);
