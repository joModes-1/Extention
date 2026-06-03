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

/** Leading whitespace (spaces/tabs) of a line. */
function leadingWs(s: string): string {
  const m = /^[ \t]*/.exec(s)
  return m ? m[0] : ''
}

/**
 * Reindent `block` so its first line carries `targetIndent`, shifting every
 * subsequent line by the same delta. The AI frequently quotes `improvedCode`
 * with its own idea of indentation (or none); committing that verbatim would
 * mangle the file's formatting. We strip the block's own first-line indent and
 * reapply the file's actual indent, preserving relative nesting between lines.
 */
function reindentBlock(block: string, targetIndent: string): string {
  const lines = block.replace(/\r\n/g, '\n').split('\n')
  if (lines.length === 0) return block
  const firstIndent = leadingWs(lines[0])
  return lines
    .map((ln, i) => {
      if (ln.trim() === '') return ln // leave blank lines untouched
      if (i === 0) return targetIndent + ln.slice(firstIndent.length)
      // Re-base lines that shared the first line's indent; leave deeper/odd
      // indentation alone so we don't flatten intentional nesting.
      if (ln.startsWith(firstIndent)) return targetIndent + ln.slice(firstIndent.length)
      return ln
    })
    .join('\n')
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
  // Compare on TRIMMED content. The AI's `existingCode` quote routinely drifts
  // in leading indentation (it re-indents, or quotes from a chunk), which made
  // an exact match fail and forced a fallback to the AI's (often wrong) line —
  // the single biggest cause of mis-anchored / dropped suggestions.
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

    let replacement = issue.suggestedFix?.replacement
    const existingCode = issue.suggestedFix?.existingCode
    let suggestion: string | undefined

    if (typeof replacement === 'string' && replacement.length > 0) {
      if (existingCode && existingCode.trim()) {
        const loc = locateBlock(content, existingCode, line)
        if (loc) {
          // Only move the anchor if the re-anchored line is actually in the
          // diff. If locateBlock found the code but it's on an unchanged line
          // outside the diff hunks, stay on the AI's original (in-diff) line
          // so the comment is still visible — just without a suggestion block.
          const anchorInDiff =
            changedLines.length === 0 || changedLines.includes(loc.start)
          if (anchorInDiff) {
            line = loc.start
            endLine = loc.end
            const fileLines = content.split('\n')
            const targetIndent = leadingWs(fileLines[line - 1] ?? '')
            replacement = reindentBlock(replacement, targetIndent)
          }
          // If anchor is off-diff we fall through with the original line and
          // drop the suggestion below (currentSource won't match).
        }
      }
      // Only attach the ```suggestion``` block when it genuinely differs from
      // the (re-anchored) current source. Otherwise post a plain comment.
      const currentSource = sliceLines(content, line, endLine)
      if (normalizeForCompare(replacement) !== normalizeForCompare(currentSource)) {
        suggestion = replacement
      }
    }

    // Drop findings whose line is entirely outside the diff — GitHub rejects
    // the whole review if any comment is off-diff. Context lines (unchanged
    // lines visible in the hunk) are included in changedLines by the pipeline.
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

  // Diagnostic: how many issues came back vs. findings emitted, and on which
  // lines. The pipeline's diff filter runs AFTER this, so if findings land on
  // lines outside the PR's hunks they'll still be dropped downstream.
  console.log(
    `[pr-validate-bridge] ${path}: ${issues.length} issue(s) → ${findings.length} finding(s); ` +
      `lines=[${findings.map((f) => (f.endLine ? `${f.line}-${f.endLine}` : f.line)).join(', ')}] ` +
      `withSuggestion=${findings.filter((f) => f.suggestion).length}`,
  )

  return findings
}
