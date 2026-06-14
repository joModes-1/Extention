# TASK-026 — Add Soft Delete to Validations, Feedbacks, ModelProviders

**Severity**: P1 | **Category**: DataIntegrity | **Effort**: M | **Depends on**: Nothing

---

## Context

`apps/api/src/models/Validation.ts`, `Feedback.ts`, `ModelProvider.ts` — none have a `deletedAt` field. Hard deletes permanently destroy audit trails. `DELETE /admin/users/:id` hard-deletes a user and presumably their related records. GDPR "right to erasure" should be an explicit soft-delete with a scrub job, not accidental hard-delete.

## Files to Change

### Step 1: Add `deletedAt` to each schema

**Files**: `Validation.ts`, `Feedback.ts`, `ModelProvider.ts`

Add to each schema:
```typescript
deletedAt: { type: Date, default: null },
```

Add index to each:
```typescript
Schema.index({ deletedAt: 1 });
```

### Step 2: Update all queries to filter deleted records

For each model, wherever `find()` or `findOne()` is called in service/route files, add `deletedAt: null` to the query filter:

```typescript
// BEFORE
await Validation.find({ userId })

// AFTER
await Validation.find({ userId, deletedAt: null })
```

Search for all usages:
- `Validation.find(` in `apps/api/src/routes/` and `apps/api/src/services/`
- `Feedback.find(` 
- `ModelProvider.find(` and `ModelProvider.findOne(`

### Step 3: Change DELETE endpoints to soft delete

**File**: `apps/api/src/routes/modelProviders.ts` — DELETE handler:
```typescript
// BEFORE
await ModelProvider.findOneAndDelete({ _id: req.params.id, userId: req.user!.id });

// AFTER
await ModelProvider.findOneAndUpdate(
  { _id: req.params.id, userId: req.user!.id },
  { $set: { deletedAt: new Date() } }
);
```

**File**: `apps/api/src/routes/admin.ts` — user delete:
```typescript
// BEFORE
await User.findByIdAndDelete(req.params.id);

// AFTER
await User.findByIdAndUpdate(req.params.id, { $set: { status: 'deleted' } });
// User model already has status:'deleted' — this is the correct soft-delete for users
// Cascade: soft-delete user's validations, feedbacks, model providers
await Validation.updateMany({ userId: req.params.id }, { $set: { deletedAt: new Date() } });
await Feedback.updateMany({ userId: req.params.id }, { $set: { deletedAt: new Date() } });
await ModelProvider.updateMany({ userId: req.params.id }, { $set: { deletedAt: new Date() } });
```

## Verification

1. Delete a model provider → `deletedAt` is set, document still in DB
2. `GET /model-providers` does not return deleted providers
3. Delete a user from admin → user status = 'deleted', all related records soft-deleted
4. Admin can list deleted records by querying `{ deletedAt: { $ne: null } }`

## Definition of Done
- [ ] `deletedAt` field added to Validation, Feedback, ModelProvider schemas
- [ ] All queries filter `deletedAt: null`
- [ ] DELETE endpoints set `deletedAt` instead of hard-deleting
- [ ] Admin user delete cascades to related records
- [ ] Build passes
