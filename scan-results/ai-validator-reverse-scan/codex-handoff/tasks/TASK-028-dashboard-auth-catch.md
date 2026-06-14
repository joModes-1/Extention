# TASK-028 — Fix Dashboard Auth Catch: Redirect to /login Not /dashboard

**Severity**: P1 | **Category**: Auth | **Effort**: S | **Depends on**: Nothing

---

## Context

`apps/dashboard/src/middleware.ts:55-60` — the admin path check (`/admin/*`) makes a server-side fetch to `/api/auth/me`. If that fetch throws (network error, 5xx), the catch block redirects to `/dashboard` instead of `/login`. A user with an expired cookie can reach the dashboard during an API outage.

## File and Line

**File**: `apps/dashboard/src/middleware.ts` (around line 55-60)

Find the catch block for the admin auth check:
```typescript
// BEFORE
} catch (error) {
  return NextResponse.redirect(new URL('/dashboard', req.url));
}
```

**Replace with**:
```typescript
} catch (error) {
  // On auth API error, redirect to login with return path
  const loginUrl = new URL('/login', req.url);
  loginUrl.searchParams.set('next', req.nextUrl.pathname);
  return NextResponse.redirect(loginUrl);
}
```

Also check the non-admin auth check catch block (where cookie existence is validated). If there's another catch block that redirects to `/dashboard`, apply the same fix.

## Verification

1. Have a valid session → temporarily bring down the API → navigate to `/admin/*` → redirected to `/login?next=/admin/...`
2. Navigate to any protected non-admin route with a valid cookie but API down → redirected to `/login`
3. Normal flow with API up → admin can access admin pages

## Definition of Done
- [ ] Auth catch block redirects to `/login?next=<path>` not `/dashboard`
- [ ] No authenticated-user false positive lockout under normal conditions
- [ ] Build passes
