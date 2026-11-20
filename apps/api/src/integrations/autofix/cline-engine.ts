/**
 * Cline Engine — boots a single Controller instance from the pre-compiled
 * Cline bundle at cline-main/cline-main/dist-autofix/autofix-entry.cjs
 *
 * Build the bundle first:
 *   cd cline-main/cline-main && node build-autofix-server.mjs
 */

import * as path from 'path'
import { logger } from '../../config/logger'

// Path to the compiled bundle (built via build-autofix-server.mjs).
// We use the absolute .cjs path — ts-node only intercepts .ts files,
// so requiring a .cjs runs the pre-built bundle directly.
const BUNDLE = path.resolve(
  __dirname, '..', '..', '..', '..', '..',
  'cline-main', 'cline-main', 'dist-autofix', 'autofix-entry.cjs'
)

// Deliberately NOT checked at module load: this file is imported by the route
// table on every server start (src/routes/index.ts), so a module-level throw
// crashed the whole API over a feature nothing in the real product calls (the
// extension's /fix sends Cline a plain chat message — see chatRunFix — it never
// hits this route). The check moved into getClineController() below, so it only
// fires if /api/v1/autofix is actually invoked.

let _controller: any = null
let _hostProvider: any = null
let _ready = false
let _booting = false
let _bootCallbacks: Array<(err?: Error) => void> = []

// Per-task ownership registry (S-17 / R-03).
// Maps taskId → userId so sub-routes can verify the caller owns the task they're
// querying. Entries are removed on accept/reject to prevent unbounded growth.
const _taskOwners = new Map<string, string>()

/** Register a new task as belonging to a user. Called by the router after initTask(). */
export function registerTask(taskId: string, userId: string): void {
  _taskOwners.set(taskId, userId)
}

/** Check whether a userId owns the given task. Returns false for unknown tasks. */
export function ownsTask(taskId: string, userId: string): boolean {
  const owner = _taskOwners.get(taskId)
  return owner === userId
}

/** Remove ownership entry on accept/reject (task lifecycle complete). */
export function releaseTask(taskId: string): void {
  _taskOwners.delete(taskId)
}

export async function getClineController(): Promise<any> {
  if (_ready) return _controller
  if (_booting) {
    return new Promise((resolve, reject) => {
      _bootCallbacks.push((err) => (err ? reject(err) : resolve(_controller)))
    })
  }
  _booting = true

  try {
    if (!require('fs').existsSync(BUNDLE)) {
      throw new Error(
        `[autofix] Bundle not found at ${BUNDLE}.\n` +
        `Run: cd cline-main/cline-main && node build-autofix-server.mjs`
      )
    }
    // Load everything from the pre-compiled bundle (vscode is shimmed inline).
    // Use Module._load directly to bypass ts-node's require hook which would
    // try to compile the .cjs as TypeScript.
    const Module = require('module') as any
    const bundle = Module._load(BUNDLE, module, false)
    const { HostProvider, Logger, ClineEndpoint, createStorageContext, StateManager, Controller } = bundle

    _hostProvider = HostProvider

    // 1. Boot the standalone HostProvider
    HostProvider.initialize()

    // 2. Pipe Cline logs to our logger
    Logger.subscribe((msg: string) => {
      if (msg.startsWith('ERROR') || msg.startsWith('WARN')) {
        logger.warn(`[cline] ${msg}`)
      } else {
        logger.info(`[cline] ${msg}`)
      }
    })

    // 3. Initialize ClineEndpoint
    await ClineEndpoint.initialize(process.cwd())

    // 4. Storage + StateManager
    const storage = createStorageContext({ workspacePath: process.cwd() })
    const stateManager = await StateManager.initialize(storage)

    // 5. Seed API config from env
    const provider = process.env.PLATFORM_PROVIDER || 'openrouter'
    const apiKey = process.env.PLATFORM_API_KEY || ''
    const model = process.env.PLATFORM_MODEL || 'deepseek/deepseek-v4-flash'

    const apiConfig: Record<string, any> = { apiProvider: provider }
    if (provider === 'openrouter') {
      apiConfig.openRouterApiKey = apiKey
      apiConfig.openRouterModelId = model
    } else {
      apiConfig.apiKey = apiKey
      apiConfig.apiModelId = model
    }
    stateManager.setApiConfiguration(apiConfig)

    // 6. Create Controller
    _controller = new Controller({ stateManager })

    _ready = true
    logger.info('[autofix] Cline controller ready')
    _bootCallbacks.forEach((cb) => cb())
  } catch (err: any) {
    logger.error('[autofix] Failed to boot Cline controller:', err)
    _bootCallbacks.forEach((cb) => cb(err))
    // Reset _booting so the next getClineController() attempt can retry.
    // Previously this was left as true, causing all subsequent calls to
    // hang indefinitely on _bootCallbacks that would never resolve.
    _booting = false
    _bootCallbacks = []
    throw err
  }

  return _controller
}

export function setWorkspace(absolutePath: string): void {
  if (_hostProvider) {
    _hostProvider.overrideWorkspacePaths([absolutePath])
  } else {
    // Bundle not yet loaded — load just HostProvider
    try {
      const { HostProvider } = require(BUNDLE)
      HostProvider.overrideWorkspacePaths([absolutePath])
      _hostProvider = HostProvider
    } catch (e) {
      logger.error('[autofix] setWorkspace: bundle not loaded', e)
    }
  }
}
