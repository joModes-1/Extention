import * as dotenv from 'dotenv';
import * as path from 'path';
dotenv.config({ path: path.join(__dirname, '../../.env') });

import mongoose from 'mongoose';
import { User } from '../models/User';
import { ValidationWallet } from '../models/ValidationWallet';

// Seed the deep-validation dollar wallet for testing.
// Usage: TARGET_EMAIL=user@example.com DISPLAY_USD=8 npx ts-node src/scripts/seed-validation-wallet.ts
const TARGET_EMAIL = process.env.TARGET_EMAIL || 'jomodes777@gmail.com';
const DISPLAY_USD = Number(process.env.DISPLAY_USD || '8'); // what the user should SEE
const MONGO_URI = process.env.MONGODB_URI || '';
console.log('Using URI:', MONGO_URI.substring(0, 40) + '...');

async function main() {
  await mongoose.connect(MONGO_URI, { dbName: 'ai_validator' });

  const user = await User.findOne({ email: TARGET_EMAIL }).lean();
  if (!user) {
    console.error(`User not found: ${TARGET_EMAIL}`);
    process.exit(1);
  }

  // Display = realBudget × MARKUP(2). To show DISPLAY_USD, fund DISPLAY_USD / 2 real budget.
  const realBudget = DISPLAY_USD / 2;
  const w = await ValidationWallet.findOneAndUpdate(
    { userId: String(user._id) },
    { $set: { realBudgetUsd: realBudget, totalPaidUsd: DISPLAY_USD, totalRealSpentUsd: 0 } },
    { new: true, upsert: true }
  );

  console.log(`✅ Seeded validation wallet for ${TARGET_EMAIL} (userId ${user._id}):`);
  console.log(`   realBudgetUsd: $${w.realBudgetUsd}  →  displays as $${(w.realBudgetUsd * 2).toFixed(2)}`);

  await mongoose.disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
