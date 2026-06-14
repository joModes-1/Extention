# TASK-031 — Fix CI Pipeline: Replace npm ci with pnpm

**Severity**: P1  
**Category**: Testing  
**Effort**: M (2-4 hours)  
**Depends on**: Nothing  

---

## Context

`.github/workflows/ci.yml` uses `npm ci` in every job. The project uses pnpm@10.0.0 with `pnpm-lock.yaml`. `npm ci` fails because there is no `package-lock.json` and `npm` does not understand `workspace:*` protocol. **Every CI job has been failing since the project was created.** Additionally, several test script targets referenced in CI do not exist.

## Exact File to Change

**File**: `.github/workflows/ci.yml`

### Change 1: Add pnpm setup and replace npm ci in every job

At the top of every job that runs `npm ci`, add this setup before `actions/setup-node`:
```yaml
- name: Setup pnpm
  uses: pnpm/action-setup@v4
  with:
    version: 10

- name: Setup Node.js
  uses: actions/setup-node@v4
  with:
    node-version: '18'
    cache: 'pnpm'

- name: Install dependencies
  run: pnpm install --frozen-lockfile
```

Remove all `npm ci` calls and replace with `pnpm install --frozen-lockfile`.

### Change 2: Fix non-existent test scripts

**Remove** these test targets (packages/scripts don't exist):
- `npm run test:unit --workspace=packages/validators/multi-llm-ensemble` — package doesn't exist
- `npm run test:integration` — script doesn't exist in root
- `npm run test:api` — script doesn't exist
- `npm run test:performance` — script doesn't exist
- Newman step referencing `tests/postman/api-collection.json` — file doesn't exist

**Replace** with working commands:
```yaml
# Unit tests — only packages that have test scripts
- name: Worker tests
  run: pnpm --filter @ai-validator/worker test

# API build verification (tests don't exist yet, just verify build)
- name: API build check
  run: pnpm --filter @ai-validator/api build

# Lint (this does exist)
- name: Lint
  run: pnpm lint

# Type check — add this script to root package.json if missing
- name: Type check
  run: pnpm exec tsc --noEmit
```

### Change 3: Fix type-check script

In `package.json` root, add:
```json
"type-check": "turbo run type-check"
```

And in `turbo.json`, add:
```json
"type-check": {
  "cache": false
}
```

Each app's `package.json` should have:
```json
"type-check": "tsc --noEmit"
```

---

## Step-by-Step Implementation

1. Open `.github/workflows/ci.yml`
2. For every job that has `npm ci`: add `pnpm/action-setup@v4` step before `setup-node`
3. Replace all `npm ci` with `pnpm install --frozen-lockfile`
4. Replace all `npm run <script>` with `pnpm <script>` or `pnpm run <script>`
5. Remove all jobs/steps that reference non-existent packages or scripts
6. Add `type-check` script to root `package.json`
7. Push to a branch and confirm CI jobs turn green

---

## Verification Steps

1. Push branch → CI runs → no jobs fail on dependency install
2. `lint` job passes
3. `unit-tests` job passes (worker tests)
4. `worker-tests` job passes
5. `security` job (Trivy + npm audit) passes

---

## Definition of Done

- [ ] All CI jobs use pnpm (no npm ci anywhere)
- [ ] All referenced test scripts actually exist
- [ ] `lint` job passes on CI
- [ ] At least `worker-tests` job passes on CI
- [ ] `security` scan job passes
