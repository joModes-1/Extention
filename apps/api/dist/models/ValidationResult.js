"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ValidationResult = void 0;
const mongoose_1 = require("mongoose");
const crypto_1 = __importDefault(require("crypto"));
const types_1 = require("@ai-validator/shared/types");
// FIX: Generate secure unique ID using crypto
function generateIssueId() {
    const timestamp = Date.now().toString(36);
    const randomBytes = crypto_1.default.randomBytes(12).toString('base64url');
    return `issue-${timestamp}-${randomBytes}`;
}
const validationResultSchema = new mongoose_1.Schema({
    validationId: {
        type: String,
        required: true,
        index: true
    },
    issueId: {
        type: String,
        required: true,
        unique: true,
        // FIX: Use cryptographically secure ID generation
        default: generateIssueId
    },
    // FIX: Restore enum validation for type safety
    source: {
        type: String,
        enum: Object.values(types_1.ValidatorSource),
        required: true
    },
    type: {
        type: String,
        enum: Object.values(types_1.IssueType),
        required: true
    },
    severity: {
        type: String,
        enum: Object.values(types_1.Severity),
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
        // FIX: Make suggestedFix range optional and validate constraints
        range: {
            startLine: { type: Number, min: 0 },
            startCol: { type: Number, min: 0 },
            endLine: { type: Number, min: 0 },
            endCol: { type: Number, min: 0 }
        }
    },
    docsUrl: String,
    // FIX: Sanitize metadata to prevent prototype pollution
    metadata: {
        type: mongoose_1.Schema.Types.Mixed,
        validate: {
            validator: function (v) {
                if (typeof v !== 'object' || v === null)
                    return true;
                // Prevent prototype pollution keys
                const forbiddenKeys = ['__proto__', 'constructor', 'prototype'];
                const keys = Object.keys(v);
                return !keys.some(k => forbiddenKeys.includes(k));
            },
            message: 'Metadata contains forbidden keys that could cause prototype pollution'
        }
    },
    tags: [String]
}, {
    timestamps: true
});
// FIX: Pre-save middleware to validate range constraints
validationResultSchema.pre('save', function (next) {
    const doc = this;
    // Validate main range
    if (doc.range && doc.range.endLine < doc.range.startLine) {
        return next(new Error('range.endLine must be >= range.startLine'));
    }
    if (doc.range && doc.range.endLine === doc.range.startLine && doc.range.endCol < doc.range.startCol) {
        return next(new Error('range.endCol must be >= range.startCol when on same line'));
    }
    // Validate suggestedFix range if present
    if (doc.suggestedFix?.range) {
        const s = doc.suggestedFix.range;
        if (s.endLine < s.startLine) {
            return next(new Error('suggestedFix.range.endLine must be >= suggestedFix.range.startLine'));
        }
        if (s.endLine === s.startLine && s.endCol < s.startCol) {
            return next(new Error('suggestedFix.range.endCol must be >= suggestedFix.range.startCol when on same line'));
        }
    }
    next();
});
// Indexes for efficient queries
validationResultSchema.index({ validationId: 1, severity: 1 });
validationResultSchema.index({ source: 1, ruleId: 1 });
exports.ValidationResult = (0, mongoose_1.model)('ValidationResult', validationResultSchema);
//# sourceMappingURL=ValidationResult.js.map