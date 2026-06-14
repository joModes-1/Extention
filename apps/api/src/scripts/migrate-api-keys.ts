/**
 * Migration: hash all legacy plaintext API keys into apiKeyHashes
 *
 * This is step 2 of the 3-step S-03 migration plan.
 *
 * Step 1 DONE: apiKeyHashes field added to User schema.
 *              authenticate() already queries BOTH arrays ($or) so new and old
 *              keys continue to work during the migration window.
 *
 * Step 2 (THIS SCRIPT): for every user with apiKeys[], hash each key and push
 *              the hash into apiKeyHashes[], then clear apiKeys[].
 *
 * Step 3 (AFTER confirming all users migrated): remove the { apiKeys: apiKey }
 *              branch from middleware/auth.ts and drop the apiKeys field from
 *              the User schema.
 *
 * Usage:
 *   cd apps/api
 *   MONGODB_URI=mongodb+srv://... npx ts-node src/scripts/migrate-api-keys.ts
 *
 * Idempotent: safe to run multiple times. Keys already in apiKeyHashes are
 * not duplicated (we skip users whose apiKeys[] is already empty).
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import { hashApiKey } from '../utils/crypto';

const MONGODB_URI = (() => {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI env var is required');
  return uri;
})();

async function migrate() {
  await mongoose.connect(MONGODB_URI);
  console.log('[migrate-api-keys] Connected to MongoDB');

  // Import after connect so Mongoose models are initialised.
  const { User } = await import('../models/User');

  // Find all users that still have at least one entry in the legacy apiKeys array.
  const cursor = User.find({ 'apiKeys.0': { $exists: true } }).cursor();

  let migrated = 0;
  let skipped = 0;

  for await (const user of cursor) {
    const legacyKeys: string[] = (user as any).apiKeys ?? [];
    if (legacyKeys.length === 0) { skipped++; continue; }

    const existingHashes: string[] = ((user as any).apiKeyHashes ?? []).map((k: any) => k.hash);

    const newHashes = legacyKeys
      .filter(k => typeof k === 'string' && k.length > 0)
      .map(k => ({ hash: hashApiKey(k), createdAt: new Date(), lastUsedAt: null }))
      .filter(h => !existingHashes.includes(h.hash)); // skip already-migrated keys

    if (newHashes.length > 0) {
      await User.updateOne(
        { _id: user._id },
        {
          $push: { apiKeyHashes: { $each: newHashes } },
          $set: { apiKeys: [] }   // clear plaintext array after hashing
        }
      );
      console.log(`  [OK] ${user.email} — migrated ${newHashes.length} key(s)`);
      migrated++;
    } else {
      // All keys for this user were already in apiKeyHashes — just clear the array.
      await User.updateOne({ _id: user._id }, { $set: { apiKeys: [] } });
      console.log(`  [SKIP] ${user.email} — keys already migrated, cleared apiKeys[]`);
      skipped++;
    }
  }

  console.log(`\n[migrate-api-keys] Done. migrated=${migrated} skipped=${skipped}`);
  console.log('[migrate-api-keys] NEXT STEP: run Step 3 — remove { apiKeys: apiKey } from middleware/auth.ts');
  await mongoose.disconnect();
}

migrate().catch(err => {
  console.error('[migrate-api-keys] FAILED:', err);
  process.exit(1);
});
