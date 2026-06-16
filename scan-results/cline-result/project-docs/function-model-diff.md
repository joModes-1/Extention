# Function Model: `src/core/assistant-message/diff.ts`

**Role:** SEARCH/REPLACE parser and applier — the core of `replace_in_file`  
**Exports:** `constructNewFileContent`, `getLineNumberFromCharIndex`  
**Called by:** `WriteToFileToolHandler.validateAndPrepareFileOperation()` for every `replace_in_file` tool call

---

## The SEARCH/REPLACE Format

When the AI calls `replace_in_file`, it produces text in this format:

```
------- SEARCH
[exact content to find in the current file]
=======
[replacement content]
+++++++ REPLACE
```

Multiple blocks can appear in a single `replace_in_file` call. They are applied sequentially in the order they appear. Each block must match the file content as it exists AFTER previous blocks have been applied.

**Flexible marker patterns (all valid):**
- Start: `--- SEARCH`, `------- SEARCH`, `<<< SEARCH` (3+ dashes or angle brackets)
- Separator: `===`, `=======` (3+ equals signs)
- End: `+++ REPLACE`, `+++++++ REPLACE`, `>>> REPLACE` (3+ plus signs or angle brackets)

---

## Function Reference

---

### `constructNewFileContent(diffContent, originalContent, isFinal, version?)`

```typescript
export async function constructNewFileContent(
  diffContent: string,
  originalContent: string,
  isFinal: boolean,
  version?: 'v1' | 'v2'
): Promise<{ newContent: string; matchIndices: number[] }>
```

**What it does:**  
Parses SEARCH/REPLACE blocks from `diffContent` and applies them to `originalContent`, producing `newContent`.

**Inputs:**
| Param | Type | Description |
|---|---|---|
| `diffContent` | `string` | The AI's output — one or more SEARCH/REPLACE blocks |
| `originalContent` | `string` | Current file content read from disk before this edit |
| `isFinal` | `boolean` | `true` when the full AI response has arrived (not streaming); `false` during streaming |
| `version` | `'v1' \| 'v2'` | Algorithm version. Defaults to `'v1'`. V2 is state-machine based (does not return matchIndices) |

**Returns:**
```typescript
{
  newContent: string,      // the patched file content to write to disk
  matchIndices: number[]   // char offsets of each SEARCH match (used for UI line highlighting)
}
```

**Throws:**  
`Error` with the message:
```
The SEARCH block:
[block content]
...does not match anything in the file.
```
When thrown, `WriteToFileToolHandler` catches it, passes it back to the AI as a tool error, and increments `consecutiveMistakeCount`. If the count reaches 3, the task aborts.

**Called with `isFinal: !block.partial`** — during streaming, called repeatedly with partial diffs; called with `isFinal: true` on the final chunk.

---

### `constructNewFileContentV1(diffContent, originalContent, isFinal)` (internal)

The V1 algorithm processes SEARCH/REPLACE blocks line-by-line using flags:

```
State machine:
  IDLE
    → sees "------- SEARCH" → inSearch = true
    → accumulates lines into currentSearchContent

  IN_SEARCH
    → sees "=======" → inSearch = false, inReplace = true
    → attempts to match currentSearchContent against originalContent (4 strategies, see below)

  IN_REPLACE
    → sees "+++++++ REPLACE" → stores { start, end, content } replacement
    → resets to IDLE for next block
    → accumulates lines into currentReplaceContent
    → if in-order match found: appends replacement lines to result in real-time (streaming output)
```

**Out-of-order handling:**  
If the SEARCH block matches at a position BEFORE `lastProcessedIndex` (meaning an earlier block already consumed those lines), sets `pendingOutOfOrderReplacement = true`. Out-of-order replacements are buffered and applied in a final sort-and-rebuild pass.

**Final rebuild (when `isFinal = true`):**
1. Sort all `replacements` by `start` position
2. Walk through original content, inserting each replacement in order
3. Append any remaining original content after the last replacement
4. Return final result

---

### `lineTrimmedFallbackMatch(originalContent, searchContent, startIndex)` (internal)

```typescript
function lineTrimmedFallbackMatch(
  originalContent: string,
  searchContent: string,
  startIndex: number
): [number, number] | false
```

**What it does:**  
Fallback match strategy when exact string matching fails. Compares each line after trimming leading/trailing whitespace. Finds a block in `originalContent` where every line (trimmed) matches the corresponding line of `searchContent` (trimmed).

**Returns:** `[matchStartIndex, matchEndIndex]` character positions, or `false` if no match.

**When it triggers:** Model output added/removed leading spaces, tabs were converted to spaces, or IDE auto-formatting changed indentation.

**Limitation:** Two-space indentation changed to four-space will match (both trim to the same content). This can cause incorrect matches if the same code structure appears at multiple indentation levels.

---

### `blockAnchorFallbackMatch(originalContent, searchContent, startIndex)` (internal)

```typescript
function blockAnchorFallbackMatch(
  originalContent: string,
  searchContent: string,
  startIndex: number
): [number, number] | false
```

**What it does:**  
Third-tier fallback. Only activates for SEARCH blocks of 3 or more lines. Matches by first-line and last-line anchors — if `originalContent` has a block of the same line count where the first and last lines match (trimmed), reports that as a match.

**Returns:** `[matchStartIndex, matchEndIndex]`, or `false` if no match.

**Risk:** If the file contains two blocks with identical first and last lines (e.g., two nearly identical function signatures), this may match the wrong one. The match is taken from `startIndex` forward, so it returns the FIRST matching anchor pair found after the current position.

**Example of incorrect match risk:**
```js
// Both functions have the same first line (async function handler() {) and last line (})
// blockAnchorFallbackMatch may match the wrong function
async function handler() {
  // first function body
}

async function handler() {  // ← different handler, same signature
  // second function body
}
```

---

### Full-file search (inline, last resort)

Not a separate function. After block-anchor fails, the code does:
```typescript
const fullFileIndex = originalContent.indexOf(currentSearchContent, 0)  // search from start
```

If found but at position < `lastProcessedIndex`, marks as out-of-order. If not found at all, throws.

---

### `getLineNumberFromCharIndex(content, charIndex)`

```typescript
export function getLineNumberFromCharIndex(content: string, charIndex: number): number
```

**What it does:**  
Converts a character offset in a string to a 1-based line number. Counts `\n` characters up to `charIndex`.

**Returns:** `number` — 1-based line number  
**Used for:** Converting `matchIndices` from `constructNewFileContent` to line numbers for VS Code diff highlighting. In headless mode this is calculated but not displayed.

---

## The 4-Stage Match Cascade

Every SEARCH block goes through this cascade in order. The first successful match wins.

```
Stage 1: Exact match
  originalContent.indexOf(searchContent, lastProcessedIndex)
  → fastest, most reliable
  → fails when model added/removed whitespace

Stage 2: Line-trimmed match (lineTrimmedFallbackMatch)
  Compare line-by-line after trim()
  → catches indentation changes
  → fails when model rewrote a line's content

Stage 3: Block anchor match (blockAnchorFallbackMatch)
  Match first + last line of 3+ line blocks
  → catches middle-of-block changes
  → CAN MATCH WRONG LOCATION in files with repeated patterns

Stage 4: Full-file search
  originalContent.indexOf(searchContent, 0)
  → searches entire file ignoring current position
  → marks as out-of-order if before current position
  → last resort before throwing

THROW:
  Error: "The SEARCH block: ... does not match anything in the file."
  → returned to AI as tool error
  → AI may retry or give up
```

---

## V2 Algorithm (state-machine based)

`constructNewFileContentV2` uses an explicit `ProcessingState` enum:
```typescript
enum ProcessingState {
  Idle = 0,
  StateSearch = 1 << 0,
  StateReplace = 1 << 1,
}
```

Class `NewFileContentConstructor` holds state across chunk calls. More robust error handling. **Does NOT return `matchIndices`** — always returns empty array. Currently not used by Villa Code's autofix path (V1 is default).

---

## Common Failure Modes

| Failure | Cause | Symptom |
|---|---|---|
| `SEARCH block does not match` error | Model produced inexact SEARCH content; weak model | AI gets tool error, retries or aborts |
| Block-anchor matches wrong location | Repeated code patterns (same first/last line) | Wrong code replaced, file logically broken |
| Out-of-order replacement applied incorrectly | Model produced blocks in wrong order | Content duplicated or displaced |
| Syntax error after multi-fix | Multiple fixes on same file; second fix uses stale line numbers | File becomes unparseable |
| Partial marker in last line of chunk | Streaming chunk ends mid-marker | Last line stripped, replacement may be partial |
