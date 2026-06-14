# TASK-035 — Add Zod Validation Error Details to API Responses

**Severity**: P1 | **Category**: API | **Effort**: S | **Depends on**: Nothing

---

## Context

`apps/api/src/middleware/validation.ts:17-19` — `validateRequest` catches `ZodError`, maps field errors to a `const errors` array, then creates `new AppError('Validation failed', 422, 'VALIDATION_ERROR')` without including the errors array. Clients receive `"Validation failed"` with no field-level detail — they cannot know which field is wrong.

## File to Change

**File**: `apps/api/src/middleware/validation.ts`

Find the ZodError catch block. It will look something like:
```typescript
if (error instanceof ZodError) {
  const errors = error.errors.map(e => ({ field: e.path.join('.'), message: e.message }));
  return next(new AppError('Validation failed', 422, 'VALIDATION_ERROR'));
  // ↑ errors array built but never used
}
```

**Replace with**:
```typescript
if (error instanceof ZodError) {
  const errors = error.errors.map(e => ({
    field: e.path.join('.'),
    message: e.message,
    code: e.code
  }));
  const appError = new AppError('Validation failed', 422, 'VALIDATION_ERROR');
  (appError as any).details = errors;  // attach field errors
  return next(appError);
}
```

Also update `errorHandler.ts` to include `details` in the response when present:

**File**: `apps/api/src/middleware/errorHandler.ts`

In the response builder, include details:
```typescript
res.status(statusCode).json({
  success: false,
  error: {
    code: error.code || 'INTERNAL_ERROR',
    message: error.message,
    ...(error.details && { details: error.details }),  // include field errors when present
    ...(isDev && { stack: error.stack, path: req.path })
  }
});
```

## Verification

1. Send a request with missing required field → response includes `details: [{ field: 'email', message: 'Required' }]`
2. Send with invalid email format → `details: [{ field: 'email', message: 'Invalid email' }]`
3. Valid request → no `details` field in 200 response

## Definition of Done
- [ ] `errors` array attached to `AppError` as `details`
- [ ] `errorHandler` includes `details` in response body when present
- [ ] Clients can read which specific fields failed validation
- [ ] Build passes
