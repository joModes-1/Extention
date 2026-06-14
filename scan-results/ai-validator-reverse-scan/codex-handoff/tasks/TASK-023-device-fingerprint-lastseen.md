# TASK-023 — Add lastSeen Field to DeviceFingerprint Schema

**Severity**: P1 | **Category**: DataIntegrity | **Effort**: S | **Depends on**: Nothing

---

## Context

`apps/api/src/models/DeviceFingerprint.ts` — the `IDeviceFingerprint` TypeScript interface declares `lastSeen: Date` but the Mongoose schema has no `lastSeen` field. Any write to `doc.lastSeen = new Date()` is silently dropped by Mongoose strict mode. Device activity recency tracking never persists.

## File to Change

**File**: `apps/api/src/models/DeviceFingerprint.ts`

In the Mongoose schema definition, add the missing field:

```typescript
// Find the schema fields and add:
lastSeen: { type: Date, default: Date.now },
```

Also add an index for recency queries:
```typescript
DeviceFingerprintSchema.index({ userId: 1, lastSeen: -1 });
```

Verify that `AbuseProtectionService.registerDevice()` is already calling something like:
```typescript
await DeviceFingerprint.findOneAndUpdate(
  { userId, deviceId },
  { $set: { lastSeen: new Date(), ... } },
  { upsert: true }
);
```
If `lastSeen` is set in the update but the schema didn't have it, the field was being silently dropped. After adding the schema field, those writes will persist.

## Verification

1. Make an authenticated API request (triggers `registerDevice`)
2. Check the `devicefingerprints` collection in MongoDB → document should have `lastSeen` set to current timestamp
3. Make another request 30 seconds later → `lastSeen` should be updated
4. Build passes

## Definition of Done
- [ ] `lastSeen: Date` added to `DeviceFingerprintSchema`
- [ ] Index `{ userId: 1, lastSeen: -1 }` added
- [ ] `lastSeen` persists after device registration
- [ ] Build passes
