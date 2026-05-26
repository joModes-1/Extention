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
const Credit_1 = require("../models/Credit");
const types_1 = require("@ai-validator/shared/types");
const TARGET_EMAIL = 'jomodes777@gmail.com';
const MONGO_URI = process.env.MONGODB_URI || '';
console.log('Using URI:', MONGO_URI.substring(0, 40) + '...');
async function main() {
    await mongoose_1.default.connect(MONGO_URI, { dbName: 'ai_validator' });
    const user = await User_1.User.findOne({ email: TARGET_EMAIL }).lean();
    if (!user) {
        console.error(`User not found: ${TARGET_EMAIL}`);
        process.exit(1);
    }
    console.log(`Found user: ${user.email} (plan: ${user.plan})`);
    const PRO_TOKENS = 1_500_000;
    const result = await Credit_1.Credit.findOneAndUpdate({ userId: user._id }, { $set: { totalUsed: 0, creditBalance: PRO_TOKENS, planType: types_1.UserPlan.PRO } }, { new: true });
    if (result) {
        console.log(`✅ Reset credits for ${TARGET_EMAIL}:`);
        console.log(`   creditBalance: ${result.creditBalance} tokens (${result.creditBalance / 2000} credits)`);
        console.log(`   totalUsed: ${result.totalUsed}`);
    }
    else {
        console.error('No credit record found for user.');
    }
    await mongoose_1.default.disconnect();
}
main().catch(e => { console.error(e); process.exit(1); });
//# sourceMappingURL=reset-credits.js.map