import type { ValidateFn } from './github-pr-review'
import { orchestrateValidation } from '../orchestrator'
import type { Issue } from '@ai-validator/shared/types'
import { mapIssuesToFindings } from './pr-finding-mapper'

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
  const findings = mapIssuesToFindings(issues, content, changedLines)

  // Diagnostic: how many issues came back vs. findings emitted, on which lines,
  // and how many carry an applicable suggestion. Reveals at a glance whether
  // suggestions are surviving the anchoring/diff filter.
  console.log(
    `[pr-validate-bridge] ${path}: ${issues.length} issue(s) → ${findings.length} finding(s); ` +
      `lines=[${findings.map((f) => (f.endLine ? `${f.line}-${f.endLine}` : f.line)).join(', ')}] ` +
      `withSuggestion=${findings.filter((f) => f.suggestion).length}`,
  )

  return findings
}
