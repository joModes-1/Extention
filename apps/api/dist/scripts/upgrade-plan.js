"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const dotenv = __importStar(require("dotenv"));
const path = __importStar(require("path"));
dotenv.config({ path: path.join(__dirname, '../../.env') });
const mongoose_1 = __importDefault(require("mongoose"));
const User_1 = require("../models/User");
const CreditService_1 = require("../services/CreditService");
const types_1 = require("@ai-validator/shared/types");
const PendingPayment_1 = require("../models/PendingPayment");
const ORDER_TRACKING_ID = '579ad579-d43f-4ed9-b756-da6a5ae2c016';
const TARGET_PLAN = types_1.UserPlan.PRO;
const MONGO_URI = process.env.MONGODB_URI || '';
console.log('Using URI:', MONGO_URI.substring(0, 40) + '...');
async function tryDb(dbName) {
    console.log(`\n--- Checking ${dbName} ---`);
    await mongoose_1.default.connect(MONGO_URI, { dbName });
    const users = await User_1.User.find({}).select('email plan _id').lean();
    console.log(`Users in ${dbName}:`, users.map(u => `${u.email} (${u.plan})`));
    const pending = await PendingPayment_1.PendingPayment.findOne({ orderTrackingId: ORDER_TRACKING_ID });
    if (pending) {
        console.log(`Found pending payment! userId: ${pending.userId}`);
        await User_1.User.findByIdAndUpdate(pending.userId, { plan: TARGET_PLAN });
        await CreditService_1.CreditService.setPlan(String(pending.userId), TARGET_PLAN);
        pending.paidAt = new Date();
        await pending.save();
        console.log(`✅ Upgraded userId ${pending.userId} to ${TARGET_PLAN} in ${dbName}`);
        return true;
    }
    // No pending payment found — upgrade the free-plan user directly
    const freeUser = users.find(u => u.plan === 'free' || !u.plan);
    if (freeUser) {
        console.log(`No pending payment found. Upgrading free user: ${freeUser.email}`);
        await User_1.User.findByIdAndUpdate(freeUser._id, { plan: TARGET_PLAN });
        await CreditService_1.CreditService.setPlan(String(freeUser._id), TARGET_PLAN);
        console.log(`✅ Upgraded ${freeUser.email} to ${TARGET_PLAN}`);
        return true;
    }
    await mongoose_1.default.disconnect();
    return false;
}
async function main() {
    for (const db of ['ai_validator', 'villa_db']) {
        const done = await tryDb(db);
        if (done)
            break;
        await mongoose_1.default.disconnect();
    }
    await mongoose_1.default.disconnect();
}
main().catch(e => { console.error(e); process.exit(1); });
//# sourceMappingURL=upgrade-plan.js.map