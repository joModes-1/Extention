/* eslint-disable no-console */
/**
 * Standalone proof harness for the GitHub PR suggestion pipeline.
 *
 *   npx ts-node src/integrations/suggestion-proof.ts
 *
 * Exercises the REAL functions (mapIssuesToFindings + formatReview +
 * extractCommentableLines) against realistic data — including the actual AI
 * output we logged and the misanchor scenario from PR #3 — and asserts that:
 *   • a concrete fix on an in-diff line produces a finding anchored to the
 *     CORRECT line with an applicable ```suggestion``` block,
 *   • a bug whose real location is OUTSIDE the diff is dropped (not misanchored),
 *   • the equality / indentation / multi-line rules behave.
 */

import { mapIssuesToFindings } from './pr-finding-mapper'
import { formatReview } from './github-pr-review/review-formatter'
import { extractCommentableLines } from './github-pr-review/diff-extractor'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, detail = '') {
  if (cond) {
    pass++
    console.log(`  ✅ ${name}`)
  } else {
    fail++
    console.log(`  ❌ ${name}${detail ? `  — ${detail}` : ''}`)
  }
}

// Helper: does the formatted review body for these findings contain an
// applicable suggestion block (fenced ```suggestion) on the expected file?
function findingsToBody(findings: ReturnType<typeof mapIssuesToFindings>) {
  const byFile = new Map<string, typeof findings>()
  for (const f of findings) {
    const arr = byFile.get('test.js') ?? []
    arr.push(f)
    byFile.set('test.js', arr)
  }
  return formatReview({
    findingsByFile: byFile as any,
    totalFilesReviewed: 1,
    totalFilesSkipped: 0,
    appLabel: 'Villa AI',
  })
}

console.log('\n══════════════════════════════════════════════════════════════')
console.log(' GitHub PR suggestion pipeline — proof')
console.log('══════════════════════════════════════════════════════════════\n')

// ─────────────────────────────────────────────────────────────────────────
// CASE 1 — REAL AI output: the "add continue;" fix on an in-diff block.
// This is verbatim from the logged DiffComputer.js validation.
// ─────────────────────────────────────────────────────────────────────────
console.log('CASE 1 — real single-block fix, code is in the diff:')
{
  // A file whose lines 18..21 contain exactly the AI's existingCode block.
  const content = [
    'function parseSearchReplacePairs(content) {',          // 1
    '    const pairs = [];',                                  // 2
    '    const searchRegex = /-{7,} SEARCH/g;',              // 3
    '    const searchPositions = [];',                        // 4
    '    let match;',                                          // 5
    '    while ((match = searchRegex.exec(content)) !== null) {', // 6
    '        searchPositions.push(match.index);',            // 7
    '    }',                                                   // 8
    '    for (let i = 0; i < searchPositions.length; i++) {', // 9
    '        const start = searchPositions[i];',             // 10
    '        const end = i < searchPositions.length - 1 ? searchPositions[i + 1] : content.length;', // 11
    '        const blockContent = content.substring(start, end);', // 12
    '        const afterSearch = blockContent.substring(MARKERS.SEARCH_BLOCK.length).replace(/^\\r?\\n/, "");', // 13
    '        const separatorIndex = afterSearch.indexOf(MARKERS.SEARCH_SEPARATOR);', // 14
    '        // padding',                                      // 15
    '        // padding',                                      // 16
    '        // padding',                                      // 17
    '        if (separatorIndex === -1) {',                   // 18
    '            const searchContent = afterSearch.trimEnd();', // 19
    '            pairs.push({ search: searchContent, replace: "" });', // 20
    '        }',                                               // 21
    '    }',                                                   // 22
    '}',                                                       // 23
  ].join('\n')

  const issue: any = {
    id: 'bug-1',
    message: 'Unreachable code after separatorIndex === -1 block',
    severity: 'critical',
    // AI's reported line is WRONG (it said 34-35); the real block is 18..21.
    range: { startLine: 34, startCol: 1, endLine: 35, endCol: 1 },
    ruleId: 'ai-reasoning',
    suggestedFix: {
      description: 'Add continue; to skip to next iteration',
      existingCode:
        'if (separatorIndex === -1) {\n            const searchContent = afterSearch.trimEnd();\n            pairs.push({ search: searchContent, replace: "" });\n        }',
      replacement:
        'if (separatorIndex === -1) {\n            const searchContent = afterSearch.trimEnd();\n            pairs.push({ search: searchContent, replace: "" });\n            continue;\n        }',
    },
  }

  // The diff touched lines 9..23 (the whole loop) — so 18..21 are commentable.
  const changedLines = Array.from({ length: 23 - 9 + 1 }, (_, k) => 9 + k)
  const findings = mapIssuesToFindings([issue], content, changedLines)

  check('exactly one finding produced', findings.length === 1, `got ${findings.length}`)
  const f = findings[0]
  check('anchored to the REAL block start (line 18), not AI line 34', f?.line === 18, `line=${f?.line}`)
  check('span ends at line 21', f?.endLine === 21, `endLine=${f?.endLine}`)
  check('a suggestion block is attached', !!f?.suggestion)
  check('suggestion contains the new "continue;" line', !!f?.suggestion?.includes('continue;'))
  check(
    'suggestion is reindented to file (12 spaces before continue;)',
    !!f?.suggestion?.includes('\n            continue;'),
    JSON.stringify(f?.suggestion),
  )

  const review = findingsToBody(findings)
  check('formatted body has a fenced ```suggestion block', review.inlineComments[0]?.body.includes('```suggestion'))
  check('review event is REQUEST_CHANGES (error severity)', review.reviewEvent === 'REQUEST_CHANGES')
  console.log('\n  --- rendered inline comment body ---')
  console.log(
    review.inlineComments[0]?.body
      .split('\n')
      .map((l) => '    | ' + l)
      .join('\n'),
  )
  console.log('')
}

// ─────────────────────────────────────────────────────────────────────────
// CASE 2 — MISANCHOR PROTECTION (the PR #3 failure):
// AI reports an in-diff line, but the code it quoted actually lives OUTSIDE
// the diff. Old behavior posted the comment on the wrong in-diff line. New
// behavior must DROP it.
// ─────────────────────────────────────────────────────────────────────────
console.log('CASE 2 — bug located OUTSIDE the diff is dropped, not misanchored:')
{
  const content = [
    'import React from "react"',                              // 1
    'import { Box, Text } from "ink"',                        // 2  (in diff)
    'import { useTerminalSize } from "../hooks/useTerminalSize"', // 3
    '',                                                        // 4
    'export const ActionButtons = ({ config, mode }) => {',  // 5
    '  const enabled = config.enableButtons',                 // 6  (the real bug, OFF diff)
    '  return null',                                          // 7
    '}',                                                      // 8
  ].join('\n')

  const issue: any = {
    id: 'bug-2',
    message: 'Directly accesses config.enableButtons without a default — crashes if config is undefined',
    severity: 'critical',
    // AI mislabeled the line as 2 (an import line that IS in the diff).
    range: { startLine: 2, startCol: 1, endLine: 2, endCol: 1 },
    suggestedFix: {
      existingCode: '  const enabled = config.enableButtons',
      replacement: '  const enabled = config?.enableButtons',
    },
  }

  // Diff only touched the import region (lines 1..3). Line 6 (the real bug) is NOT in the diff.
  const changedLines = [1, 2, 3]
  const findings = mapIssuesToFindings([issue], content, changedLines)

  check('finding is DROPPED (real code off-diff, would have misanchored)', findings.length === 0, `got ${findings.length} at line ${findings[0]?.line}`)
}

// ─────────────────────────────────────────────────────────────────────────
// CASE 3 — same bug, but now the buggy line IS in the diff → anchored + suggestion.
// ─────────────────────────────────────────────────────────────────────────
console.log('CASE 3 — same bug with the buggy line IN the diff → anchored + suggestion:')
{
  const content = [
    'export const ActionButtons = ({ config, mode }) => {',  // 1
    '  const enabled = config.enableButtons',                 // 2  (bug, in diff)
    '  return null',                                          // 3
    '}',                                                      // 4
  ].join('\n')

  const issue: any = {
    id: 'bug-3',
    message: 'Directly accesses config.enableButtons without a default',
    severity: 'critical',
    range: { startLine: 99, startCol: 1, endLine: 99, endCol: 1 }, // wrong AI line
    suggestedFix: {
      existingCode: '  const enabled = config.enableButtons',
      replacement: '  const enabled = config?.enableButtons',
    },
  }
  const changedLines = [1, 2, 3, 4]
  const findings = mapIssuesToFindings([issue], content, changedLines)

  check('one finding produced', findings.length === 1)
  check('anchored to the real buggy line 2', findings[0]?.line === 2, `line=${findings[0]?.line}`)
  check('single-line (no endLine)', findings[0]?.endLine === undefined)
  check('suggestion attached', !!findings[0]?.suggestion)
  check('suggestion is the optional-chained fix', findings[0]?.suggestion === '  const enabled = config?.enableButtons', JSON.stringify(findings[0]?.suggestion))
}

// ─────────────────────────────────────────────────────────────────────────
// CASE 4 — no improvedCode (architectural finding) → plain comment, no suggestion.
// ─────────────────────────────────────────────────────────────────────────
console.log('CASE 4 — finding with no replacement → plain comment, no suggestion:')
{
  const content = ['line one', 'line two', 'line three'].join('\n')
  const issue: any = {
    id: 'arch-1',
    message: 'Consider extracting a service layer',
    severity: 'minor',
    range: { startLine: 2, startCol: 1, endLine: 2, endCol: 1 },
    suggestedFix: undefined,
  }
  const findings = mapIssuesToFindings([issue], content, [1, 2, 3])
  check('finding kept (in-diff plain comment)', findings.length === 1)
  check('no suggestion attached', findings[0]?.suggestion === undefined)
}

// ─────────────────────────────────────────────────────────────────────────
// CASE 5 — replacement equals current source → NO suggestion (GitHub would
// grey out "Commit suggestion" as "no changes made"). Must post plain comment.
// ─────────────────────────────────────────────────────────────────────────
console.log('CASE 5 — replacement identical to source → suggestion suppressed:')
{
  const content = ['const x = 1', 'const y = 2', 'const z = 3'].join('\n')
  const issue: any = {
    id: 'noop-1',
    message: 'Looks fine but AI echoed the same line',
    severity: 'warning',
    range: { startLine: 2, startCol: 1, endLine: 2, endCol: 1 },
    suggestedFix: {
      existingCode: 'const y = 2',
      replacement: 'const y = 2', // identical
    },
  }
  const findings = mapIssuesToFindings([issue], content, [1, 2, 3])
  check('finding kept', findings.length === 1)
  check('anchored to line 2', findings[0]?.line === 2)
  check('suggestion suppressed (identical to source)', findings[0]?.suggestion === undefined)
}

// ─────────────────────────────────────────────────────────────────────────
// CASE 6 — indentation drift: AI returns improvedCode with NO indentation; the
// file uses 4-space indent. Reindent must restore it and the suggestion must
// still differ from source (so the button stays enabled).
// ─────────────────────────────────────────────────────────────────────────
console.log('CASE 6 — indentation drift is corrected, suggestion still applicable:')
{
  const content = ['function f() {', '    return a + b', '}'].join('\n')
  const issue: any = {
    id: 'indent-1',
    message: 'Use strict equality / fix expression',
    severity: 'major',
    range: { startLine: 2, startCol: 1, endLine: 2, endCol: 1 },
    suggestedFix: {
      existingCode: '    return a + b',
      replacement: 'return a - b', // AI dropped the indentation
    },
  }
  const findings = mapIssuesToFindings([issue], content, [1, 2, 3])
  check('suggestion attached', !!findings[0]?.suggestion)
  check('suggestion reindented to 4 spaces', findings[0]?.suggestion === '    return a - b', JSON.stringify(findings[0]?.suggestion))
}

// ─────────────────────────────────────────────────────────────────────────
// CASE 7 — diff-extractor integration: derive commentable lines from a real
// unified patch, then confirm a fix on a context line in the hunk anchors.
// ─────────────────────────────────────────────────────────────────────────
console.log('CASE 7 — commentable lines come from a real diff patch:')
{
  const content = [
    'export function getGutterWidth(n) {',  // 1
    '  return String(n).length',            // 2 (context, in hunk)
    '}',                                     // 3
    '',                                      // 4
    'export function computeDiff(a, b) {',  // 5 (added)
    '  if (a = b) return []',                // 6 (added, the bug)
    '  return diff(a, b)',                   // 7 (added)
    '}',                                     // 8 (added)
  ].join('\n')

  // Unified patch: context lines 1..3, then added lines 5..8.
  const patch = [
    '@@ -1,3 +1,8 @@',
    ' export function getGutterWidth(n) {',
    '   return String(n).length',
    ' }',
    '+',
    '+export function computeDiff(a, b) {',
    '+  if (a = b) return []',
    '+  return diff(a, b)',
    '+}',
  ].join('\n')

  const range = extractCommentableLines(patch)
  const changedLines = Array.from(range.lines).sort((a, b) => a - b)
  // Lines 1..3 are context, 4 is an added blank line, 5..8 are added code — all commentable.
  check('diff parsed lines 1..8 commentable', changedLines.join(',') === '1,2,3,4,5,6,7,8', changedLines.join(','))

  const issue: any = {
    id: 'assign-1',
    message: 'Assignment in condition: `if (a = b)` should be `if (a === b)`',
    severity: 'critical',
    range: { startLine: 1, startCol: 1, endLine: 1, endCol: 1 }, // wrong AI line
    suggestedFix: {
      existingCode: '  if (a = b) return []',
      replacement: '  if (a === b) return []',
    },
  }
  const findings = mapIssuesToFindings([issue], content, changedLines)
  check('anchored to the real bug line 6', findings[0]?.line === 6, `line=${findings[0]?.line}`)
  check('suggestion attached with === fix', findings[0]?.suggestion === '  if (a === b) return []', JSON.stringify(findings[0]?.suggestion))
}

// ─────────────────────────────────────────────────────────────────────────
// CASE 8 — THE PR #3 SCENARIO: explanation-only finding (NO improvedCode), AI
// reports a wrong line (an import line that is in the diff), but quotes the real
// buggy body line in existingCode/problemCode. Must re-anchor to the real line
// with a PLAIN comment — NOT misanchor onto the import line.
// ─────────────────────────────────────────────────────────────────────────
console.log('CASE 8 — PR #3: comment-only finding re-anchors instead of misanchoring:')
{
  const content = [
    'import React from "react"',                              // 1 (in diff)
    'import { Box, Text } from "ink"',                        // 2 (in diff)
    '',                                                        // 3
    'export const ActionButtons = ({ config, mode }) => {',  // 4
    '  if (config.enableButtons) {',                          // 5 (real bug line, in diff)
    '    return <Box />',                                      // 6
    '  }',                                                     // 7
    '  return null',                                          // 8
    '}',                                                       // 9
  ].join('\n')

  // No suggestedFix at all — the validator instead surfaces top-level
  // existingCode/problemCode (as it now does). AI mislabeled the line as 2.
  const issue: any = {
    id: 'pr3-1',
    message: 'Directly accesses config.enableButtons without a default — crashes if config is undefined',
    severity: 'critical',
    range: { startLine: 2, startCol: 1, endLine: 2, endCol: 1 }, // WRONG (import line)
    existingCode: '  if (config.enableButtons) {',               // AI's verbatim quote
    problemCode: 'import { Box, Text } from "ink"',              // drifted slice (would misanchor)
  }
  const changedLines = [1, 2, 3, 4, 5, 6, 7, 8, 9]
  const findings = mapIssuesToFindings([issue], content, changedLines)

  check('one finding produced', findings.length === 1)
  check('re-anchored to the REAL bug line 5 (not import line 2)', findings[0]?.line === 5, `line=${findings[0]?.line}`)
  check('plain comment (no fix → no suggestion)', findings[0]?.suggestion === undefined)
}

console.log('\n══════════════════════════════════════════════════════════════')
console.log(` RESULT: ${pass} passed, ${fail} failed`)
console.log('══════════════════════════════════════════════════════════════\n')

process.exit(fail === 0 ? 0 : 1)
