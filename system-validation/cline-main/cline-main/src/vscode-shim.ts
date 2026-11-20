// Minimal vscode shim — used when building the autofix bundle for headless Node.
// Replaces all require('vscode') calls via esbuild alias at bundle time.

class FakeEventEmitter {
	private listeners: Function[] = []
	event = (listener: Function) => { this.listeners.push(listener); return { dispose: () => { this.listeners = this.listeners.filter(l => l !== listener) } } }
	fire(data: any) { this.listeners.forEach(l => l(data)) }
	dispose() { this.listeners = [] }
}

class FakeCancellationTokenSource {
	token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => {} }) }
	cancel() { this.token.isCancellationRequested = true }
	dispose() {}
}

class FakeDisposable {
	constructor(private fn?: () => void) {}
	dispose() { this.fn?.() }
	static from(...items: { dispose(): void }[]) { return new FakeDisposable(() => items.forEach(i => i.dispose())) }
}

const stub = () => undefined
const asyncStub = async () => undefined

export const version = '1.0.0'
export const env = {
	appName: 'villa', appRoot: '', language: 'en', uriScheme: 'file',
	clipboard: { readText: asyncStub, writeText: asyncStub },
	openExternal: asyncStub, asExternalUri: async (u: any) => u,
	isTelemetryEnabled: false, isNewAppInstall: false, remoteName: undefined, shell: '',
}
export const window = {
	showInformationMessage: asyncStub, showWarningMessage: asyncStub, showErrorMessage: asyncStub,
	showQuickPick: asyncStub, showInputBox: asyncStub, showOpenDialog: asyncStub, showSaveDialog: asyncStub,
	createOutputChannel: () => ({ appendLine: stub, append: stub, show: stub, hide: stub, dispose: stub, clear: stub, replace: stub }),
	createStatusBarItem: () => ({ text: '', tooltip: '', command: '', show: stub, hide: stub, dispose: stub }),
	createWebviewPanel: () => ({ webview: { html: '', onDidReceiveMessage: stub, postMessage: asyncStub, asWebviewUri: (u: any) => u, cspSource: '' }, onDidDispose: (_: any) => ({ dispose: stub }), dispose: stub, reveal: stub, active: true, visible: true }),
	createTerminal: () => ({ sendText: stub, show: stub, hide: stub, dispose: stub, name: '', processId: Promise.resolve(0) }),
	activeTextEditor: undefined, visibleTextEditors: [],
	onDidChangeActiveTextEditor: () => new FakeDisposable(),
	onDidChangeVisibleTextEditors: () => new FakeDisposable(),
	onDidChangeTextEditorSelection: () => new FakeDisposable(),
	registerWebviewViewProvider: () => new FakeDisposable(),
	withProgress: async (_: any, task: any) => task({ report: stub }, { isCancellationRequested: false }),
	showTextDocument: asyncStub,
	createTextEditorDecorationType: () => ({ dispose: stub }),
	tabGroups: { all: [], onDidChangeTabGroups: () => new FakeDisposable(), onDidChangeTabs: () => new FakeDisposable() },
	terminals: [],
	onDidOpenTerminal: () => new FakeDisposable(),
	onDidCloseTerminal: () => new FakeDisposable(),
	onDidChangeActiveTerminal: () => new FakeDisposable(),
}
export const workspace = {
	workspaceFolders: undefined, name: undefined, rootPath: undefined,
	getConfiguration: () => ({ get: (_: any, def: any) => def, has: () => false, inspect: () => undefined, update: asyncStub }),
	onDidChangeConfiguration: () => new FakeDisposable(),
	onDidChangeWorkspaceFolders: () => new FakeDisposable(),
	onDidOpenTextDocument: () => new FakeDisposable(),
	onDidCloseTextDocument: () => new FakeDisposable(),
	onDidSaveTextDocument: () => new FakeDisposable(),
	onDidChangeTextDocument: () => new FakeDisposable(),
	openTextDocument: asyncStub, saveAll: asyncStub, findFiles: async () => [],
	applyEdit: async () => true,
	createFileSystemWatcher: () => ({ onDidCreate: () => new FakeDisposable(), onDidChange: () => new FakeDisposable(), onDidDelete: () => new FakeDisposable(), dispose: stub }),
	registerTextDocumentContentProvider: () => new FakeDisposable(),
	getWorkspaceFolder: stub, asRelativePath: (p: any) => p,
	fs: { readFile: asyncStub, writeFile: asyncStub, delete: asyncStub, rename: asyncStub, copy: asyncStub, stat: asyncStub, readDirectory: asyncStub, createDirectory: asyncStub },
	isTrusted: true, onDidGrantWorkspaceTrust: () => new FakeDisposable(),
}
export const commands = {
	registerCommand: () => new FakeDisposable(),
	registerTextEditorCommand: () => new FakeDisposable(),
	executeCommand: asyncStub, getCommands: async () => [],
}
export const languages = {
	registerHoverProvider: () => new FakeDisposable(), registerCompletionItemProvider: () => new FakeDisposable(),
	registerCodeActionsProvider: () => new FakeDisposable(), registerCodeLensProvider: () => new FakeDisposable(),
	registerDefinitionProvider: () => new FakeDisposable(), registerDocumentFormattingEditProvider: () => new FakeDisposable(),
	getDiagnostics: stub, createDiagnosticCollection: () => ({ set: stub, delete: stub, clear: stub, dispose: stub }),
	onDidChangeDiagnostics: () => new FakeDisposable(),
}
export const extensions = { getExtension: stub, all: [], onDidChange: () => new FakeDisposable() }
export const authentication = { getSession: asyncStub, onDidChangeSessions: () => new FakeDisposable() }
export const Uri = {
	parse: (s: string) => ({ toString: () => s, fsPath: s, scheme: 'file', path: s, authority: '', query: '', fragment: '', with: (c: any) => ({ ...c }) }),
	file: (p: string) => ({ toString: () => `file://${p}`, fsPath: p, scheme: 'file', path: p, authority: '', query: '', fragment: '', with: (c: any) => ({ ...c }) }),
	joinPath: (base: any, ...parts: string[]) => {
		const joined = require('path').join(base.fsPath || base.path || '', ...parts)
		return { toString: () => `file://${joined}`, fsPath: joined, scheme: 'file', path: joined, authority: '', query: '', fragment: '' }
	},
	from: (c: any) => ({ ...c, toString: () => `${c.scheme}://${c.path}` }),
}
export class Range { constructor(public start: any, public end: any) {} }
export class Position { constructor(public line: number, public character: number) {} }
export class Selection { constructor(public anchor: any, public active: any) {} }
export class Location { constructor(public uri: any, public range: any) {} }
export class Diagnostic { constructor(public range: any, public message: string, public severity?: any) {} source?: string; code?: any }
export const DiagnosticSeverity = { Error: 0, Warning: 1, Information: 2, Hint: 3 }
export const TextEdit = { replace: (r: any, s: string) => ({ range: r, newText: s }), insert: (p: any, s: string) => ({ range: { start: p, end: p }, newText: s }), delete: (r: any) => ({ range: r, newText: '' }) }
export class WorkspaceEdit { private _edits: any[] = []; replace(uri: any, range: any, text: string) { this._edits.push({ uri, range, newText: text }) }; insert(uri: any, pos: any, text: string) { this._edits.push({ uri, pos, newText: text }) }; delete(uri: any, range: any) { this._edits.push({ uri, range, newText: '' }) }; has(uri: any) { return this._edits.some((e: any) => e.uri === uri) }; get size() { return this._edits.length } }
export const ProgressLocation = { Notification: 15, Window: 10, SourceControl: 1 }
export const StatusBarAlignment = { Left: 1, Right: 2 }
export const ViewColumn = { Active: -1, Beside: -2, One: 1, Two: 2, Three: 3 }
export const TreeItemCollapsibleState = { None: 0, Collapsed: 1, Expanded: 2 }
export class TreeItem { constructor(public label: any, public collapsibleState?: any) {} }
export { FakeEventEmitter as EventEmitter }
export { FakeCancellationTokenSource as CancellationTokenSource }
export { FakeDisposable as Disposable }
export class ThemeIcon { constructor(public id: string, public color?: any) {} static readonly File = new (class extends Object {})() }
export class ThemeColor { constructor(public id: string) {} }
export const CodeActionKind = { Empty: { value: '' }, QuickFix: { value: 'quickfix' }, Refactor: { value: 'refactor' }, Source: { value: 'source' }, RefactorExtract: { value: 'refactor.extract' } }
export const CompletionItemKind = { Text: 0, Method: 1, Function: 2, Constructor: 3, Field: 4, Variable: 5, Class: 6, Interface: 7, Module: 8, Property: 9, Unit: 10, Value: 11, Enum: 12, Keyword: 13, Snippet: 14, Color: 15, File: 16, Reference: 17, Folder: 18 }
export const SymbolKind = { File: 0, Module: 1, Namespace: 2, Package: 3, Class: 4, Method: 5, Property: 6, Field: 7, Constructor: 8, Enum: 9, Interface: 10, Function: 11, Variable: 12, Constant: 13, String: 14, Number: 15, Boolean: 16, Array: 17, Object: 18, Key: 19, Null: 20 }
export const QuickPickItemKind = { Separator: -1, Default: 0 }
export const FileType = { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 }
export const EndOfLine = { LF: 1, CRLF: 2 }
export const LogLevel = { Trace: 1, Debug: 2, Info: 3, Warning: 4, Error: 5, Critical: 6, Off: 7 }
export const ConfigurationTarget = { Global: 1, Workspace: 2, WorkspaceFolder: 3 }
export const FileChangeType = { Changed: 1, Created: 2, Deleted: 3 }
export class MarkdownString { constructor(public value?: string, public supportThemeIcons?: boolean) {} isTrusted?: boolean; appendText(v: string) { this.value = (this.value||'') + v; return this }; appendMarkdown(v: string) { this.value = (this.value||'') + v; return this } }
export class CodeLens { constructor(public range: any, public command?: any) {} isResolved = true }
export class CodeAction { constructor(public title: string, public kind?: any) {} }
export class CompletionItem { constructor(public label: string, public kind?: any) {} }
export class DocumentSymbol { constructor(public name: string, public detail: string, public kind: any, public range: any, public selectionRange: any) {} children: any[] = [] }
export class SnippetString { constructor(public value?: string) {} }
export class RelativePattern { constructor(public base: any, public pattern: string) {} }
export const workspace_fs_stub = { readFile: asyncStub, writeFile: asyncStub }
export class FileSystemError extends Error { static FileNotFound(msg?: string) { return new FileSystemError(msg) }; static FileExists(msg?: string) { return new FileSystemError(msg) } }
export const debug = { startDebugging: asyncStub, stopDebugging: asyncStub, onDidStartDebugSession: () => new FakeDisposable(), onDidTerminateDebugSession: () => new FakeDisposable() }
export const scm = { createSourceControl: () => ({ inputBox: { value: '' }, dispose: stub }) }
export const tasks = { registerTaskProvider: () => new FakeDisposable(), fetchTasks: async () => [], executeTask: asyncStub }
export const notebook = {}
export const tests = {}
export const lm = { selectChatModels: async () => [] }
export const l10n = { t: (s: string) => s }
