"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.User = void 0;
const mongoose_1 = require("mongoose");
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const types_1 = require("@ai-validator/shared/types");
const userSchema = new mongoose_1.Schema({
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
        enum: Object.values(types_1.UserRole),
        default: types_1.UserRole.USER
    },
    plan: {
        type: String,
        enum: Object.values(types_1.UserPlan),
        default: types_1.UserPlan.FREE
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
            type: mongoose_1.Schema.Types.Mixed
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
userSchema.pre('save', async function (next) {
    const doc = this;
    if (!doc.isModified('password'))
        return next();
    try {
        // FIX: Increased from 10 to 12 rounds for better security
        const salt = await bcryptjs_1.default.genSalt(12);
        doc.password = await bcryptjs_1.default.hash(doc.password, salt);
        next();
    }
    catch (error) {
        next(error);
    }
});
// FIX: Compare password method with null check
userSchema.methods.comparePassword = async function (candidatePassword) {
    // FIX: Handle case where password field wasn't loaded (projection)
    if (!this.password) {
        throw new Error('Password not loaded - ensure password field is selected');
    }
    return bcryptjs_1.default.compare(candidatePassword, this.password);
};
// Remove password from JSON output
userSchema.set('toJSON', {
    transform: function (doc, ret) {
        delete ret.password;
        ret.id = ret._id;
        delete ret._id;
        delete ret.__v;
        return ret;
    }
});
exports.User = (0, mongoose_1.model)('User', userSchema);
//# sourceMappingURL=User.js.map