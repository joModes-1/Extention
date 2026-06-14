# TASK-030 — Remove Admin Password Console.log from create-admin Script

**Severity**: P1 | **Category**: Security | **Effort**: S | **Depends on**: Nothing

---

## Context

`apps/api/src/scripts/create-admin.ts:19-23` hardcodes `admin@example.com` / `AdminPass123!`. Line 83 prints the password to stdout: `console.log(\`Password: ${ADMIN_CONFIG.password}\`)`. If CI/CD pipelines capture stdout (Render logs, GitHub Actions artifacts), this password is stored in logs permanently.

## File and Lines

**File**: `apps/api/src/scripts/create-admin.ts`

**Change 1** — Remove hardcoded credentials, accept from env/args:
```typescript
// BEFORE
const ADMIN_CONFIG = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  name: 'Admin User'
};

// AFTER
const ADMIN_CONFIG = {
  email: process.env.ADMIN_EMAIL || process.argv[2],
  password: process.env.ADMIN_PASSWORD || process.argv[3],
  name: process.env.ADMIN_NAME || 'Admin User'
};

if (!ADMIN_CONFIG.email || !ADMIN_CONFIG.password) {
  console.error('Usage: ADMIN_EMAIL=x ADMIN_PASSWORD=y ts-node create-admin.ts');
  console.error('Or: ts-node create-admin.ts email@example.com password');
  process.exit(1);
}
```

**Change 2** — Remove password from stdout (line 83):
```typescript
// BEFORE
console.log(`Password: ${ADMIN_CONFIG.password}`);

// AFTER
console.log(`Admin account created for: ${ADMIN_CONFIG.email}`);
// Never log the password
```

Also: the script at line `apps/api/src/scripts/reset-credits.ts:11` hardcodes a personal email `jomodes777@gmail.com` and a production UUID. Apply the same pattern — accept via env/args, never hardcode.

## Verification

1. Run script without env vars → prints usage instructions and exits
2. Run with `ADMIN_EMAIL=test@example.com ADMIN_PASSWORD=StrongPass123!` → creates account, does NOT print password
3. Check Render/CI logs after running → password not visible in any output

## Definition of Done
- [ ] Hardcoded credentials removed from `create-admin.ts`
- [ ] Password not printed to stdout
- [ ] `reset-credits.ts` also cleaned of hardcoded email/UUID
- [ ] Build passes
