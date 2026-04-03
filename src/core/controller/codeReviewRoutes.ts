/**
 * REST API Routes for Villa Code Review
 *
 * Provides endpoints for:
 * - Repository management (GitHub clone, zip upload)
 * - Code review requests
 * - Repository scanning
 * - File operations
 */

import { Router } from "express"
import { RepositoryManager, type GitHubRepoInfo, type Repository } from "../../services/codeReview/RepositoryManager"
import { VillaCodeReviewService } from "../../services/codeReview/VillaCodeReviewService"
import { Controller } from "./index"
import type { Request, Response } from "express"
import * as path from "path"
import { Logger } from "../../shared/services/Logger"
import { HostProvider } from "../../hosts/host-provider"
import { createTwoFilesPatch } from "diff"
// Define types for express-fileupload locally to avoid import issues
interface UploadedFile {
	name: string
	data: Buffer
	size: number
	encoding: string
	tempFilePath?: string
	truncated: boolean
	mimetype: string
	md5: string
	mv(path: string, callback: (err: any) => void): void
	mv(path: string): Promise<void>
}

type FileArray = Record<string, UploadedFile | UploadedFile[]>

// Extend Express Request to include controller and files
interface CodeReviewRequest extends Request {
	controller?: Controller
	files?: FileArray
}

type AutofixSnapshotKey = string
const autofixSnapshots: Map<AutofixSnapshotKey, { filePath: string; before: string }> = new Map()

function getAutofixSnapshotKey(repoId: string, taskId: string, filePath: string): AutofixSnapshotKey {
	return `${repoId}::${taskId}::${filePath}`
}

export function createCodeReviewRouter(controller: Controller): Router {
	const router = Router()
	const repoManager = new RepositoryManager()
	const codeReviewService = new VillaCodeReviewService(controller, controller.stateManager)

	// ============================================
	// Repository Management
	// ============================================

	/**
	 * POST /api/repos/github/clone
	 * Clone a GitHub repository
	 */
	router.post("/repos/github/clone", async (req: Request, res: Response): Promise<void> => {
		Logger.info("[API] POST /api/repos/github/clone - GitHub clone request received")

		try {
			const { owner, repo, branch = "main", token } = req.body as GitHubRepoInfo
			Logger.info(`[API] Clone params - owner: ${owner}, repo: ${repo}, branch: ${branch}`)
			Logger.info(`[API] Token provided: ${token ? "Yes (hidden)" : "No"}`)

			if (!owner || !repo) {
				Logger.warn("[API] ✗ Missing required fields: owner or repo")
				res.status(400).json({
					success: false,
					error: "Missing required fields: owner, repo",
				})
				return
			}

			Logger.info(`[API] Starting GitHub clone: ${owner}/${repo}`)

			const repository = await repoManager.cloneGitHubRepo({
				owner,
				repo,
				branch,
				token,
			})

			Logger.info(`[API] ✓ Clone successful: ${repository.id}`)
			res.json({
				success: true,
				data: {
					repoId: repository.id,
					name: repository.name,
					status: repository.status,
					githubUrl: repository.githubUrl,
					createdAt: repository.createdAt,
				},
			})
		} catch (error) {
			Logger.error("[API] ✗ GitHub clone failed:", error)
			res.status(500).json({
				success: false,
				error: error instanceof Error ? error.message : "Clone failed",
			})
		}
	})

	/**
	 * GET /api/repos/:repoId/autofix/:taskId/diff?file=path
	 * Return unified diff between the autofix snapshot and current file content.
	 */
	router.get("/repos/:repoId/autofix/:taskId/diff", async (req: Request, res: Response): Promise<void> => {
		try {
			const repoId = String(req.params.repoId)
			const taskId = String(req.params.taskId)
			const filePath = String(req.query.file || "")

			if (!filePath) {
				res.status(400).json({ success: false, error: "Missing query param: file" })
				return
			}

			const snapshotKey = getAutofixSnapshotKey(repoId, taskId, filePath)
			const snapshot = autofixSnapshots.get(snapshotKey)
			if (!snapshot) {
				res.status(404).json({ success: false, error: "No snapshot found for this task/file" })
				return
			}

			const repo = repoManager.getRepository(repoId)
			if (!repo || repo.status !== "ready") {
				res.status(400).json({ success: false, error: "Repository not ready" })
				return
			}

			let after = ""
			try {
				after = await repoManager.getFileContent(repoId, filePath)
			} catch (e) {
				Logger.error("[API] Failed to read file for diff:", e)
				res.status(500).json({ success: false, error: "Failed to read file for diff" })
				return
			}

			const diffText = createTwoFilesPatch(
				filePath,
				filePath,
				snapshot.before ?? "",
				after ?? "",
				"before",
				"after",
				{ context: 3 },
			)

			res.type("text/plain").send(diffText)
		} catch (error) {
			Logger.error("[API] Failed to get autofix diff:", error)
			res.status(500).json({
				success: false,
				error: error instanceof Error ? error.message : "Failed to get diff",
			})
		}
	})

	/**
	 * POST /api/repos/:repoId/autofix
	 * Start a Cline-powered auto-fix task for a single issue.
	 *
	 * Body:
	 * - issue: { id, file, line, severity, type, message, code?, suggestion?, description? }
	 */
	router.post("/repos/:repoId/autofix", async (req: CodeReviewRequest, res: Response): Promise<void> => {
		try {
			const repoId = String(req.params.repoId)
			const issue = req.body?.issue

			if (!issue?.file || !issue?.message) {
				res.status(400).json({
					success: false,
					error: "Missing required issue fields (file, message)",
				})
				return
			}

			const repo = repoManager.getRepository(repoId)
			if (!repo || repo.status !== "ready") {
				res.status(400).json({
					success: false,
					error: "Repository not ready",
				})
				return
			}

			// Read file content for context
			let fileContent = ""
			try {
				fileContent = await repoManager.getFileContent(repoId, String(issue.file))
			} catch (e) {
				Logger.warn(`[API] Failed to read issue file for autofix: ${issue.file}`, e)
			}

			// Force Cline's workspace root to the repo folder for this task
			HostProvider.overrideWorkspacePaths([repo.localPath])

			const prompt =
				`You are Cline running inside Villa Code Reviewer. Apply an auto-fix for the issue below.\n\n` +
				`Rules:\n` +
				`- Only change what is necessary to fix the issue.\n` +
				`- Edit the file in-place in the repository.\n` +
				`- If you need to run commands, run safe checks/tests only.\n` +
				`- After editing, ensure code still builds/tests if applicable.\n\n` +
				`Issue (JSON):\n${JSON.stringify(issue, null, 2)}\n\n` +
				`File: ${issue.file}\n\n` +
				`File content:\n\n\`\`\`\n${fileContent}\n\`\`\`\n`

			// Start a Cline task using the controller, forcing the workspace to the repo folder
			const taskId = await controller.initTask(prompt, undefined, undefined, undefined, undefined, repo.localPath)

			// Save a snapshot for diff viewing later
			try {
				const snapshotKey = getAutofixSnapshotKey(repoId, taskId, String(issue.file))
				autofixSnapshots.set(snapshotKey, {
					filePath: String(issue.file),
					before: fileContent,
				})
			} catch (e) {
				Logger.warn("[API] Failed to store autofix snapshot", e)
			}

			res.json({
				success: true,
				data: {
					taskId,
				},
			})
		} catch (error) {
			Logger.error("[API] Autofix failed:", error)
			res.status(500).json({
				success: false,
				error: error instanceof Error ? error.message : "Autofix failed",
			})
		}
	})

	/**
	 * POST /api/repos/zip/upload
	 * Upload and extract a zip file
	 */
	router.post("/repos/zip/upload", async (req: CodeReviewRequest, res: Response): Promise<void> => {
		Logger.info("[API] POST /api/repos/zip/upload - Zip upload request received")

		try {
			if (!req.files || !req.files.zip) {
				Logger.warn("[API] ✗ No zip file uploaded")
				res.status(400).json({
					success: false,
					error: "No zip file uploaded",
				})
				return
			}

			const zipFile = req.files.zip as UploadedFile
			Logger.info(`[API] Zip file: ${zipFile.name}, Size: ${zipFile.size} bytes`)

			const buffer = Buffer.isBuffer(zipFile.data) ? zipFile.data : Buffer.from(zipFile.data)
			Logger.info(`[API] Buffer prepared: ${buffer.length} bytes`)

			Logger.info(`[API] Starting zip extraction: ${zipFile.name}`)
			const repository = await repoManager.extractZipFile(buffer, zipFile.name)

			Logger.info(`[API] ✓ Zip extraction successful: ${repository.id}`)
			res.json({
				success: true,
				data: {
					repoId: repository.id,
					name: repository.name,
					status: repository.status,
					createdAt: repository.createdAt,
				},
			})
		} catch (error) {
			Logger.error("[API] ✗ Zip upload failed:", error)
			res.status(500).json({
				success: false,
				error: error instanceof Error ? error.message : "Upload failed",
			})
		}
	})

	/**
	 * GET /api/repos
	 * List all repositories
	 */
	router.get("/repos", (req: Request, res: Response) => {
		Logger.info("[API] GET /api/repos - List repositories request")

		const repos = repoManager.listRepositories().map((repo: any) => ({
			id: repo.id,
			name: repo.name,
			source: repo.source,
			status: repo.status,
			githubUrl: repo.githubUrl,
			createdAt: repo.createdAt,
			error: repo.error,
		}))

		Logger.info(`[API] ✓ Returning ${repos.length} repositories`)
		res.json({
			success: true,
			data: { repositories: repos },
		})
	})

	/**
	 * GET /api/repos/:repoId
	 * Get repository details
	 */
	router.get("/repos/:repoId", async (req: Request, res: Response): Promise<void> => {
		try {
			const repoId = String(req.params.repoId)
			const repo = repoManager.getRepository(repoId)

			if (!repo) {
				res.status(404).json({
					success: false,
					error: "Repository not found",
				})
				return
			}

			// Get stats and files if ready
			let stats = null
			let files: string[] = []
			if (repo.status === "ready") {
				try {
					stats = await repoManager.getRepositoryStats(repoId)
					files = await repoManager.scanRepository(repoId)
				} catch (e) {
					Logger.warn("Failed to get stats/files:", e as Error)
				}
			}

			res.json({
				success: true,
				data: {
					...repo,
					files,
					stats,
				},
			})
		} catch (error) {
			res.status(500).json({
				success: false,
				error: error instanceof Error ? error.message : "Failed to get repository",
			})
		}
	})

	/**
	 * DELETE /api/repos/:repoId
	 * Delete a repository
	 */
	router.delete("/repos/:repoId", async (req: Request, res: Response): Promise<void> => {
		try {
			const repoId = String(req.params.repoId)
			const success = await repoManager.deleteRepository(repoId)

			if (!success) {
				res.status(404).json({
					success: false,
					error: "Repository not found",
				})
				return
			}

			res.json({
				success: true,
				message: "Repository deleted",
			})
		} catch (error) {
			res.status(500).json({
				success: false,
				error: error instanceof Error ? error.message : "Delete failed",
			})
		}
	})

	// ============================================
	// Code Review
	// ============================================

	/**
	 * POST /api/repos/:repoId/scan
	 * Scan entire repository for issues
	 */
	router.post("/repos/:repoId/scan", async (req: Request, res: Response): Promise<void> => {
		try {
			const repoId = String(req.params.repoId)
			const { maxFiles = 50, maxFileSize = 250000 } = req.body

			const repo = repoManager.getRepository(repoId)
			if (!repo || repo.status !== "ready") {
				res.status(400).json({
					success: false,
					error: "Repository not ready",
				})
				return
			}

			Logger.info(`========================================`)
			Logger.info(`[API] STARTING REPOSITORY SCAN: ${repoId}`)
			Logger.info(`[API] Repository: ${repo.name}`)
			Logger.info(`[API] Max files: ${maxFiles}, Max size: ${maxFileSize}`)
			Logger.info(`========================================`)

			// Check API configuration first
			const apiConfig = controller.stateManager.getApiConfiguration()
			if (!apiConfig.apiKey) {
				Logger.error('[API] ✗ No API key configured!')
				res.status(400).json({
					success: false,
					error: "API not configured. Please add your API key in Settings → AI API Configuration.",
				})
				return
			}
			Logger.info(`[API] Using API provider: ${(apiConfig as any).actModeApiProvider || 'default'}`)
			Logger.info(`[API] API key: ${apiConfig.apiKey.substring(0, 10)}...`)

			Logger.info(`[API] Scanning repository files...`)
			const scanResult = await codeReviewService.scanRepository({
				repoPath: repo.localPath,
				maxFiles,
				maxFileSize,
			})

			Logger.info(`[API] Scan complete. Found ${scanResult.summary.totalFiles} files, ${scanResult.summary.totalIssues} total issues`)

			// Transform scan result to match frontend ReviewResult format
			const flatIssues = scanResult.files.flatMap(file => 
				file.issues.map(issue => ({
					...issue,
					file: file.path,
					line: issue.line || 1,
					column: issue.column || 1,
					severity: issue.severity || 'warning',
					type: issue.ruleId || 'general',
					message: issue.message,
					code: issue.suggestedFix?.replacement,
					suggestion: issue.suggestedFix?.description,
				}))
			)

			const result = {
				repoId,
				issues: flatIssues,
				summary: {
					totalFiles: scanResult.summary.totalFiles,
					filesWithIssues: scanResult.files.filter(f => f.issues.length > 0).length,
					criticalCount: scanResult.summary.errors,
					warningCount: scanResult.summary.warnings,
					infoCount: scanResult.summary.totalIssues - scanResult.summary.errors - scanResult.summary.warnings,
				},
				completedAt: new Date().toISOString(),
			}

			Logger.info(`[API] Returning ${flatIssues.length} issues to frontend`)
			Logger.info(`========================================`)

			res.json({
				success: true,
				data: result,
			})
		} catch (error) {
			const errorMessage = error instanceof Error ? error.message : "Scan failed"
			Logger.error("[API] Repository scan failed:", error)
			
			// Return detailed error message to frontend
			res.status(500).json({
				success: false,
				error: errorMessage,
				details: error instanceof Error ? error.stack : undefined,
			})
		}
	})

	/**
	 * POST /api/repos/:repoId/review
	 * Review a specific file in the repository
	 */
	router.post("/repos/:repoId/review", async (req: Request, res: Response): Promise<void> => {
		try {
			const repoId = String(req.params.repoId)
			const { filePath, preferences, skipCache } = req.body

			if (!filePath) {
				res.status(400).json({
					success: false,
					error: "Missing filePath",
				})
				return
			}

			const repo = repoManager.getRepository(repoId)
			if (!repo || repo.status !== "ready") {
				res.status(400).json({
					success: false,
					error: "Repository not ready",
				})
				return
			}

			// Read file content
			const content = await repoManager.getFileContent(repoId, filePath)

			Logger.info(`Reviewing file: ${filePath} in ${repoId}`)

			// Review the file
			const result = await codeReviewService.reviewFile({
				content,
				fileName: filePath,
				preferences,
				skipCache,
			})

			res.json({
				success: true,
				data: result,
			})
		} catch (error) {
			Logger.error("File review failed:", error)
			res.status(500).json({
				success: false,
				error: error instanceof Error ? error.message : "Review failed",
			})
		}
	})

	/**
	 * GET /api/repos/:repoId/files
	 * List all code files in repository
	 */
	router.get("/repos/:repoId/files", async (req: Request, res: Response): Promise<void> => {
		try {
			const repoId = String(req.params.repoId)

			const repo = repoManager.getRepository(repoId)
			if (!repo || repo.status !== "ready") {
				res.status(400).json({
					success: false,
					error: "Repository not ready",
				})
				return
			}

			const files = await repoManager.scanRepository(repoId)

			res.json({
				success: true,
				data: { files },
			})
		} catch (error) {
			res.status(500).json({
				success: false,
				error: error instanceof Error ? error.message : "Failed to list files",
			})
		}
	})

	/**
	 * GET /api/repos/:repoId/file?path=:filePath
	 * Get file content via query parameter
	 */
	router.get("/repos/:repoId/file", async (req: Request, res: Response): Promise<void> => {
		try {
			const repoId = String(req.params.repoId)
			const filePath = String(req.query.path || '')

			const repo = repoManager.getRepository(repoId)
			if (!repo || repo.status !== "ready") {
				res.status(400).json({
					success: false,
					error: "Repository not ready",
				})
				return
			}

			const content = await repoManager.getFileContent(repoId, filePath)

			res.json({
				success: true,
				data: {
					filePath,
					content,
				},
			})
		} catch (error) {
			res.status(500).json({
				success: false,
				error: error instanceof Error ? error.message : "Failed to read file",
			})
		}
	})

	/**
	 * POST /api/repos/:repoId/fix
	 * Apply AI-suggested fix to a file
	 */
	router.post("/repos/:repoId/fix", async (req: Request, res: Response): Promise<void> => {
		try {
			const repoId = String(req.params.repoId)
			const { filePath, fix } = req.body

			if (!filePath || !fix) {
				res.status(400).json({
					success: false,
					error: "Missing filePath or fix",
				})
				return
			}

			const repo = repoManager.getRepository(repoId)
			if (!repo || repo.status !== "ready") {
				res.status(400).json({
					success: false,
					error: "Repository not ready",
				})
				return
			}

			Logger.info(`Applying fix to: ${filePath} in ${repoId}`)

			const success = await codeReviewService.applyFix(path.join(repo.localPath, filePath), fix)

			if (!success) {
				res.status(400).json({
					success: false,
					error: "Failed to apply fix",
				})
				return
			}

			res.json({
				success: true,
				message: "Fix applied successfully",
			})
		} catch (error) {
			Logger.error("Apply fix failed:", error)
			res.status(500).json({
				success: false,
				error: error instanceof Error ? error.message : "Fix failed",
			})
		}
	})

	/**
	 * POST /api/review/direct
	 * Direct code review (no repository needed)
	 */
	router.post("/review/direct", async (req: Request, res: Response): Promise<void> => {
		try {
			const { content, fileName, language, preferences, skipCache } = req.body

			if (!content || !fileName) {
				res.status(400).json({
					success: false,
					error: "Missing content or fileName",
				})
				return
			}

			Logger.info(`Direct review: ${fileName}`)

			const result = await codeReviewService.reviewFile({
				content,
				fileName,
				language,
				preferences,
				skipCache,
			})

			res.json({
				success: true,
				data: result,
			})
		} catch (error) {
			Logger.error("Direct review failed:", error)
			res.status(500).json({
				success: false,
				error: error instanceof Error ? error.message : "Review failed",
			})
		}
	})

	// ============================================
	// API Key Management
	// ============================================

	// In-memory storage for API keys (per session)
	const userApiKeys = new Map<string, Record<string, string>>()

	/**
	 * GET /api/user/apikeys
	 * Get user's API keys (masked)
	 */
	router.get("/user/apikeys", (req: Request, res: Response): void => {
		const sessionId = req.headers.authorization?.slice(7) || 'anonymous'
		const keys = userApiKeys.get(sessionId) || {}
		
		// Return masked keys
		const maskedKeys: Record<string, string | null> = {}
		for (const [provider, key] of Object.entries(keys)) {
			maskedKeys[provider] = key ? `${key.slice(0, 8)}...${key.slice(-4)}` : null
		}
		
		res.json({ success: true, data: maskedKeys })
	})

	/**
	 * POST /api/user/apikeys
	 * Save API key
	 */
	router.post("/user/apikeys", (req: Request, res: Response): void => {
		const sessionId = req.headers.authorization?.slice(7) || 'anonymous'
		const { provider, apiKey } = req.body

		if (!provider || !apiKey) {
			res.status(400).json({ success: false, error: "Missing provider or apiKey" })
			return
		}

		const currentKeys = userApiKeys.get(sessionId) || {}
		currentKeys[provider] = apiKey
		userApiKeys.set(sessionId, currentKeys)

		Logger.info(`[API] API key saved for provider: ${provider}`)
		res.json({ success: true, message: "API key saved" })
	})

	/**
	 * DELETE /api/user/apikeys/:provider
	 * Remove API key
	 */
	router.delete("/user/apikeys/:provider", (req: Request, res: Response): void => {
		const sessionId = req.headers.authorization?.slice(7) || 'anonymous'
		const { provider } = req.params
		const providerKey = Array.isArray(provider) ? provider[0] : provider

		const currentKeys = userApiKeys.get(sessionId) || {}
		delete (currentKeys as Record<string, string>)[providerKey]
		userApiKeys.set(sessionId, currentKeys)

		Logger.info(`[API] API key removed for provider: ${provider}`)
		res.json({ success: true, message: "API key removed" })
	})

	/**
	 * GET /api/code-review/settings
	 * Get code review settings and API configuration
	 */
	router.get("/code-review/settings", (req: Request, res: Response): void => {
		try {
			const apiConfig = controller.stateManager.getApiConfiguration()
			
			res.json({
				success: true,
				data: {
					apiProvider: (apiConfig as any).actModeApiProvider,
					apiModel: (apiConfig as any).actModeApiModelId,
					apiKeyConfigured: !!apiConfig.apiKey,
					validationEnabled: true,
					maxIssuesPerFile: 20,
					severityThreshold: 'warning',
					includeSuggestions: true,
					autoScan: false,
				},
			})
		} catch (error) {
			Logger.error("[API] Failed to get settings:", error)
			res.status(500).json({
				success: false,
				error: error instanceof Error ? error.message : "Failed to get settings",
			})
		}
	})

	/**
	 * POST /api/code-review/settings
	 * Update code review settings
	 */
	router.post("/code-review/settings", async (req: Request, res: Response): Promise<void> => {
		try {
			const { maxIssuesPerFile, severityThreshold, includeSuggestions, autoScan } = req.body
			
			// Settings would be persisted here
			Logger.info(`[API] Updated code review settings:`, { maxIssuesPerFile, severityThreshold })
			
			res.json({
				success: true,
				message: "Settings updated",
				data: {
					maxIssuesPerFile,
					severityThreshold,
					includeSuggestions,
					autoScan,
				},
			})
		} catch (error) {
			Logger.error("[API] Failed to update settings:", error)
			res.status(500).json({
				success: false,
				error: error instanceof Error ? error.message : "Failed to update settings",
			})
		}
	})

	/**
	 * POST /api/code-review/configure-api
	 * Configure API key for validation
	 */
	router.post("/code-review/configure-api", async (req: Request, res: Response): Promise<void> => {
		try {
			const { apiProvider, apiKey, apiModel } = req.body

			if (!apiProvider || !apiKey) {
				res.status(400).json({
					success: false,
					error: "Missing required fields: apiProvider, apiKey",
				})
				return
			}

			// Update API configuration in state manager
			await controller.stateManager.setGlobalState('actModeApiProvider', apiProvider)
			await controller.stateManager.setSecret('apiKey', apiKey)
			if (apiModel) {
				await controller.stateManager.setGlobalState('actModeApiModelId', apiModel)
			}

			Logger.info(`[API] API configured for provider: ${apiProvider}`)

			res.json({
				success: true,
				message: "API configured successfully",
				data: {
					apiProvider,
					apiModel,
					configured: true,
				},
			})
		} catch (error) {
			Logger.error("[API] Failed to configure API:", error)
			res.status(500).json({
				success: false,
				error: error instanceof Error ? error.message : "Failed to configure API",
			})
		}
	})

	/**
	 * GET /api/code-review/validate-api
	 * Validate API configuration
	 */
	router.get("/code-review/validate-api", async (req: Request, res: Response): Promise<void> => {
		try {
			const apiConfig = controller.stateManager.getApiConfiguration()
			
			if (!apiConfig.apiKey) {
				res.json({
					success: true,
					data: {
						valid: false,
						message: "API key not configured",
					},
				})
				return
			}

			// Try to build API handler to validate
			try {
				const { buildApiHandler } = await import('../../core/api')
				const apiHandler = buildApiHandler(apiConfig, 'act')
				res.json({
					success: true,
					data: {
						valid: true,
						provider: (apiConfig as any).actModeApiProvider,
						model: (apiConfig as any).actModeApiModelId,
						message: "API configuration is valid",
					},
				})
			} catch (handlerError) {
				res.json({
					success: true,
					data: {
						valid: false,
						provider: (apiConfig as any).actModeApiProvider,
						message: "Invalid API configuration: " + (handlerError instanceof Error ? handlerError.message : "Unknown error"),
					},
				})
			}
		} catch (error) {
			Logger.error("[API] Failed to validate API:", error)
			res.status(500).json({
				success: false,
				error: error instanceof Error ? error.message : "Failed to validate API",
			})
		}
	})

	// ============================================
	// Health & Stats
	// ============================================

	/**
	 * GET /api/health
	 * Health check endpoint
	 */
	router.get("/health", (req: Request, res: Response) => {
		res.json({
			success: true,
			status: "ok",
			timestamp: new Date().toISOString(),
		})
	})

	/**
	 * GET /api/stats
	 * Get service statistics
	 */
	router.get("/stats", (req: Request, res: Response): void => {
		const repos = repoManager.listRepositories()

		res.json({
			success: true,
			data: {
				repositories: {
					total: repos.length,
					github: repos.filter((r: Repository) => r.source === "github").length,
					zip: repos.filter((r: Repository) => r.source === "zip").length,
					ready: repos.filter((r: Repository) => r.status === "ready").length,
				},
				cache: (codeReviewService as any).getCacheStats?.() || { hits: 0, misses: 0 },
			},
		})
	})

	return router
}

export default createCodeReviewRouter
