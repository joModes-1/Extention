import type { ValidateFn, PRReviewFinding, FindingSeverity } from './github-pr-review'
import { orchestrateValidation } from '../orchestrator'
import type { Issue } from '@ai-validator/shared/types'

function severityMap(s: string): FindingSeverity {
  if (s === 'critical' || s === 'major') return 'error'
  if (s === 'minor') return 'warning'
  return 'info'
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

    findings.push({
      id: issue.id,
      message: issue.message,
      severity: severityMap(issue.severity),
      line,
      column: issue.range?.startCol,
      ruleId: issue.ruleId,
      suggestion: issue.suggestedFix?.replacement,
    })
  }

  return findings
}
