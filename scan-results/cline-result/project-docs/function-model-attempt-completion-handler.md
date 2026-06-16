# Function Model: `src/core/task/tools/handlers/AttemptCompletionHandler.ts`

**Class:** `AttemptCompletionHandler`  
**Implements:** `IToolHandler`, `IPartialBlockHandler`  
**Tool handled:** `attempt_completion`  
**Role:** Called when the AI signals it believes the task is complete. Manages the final completion flow, optional command execution, and waits for user confirmation.

---

## What `attempt_completion` Is

`attempt_completion` is a Cline tool the AI calls when it believes its work is done. It carries:
- `result` (required): A description of what was accomplished
- `command` (optional): A shell command to run and show to the user as verification

The AI must call this tool to end a task. Without it, the task loop runs indefinitely (or until `consecutiveMistakeCount >= 3` causes an abort).

---

## Headless Mode Problem

In normal VS Code use, after `attempt_completion` the user sees a "Start New Task" button and clicks it. This click resolves the `ask("completion_result", ...)` promise and the task ends cleanly.

**In headless mode:** No user exists. The `ask()` call blocks forever. Villa Code works around this by polling `didCompleteReadingStream` — when the AI stream ends, Villa Code considers the task done regardless of whether `attempt_completion` has resolved. The task remains in a zombie "awaiting user click" state until `clearTask()` is called on the next `initTask()`.

---

## Function Reference

---

### `handlePartialBlock(block, uiHelpers)`

```typescript
async handlePartialBlock(block: ToolUse, uiHelpers: StronglyTypedUIHelpers): Promise<void>
```

**What it does (streaming phase):**

Streams the `result` parameter to the UI as it arrives:
```typescript
const result = uiHelpers.removeClosingTag(block, "result", block.params.result)
if (result) {
  await uiHelpers.say("completion_result", result, undefined, undefined, block.partial)
}
```

Command execution is NOT handled here — only in `execute()` after full content arrives.

**In headless mode:** `say("completion_result", ...)` is a no-op (no webview). The partial block handler produces no visible output.

---

### `execute(config, block)`

```typescript
async execute(config: TaskConfig, block: ToolUse): Promise<ToolResponse>
```

**Step-by-step execution:**

**Step 1 — Validate `result` param:**
```typescript
if (!result) {
  config.taskState.consecutiveMistakeCount++
  return await config.callbacks.sayAndCreateMissingParamError(this.name, "result")
}
config.taskState.consecutiveMistakeCount = 0  // reset on valid completion
```

**Step 2 — Double-check completion (optional):**
```typescript
if (config.doubleCheckCompletionEnabled && !config.taskState.doubleCheckCompletionPending) {
  config.taskState.doubleCheckCompletionPending = true
  return formatResponse.toolError("Before completing, re-verify your work...")
}
config.taskState.doubleCheckCompletionPending = false
```

When enabled: rejects the FIRST `attempt_completion` and forces the AI to verify its work, then call `attempt_completion` again. On the second call, `doubleCheckCompletionPending` is `true` so it passes through. **Not enabled in Villa Code's config.**

**Step 3 — PreToolUse hook:**
```typescript
await ToolHookUtils.runPreToolUseIfEnabled(config, block)
```
Can cancel the completion if the hook returns a cancellation. No hooks configured in Villa Code.

**Step 4 — System notification:**
```typescript
if (config.autoApprovalSettings.enableNotifications) {
  showSystemNotification({ subtitle: "Task Completed", message: result })
}
```
Desktop notification if enabled. Not configured in Villa Code.

**Step 5 — Clean up partial completion message:**
Finds and removes any `{ partial: true, say: "completion_result" }` message from the message history (replaces with the final full message).

**Step 6 — Handle optional command:**

If `command` param is present:
```typescript
// Show completion result first
await config.callbacks.say("completion_result", result, ...)
await config.callbacks.saveCheckpoint(true, completionMessageTs)
telemetryService.captureTaskCompleted(config.ulid, ...)

// Check if command auto-approved
const autoApproveSafe = config.autoApprover?.shouldAutoApproveTool(ClineDefaultTool.BASH)
if (autoApproveSafe) {
  await config.callbacks.say("command", command, ...)
} else {
  // Ask user to approve command execution
  const didApprove = await ToolResultUtils.askApprovalAndPushFeedback("command", command, config)
}

// Execute the command
const [userRejected, execCommandResult] = await config.callbacks.executeCommandTool(command!)
```

**Step 7 (no command path):**
```typescript
await config.callbacks.say("completion_result", result, ...)
await config.callbacks.saveCheckpoint(true, completionMessageTs)
telemetryService.captureTaskCompleted(config.ulid, ...)
```

**Step 8 — TaskComplete hook:**
```typescript
await this.runTaskCompleteHook(config, block)
await this.runNotificationHook(config, {
  event: "task_complete",
  source: "attempt_completion",
  message: result,
  waitingForUserInput: false,
})
```

**Step 9 — Wait for user response (BLOCKS FOREVER in headless):**
```typescript
const { response, text, images, files } = await config.callbacks.ask("completion_result", "", false)
```

This `ask()` call blocks until the user clicks "Start New Task" (response = "yesButtonClicked") or provides feedback. **In headless mode this never resolves.**

**Step 10 — Handle feedback (if user provided it):**
```typescript
await config.callbacks.say("user_feedback", text ?? "", images, completionFiles)
// Run UserPromptSubmit hook
const hookResult = await config.callbacks.runUserPromptSubmitHook(userContentForHook, "feedback")
```

**Step 11 — Build and return tool result:**

If user clicked "Start New Task":
```typescript
return "[attempt_completion] Result: Done"  // signals task loop to stop
```

If user provided feedback:
```typescript
// Build array of content blocks (text + images + hook context)
return [textBlock, ...imageBlocks, hookContextBlock]
// Task loop continues with this feedback as the next user message
```

---

## Return Values

| Scenario | Return value | Effect |
|---|---|---|
| No `result` param | Tool error string | AI retries with `result` |
| Double-check mode (first call) | Tool error string | AI re-verifies then calls again |
| User clicks "Start New Task" | `"[attempt_completion] Result: Done"` | Task loop exits |
| User provides feedback | Array of content blocks | Task loop continues |
| PreToolUse hook cancels | `formatResponse.toolDenied()` | Task ends |

---

## Key State Mutations

| What changes | When |
|---|---|
| `consecutiveMistakeCount = 0` | On valid `result` param |
| `consecutiveMistakeCount++` | Missing `result` param |
| `doubleCheckCompletionPending = true/false` | Double-check mode flow |
| Checkpoint saved | After `say("completion_result", ...)` |
| Telemetry emitted | `captureTaskCompleted()` called |

---

## `getInitialTaskPreview(config)` (helper)

```typescript
function getInitialTaskPreview(config: TaskConfig): string | undefined
```

Finds the first `{ say: "task" }` message in `clineMessages` and returns up to 8000 chars of it. Used in double-check mode to include the original task description in the re-verification prompt.

**Max chars:** `TASK_PREVIEW_MAX_CHARS = 8000`. Content beyond this is truncated with `\n...[truncated]`.

---

## `addNewChangesFlagToLastCompletionResultMessage()` (inline helper)

Called after `say("completion_result", ...)`. Checks if the workspace has new uncommitted git changes via `doesLatestTaskCompletionHaveNewChanges()`. If yes, appends `COMPLETION_RESULT_CHANGES_FLAG` to the last completion result message. This flag makes the VS Code webview show a "View Changes" button. **In headless mode this has no visible effect.**
