"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Feedback = void 0;
const mongoose_1 = require("mongoose");
const feedbackSchema = new mongoose_1.Schema({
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
exports.Feedback = (0, mongoose_1.model)('Feedback', feedbackSchema);
//# sourceMappingURL=Feedback.js.map