// ─── Autofix Integration — Shared Types ──────────────────────────────────────

export interface AutofixIssue {
  id?: string
  file: string           // relative path inside workspace
  line?: number
  severity?: string
  type?: string
  message: string
  code?: string
  suggestion?: string
  description?: string
  suggestedFix?: {
    description: string
    replacement: string
  }
}

export interface AutofixSnapshot {
  filePath: string
  before: string
}

export type AutofixSnapshotKey = string  // `${workspaceId}::${taskId}::${filePath}`

// Returned by POST /autofix
export interface AutofixStartResult {
  taskId: string
  alreadyResolved?: boolean
  message?: string
}

// Returned by GET /autofix/:taskId/status
export interface AutofixStatusResult {
  taskId: string
  isActive: boolean
  isStreaming: boolean
  didEditFile: boolean
  didFinishStream: boolean
  consecutiveMistakeCount: number
  lastMessages: { role: string; text: string; ts?: number }[]
}

// Returned by GET /autofix/:taskId/diff
export interface AutofixDiffResult {
  filePath: string
  diff: string
  hasChanges: boolean
  beforeLength: number
  afterLength: number
  taskRunning: boolean
  didEditFile: boolean
}
