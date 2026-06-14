import * as dotenv from 'dotenv';
import * as path from 'path';
dotenv.config({ path: path.join(__dirname, '../../.env') });

import mongoose from 'mongoose';
import { User } from '../models/User';
import { Credit } from '../models/Credit';
import { UserPlan } from '@ai-validator/shared/types';

// Read target from env — never hardcode personal/production emails in source (SEC-P1-12).
// Usage: TARGET_EMAIL=user@example.com npx ts-node src/scripts/reset-credits.ts
const TARGET_EMAIL = (() => {
  const e = process.env.TARGET_EMAIL;
  if (!e) throw new Error('TARGET_EMAIL env var is required');
  return e;
})();
const MONGO_URI = process.env.MONGODB_URI || '';
console.log('Using URI:', MONGO_URI.substring(0, 40) + '...');

async function main() {
  await mongoose.connect(MONGO_URI, { dbName: 'ai_validator' });

  const user = await User.findOne({ email: TARGET_EMAIL }).lean();
  if (!user) {
    console.error(`User not found: ${TARGET_EMAIL}`);
    process.exit(1);
  }
  console.log(`Found user: ${user.email} (plan: ${user.plan})`);

  const PRO_TOKENS = 1_500_000;
  const result = await Credit.findOneAndUpdate(
    { userId: user._id },
    { $set: { totalUsed: 0, creditBalance: PRO_TOKENS, planType: UserPlan.PRO } },
    { new: true }
  );

  if (result) {
    console.log(`✅ Reset credits for ${TARGET_EMAIL}:`);
    console.log(`   creditBalance: ${result.creditBalance} tokens (${result.creditBalance / 2000} credits)`);
    console.log(`   totalUsed: ${result.totalUsed}`);
  } else {
    console.error('No credit record found for user.');
  }

  await mongoose.disconnect();
}

main().catch(e => { console.error(e); process.exit(1); });
