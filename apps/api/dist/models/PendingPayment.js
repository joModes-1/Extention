"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PendingPayment = void 0;
const mongoose_1 = require("mongoose");
const types_1 = require("@ai-validator/shared/types");
const pendingPaymentSchema = new mongoose_1.Schema({
    userId: { type: String, required: true, index: true },
    targetPlan: { type: String, enum: Object.values(types_1.UserPlan), required: true },
    orderTrackingId: { type: String, required: true, unique: true, index: true },
    amount: { type: Number, required: true },
    currency: { type: String, default: 'USD' },
    paidAt: { type: Date }
}, {
    timestamps: { createdAt: true, updatedAt: false }
});
// Auto-expire documents after 24 hours
pendingPaymentSchema.index({ createdAt: 1 }, { expireAfterSeconds: 86400 });
exports.PendingPayment = (0, mongoose_1.model)('PendingPayment', pendingPaymentSchema);
//# sourceMappingURL=PendingPayment.js.map