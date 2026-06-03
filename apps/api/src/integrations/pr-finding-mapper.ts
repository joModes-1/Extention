/**
 * PURE transform: AI validator issues → GitHub PR review findings.
 *
 * Zero I/O and zero heavy imports, so the anchoring/suggestion logic — the part
 * that decides whether a comment lands on the right line and carries an
 * applicable ```suggestion``` block — is exhaustively unit-testable in
 * isolation (see pr-finding-mapper.test.ts). The bridge (pr-validate-bridge.ts)
 * just wires the orchestrator's output into this function.
 */

import type { PRReviewFinding, FindingSeverity } from './github-pr-review'
import type { Issue } from '@ai-validator/shared/types'

export function severityMap(s: string): FindingSeverity {
  if (s === 'critical' || s === 'major') return 'error'
  if (s === 'minor') return 'warning'
  return 'info'
}

/**
 * Extract the verbatim source for lines [startLine, endLine] (1-indexed,
 * inclusive). Used to verify a suggested replacement actually differs from
 * what's already in the file — GitHub greys out the "Commit suggestion" button
 * when the suggestion block content equals the current lines ("no changes
 * were made to the code").
 */
export function sliceLines(content: string, startLine: number, endLine: number): string {
  const lines = content.split('\n')
  return lines.slice(startLine - 1, endLine).join('\n')
}

/** Normalize a single line for comparison: ignore trailing ws + CRLF. */
export function normalizeLine(s: string): string {
  return s.replace(/\r$/, '').replace(/[ \t]+$/, '')
}

/** Leading whitespace (spaces/tabs) of a line. */
export function leadingWs(s: string): string {
  const m = /^[ \t]*/.exec(s)
  return m ? m[0] : ''
}

/**
 * Restore the file's indentation on a replacement block the AI quoted.
 *
 * Observed AI convention (confirmed from real output): the model DEDENTS only
 * the FIRST line of a quoted block — it strips that line's leading whitespace —
 * while keeping every inner line at its absolute file indentation. E.g. for a
 * block whose file lines are `        if (…) {` / `            body` / `        }`
 * (8 / 12 / 8 spaces), the AI returns `if (…) {` / `            body` / `        }`
 * (0 / 12 / 8). So all we must do to make the suggestion committable as-is is
 * put the first line's indent back to the file's; the inner lines are already
 * correct. If the AI happened to keep the first line's indent, `targetIndent`
 * equals it and this is a no-op.
 */
export function reindentBlock(block: string, targetIndent: string): string {
  const lines = block.replace(/\r\n/g, '\n').split('\n')
  if (lines.length === 0) return block
  const firstIndent = leadingWs(lines[0])
  lines[0] = targetIndent + lines[0].slice(firstIndent.length)
  return lines.join('\n')
}

/** Normalize a block for comparison: per-line trim of trailing ws, drop a
 *  trailing empty line, ignore leading/trailing blank lines. */
export function normalizeForCompare(s: string): string {
  return s.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trim()
}

/**
 * Locate a block of source within `content`. The AI's reported line numbers
 * drift (it miscounts, or counts within a chunk), so we trust the *content*
 * the AI quoted (`existingCode`) over its line number. We search the whole
 * file for a contiguous run of lines matching `existingCode` and return the
 * 1-indexed [start, end] of the occurrence NEAREST the AI's hint line.
 *
 * Matches on TRIMMED content so the AI's leading-indentation drift doesn't
 * defeat the match (the caller reindents the replacement to the file's real
 * indentation afterward).
 *
 * Returns null if the block can't be found (then the caller falls back to the
 * AI's reported line).
 */
export function locateBlock(
  content: string,
  existingCode: string,
  hintLine: number,
): { start: number; end: number } | null {
  const fileTrim = content.split('\n').map((l) => normalizeLine(l).trim())
  let blockLines = existingCode.split('\n').map((l) => normalizeLine(l).trim())
  // Drop trailing empty lines that often come from the AI's quoting.
  while (blockLines.length > 1 && blockLines[blockLines.length - 1] === '') {
    blockLines = blockLines.slice(0, -1)
  }
  if (blockLines.length === 0 || blockLines.every((l) => l === '')) return null

  const first = blockLines[0]
  let best: { start: number; end: number } | null = null
  let bestDist = Infinity
  for (let i = 0; i + blockLines.length <= fileTrim.length; i++) {
    if (fileTrim[i] !== first) continue
    let ok = true
    for (let j = 1; j < blockLines.length; j++) {
      if (fileTrim[i + j] !== blockLines[j]) { ok = false; break }
    }
    if (!ok) continue
    const start = i + 1 // 1-indexed
    const dist = Math.abs(start - hintLine)
    if (dist < bestDist) {
      bestDist = dist
      best = { start, end: start + blockLines.length - 1 }
    }
  }
  return best
}

/**
 * Map AI issues + file content + the set of diff-commentable lines → GitHub PR
 * findings.
 *
 * Anchoring rules (why comments land on the right line with a working "Commit
 * suggestion" button):
 *
 *   1. If the AI quoted `existingCode`, find where that code ACTUALLY lives in
 *      the file (locateBlock). That located line — NOT the AI's reported line,
 *      which routinely drifts — is the truthful anchor.
 *   2. If the located code is OUTSIDE the diff, GitHub can't host an inline
 *      comment there, and posting on the AI's reported line would misanchor the
 *      comment onto unrelated code. So we DROP it rather than mislead.
 *   3. A ```suggestion``` block is attached only when (a) we have a confident
 *      anchor (located in-diff), (b) the whole replaced range is in-diff (for
 *      multi-line) or we collapse a single-line replacement, and (c) the
 *      replacement genuinely differs from the current source.
 *   4. If `existingCode` can't be located, we fall back to the AI's reported
 *      line ONLY if it's in-diff, and post a plain comment (no suggestion,
 *      because we can't trust the anchor enough to replace lines).
 *
 * @param changedLines 1-indexed lines GitHub will accept a comment on (added +
 *                     context visible in the hunk). Empty = treat all lines as
 *                     commentable (tests / non-PR callers).
 */
export function mapIssuesToFindings(
  issues: Issue[],
  content: string,
  changedLines: number[],
): PRReviewFinding[] {
  const inDiff = (ln: number) => changedLines.length === 0 || changedLines.includes(ln)
  const rangeInDiff = (start: number, end: number) => {
    for (let ln = start; ln <= end; ln++) if (!inDiff(ln)) return false
    return true
  }

  const fileLines = content.split('\n')
  const findings: PRReviewFinding[] = []

  for (const issue of issues) {
    const aiLine = issue.range?.startLine ?? 1
    const aiEndLine = Math.max(aiLine, issue.range?.endLine ?? aiLine)

    let line = aiLine
    let endLine = aiEndLine
    const replacement = issue.suggestedFix?.replacement
    // Re-anchoring is DECOUPLED from having a fix: use the AI's verbatim quote
    // wherever it lives — inside suggestedFix (when there's a fix), or the
    // top-level existingCode/problemCode the validator now always emits. This
    // lets explanation-only findings (no improvedCode) still anchor to the
    // real line instead of the AI's drifted one.
    const existingCode =
      (issue.suggestedFix as { existingCode?: string } | undefined)?.existingCode ??
      (issue as { existingCode?: string }).existingCode ??
      (issue as { problemCode?: string }).problemCode
    let suggestion: string | undefined

    const located =
      existingCode && existingCode.trim() ? locateBlock(content, existingCode, aiLine) : null

    if (located) {
      // We know exactly where the quoted code is — that's the truthful anchor.
      if (!inDiff(located.start)) {
        // Real code is outside the PR diff: an inline comment can't live there
        // and the AI's line would misanchor. Drop rather than mislead.
        continue
      }
      line = located.start
      endLine = located.end

      if (typeof replacement === 'string' && replacement.length > 0) {
        const targetIndent = leadingWs(fileLines[line - 1] ?? '')
        const reindented = reindentBlock(replacement, targetIndent)

        if (rangeInDiff(line, endLine)) {
          const currentSource = sliceLines(content, line, endLine)
          if (normalizeForCompare(reindented) !== normalizeForCompare(currentSource)) {
            suggestion = reindented
          }
        } else {
          // Span leaves the diff. Collapse to the single (in-diff) first line.
          // A single-line replacement can still apply; a multi-line one can't
          // be partially applied, so we drop the suggestion for it.
          endLine = line
          if (!reindented.includes('\n')) {
            const currentSource = sliceLines(content, line, line)
            if (normalizeForCompare(reindented) !== normalizeForCompare(currentSource)) {
              suggestion = reindented
            }
          }
        }
      }
    } else {
      // Couldn't locate the quoted code. Trust the AI's line only if in-diff,
      // and post a plain comment — we don't have a confident anchor to safely
      // replace lines with a suggestion block.
      if (!inDiff(aiLine)) continue
      endLine = aiEndLine
    }

    findings.push({
      id: issue.id,
      message: issue.message,
      severity: severityMap(issue.severity),
      line,
      endLine: endLine > line ? endLine : undefined,
      column: issue.range?.startCol,
      ruleId: issue.ruleId,
      description: issue.suggestedFix?.description || undefined,
      suggestion,
    })
  }

  return findings
}
