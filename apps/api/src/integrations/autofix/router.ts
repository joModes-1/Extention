/**
 * Autofix Router — Express routes that connect to Cline for AI-powered fixes.
 *
 * Endpoints:
 *   POST   /autofix                        — start a Cline fix task
 *   GET    /autofix/:taskId/status         — is Cline still running?
 *   GET    /autofix/:taskId/diff           — unified diff before vs after
 *   GET    /autofix/:taskId/snapshot       — original file content
 *   POST   /autofix/:taskId/accept         — keep changes (clear snapshot)
 *   POST   /autofix/:taskId/reject         — restore original file
 */

import { Router, Request, Response, IRouter } from 'express'
import * as fs from 'fs'
import * as path from 'path'
import { authenticate, AuthRequest } from '../../middleware/auth'
import { logger } from '../../config/logger'
import { getClineController, setWorkspace, registerTask, ownsTask, releaseTask } from './cline-engine'
import {
  makeKey,
  getSnapshot,
  setSnapshot,
  deleteSnapshot,
  hasSnapshot,
} from './snapshot-store'
import type { AutofixIssue } from './types'

const router: IRouter = Router()

function normalizePath(p: string): string {
  // Strip backslashes, then resolve any ../.. sequences so a crafted path like
  // "../../etc/passwd" cannot escape the workspace root (S-09 / SEC-P0-09).
  const normalized = String(p).replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
  // Split on /, remove all empty segments and ".." components, rejoin.
  const parts = normalized.split('/').filter(seg => seg !== '' && seg !== '..')
  return parts.join('/')
}

/** Assert that absolutePath is inside expectedRoot. Throws AppError if not. */
function assertWithinRoot(absolutePath: string, expectedRoot: string, label: string): void {
  const root = path.resolve(expectedRoot) + path.sep
  const resolved = path.resolve(absolutePath)
  if (!resolved.startsWith(root) && resolved !== path.resolve(expectedRoot)) {
    throw new Error(`Path traversal blocked: ${label} escapes workspace root`)
  }
}

function safeReadFile(absolutePath: string): string {
  try {
    return fs.readFileSync(absolutePath, 'utf-8')
  } catch {
    return ''
  }
}

function safeWriteFile(absolutePath: string, content: string): boolean {
  try {
    fs.writeFileSync(absolutePath, content, 'utf-8')
    return true
  } catch {
    return false
  }
}

/**
 * POST /autofix
 * Body: { workspaceRoot: string, issue: AutofixIssue }
 */
router.post('/', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { workspaceRoot, issue } = req.body as { workspaceRoot: string; issue: AutofixIssue }

    if (!workspaceRoot || !issue?.file || !issue?.message) {
      res.status(400).json({ success: false, error: 'Missing required fields: workspaceRoot, issue.file, issue.message' })
      return
    }

    const resolvedRoot = path.resolve(workspaceRoot)

    // Enforce workspace root containment — reject paths that escape (S-09).
    const allowedBase = process.env.AUTOFIX_WORKSPACE_BASE
    if (allowedBase) {
      assertWithinRoot(resolvedRoot, allowedBase, 'workspaceRoot')
    }

    const issueFilePath = normalizePath(issue.file)
    const absoluteFile = path.join(resolvedRoot, issueFilePath)

    // Verify the resolved file path stays inside the workspace root.
    assertWithinRoot(absoluteFile, resolvedRoot, 'issue.file')

    // Read file content for context
    const fileContent = safeReadFile(absoluteFile)

    // Short-circuit: if suggested replacement already present, nothing to do
    const suggestedReplacement = issue?.suggestedFix?.replacement
    if (
      fileContent.length > 0 &&
      typeof suggestedReplacement === 'string' &&
      suggestedReplacement.trim().length > 0 &&
      fileContent.includes(suggestedReplacement)
    ) {
      res.json({
        success: true,
        data: {
          alreadyResolved: true,
          message: "This issue's suggested fix is already present in the file. Nothing to change.",
        },
      })
      return
    }

    // Boot Cline (idempotent — first call only)
    const controller = await getClineController()

    // Force Cline's workspace root to the repo folder for this task
    setWorkspace(resolvedRoot)

    // Enable yolo mode to bypass all path-based auto-approval checks.
    // In headless mode, isLocatedInPath() fails because getCwd() returns the
    // server's CWD, not the workspace. yoloModeToggled=true makes
    // shouldAutoApproveToolWithPath return true unconditionally.
    try {
      controller.stateManager.setGlobalState('yoloModeToggled', true)
    } catch {
      // setGlobalState may not exist as a method on this state manager
      try {
        controller.stateManager.dispatch({ type: 'SET_GLOBAL_STATE', key: 'yoloModeToggled', value: true })
      } catch {
        logger.warn('[autofix] Could not set yoloModeToggled')
      }
    }

    // Spread existing autoApprovalSettings so all required fields are preserved
    // (enabled, version, etc). Only override the specific action flags needed
    // for headless autofix. Same pattern as ClineMainCopyV2 working version.
    const existingAutoApproval = controller.stateManager.getGlobalSettingsKey('autoApprovalSettings') || {}
    const autofixSettings = {
      backgroundEditEnabled: true,
      autoApprovalSettings: {
        ...existingAutoApproval,
        actions: {
          ...(existingAutoApproval.actions || {}),
          editFiles: true,
          editFilesExternally: false,
        },
      },
    }

    // Build the prompt.
    // We do NOT force write_to_file anymore. Cline's own system prompt instructs it
    // to DEFAULT to replace_in_file (surgical SEARCH/REPLACE) and reserve write_to_file
    // for new/empty files or full restructures. Forcing a whole-file rewrite made weak
    // models regenerate — and drop — the entire file. We describe the fix and let Cline
    // pick its edit tool, while telling it to preserve everything else.
    const isNewOrEmpty = fileContent.trim().length === 0
    const editGuidance = isNewOrEmpty
      ? `The file is empty or new — use the \`write_to_file\` tool to create it.`
      : `Use the \`replace_in_file\` tool with a focused SEARCH/REPLACE block that changes ONLY ` +
        `the lines needed for this fix. Do NOT rewrite the whole file. Preserve every other line ` +
        `exactly — do not refactor, reformat, reorder, remove comments, or touch unrelated code.`

    const prompt =
      `You are an AI code fixer working inside an existing repository. Apply exactly ONE minimal, ` +
      `targeted fix for the issue below, then call \`attempt_completion\`.\n\n` +
      `${editGuidance}\n\n` +
      `Issue (JSON):\n${JSON.stringify(issue, null, 2)}\n\n` +
      `File path (relative to workspace root): ${issueFilePath}\n\n` +
      `Current file content:\n\n\`\`\`\n${fileContent}\n\`\`\`\n\n` +
      `Make the minimal edit now using the appropriate tool, preserving all unrelated code.`

    const taskId = await controller.initTask(prompt, undefined, undefined, undefined, autofixSettings, resolvedRoot)

    // Register ownership so sub-routes can verify the caller owns this task (S-17).
    registerTask(taskId, req.user!.id)

    // Save snapshot for diff/reject later
    const workspaceId = Buffer.from(resolvedRoot).toString('base64').slice(0, 16)
    const snapshotKey = makeKey(workspaceId, taskId, issueFilePath)
    setSnapshot(snapshotKey, { filePath: issueFilePath, before: fileContent })

    res.json({ success: true, data: { taskId, workspaceId } })
  } catch (err: any) {
    logger.error('[autofix] Failed to start task:', err)
    res.status(500).json({ success: false, error: err?.message || 'Autofix failed' })
  }
})

/**
 * GET /autofix/:taskId/status
 */
router.get('/:taskId/status', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { taskId } = req.params
    if (!ownsTask(taskId, req.user!.id)) {
      res.status(403).json({ success: false, error: 'Forbidden' })
      return
    }
    const controller = await getClineController()
    const activeTask = controller.task
    const isThisTask = activeTask?.taskId === taskId
    const clineMessages = isThisTask ? (activeTask as any).clineMessages ?? [] : []
    const lastMessages = clineMessages.slice(-10).map((m: any) => ({
      role: m.type,
      text: typeof m.text === 'string' ? m.text.slice(0, 300) : JSON.stringify(m.text ?? '').slice(0, 300),
      ts: m.ts,
    }))

    res.json({
      success: true,
      data: {
        taskId,
        isActive: isThisTask,
        isStreaming: isThisTask ? activeTask.taskState?.isStreaming === true : false,
        didEditFile: isThisTask ? activeTask.taskState?.didEditFile === true : false,
        didFinishStream: isThisTask ? activeTask.taskState?.didCompleteReadingStream === true : true,
        consecutiveMistakeCount: isThisTask ? activeTask.taskState?.consecutiveMistakeCount ?? 0 : 0,
        lastMessages,
      },
    })
  } catch (err: any) {
    logger.error('[autofix] Status error:', err)
    res.status(500).json({ success: false, error: err?.message || 'Failed to get status' })
  }
})

/**
 * GET /autofix/:taskId/diff?workspaceId=xxx&file=relative/path
 */
router.get('/:taskId/diff', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { taskId } = req.params
    if (!ownsTask(taskId, req.user!.id)) {
      res.status(403).json({ success: false, error: 'Forbidden' })
      return
    }
    const workspaceId = String(req.query.workspaceId || '')
    const filePath = normalizePath(String(req.query.file || ''))

    if (!filePath || !workspaceId) {
      res.status(400).json({ success: false, error: 'Missing query params: workspaceId, file' })
      return
    }

    const snapshotKey = makeKey(workspaceId, taskId, filePath)
    const snapshot = getSnapshot(snapshotKey)

    // We need the workspaceRoot to read the current file — derive from workspaceId stored in POST response
    // The client must pass workspaceRoot OR we look it up from snapshot. Use a header fallback.
    const workspaceRoot = String(req.query.workspaceRoot || req.headers['x-workspace-root'] || '')
    let after = ''
    if (workspaceRoot) {
      after = safeReadFile(path.join(workspaceRoot, filePath))
    }

    const before = snapshot?.before ?? ''
    const hasChanges = before !== after

    const controller = await getClineController()
    const activeTask = controller.task
    const isThisTask = activeTask?.taskId === taskId
    const isRunning = isThisTask ? activeTask.taskState?.isStreaming === true : false
    const didEditFile = isThisTask ? activeTask.taskState?.didEditFile === true : hasChanges

    // Use the diff package from the cline clone to avoid adding a dependency
    let diffText = ''
    if (hasChanges) {
      try {
        const CLINE_SRC = require('path').resolve(__dirname, '..', '..', '..', '..', '..', 'cline-main', 'cline-main', 'src')
        const diffPkg = require(require('path').resolve(CLINE_SRC, '..', 'node_modules', 'diff'))
        diffText = diffPkg.createTwoFilesPatch(filePath, filePath, before, after, 'before', 'after', { context: 3 })
      } catch {
        // Fallback: simple before/after markers
        diffText = `--- ${filePath} (before)\n+++ ${filePath} (after)\n` +
          before.split('\n').map((l: string) => `-${l}`).join('\n') + '\n' +
          after.split('\n').map((l: string) => `+${l}`).join('\n')
      }
    }

    if (req.accepts('json') && req.get('accept')?.includes('application/json')) {
      res.json({
        success: true,
        data: { filePath, diff: diffText, hasChanges, beforeLength: before.length, afterLength: after.length, taskRunning: isRunning, didEditFile },
      })
    } else {
      res.type('text/plain')
      res.set('X-Autofix-Has-Changes', String(hasChanges))
      res.set('X-Autofix-Task-Running', String(isRunning))
      res.set('X-Autofix-Did-Edit-File', String(didEditFile))
      res.send(diffText)
    }
  } catch (err: any) {
    logger.error('[autofix] Diff error:', err)
    res.status(500).json({ success: false, error: err?.message || 'Failed to get diff' })
  }
})

/**
 * GET /autofix/:taskId/snapshot?workspaceId=xxx&file=relative/path
 */
router.get('/:taskId/snapshot', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { taskId } = req.params
    if (!ownsTask(taskId, req.user!.id)) {
      res.status(403).json({ success: false, error: 'Forbidden' })
      return
    }
    const workspaceId = String(req.query.workspaceId || '')
    const filePath = normalizePath(String(req.query.file || ''))

    if (!filePath || !workspaceId) {
      res.status(400).json({ success: false, error: 'Missing query params: workspaceId, file' })
      return
    }

    const snapshotKey = makeKey(workspaceId, taskId, filePath)
    const snapshot = getSnapshot(snapshotKey)

    res.json({
      success: true,
      data: { filePath, originalContent: snapshot?.before ?? '' },
    })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to get snapshot' })
  }
})

/**
 * POST /autofix/:taskId/accept?workspaceId=xxx&file=relative/path
 * Keep current file content — just clear the snapshot.
 */
router.post('/:taskId/accept', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { taskId } = req.params
    if (!ownsTask(taskId, req.user!.id)) {
      res.status(403).json({ success: false, error: 'Forbidden' })
      return
    }
    const workspaceId = String(req.query.workspaceId || req.body?.workspaceId || '')
    const filePath = normalizePath(String(req.query.file || req.body?.file || ''))

    if (!filePath || !workspaceId) {
      res.status(400).json({ success: false, error: 'Missing workspaceId and file' })
      return
    }

    const snapshotKey = makeKey(workspaceId, taskId, filePath)
    if (hasSnapshot(snapshotKey)) deleteSnapshot(snapshotKey)
    releaseTask(taskId)
    res.json({ success: true, data: { accepted: true } })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to accept' })
  }
})

/**
 * POST /autofix/:taskId/reject?workspaceId=xxx&file=relative/path
 * Restore original file content from snapshot.
 */
router.post('/:taskId/reject', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { taskId } = req.params
    if (!ownsTask(taskId, req.user!.id)) {
      res.status(403).json({ success: false, error: 'Forbidden' })
      return
    }
    const workspaceId = String(req.query.workspaceId || req.body?.workspaceId || '')
    const filePath = normalizePath(String(req.query.file || req.body?.file || ''))
    const workspaceRoot = String(req.query.workspaceRoot || req.body?.workspaceRoot || '')

    if (!filePath || !workspaceId || !workspaceRoot) {
      res.status(400).json({ success: false, error: 'Missing workspaceId, file, and workspaceRoot' })
      return
    }

    const snapshotKey = makeKey(workspaceId, taskId, filePath)
    const snapshot = getSnapshot(snapshotKey)
    if (!snapshot) {
      res.status(404).json({ success: false, error: 'No snapshot found for this task/file' })
      return
    }

    // Path containment: the workspaceRoot from the request must stay inside the
    // allowed base, and the file must stay inside that root (S-09 / SEC-P0-09).
    const resolvedRoot = path.resolve(workspaceRoot)
    const allowedBase = process.env.AUTOFIX_WORKSPACE_BASE
    if (allowedBase) {
      assertWithinRoot(resolvedRoot, allowedBase, 'workspaceRoot')
    }
    const absoluteFile = path.join(resolvedRoot, filePath)
    assertWithinRoot(absoluteFile, resolvedRoot, 'file')

    const ok = safeWriteFile(absoluteFile, snapshot.before)
    if (!ok) {
      res.status(500).json({ success: false, error: 'Failed to restore file' })
      return
    }

    deleteSnapshot(snapshotKey)
    releaseTask(taskId)
    res.json({ success: true, data: { rejected: true } })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || 'Failed to reject' })
  }
})

export default router
