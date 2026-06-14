import { Schema, model, Document } from 'mongoose';
import bcrypt from 'bcryptjs';
import { User as IUser, UserRole, UserPlan } from '@ai-validator/shared/types';

interface ApiKeyHash {
  hash: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt?: Date;
  expiresAt?: Date;
  name?: string;
}

interface UserDocument extends Document, Omit<IUser, 'id'> {
  name?: string;
  password: string;
  status: 'active' | 'disabled' | 'deleted';
  apiKeyHashes: ApiKeyHash[];
  emailVerified: boolean;
  emailVerificationCode: string | null;
  emailVerificationExpiry: Date | null;
  registeredMachineId: string | null;
  tokenVersion: number;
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
  // FIX: Add status field for account lifecycle management
  status: {
    type: String,
    enum: ['active', 'disabled', 'deleted'],
    default: 'active',
    index: true
  },
  orgId: {
    type: String,
    sparse: true,
    // FIX: Add index for multi-tenant queries
    index: true
  },
  // FIX: Legacy API key storage (deprecated, migration in progress)
  apiKeys: [{
    type: String
  }],
  // FIX: New API key storage with hashed keys and metadata
  apiKeyHashes: [{
    hash: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
    lastUsedAt: { type: Date, default: null },
    revokedAt: { type: Date },
    expiresAt: { type: Date },
    name: { type: String }
  }],
  emailVerified: { type: Boolean, default: false },
  emailVerificationCode: { type: String, default: null },
  emailVerificationExpiry: { type: Date, default: null },
  // Locked to the first machine that registers this account
  registeredMachineId: { type: String, default: null, index: true, sparse: true },

  // Refresh token version counter (S-19). Embedded in refresh JWT payload.
  // Incrementing this value invalidates every outstanding refresh token
  // without a per-token blocklist. Increment on password change or forced logout.
  tokenVersion: { type: Number, default: 0 },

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

// FIX: Hash password before saving with increased bcrypt rounds (12 instead of 10)
userSchema.pre('save', async function(next) {
  const doc = this as unknown as UserDocument;
  if (!doc.isModified('password')) return next();
  
  try {
    // FIX: Increased from 10 to 12 rounds for better security
    const salt = await bcrypt.genSalt(12);
    doc.password = await bcrypt.hash(doc.password, salt);
    next();
  } catch (error: any) {
    next(error);
  }
});

// FIX: Compare password method with null check
userSchema.methods.comparePassword = async function(candidatePassword: string): Promise<boolean> {
  // FIX: Handle case where password field wasn't loaded (projection)
  if (!this.password) {
    throw new Error('Password not loaded - ensure password field is selected');
  }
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
