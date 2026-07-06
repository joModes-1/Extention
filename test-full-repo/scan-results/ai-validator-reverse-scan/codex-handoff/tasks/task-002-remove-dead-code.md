# task-002-remove-dead-code: Remove Dead and Duplicate Code

## Goal
Clean up the repository by removing all dead code, duplicate files, and orphaned code fragments.

## Sub-tasks

### 1. Remove duplicate ConfigurationManager files
- **Files**: `panel/test.ts`, `panel/test2.ts`, `panel/test3.ts`
- **Fix**: Delete all three files — they are exact duplicates of `config/ConfigurationManager.ts`

### 2. Remove empty file
- **File**: `diagnostics/new.ts`
- **Fix**: Delete the empty file

### 3. Remove orphaned code fragments
- **File**: `config/ConfigurationManager.ts` (lines 43-63)
- **File**: `panel/ValidationPanel.ts` (lines 136-176)
- **File**: `providers/CodeActionProvider.ts` (lines 136-176)
- **Fix**: Remove trailing orphaned code blocks that were copy-pasted from other files

## Dependencies
None.

## Acceptance
Repository is clean of dead/duplicate code. Deleted files confirmed removed.