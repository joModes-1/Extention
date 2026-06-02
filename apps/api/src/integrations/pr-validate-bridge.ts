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

/** Normalize for comparison: ignore trailing whitespace + CRLF differences. */
function normalizeForCompare(s: string): string {
  return s.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trim()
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
    const line = issue.range?.startLine ?? 1
    const endLine = Math.max(line, issue.range?.endLine ?? line)
    // Only report on lines touched by the PR (or all lines for new files)
    if (changedLines.length > 0 && !changedLines.includes(line)) continue

    // Only attach a GitHub ```suggestion``` block when the validator produced a
    // concrete replacement that GENUINELY differs from the current file content
    // at those lines. Posting an identical block makes GitHub disable the
    // "Apply suggestion" button ("no changes were made to the code"), so we'd
    // rather post a plain explanation comment than a dead suggestion.
    const replacement = issue.suggestedFix?.replacement
    let suggestion: string | undefined
    if (typeof replacement === 'string' && replacement.length > 0) {
      const currentSource = sliceLines(content, line, endLine)
      if (normalizeForCompare(replacement) !== normalizeForCompare(currentSource)) {
        suggestion = replacement
      }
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
