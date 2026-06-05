/**
 * Minimal vscode stub — injected into require cache so the Cline bundle
 * can load outside of VS Code without crashing.
 */

const EventEmitter = require('events')

const stub = () => undefined
const asyncStub = async () => undefined
const disposable = { dispose: stub }

module.exports = {
  version: '1.0.0',
  env: {
    appName: 'villa',
    appRoot: '',
    language: 'en',
    uriScheme: 'file',
    clipboard: { readText: asyncStub, writeText: asyncStub },
    openExternal: asyncStub,
    asExternalUri: async (uri) => uri,
    isTelemetryEnabled: false,
    isNewAppInstall: false,
    remoteName: undefined,
    shell: '',
  },
  window: {
    showInformationMessage: asyncStub,
    showWarningMessage: asyncStub,
    showErrorMessage: asyncStub,
    showQuickPick: asyncStub,
    showInputBox: asyncStub,
    showOpenDialog: asyncStub,
    showSaveDialog: asyncStub,
    createOutputChannel: () => ({ appendLine: stub, append: stub, show: stub, hide: stub, dispose: stub, clear: stub }),
    createStatusBarItem: () => ({ text: '', tooltip: '', command: '', show: stub, hide: stub, dispose: stub }),
    createWebviewPanel: () => ({ webview: { html: '', onDidReceiveMessage: stub, postMessage: asyncStub, asWebviewUri: (u) => u }, onDidDispose: stub, dispose: stub, reveal: stub }),
    createTerminal: () => ({ sendText: stub, show: stub, hide: stub, dispose: stub }),
    activeTextEditor: undefined,
    visibleTextEditors: [],
    onDidChangeActiveTextEditor: stub,
    onDidChangeVisibleTextEditors: stub,
    onDidChangeTextEditorSelection: stub,
    registerWebviewViewProvider: stub,
    registerCustomEditorProvider: stub,
    withProgress: async (_opts, task) => task({ report: stub }, { isCancellationRequested: false }),
    showTextDocument: asyncStub,
    createTextEditorDecorationType: () => disposable,
  },
  workspace: {
    workspaceFolders: [],
    name: undefined,
    rootPath: undefined,
    getConfiguration: () => ({
      get: (key, def) => def,
      has: () => false,
      inspect: () => undefined,
      update: asyncStub,
    }),
    onDidChangeConfiguration: stub,
    onDidChangeWorkspaceFolders: stub,
    onDidOpenTextDocument: stub,
    onDidCloseTextDocument: stub,
    onDidSaveTextDocument: stub,
    onDidChangeTextDocument: stub,
    openTextDocument: asyncStub,
    saveAll: asyncStub,
    findFiles: async () => [],
    applyEdit: async () => true,
    createFileSystemWatcher: () => ({ onDidCreate: stub, onDidChange: stub, onDidDelete: stub, dispose: stub }),
    registerTextDocumentContentProvider: stub,
    getWorkspaceFolder: stub,
    asRelativePath: (p) => p,
    fs: {
      readFile: asyncStub,
      writeFile: asyncStub,
      delete: asyncStub,
      rename: asyncStub,
      copy: asyncStub,
      stat: asyncStub,
      readDirectory: asyncStub,
      createDirectory: asyncStub,
    },
  },
  commands: {
    registerCommand: stub,
    registerTextEditorCommand: stub,
    executeCommand: asyncStub,
    getCommands: async () => [],
  },
  languages: {
    registerHoverProvider: stub,
    registerCompletionItemProvider: stub,
    registerCodeActionsProvider: stub,
    registerCodeLensProvider: stub,
    registerDefinitionProvider: stub,
    registerDocumentFormattingEditProvider: stub,
    getDiagnostics: stub,
    createDiagnosticCollection: () => ({ set: stub, delete: stub, clear: stub, dispose: stub }),
  },
  extensions: {
    getExtension: stub,
    all: [],
  },
  authentication: {
    getSession: asyncStub,
    onDidChangeSessions: stub,
  },
  Uri: {
    parse: (s) => ({ toString: () => s, fsPath: s, scheme: 'file', path: s }),
    file: (p) => ({ toString: () => `file://${p}`, fsPath: p, scheme: 'file', path: p }),
    joinPath: (base, ...parts) => {
      const p = require('path').join(base.fsPath || base.path || '', ...parts)
      return { toString: () => `file://${p}`, fsPath: p, scheme: 'file', path: p }
    },
  },
  Range: class { constructor(s, e) { this.start = s; this.end = e } },
  Position: class { constructor(l, c) { this.line = l; this.character = c } },
  Selection: class { constructor(a, b) { this.anchor = a; this.active = b } },
  Location: class { constructor(uri, range) { this.uri = uri; this.range = range } },
  Diagnostic: class { constructor(range, message, severity) { this.range = range; this.message = message; this.severity = severity } },
  DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
  TextEdit: { replace: (r, s) => ({ range: r, newText: s }), insert: (p, s) => ({ range: { start: p, end: p }, newText: s }), delete: (r) => ({ range: r, newText: '' }) },
  WorkspaceEdit: class {
    constructor() { this._edits = [] }
    replace(uri, range, text) { this._edits.push({ uri, range, newText: text }) }
    insert(uri, pos, text) { this._edits.push({ uri, pos, newText: text }) }
    delete(uri, range) { this._edits.push({ uri, range, newText: '' }) }
    has(uri) { return this._edits.some(e => e.uri === uri) }
  },
  ProgressLocation: { Notification: 15, Window: 10, SourceControl: 1 },
  StatusBarAlignment: { Left: 1, Right: 2 },
  ViewColumn: { Active: -1, Beside: -2, One: 1, Two: 2, Three: 3 },
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  TreeItem: class { constructor(label, state) { this.label = label; this.collapsibleState = state } },
  EventEmitter: class extends EventEmitter {
    constructor() { super(); this.event = (l) => { this.on('fire', l); return { dispose: () => this.off('fire', l) } } }
    fire(data) { this.emit('fire', data) }
    dispose() { this.removeAllListeners() }
  },
  CancellationTokenSource: class {
    constructor() { this.token = { isCancellationRequested: false, onCancellationRequested: stub } }
    cancel() { this.token.isCancellationRequested = true }
    dispose() {}
  },
  Disposable: class { constructor(fn) { this._fn = fn } dispose() { this._fn?.() } static from(...d) { return { dispose: () => d.forEach(x => x.dispose()) } } },
  ThemeIcon: class { constructor(id) { this.id = id } },
  ThemeColor: class { constructor(id) { this.id = id } },
  CodeActionKind: { Empty: { value: '' }, QuickFix: { value: 'quickfix' }, Refactor: { value: 'refactor' }, Source: { value: 'source' } },
  CompletionItemKind: { Text: 0, Method: 1, Function: 2, Constructor: 3, Field: 4, Variable: 5, Class: 6, Interface: 7, Module: 8 },
  SymbolKind: { File: 0, Module: 1, Namespace: 2, Package: 3, Class: 4, Method: 5, Property: 6, Field: 7, Constructor: 8 },
  QuickPickItemKind: { Separator: -1, Default: 0 },
  FileType: { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 },
  EndOfLine: { LF: 1, CRLF: 2 },
  LogLevel: { Trace: 1, Debug: 2, Info: 3, Warning: 4, Error: 5, Critical: 6, Off: 7 },
}
