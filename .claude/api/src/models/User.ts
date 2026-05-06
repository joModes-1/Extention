import { Schema, model, Document } from 'mongoose';
import bcrypt from 'bcryptjs';
import { User as IUser, UserRole, UserPlan } from '@ai-validator/shared/types';

interface UserDocument extends Document, Omit<IUser, 'id'> {
  name?: string;
  password: string;
  comparePassword(candidatePassword: string): Promise<boolean>;
}

const userSchema = new Schema<UserDocument>({
  name: {
    type: String,
    trim: true,
    maxlength: 80
  },
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true
  },
  password: {
    type: String,
    required: true,
    minlength: 8
  },
  role: {
    type: String,
    enum: Object.values(UserRole),
    default: UserRole.USER
  },
  plan: {
    type: String,
    enum: Object.values(UserPlan),
    default: UserPlan.FREE
  },
  orgId: {
    type: String,
    sparse: true
  },
  apiKeys: [{
    type: String
  }],
  preferences: {
    privacyMode: {
      type: String,
      enum: ['local-only', 'third-party-allowed', 'enterprise'],
      default: 'local-only'
    },
    modelPreferences: {
      code: String,
      text: String,
      design: String
    },
    rules: {
      type: Schema.Types.Mixed
    },
    styleProfile: {
      acceptedRules: [String],
      rejectedRules: [String],
      namingConvention: {
        type: String,
        enum: ['camelCase', 'snake_case', 'PascalCase']
      },
      tonePreference: String,
      commonPatterns: [String]
    },
    notifications: {
      email: {
        type: Boolean,
        default: true
      },
      inApp: {
        type: Boolean,
        default: true
      },
      webhook: String
    }
  }
}, {
  timestamps: true
});

// Hash password before saving
userSchema.pre('save', async function(next) {
  const doc = this as unknown as UserDocument;
  if (!doc.isModified('password')) return next();
  
  try {
    const salt = await bcrypt.genSalt(10);
    doc.password = await bcrypt.hash(doc.password, salt);
    next();
  } catch (error: any) {
    next(error);
  }
});

// Compare password method
userSchema.methods.comparePassword = async function(candidatePassword: string): Promise<boolean> {
  return bcrypt.compare(candidatePassword, this.password);
};

// Remove password from JSON output
userSchema.set('toJSON', {
  transform: function(doc: any, ret: any) {
    delete ret.password;
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  }
});

export const User = model<UserDocument>('User', userSchema);
