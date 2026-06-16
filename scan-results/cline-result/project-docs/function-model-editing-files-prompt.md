# Function Model: `src/core/prompts/system-prompt/components/editing_files.ts`

**Role:** Injects file-editing instructions into every Cline system prompt  
**Export:** `getEditingFilesSection(variant, context): Promise<string>`  
**Called by:** System prompt assembly during `Task.initiateTaskLoop()` before the first AI API call

---

## What This File Does

Every time Cline starts a task, it assembles a system prompt from multiple components. This file contributes the `EDITING FILES` section — the instructions that tell the AI model WHEN to use `replace_in_file` vs `write_to_file`, and HOW to format SEARCH/REPLACE blocks.

This section is critical for autofix quality. If the AI ignores or misunderstands these instructions, it will use `write_to_file` (whole file rewrite) instead of `replace_in_file` (surgical edit), which with weak models leads to file corruption.

---

## Function Reference

---

### `getEditingFilesSection(variant, context)`

```typescript
export async function getEditingFilesSection(
  variant: PromptVariant,
  context: SystemPromptContext
): Promise<string>
```

**What it does:**

1. Gets the template text. If `variant.componentOverrides[SystemPromptSection.EDITING_FILES].template` exists, uses that; otherwise uses the built-in `EDITING_FILES_TEMPLATE_TEXT`.

2. Conditionally includes the auto-formatting section:
   ```typescript
   const autoFormattingSection = context.isCliEnvironment ? "" : AUTO_FORMATTING_SECTION
   ```
   - `isCliEnvironment = true` → omit auto-formatting instructions (~150 tokens)
   - `isCliEnvironment = false` (default) → include them

3. Resolves the template with the context:
   ```typescript
   return new TemplateEngine().resolve(template, context, {
     AUTO_FORMATTING_SECTION: autoFormattingSection,
   })
   ```

**Inputs:**
| Param | Type | Description |
|---|---|---|
| `variant` | `PromptVariant` | Per-model prompt variant (e.g., gemini-3, next-gen, generic) |
| `context` | `SystemPromptContext` | Runtime context including `isCliEnvironment`, workspace info |

**Returns:** `Promise<string>` — the rendered `EDITING FILES` section text

**In Villa Code autofix:** `isCliEnvironment` is NOT set to `true` (it defaults to `false`). So the full template including auto-formatting is rendered, wasting ~150 tokens per request on instructions that are irrelevant in headless mode.

---

## What the Injected Text Says

### `write_to_file` instructions

> **Purpose:** Create a new file, or overwrite the entire contents of an existing file.  
> **When to use:** Initial file creation; overwriting large boilerplate; when complexity of changes makes `replace_in_file` unwieldy; when you need to completely restructure.  
> **Important:** Requires providing the file's COMPLETE final content. Consider `replace_in_file` for small changes.

### `replace_in_file` instructions

> **Purpose:** Make targeted edits to specific parts of an existing file without overwriting.  
> **When to use:** Small localized changes; updating a few lines; modifying a section; especially useful for long files.  
> **Advantages:** More efficient; reduces chance of errors from overwriting large files.

### The critical rule

> **Default to `replace_in_file`** for most changes. It's the safer, more precise option.  
> Use `write_to_file` when: creating new files; changes are so extensive that `replace_in_file` would be risky; you need to completely reorganize the file; file is small and most content changes; generating boilerplate.

### Multi-block workflow tip

> **Important:** When you need several changes to the same file, prefer to use a SINGLE `replace_in_file` call with MULTIPLE SEARCH/REPLACE blocks. Do NOT make multiple successive `replace_in_file` calls for the same file.

This rule is why single-task single-file fixes are safe — one call with one block. The danger is when Villa Code sends multiple issues in one `initTask()` call and the AI attempts multiple `replace_in_file` calls sequentially.

### Auto-formatting section (included in headless, shouldn't be)

> After using either tool, the user's editor may automatically format the file (indentation, quotes, semicolons, etc.). The tool responses will include the final state after formatting. Use this final state for subsequent edits.

**This section is irrelevant in headless mode** — there is no IDE to auto-format. Including it wastes tokens and may cause the model to expect auto-formatted SEARCH content that will never arrive.

---

## Template Constants

### `EDITING_FILES_TEMPLATE_TEXT`

Full text (~1200 chars, ~300 tokens) injected as the `EDITING FILES` section. Contains all rules above. Includes `{{AUTO_FORMATTING_SECTION}}` placeholder.

### `AUTO_FORMATTING_SECTION`

~600 chars, ~150 tokens. Lists examples of auto-formatting behavior (indentation, quotes, semicolons, etc.). Replaced with empty string when `context.isCliEnvironment = true`.

---

## Impact on Model Behavior

| Instruction | If followed correctly | If ignored |
|---|---|---|
| Default to `replace_in_file` | Surgical edit, file preserved | Whole file rewritten, code dropped |
| Single call with multiple blocks | One atomic edit, no stale-index issue | Multiple sequential calls, stale SEARCH blocks |
| Use final content for subsequent SEARCH | Correct subsequent edits | Stale SEARCH blocks, match failures |
| write_to_file only for new/empty files | No accidental full rewrites | Full rewrite on any edit |

---

## Flaw: `isCliEnvironment` Not Set for Autofix

**File:** `editing_files.ts:84`  
**Severity:** P2  
**Effect:** ~150 extra tokens per request describing auto-formatting that cannot occur  
**Fix:** Set `context.isCliEnvironment = true` in the `SystemPromptContext` passed when building the autofix system prompt. Requires bundle rebuild.
