/**
 * Minimal standalone HostProvider for headless/server use.
 * No VS Code, no gRPC, no path-alias imports — pure stubs.
 * Used by the autofix integration in apps/api.
 */

export class HostProvider {
	private static instance: HostProvider | null = null
	private static overriddenWorkspacePaths: string[] | null = null

	extensionFsPath: string = process.cwd()
	globalStorageFsPath: string = `${process.cwd()}/.cline-data`

	static initialize(..._args: any[]) {
		if (!HostProvider.instance) {
			HostProvider.instance = new HostProvider()
		}
		return HostProvider.instance
	}

	static get(): HostProvider {
		if (!HostProvider.instance) HostProvider.initialize()
		return HostProvider.instance!
	}

	static isInitialized(): boolean {
		return !!HostProvider.instance
	}

	static reset(): void {
		HostProvider.instance = null
	}

	static overrideWorkspacePaths(paths: string[] | null): void {
		HostProvider.overriddenWorkspacePaths = paths
	}

	static get workspace() {
		return {
			getWorkspacePaths: async (_?: any) => ({
				paths: HostProvider.overriddenWorkspacePaths ?? [process.cwd()],
			}),
			openClineSidebarPanel: async (_?: any) => ({}),
			saveOpenDocumentIfDirty: async (_?: any) => ({}),
			getDiagnostics: async (_?: any) => ({ fileDiagnostics: [] }),
			openProblemsPanel: async (_?: any) => ({}),
			openInFileExplorerPanel: async (_?: any) => ({}),
			openTerminalPanel: async (_?: any) => ({}),
			executeCommandInTerminal: async (_?: any) => ({ success: true }),
			openFolder: async (_?: any) => ({ success: true }),
		}
	}

	static get env(): any {
		return {
			debugLog: ({ value }: { value: string }) => console.log(value),
			getHostVersion: async (_?: any) => ({
				version: "1.0.0",
				platform: "node",
				clineType: "cli",
				clineVersion: "unknown",
			}),
			clipboardWriteText: async (_?: any) => ({}),
			clipboardReadText: async (_?: any) => ({ value: "" }),
			getIdeRedirectUri: async (_?: any) => ({ value: "http://localhost:3000" }),
			getTelemetrySettings: async (_?: any) => ({ isEnabled: 0, errorLevel: "off" }),
			subscribeToTelemetrySettings: async (_?: any, callbacks?: any) => {
				try {
					callbacks?.onResponse?.({ isEnabled: 0, errorLevel: "off" })
					callbacks?.onMessage?.({ isEnabled: 0, errorLevel: "off" })
				} finally {
					callbacks?.onComplete?.()
				}
			},
			shutdown: async (_?: any) => ({}),
			openExternal: async (_?: any) => ({}),
		}
	}

	static get window() {
		return {
			showMessage: async ({ type, message }: { type: number; message: string }) => {
				console.log(`[${type}] ${message}`)
				return { selectedOption: undefined as string | undefined }
			},
			openFile: async (_?: any) => ({}),
			showTextDocument: async (_?: any) => ({}),
			showOpenDialogue: async (_?: any) => ({ selectedPaths: [] }),
			showInputBox: async (_?: any) => ({ value: "" }),
			showSaveDialog: async (_?: any) => ({ path: "" }),
			openSettings: async (_?: any) => ({}),
			getOpenTabs: async (_?: any) => ({ paths: [] }),
			getVisibleTabs: async (_?: any) => ({ paths: [] }),
			getActiveEditor: async (_?: any) => ({ editor: undefined, filePath: undefined }),
		}
	}

	static get diff() {
		return {
			showDiff: async () => {},
			openDiff: async (_?: any) => ({ diffId: "1" }),
			replaceText: async (_?: any) => ({}),
			truncateDocument: async (_?: any) => ({}),
			saveDocument: async (_?: any) => ({}),
			scrollDiff: async (_?: any) => ({}),
			getDocumentText: async (_?: any) => ({ content: "" }),
			closeAllDiffs: async (_?: any) => ({}),
			openMultiFileDiff: async (_?: any) => ({}),
		}
	}

	logToChannel = (message: string) => console.log(message)
	getCallbackUrl = async (p: string) => `http://localhost:3000${p}`
	getBinaryLocation = async (name: string) => name

	// Stub factory methods — no real providers needed in headless mode
	createCommentReviewController() {
		return {
			showComments: async () => {},
			hideComments: async () => {},
			dispose: () => {},
		}
	}

	createTerminalManager() {
		try {
			// eslint-disable-next-line @typescript-eslint/no-var-requires
			const { StandaloneTerminalManager } = require("./../../integrations/terminal/standalone/StandaloneTerminalManager")
			return new StandaloneTerminalManager()
		} catch {
			// Use a Proxy so any method the Controller calls on the terminal manager
			// returns a no-op instead of throwing "not a function".
			return new Proxy(
				{},
				{
					get(_target, prop) {
						if (prop === "then") return undefined // not a Promise
						return (..._args: any[]) => {
							// Async methods return resolved promise; sync return undefined
							return Promise.resolve(undefined)
						}
					},
				},
			)
		}
	}

	createDiffViewProvider() {
		try {
			// eslint-disable-next-line @typescript-eslint/no-var-requires
			const { FileEditProvider } = require("./../../integrations/editor/FileEditProvider")
			return new FileEditProvider()
		} catch {
			return { applyDiff: async () => {}, open: async () => {}, update: async () => {}, revertAndFinalizeIfOpen: async () => {}, dispose: () => {} }
		}
	}
}

export type WebviewProviderCreator = () => any
export type DiffViewProviderCreator = () => any
export type CommentReviewControllerCreator = () => any
export type TerminalManagerCreator = () => any
export type LogToChannel = (message: string) => void
