# Production Readiness Runbook — [PROJECT NAME]

<!--
This is an OPERATIONAL document. Every step is imperative and specific.
Write this when things are calm so it can be executed under pressure.
Before going live, walk through every section with the team.
-->

## Environment Health Endpoints

| Endpoint | Purpose | Expected Response |
|---|---|---|
| `GET /api/v1/health` | Process liveness | `{ "status": "ok" }` |
| `GET /api/v1/health/live` | Kubernetes liveness probe | `{ "status": "ok" }` |
| `GET /api/v1/health/ready` | Dependency readiness | `{ "status": "ok", "checks": { "db": "ok" } }` |
| `GET /api/v1/version` | Release metadata | `{ "version": "x.y.z", "commit": "abc123" }` |
| `GET /api/v1/metrics` | Prometheus metrics | Prometheus text format |

---

## Configuration Validation

Run before every production deployment:

```bash
pnpm ops:validate
```

This command checks:
- [ ] All required environment variables are set
- [ ] Database connection is reachable
- [ ] Storage (R2/S3) credentials are valid
- [ ] All provider secrets are configured

If this fails, do not deploy. Fix the configuration first.

---

## Pre-Deploy Checklist

Run these steps IN ORDER before every production deployment:

```
[ ] 1. Confirm staging deployment passed:
       → Check CI dashboard; all quality gates green

[ ] 2. Confirm backup exists and is fresh (< 24 hours old):
       → [Provider-specific: check backup dashboard]
       → If no fresh backup: run manual backup first

[ ] 3. Run configuration validation:
       pnpm ops:validate

[ ] 4. Run quality gates locally:
       pnpm lint && pnpm typecheck && pnpm test && pnpm build

[ ] 5. Review pending migrations:
       → List all migrations not yet applied in production
       → Review the SQL for each pending migration
       → Confirm no destructive changes without a data migration plan

[ ] 6. Notify team:
       → "Production deploy starting at [time UTC]. ETA: [time UTC]."
       → If significant changes: post to [#deploys channel / email]
```

---

## Deploy Steps

```
[ ] 7. Create database backup:
       pnpm backup:postgres
       → Wait for backup to complete and confirm success

[ ] 8. Run database migrations:
       pnpm deploy:migrate
       → Watch output for errors
       → If migration fails: STOP. Do not deploy application. Investigate.

[ ] 9. Deploy application:
       → [Provider-specific deploy command]
       → Wait for health check to pass (max 5 minutes)
       → If health check doesn't pass in 5 minutes: STOP. Rollback.

[ ] 10. Verify deployment:
        curl https://[your-api-domain]/api/v1/health/ready
        → Expected: { "status": "ok" }
        
        curl https://[your-api-domain]/api/v1/version
        → Expected: { "version": "[new version]" }
```

---

## Post-Deploy Verification

```
[ ] 11. Run smoke tests:
        pnpm deploy:smoke
        → All checks must pass

[ ] 12. Manual verification (critical path):
        → Log in with a test account
        → Browse [primary feature]
        → Perform [key action]
        → Confirm [expected result]

[ ] 13. Check Sentry (first 10 minutes):
        → No new error types appearing
        → Error volume not elevated vs baseline

[ ] 14. Check error rate:
        → Metrics: 5xx rate < 1%
        → Latency: p95 < 3s (or your NFR target)

[ ] 15. Notify team:
        → "Deploy complete. Monitoring for 30 minutes."
```

---

## Smoke Test Suite

The smoke test suite (`pnpm deploy:smoke`) runs these checks:

```
1. GET /api/v1/health/ready → 200, status: "ok"
2. GET /api/v1/version → 200, version matches deployed version
3. POST /api/v1/auth/login (bad credentials) → 401 (auth system up)
4. GET /api/v1/[protected-endpoint] (no auth) → 401 (guards working)
5. GET /api/v1/metrics → 200 (observability working)
```

If any smoke test fails: STOP. Do not mark deploy as complete. Execute rollback.

---

## Rollback Decision Tree

```
Something is broken after deploy. What broke?
│
├── Code regression (new behavior broken, schema unchanged)
│   └── Action: Redeploy previous image
│       1. Identify previous image version in CI
│       2. Deploy previous image: [provider-specific command]
│       3. Wait for health check to pass
│       4. Verify: curl /api/v1/health/ready
│       5. Run smoke tests: pnpm deploy:smoke
│       6. Confirm stable
│
├── Migration already applied + code regression
│   └── Prefer: Write a forward-fix and deploy immediately
│       (Rolling back schema changes with live data is dangerous)
│       Last resort only: restore database from backup
│         WARNING: data loss from backup point!
│         1. Put app in maintenance mode
│         2. Notify users of service interruption
│         3. Restore from last backup: pnpm restore:postgres --snapshot [id]
│         4. Verify data integrity
│         5. Deploy last known good version
│
├── Configuration error (environment variable wrong)
│   └── Action: Fix the environment variable and redeploy
│       No code change needed. Fix → redeploy → verify.
│
└── Migration failure (migration didn't apply)
    └── Action: Do NOT deploy application. Fix migration.
        1. Examine migration error output
        2. Fix the migration script
        3. Test fix in staging first
        4. Re-run: pnpm deploy:migrate
```

---

## Operational Scripts Reference

```bash
# Validate environment configuration
pnpm ops:validate

# Run database migrations (production)
pnpm deploy:migrate

# Run smoke tests
pnpm deploy:smoke

# Create manual database backup
pnpm backup:postgres

# Check backup status
pnpm backup:status

# Check migration status (list applied and pending)
pnpm prisma migrate status
```

---

## Incident Response Template

Copy this template immediately when an incident begins. Fill in as you go.

```
INCIDENT — [YYYY-MM-DD HH:MM UTC]
Severity: P0 (system down) | P1 (major feature broken) | P2 (minor degradation)

SYMPTOM:
What is broken? What are users experiencing?

DETECTION:
How was this detected? (alert / user report / monitoring)
Time to detection: [N minutes from incident start]

CURRENT STATE:
What is the system doing right now?

IMMEDIATE ACTION TAKEN:
What is being done right now? Who is working on it?

TIMELINE:
[HH:MM] - [Event]
[HH:MM] - [Event]

ROOT CAUSE (fill after resolution):

RESOLUTION (fill after resolution):

PREVENTION:
What change prevents this class of incident from recurring?

TIME TO RESOLUTION: [N minutes]
```

---

## Monthly Backup Verification

Run this every month. An untested backup is not a backup.

```
[ ] 1. Identify most recent automated backup
[ ] 2. Restore backup to isolated test database (NOT staging, NOT production)
[ ] 3. Verify row counts match expected ranges:
        SELECT count(*) FROM users;
        SELECT count(*) FROM [primary entity];
[ ] 4. Run smoke queries against restored DB:
        SELECT * FROM [key table] LIMIT 5;
[ ] 5. Confirm restore completed in < [your RTO target]
[ ] 6. Document result: date, backup age, restore time, row count check
[ ] 7. Delete the test restore instance
```

---

## First-Launch Bootstrap (new environment only)

For brand new production environments with no data:

```
[ ] 1. Run all migrations: pnpm deploy:migrate
[ ] 2. Run seeds: pnpm prisma db seed (creates admin user and default settings)
[ ] 3. Verify seed: confirm admin user exists and can log in
[ ] 4. Configure platform settings via admin UI
[ ] 5. Verify webhook endpoints are reachable from [payment provider] dashboard
[ ] 6. Send test email via [email provider] to confirm delivery
[ ] 7. Upload test document to confirm R2 connectivity and signed URL generation
[ ] 8. Run smoke tests: pnpm deploy:smoke
```

---

## On-Call Reference

| Situation | First Action | Escalation |
|---|---|---|
| Site completely down | Check /health/ready; check DB status | [Escalation contact] |
| Payment webhooks failing | Check webhook signature config; check provider dashboard | [Escalation contact] |
| Database unreachable | Check provider status; check connection string | [Escalation contact] |
| Backup job failed | Check backup provider; run manual backup | [Escalation contact] |
| Sentry spike | Check error type; check recent deploy | [Escalation contact] |
