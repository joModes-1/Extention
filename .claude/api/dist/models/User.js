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
// Hash password before saving
userSchema.pre('save', async function (next) {
    const doc = this;
    if (!doc.isModified('password'))
        return next();
    try {
        const salt = await bcryptjs_1.default.genSalt(10);
        doc.password = await bcryptjs_1.default.hash(doc.password, salt);
        next();
    }
    catch (error) {
        next(error);
    }
});
// Compare password method
userSchema.methods.comparePassword = async function (candidatePassword) {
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