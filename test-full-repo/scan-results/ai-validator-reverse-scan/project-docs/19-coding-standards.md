# Coding Standards

## General
- Small reviewable changes
- No unrelated rewrites
- No duplicate code — violations found (3x ConfigurationManager copies, 2x processUsers, 3x computeCharacterDiff)

## TypeScript Naming
- ✅ camelCase for variables/functions
- ✅ PascalCase for classes
- ❌ Some inconsistencies in test files

## API
- ❌ No `/api/v1` prefix consumed
- ❌ No consistent error handling

## Security
- ❌ No hardcoded secrets rule violated
- ❌ Client-side auth only violates defense-in-depth

## Definition of Done
- ✅ Tests pass (where tests exist)
- ❌ No duplicate/dead code committed
- ❌ Security implications addressed (P0s remain open)
- ❌ CI pipeline must pass (none exists)