import type { ValidateFn, PRReviewFinding, FindingSeverity } from './github-pr-review'
import { orchestrateValidation } from '../orchestrator'
import type { Issue } from '@ai-validator/shared/types'

function severityMap(s: string): FindingSeverity {
  if (s === 'critical' || s === 'major') return 'error'
  if (s === 'minor') return 'warning'
  return 'info'
}

/**
 * Extract the verbatim source for lines [startLine, endLine] (1-indexed,
 * inclusive). Used to verify a suggested replacement actually differs from
 * what's already in the file — GitHub greys out the "Apply suggestion" button
 * when the suggestion block content equals the current lines ("no changes
 * were made to the code").
 */
function sliceLines(content: string, startLine: number, endLine: number): string {
  const lines = content.split('\n')
  return lines.slice(startLine - 1, endLine).join('\n')
}

/** Normalize a single line for comparison: ignore trailing ws + CRLF. */
function normalizeLine(s: string): string {
  return s.replace(/\r$/, '').replace(/[ \t]+$/, '')
}

/** Normalize a block for comparison: per-line trim of trailing ws, drop a
 *  trailing empty line, ignore leading/trailing blank lines. */
function normalizeForCompare(s: string): string {
  return s.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trim()
}

/**
 * Locate a block of source within `content`. The AI's reported line numbers
 * drift (it miscounts, or counts within a chunk), so we trust the *content*
 * the AI quoted (`existingCode`) over its line number. We search the whole
 * file for a contiguous run of lines matching `existingCode` and return the
 * 1-indexed [start, end] of the occurrence NEAREST the AI's hint line.
 *
 * Returns null if the block can't be found (then the caller falls back to the
 * AI's reported line).
 */
function locateBlock(
  content: string,
  existingCode: string,
  hintLine: number,
): { start: number; end: number } | null {
  const fileLines = content.split('\n').map(normalizeLine)
  let blockLines = existingCode.split('\n').map(normalizeLine)
  // Drop a trailing empty line that often comes from the AI's quoting.
  while (blockLines.length > 1 && blockLines[blockLines.length - 1] === '') {
    blockLines = blockLines.slice(0, -1)
  }
  if (blockLines.length === 0 || blockLines.every((l) => l.trim() === '')) return null

  const first = blockLines[0]
  let best: { start: number; end: number } | null = null
  let bestDist = Infinity
  for (let i = 0; i + blockLines.length <= fileLines.length + 0; i++) {
    if (fileLines[i] !== first) continue
    let ok = true
    for (let j = 1; j < blockLines.length; j++) {
      if (fileLines[i + j] !== blockLines[j]) { ok = false; break }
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

export const prValidateBridge: ValidateFn = async ({ path, content, changedLines }) => {
  const result = await orchestrateValidation({
    content,
    fileName: path,
    fileType: path.split('.').pop(),
    userId: 'github-pr-reviewer',
    userPlan: 'pro' as any,
    mode: 'sync',
    skipCache: false,
  })

  const issues: Issue[] = result?.issues ?? []
  const findings: PRReviewFinding[] = []

  for (const issue of issues) {
    let line = issue.range?.startLine ?? 1
    let endLine = Math.max(line, issue.range?.endLine ?? line)

    const replacement = issue.suggestedFix?.replacement
    const existingCode = issue.suggestedFix?.existingCode
    let suggestion: string | undefined

    if (typeof replacement === 'string' && replacement.length > 0) {
      // Re-anchor to where existingCode ACTUALLY appears in the file. This
      // fixes both failure modes: (a) the comment landing on the wrong line,
      // and (b) the suggestion block matching the displayed line (which makes
      // GitHub grey out "Apply suggestion" as "no changes were made").
      if (existingCode && existingCode.trim()) {
        const loc = locateBlock(content, existingCode, line)
        if (loc) {
          line = loc.start
          endLine = loc.end
        }
      }
      // Only attach the ```suggestion``` block when it genuinely differs from
      // the (re-anchored) current source. Otherwise post a plain comment.
      const currentSource = sliceLines(content, line, endLine)
      if (normalizeForCompare(replacement) !== normalizeForCompare(currentSource)) {
        suggestion = replacement
      }
    }

    // Comment must land on a line in the PR diff, else GitHub rejects it.
    // (Filter AFTER re-anchoring, since the anchor line may have moved.)
    if (changedLines.length > 0 && !changedLines.includes(line)) continue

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
