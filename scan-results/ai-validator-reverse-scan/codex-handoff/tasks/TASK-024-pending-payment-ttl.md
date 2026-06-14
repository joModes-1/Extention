# TASK-024 — Extend PendingPayment TTL to 72 Hours

**Severity**: P1 | **Category**: DataIntegrity | **Effort**: S | **Depends on**: Nothing

---

## Context

`apps/api/src/models/PendingPayment.ts:29` — `expireAfterSeconds: 86400` (24 hours). PesaPal IPN delivery is not guaranteed within 24 hours. If a payment IPN arrives after 24 hours (PesaPal retry after outage, webhook backlog, etc.), the PendingPayment document is already deleted and the upgrade is never applied — the user has paid but their account is not upgraded.

## File to Change

**File**: `apps/api/src/models/PendingPayment.ts`

Find the TTL index definition:
```typescript
// BEFORE
PendingPaymentSchema.index({ createdAt: 1 }, { expireAfterSeconds: 86400 });

// AFTER
PendingPaymentSchema.index({ createdAt: 1 }, { expireAfterSeconds: 259200 }); // 72 hours
```

Also add a reconciliation comment:
```typescript
// TTL 72h: allows PesaPal IPN retries for up to 3 days after order creation.
// If payment confirmed after 72h, manual reconciliation via PesaPalService.getTransactionStatus()
// is required. See TASK-024.
```

### Important: MongoDB TTL index changes

Changing `expireAfterSeconds` on an existing index requires dropping and recreating the index. MongoDB does not update TTL values on existing indexes automatically.

Run in MongoDB shell after deploy:
```javascript
db.pendingpayments.dropIndex("createdAt_1");
db.pendingpayments.createIndex({ createdAt: 1 }, { expireAfterSeconds: 259200 });
```

Or use `collMod` (online, no drop needed on MongoDB 4.4+):
```javascript
db.runCommand({
  collMod: 'pendingpayments',
  index: { keyPattern: { createdAt: 1 }, expireAfterSeconds: 259200 }
});
```

## Verification

1. Create a pending payment
2. Check MongoDB — TTL index should show `expireAfterSeconds: 259200`
3. A 25-hour-old payment document should NOT be deleted
4. A 73-hour-old payment document SHOULD be deleted

## Definition of Done
- [ ] TTL changed from 86400 to 259200 seconds
- [ ] TTL index recreated or updated on production MongoDB
- [ ] Build passes
