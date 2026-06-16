# Function Model Index — cline-main Autofix System

All functions in the autofix execution path are documented below, linked to their full model file.

---

## Files Documented

| File | Model Doc |
|---|---|
| `apps/api/src/integrations/autofix/router.ts` | [function-model-autofix-router.md](function-model-autofix-router.md) |
| `apps/api/src/integrations/autofix/cline-engine.ts` | [function-model-cline-engine.md](function-model-cline-engine.md) |
| `cline-main/.../src/autofix-entry.ts` | [function-model-autofix-entry.md](function-model-autofix-entry.md) |
| `cline-main/.../src/hosts/host-provider-standalone.ts` | [function-model-host-provider.md](function-model-host-provider.md) |
| `cline-main/.../src/core/storage/StateManager.ts` | [function-model-state-manager.md](function-model-state-manager.md) |
| `cline-main/.../src/core/controller/index.ts` | [function-model-controller.md](function-model-controller.md) |
| `cline-main/.../src/core/assistant-message/diff.ts` | [function-model-diff.md](function-model-diff.md) |
| `cline-main/.../src/core/task/tools/handlers/WriteToFileToolHandler.ts` | [function-model-write-to-file-handler.md](function-model-write-to-file-handler.md) |
| `cline-main/.../src/core/task/tools/handlers/AttemptCompletionHandler.ts` | [function-model-attempt-completion-handler.md](function-model-attempt-completion-handler.md) |
| `cline-main/.../src/core/prompts/system-prompt/components/editing_files.ts` | [function-model-editing-files-prompt.md](function-model-editing-files-prompt.md) |

---

## Quick Function Lookup

| Function | File | What it does |
|---|---|---|
| `POST /autofix` handler | `router.ts` | Validates input, builds prompt, starts Cline task, saves snapshot |
| `GET /autofix/:id/status` handler | `router.ts` | Returns `didEditFile`, `isStreaming`, `didFinishStream`, last messages |
| `GET /autofix/:id/diff` handler | `router.ts` | Reads before (snapshot) vs after (disk), returns unified diff |
| `POST /autofix/:id/accept` handler | `router.ts` | Deletes snapshot, releases task ownership |
| `POST /autofix/:id/reject` handler | `router.ts` | Restores original file from snapshot, releases task ownership |
| `normalizePath(p)` | `router.ts` | Strips backslashes, `..`, leading slashes from user-supplied paths |
| `assertWithinRoot(abs, root, label)` | `router.ts` | Throws if `abs` escapes `root` — path traversal guard |
| `safeReadFile(path)` | `router.ts` | `fs.readFileSync` returning `''` on error |
| `safeWriteFile(path, content)` | `router.ts` | `fs.writeFileSync` returning `true/false` |
| `getClineController()` | `cline-engine.ts` | Boots (first call) or returns singleton Controller |
| `setWorkspace(path)` | `cline-engine.ts` | Calls `HostProvider.overrideWorkspacePaths([path])` |
| `registerTask(taskId, userId)` | `cline-engine.ts` | Adds to `_taskOwners` map |
| `ownsTask(taskId, userId)` | `cline-engine.ts` | Checks `_taskOwners` map — returns bool |
| `releaseTask(taskId)` | `cline-engine.ts` | Removes from `_taskOwners` map |
| `HostProvider.initialize()` | `host-provider-standalone.ts` | Creates singleton; stubs all VS Code APIs |
| `HostProvider.overrideWorkspacePaths(paths)` | `host-provider-standalone.ts` | Sets workspace root for file path resolution |
| `StateManager.initialize(storage)` | `StateManager.ts` | Creates instance, loads disk state into memory |
| `StateManager.setApiConfiguration(config)` | `StateManager.ts` | Sets provider/model/key; splits into secrets + settings |
| `StateManager.getGlobalSettingsKey(key)` | `StateManager.ts` | Reads with precedence: remote > session > task > global |
| `StateManager.setGlobalState(key, value)` | `StateManager.ts` | Writes to in-memory cache + schedules 500ms disk flush |
| `Controller.initTask(...)` | `controller/index.ts` | Clears previous task, creates new Task, starts AI loop, returns taskId |
| `Controller.clearTask()` | `controller/index.ts` | Aborts active task, releases lock, sets `this.task = null` |
| `constructNewFileContent(diff, original, isFinal)` | `diff.ts` | Applies SEARCH/REPLACE blocks to file content |
| `constructNewFileContentV1(...)` | `diff.ts` | V1 algorithm — sequential processing, out-of-order support |
| `lineTrimmedFallbackMatch(...)` | `diff.ts` | Fallback match ignoring leading/trailing whitespace per line |
| `blockAnchorFallbackMatch(...)` | `diff.ts` | Fallback match by first+last line of 3+ line blocks |
| `getLineNumberFromCharIndex(content, idx)` | `diff.ts` | Char offset → 1-based line number |
| `WriteToFileToolHandler.handlePartialBlock(...)` | `WriteToFileToolHandler.ts` | Streams partial content to diff view during AI streaming |
| `WriteToFileToolHandler.execute(...)` | `WriteToFileToolHandler.ts` | Finalizes edit, handles approval, writes to disk |
| `WriteToFileToolHandler.validateAndPrepareFileOperation(...)` | `WriteToFileToolHandler.ts` | Validates path/permissions, constructs new content from diff |
| `AttemptCompletionHandler.handlePartialBlock(...)` | `AttemptCompletionHandler.ts` | Streams completion result text to UI |
| `AttemptCompletionHandler.execute(...)` | `AttemptCompletionHandler.ts` | Handles completion ack, optional command, waits for user |
| `getInitialTaskPreview(config)` | `AttemptCompletionHandler.ts` | Returns first 8000 chars of original task prompt |
| `getEditingFilesSection(variant, context)` | `editing_files.ts` | Returns rendered EDITING FILES system prompt section |

---

## Call Graph: `POST /autofix` → file written to disk

```
router.ts: POST /autofix handler
  │
  ├── normalizePath(issue.file)
  ├── assertWithinRoot(absoluteFile, resolvedRoot)
  ├── safeReadFile(absoluteFile) → fileContent
  ├── getClineController() [cline-engine.ts]
  │     └── [boot sequence if first call]
  ├── setWorkspace(resolvedRoot) [cline-engine.ts]
  │     └── HostProvider.overrideWorkspacePaths([resolvedRoot])
  ├── controller.stateManager.setGlobalState('yoloModeToggled', true)
  ├── controller.initTask(prompt, ..., autofixSettings, resolvedRoot) [controller/index.ts]
  │     ├── clearTask()
  │     ├── WorkspaceRootManager.initialize(cwdOverride)
  │     ├── acquireTaskLock()
  │     ├── new Task({ prompt, cwd, stateManager, ... })
  │     └── task.startTask(prompt)
  │           └── task.initiateTaskLoop()
  │                 ├── buildSystemPrompt()
  │                 │     └── getEditingFilesSection() [editing_files.ts]
  │                 └── api.createMessage(systemPrompt, [userMsg])
  │                       └── [AI streams response]
  │                             └── AI calls replace_in_file tool
  │                                   └── WriteToFileToolHandler [WriteToFileToolHandler.ts]
  │                                         ├── handlePartialBlock() [during streaming]
  │                                         └── execute()
  │                                               ├── validateAndPrepareFileOperation()
  │                                               │     └── constructNewFileContent(diff, original, true) [diff.ts]
  │                                               │           ├── exact match
  │                                               │           ├── lineTrimmedFallbackMatch()
  │                                               │           ├── blockAnchorFallbackMatch()
  │                                               │           └── full-file search / throw
  │                                               ├── diffViewProvider.saveChanges() → fs.writeFileSync
  │                                               ├── taskState.didEditFile = true
  │                                               └── return finalContent to AI
  │                             └── AI calls attempt_completion
  │                                   └── AttemptCompletionHandler [AttemptCompletionHandler.ts]
  │                                         └── execute()
  │                                               ├── say("completion_result", result)
  │                                               ├── saveCheckpoint()
  │                                               └── ask("completion_result", "") [BLOCKS in headless]
  │
  ├── registerTask(taskId, req.user.id) [cline-engine.ts]
  ├── setSnapshot(snapshotKey, { before: fileContent })
  └── res.json({ taskId, workspaceId })
```
