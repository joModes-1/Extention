import { Schema, model, Document } from 'mongoose';

export type ModelProviderType = 'openai' | 'anthropic' | 'google' | 'azure' | 'openrouter' | 'custom';

export interface ModelProviderDocument extends Document {
  userId: string;
  provider: ModelProviderType;
  name: string;
  apiKey: string;
  defaultModel?: string;
  baseUrl?: string;
  createdAt: Date;
  updatedAt: Date;
}

const modelProviderSchema = new Schema<ModelProviderDocument>(
  {
    userId: {
      type: String,
      required: true,
      index: true,
      ref: 'User'
    },
    provider: {
      type: String,
      required: true,
      enum: ['openai', 'anthropic', 'google', 'azure', 'openrouter', 'custom']
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80
    },
    apiKey: {
      type: String,
      required: true,
      trim: true
    },
    defaultModel: {
      type: String,
      trim: true
    },
    baseUrl: {
      type: String,
      trim: true
    }
  },
  {
    timestamps: true
  }
);

// unique: true prevents duplicate provider configs per user — previously unique: false
// allowed duplicate (userId, provider, name) combos, causing ambiguous findOne results (DI-P1-04).
modelProviderSchema.index({ userId: 1, provider: 1, name: 1 }, { unique: true });

modelProviderSchema.set('toJSON', {
  transform: function (doc: any, ret: any) {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  }
});

export const ModelProvider = model<ModelProviderDocument>('ModelProvider', modelProviderSchema);
