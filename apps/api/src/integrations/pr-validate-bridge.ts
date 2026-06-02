import type { ValidateFn, PRReviewFinding, FindingSeverity } from './github-pr-review'
import { orchestrateValidation } from '../orchestrator'
import type { Issue } from '@ai-validator/shared/types'

function severityMap(s: string): FindingSeverity {
  if (s === 'critical' || s === 'major') return 'error'
  if (s === 'minor') return 'warning'
  return 'info'
}

// Split content into 1-indexed lines for suggestion fallback
function getLine(content: string, lineNumber: number): string | undefined {
  return content.split('\n')[lineNumber - 1]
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
    // Only report on lines touched by the PR (or all lines for new files)
    if (changedLines.length > 0 && !changedLines.includes(line)) continue

    // Prefer a verbatim replacement from the validator.
    // Fall back to the current line so GitHub always renders a suggestion
    // block — the reviewer can edit the pre-filled line before clicking Apply.
    const suggestion =
      issue.suggestedFix?.replacement ??
      getLine(content, line)

    findings.push({
      id: issue.id,
      message: issue.message,
      severity: severityMap(issue.severity),
      line,
      column: issue.range?.startCol,
      ruleId: issue.ruleId,
      suggestion,
    })
  }

  return findings
}
