# TASK-025 — Add Unique Constraint to ModelProvider (userId + provider + name)

**Severity**: P1 | **Category**: DataIntegrity | **Effort**: S | **Depends on**: Nothing

---

## Context

`apps/api/src/models/ModelProvider.ts:53` — the compound index `{ userId, provider, name }` is explicitly `{ unique: false }`. A user can create multiple providers with the same name and type, causing silent ambiguity when the application looks up `findOne({ userId, provider })`.

## File to Change

**File**: `apps/api/src/models/ModelProvider.ts`

Find the index definition:
```typescript
// BEFORE
ModelProviderSchema.index({ userId: 1, provider: 1, name: 1 }, { unique: false });

// AFTER
ModelProviderSchema.index({ userId: 1, provider: 1, name: 1 }, { unique: true });
```

Also add application-layer validation in the route handler (`POST /api/v1/model-providers`):

**File**: `apps/api/src/routes/modelProviders.ts`
```typescript
// Before creating, check for duplicate
const existing = await ModelProvider.findOne({ userId: req.user!.id, provider: req.body.provider, name: req.body.name });
if (existing) {
  throw new AppError('A provider with this name and type already exists', 409, 'DUPLICATE_PROVIDER');
}
```

### MongoDB index update

The existing index must be dropped and recreated with `unique: true`. On production MongoDB:
```javascript
db.modelproviders.dropIndex("userId_1_provider_1_name_1");
db.modelproviders.createIndex({ userId: 1, provider: 1, name: 1 }, { unique: true });
```

If duplicate entries exist, this will fail. First check:
```javascript
db.modelproviders.aggregate([
  { $group: { _id: { userId: "$userId", provider: "$provider", name: "$name" }, count: { $sum: 1 } } },
  { $match: { count: { $gt: 1 } } }
]);
```
Resolve duplicates before creating the unique index.

## Verification

1. Create a provider with `{ provider: 'openai', name: 'My Key' }`
2. Try to create another with the same `provider + name` → 409 DUPLICATE_PROVIDER
3. Create one with a different name → succeeds
4. Build passes

## Definition of Done
- [ ] Index changed to `unique: true`
- [ ] Route handler checks for duplicates before insert
- [ ] Production MongoDB index updated
- [ ] Any existing duplicates resolved
- [ ] Build passes
