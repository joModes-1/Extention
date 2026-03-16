"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ValidationResult = void 0;
const mongoose_1 = require("mongoose");
const types_1 = require("@ai-validator/shared/types");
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
        // Generate a unique ID if not provided
        default: () => `issue-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
    },
    source: {
        type: String,
        // Remove strict enum validation to accept any source
        required: true
    },
    type: {
        type: String,
        // Remove strict enum validation to accept any type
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
        range: {
            startLine: Number,
            startCol: Number,
            endLine: Number,
            endCol: Number
        }
    },
    docsUrl: String,
    metadata: mongoose_1.Schema.Types.Mixed,
    tags: [String]
}, {
    timestamps: true
});
// Indexes for efficient queries
validationResultSchema.index({ validationId: 1, severity: 1 });
validationResultSchema.index({ source: 1, ruleId: 1 });
exports.ValidationResult = (0, mongoose_1.model)('ValidationResult', validationResultSchema);
//# sourceMappingURL=ValidationResult.js.map