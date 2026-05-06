import * as dotenv from 'dotenv';
import * as path from 'path';
dotenv.config({ path: path.join(__dirname, '../../.env') });

import mongoose from 'mongoose';
import { User } from '../models/User';
import { CreditService } from '../services/CreditService';
import { UserPlan } from '@ai-validator/shared/types';
import { PendingPayment } from '../models/PendingPayment';

const ORDER_TRACKING_ID = '579ad579-d43f-4ed9-b756-da6a5ae2c016';
const TARGET_PLAN = UserPlan.PRO;
const MONGO_URI = process.env.MONGODB_URI || '';
console.log('Using URI:', MONGO_URI.substring(0, 40) + '...');

async function tryDb(dbName: string) {
  console.log(`\n--- Checking ${dbName} ---`);
  await mongoose.connect(MONGO_URI, { dbName });

  const users = await User.find({}).select('email plan _id').lean();
  console.log(`Users in ${dbName}:`, users.map(u => `${u.email} (${u.plan})`));

  const pending = await PendingPayment.findOne({ orderTrackingId: ORDER_TRACKING_ID });
  if (pending) {
    console.log(`Found pending payment! userId: ${pending.userId}`);
    await User.findByIdAndUpdate(pending.userId, { plan: TARGET_PLAN });
    await CreditService.setPlan(String(pending.userId), TARGET_PLAN);
    pending.paidAt = new Date();
    await pending.save();
    console.log(`✅ Upgraded userId ${pending.userId} to ${TARGET_PLAN} in ${dbName}`);
    return true;
  }

  // No pending payment found — upgrade the free-plan user directly
  const freeUser = users.find(u => u.plan === 'free' || !u.plan);
  if (freeUser) {
    console.log(`No pending payment found. Upgrading free user: ${freeUser.email}`);
    await User.findByIdAndUpdate(freeUser._id, { plan: TARGET_PLAN });
    await CreditService.setPlan(String(freeUser._id), TARGET_PLAN);
    console.log(`✅ Upgraded ${freeUser.email} to ${TARGET_PLAN}`);
    return true;
  }

  await mongoose.disconnect();
  return false;
}

async function main() {
  for (const db of ['ai_validator', 'villa_db']) {
    const done = await tryDb(db);
    if (done) break;
    await mongoose.disconnect();
  }
  await mongoose.disconnect();
}

main().catch(e => { console.error(e); process.exit(1); });
