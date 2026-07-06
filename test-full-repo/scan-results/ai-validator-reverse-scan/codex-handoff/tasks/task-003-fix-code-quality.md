# task-003-fix-code-quality: Fix Code Quality Issues

## Goal
Fix bugs, deduplicate methods, add CI pipeline.

## Sub-tasks

### 1. Fix typo
- **File**: `providers/FixCodeActionProvider.ts`
- **Line**: 117
- **Fix**: Change `return actionses;` to `return actions;`

### 2. Deduplicate methods
- **File**: `providers/InlineDiffProvider.ts`
- **Lines**: 296-303
- **Fix**: Remove duplicate `computeCharacterDiff()` method definitions (keep only one)

### 3. Fix duplicate dispose method
- **File**: `diagnostics/DiagnosticsManager.ts`
- **Lines**: 139-146
- **Fix**: Remove the second `dispose()` method definition

### 4. Fix Windows-incompatible script
- **File**: `delivery/package.json`
- **Fix**: Change `clean-build` script from `rm -rf build/ && npm run build` to cross-platform compatible (use `rimraf` or platform-agnostic command)

### 5. Extract magic numbers to constants
- **File**: `delivery/src/pages/Scanner.js`
- **Fix**: Extract hardcoded values (2000ms rate limit, 10000ms timeout, 2 retries) to named constants

### 6. Add CI pipeline
- **File**: New `.github/workflows/ci.yml`
- **Fix**: Create GitHub Actions workflow with lint → typecheck → test → build

## Dependencies
task-002-remove-dead-code

## Acceptance
- `return actionses` is fixed
- No duplicate method definitions
- `clean-build` works on Windows
- GitHub Actions runs on push