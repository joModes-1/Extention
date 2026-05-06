"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.ValidationPanel = void 0;
const vscode = __importStar(require("vscode"));
class ValidationPanel {
    constructor(extensionUri) {
        this.appendToHistory = false;
        this.webviewReady = false;
        this.extensionUri = extensionUri;
    }
    updateTokenBalance(balance) {
        if (!this.panel)
            return;
        this.panel.webview.postMessage({ command: 'updateTokenBalance', balance });
    }
    show() {
        if (this.panel) {
            this.panel.reveal();
        }
        else {
            this.createPanel();
        }
    }
    createPanel() {
        this.panel = vscode.window.createWebviewPanel('aiValidatorPanel', 'AI Validator', vscode.ViewColumn.Two, {
            enableScripts: true,
            retainContextWhenHidden: true
        });
        this.panel.webview.html = this.getWebviewContent();
        this.webviewReady = false;
        if (this.pendingSendTimer) {
            clearTimeout(this.pendingSendTimer);
            this.pendingSendTimer = undefined;
        }
        this.panel.onDidDispose(() => {
            this.panel = undefined;
            this.webviewReady = false;
            if (this.pendingSendTimer) {
                clearTimeout(this.pendingSendTimer);
                this.pendingSendTimer = undefined;
            }
        });
        // Handle messages from the webview
        this.panel.webview.onDidReceiveMessage(message => {
            switch (message.command) {
                case 'ready':
                    this.webviewReady = true;
                    this.flush();
                    break;
                case 'copyIssueToClipboard':
                    this.copyIssueToClipboard(message.issue, message.toastId);
                    break;
                case 'copyAllIssuesToClipboard':
                    this.copyAllIssuesToClipboard(message.issues, message.fileName);
                    break;
                case 'gotoIssue':
                    this.gotoIssue(message);
                    break;
            }
        });
    }
    formatIssuePrompt(issue) {
        const line = Number(issue?.range?.startLine ?? issue?.line ?? 1);
        const column = Number(issue?.range?.startCol ?? issue?.column ?? 1);
        const fileName = String(issue?.fileName ?? issue?.file ?? issue?.path ?? this.lastResult?.metadata?.fileName ?? '').trim();
        const severity = String(issue?.severity ?? 'info');
        const source = String(issue?.source ?? issue?.validator ?? 'validator');
        const message = String(issue?.message ?? '').trim();
        const suggestedFix = String(issue?.suggestedFix?.description ?? issue?.suggestedFix ?? '').trim();
        let prompt = '';
        prompt += 'Fix the following issue in my code.\n\n';
        if (fileName) {
            prompt += `File: ${fileName}\n`;
        }
        prompt += `Location: Line ${line}, Column ${column}\n`;
        prompt += `Severity: ${severity}\n`;
        prompt += `Source: ${source}\n\n`;
        prompt += 'Issue:\n';
        prompt += message ? message + '\n\n' : 'Unknown issue\n\n';
        if (suggestedFix) {
            prompt += 'Suggested fix (if applicable):\n';
            prompt += suggestedFix + '\n\n';
        }
        prompt += 'Please explain the root cause and propose a concrete code change.';
        return prompt;
    }
    formatAllIssuesPrompt(issues, fileNameHint) {
        const list = Array.isArray(issues) ? issues : [];
        const fileName = String(fileNameHint ?? this.lastResult?.metadata?.fileName ?? '').trim();
        let prompt = '';
        prompt += 'Fix the following issues in my code.\n\n';
        if (fileName) {
            prompt += `File: ${fileName}\n\n`;
        }
        if (list.length === 0) {
            prompt += 'No issues were provided.';
            return prompt;
        }
        for (let i = 0; i < list.length; i += 1) {
            const issue = list[i];
            const line = Number(issue?.range?.startLine ?? issue?.line ?? 1);
            const column = Number(issue?.range?.startCol ?? issue?.column ?? 1);
            const severity = String(issue?.severity ?? 'info');
            const source = String(issue?.source ?? issue?.validator ?? 'validator');
            const message = String(issue?.message ?? '').trim() || 'Unknown issue';
            prompt += `${i + 1}. [${severity}] (${source}) Line ${line}, Col ${column}: ${message}\n`;
        }
        prompt += '\nPlease propose a prioritized set of fixes. Provide concrete code changes for the highest impact issues first.';
        return prompt;
    }
    async copyIssueToClipboard(issue, toastId) {
        try {
            const prompt = this.formatIssuePrompt(issue);
            await vscode.env.clipboard.writeText(prompt);
            this.panel?.webview.postMessage({
                command: 'copiedIssue',
                issueId: String(toastId ?? issue?.id ?? '')
            });
        }
        catch (err) {
            console.error('[AI Validator] Failed to copy issue prompt to clipboard:', err);
            this.panel?.webview.postMessage({
                command: 'copyError',
                message: 'Failed to copy to clipboard'
            });
        }
    }
    async copyAllIssuesToClipboard(issues, fileName) {
        try {
            const prompt = this.formatAllIssuesPrompt(issues, fileName);
            await vscode.env.clipboard.writeText(prompt);
            this.panel?.webview.postMessage({
                command: 'copiedAll'
            });
        }
        catch (err) {
            console.error('[AI Validator] Failed to copy all prompts to clipboard:', err);
            this.panel?.webview.postMessage({
                command: 'copyError',
                message: 'Failed to copy to clipboard'
            });
        }
    }
    update(result, options) {
        const normalized = this.normalizeResult(result);
        this.lastResult = normalized;
        this.appendToHistory = Boolean(options?.appendToHistory);
        if (!this.panel) {
            this.createPanel();
        }
        // Make sure the panel is visible so the webview boots and sends 'ready'
        this.panel?.reveal();
        this.flush();
    }
    flush() {
        if (!this.panel || !this.lastResult)
            return;
        if (this.pendingSendTimer) {
            clearTimeout(this.pendingSendTimer);
            this.pendingSendTimer = undefined;
        }
        if (this.webviewReady) {
            this.panel.webview.postMessage({
                command: 'setResult',
                data: this.lastResult,
                appendToHistory: this.appendToHistory
            });
            return;
        }
        // If the webview isn't ready yet, try once more shortly after.
        this.pendingSendTimer = setTimeout(() => {
            if (this.panel && this.webviewReady && this.lastResult) {
                this.panel.webview.postMessage({
                    command: 'setResult',
                    data: this.lastResult,
                    appendToHistory: this.appendToHistory
                });
            }
        }, 250);
    }
    normalizeResult(result) {
        if (!result) {
            return { issues: [], metadata: { validatorVersion: '', executionTime: 0, validatorsUsed: [] } };
        }
        const normalizeSeverity = (severityRaw) => {
            const s = String(severityRaw ?? 'info').toLowerCase();
            if (s === 'critical' || s === 'major' || s === 'minor' || s === 'info')
                return s;
            if (s === 'error')
                return 'major';
            if (s === 'warning')
                return 'minor';
            if (s.includes('error'))
                return 'major';
            if (s.includes('warn'))
                return 'minor';
            if (s.includes('info'))
                return 'info';
            return 'info';
        };
        const normalizeIssues = (issuesRaw) => {
            if (!Array.isArray(issuesRaw))
                return [];
            return issuesRaw.map((issue, idx) => {
                const range = issue?.range ?? {};
                const startLine = Number(range.startLine ?? issue.line ?? 1);
                const startCol = Number(range.startCol ?? issue.column ?? 1);
                const endLine = Number(range.endLine ?? issue.endLine ?? startLine);
                const endCol = Number(range.endCol ?? issue.endColumn ?? startCol);
                return {
                    ...issue,
                    id: String(issue?.id ?? `${idx}:${startLine}:${startCol}:${String(issue?.source ?? issue?.validator ?? 'issue')}`),
                    message: String(issue?.message ?? '').trim() || 'Unknown issue',
                    severity: normalizeSeverity(issue?.severity),
                    line: startLine,
                    column: startCol,
                    endLine,
                    endColumn: endCol,
                    validator: String(issue?.validator ?? issue?.source ?? 'validator'),
                    source: String(issue?.source ?? issue?.validator ?? 'validator'),
                    range: issue?.range ?? { startLine, startCol, endLine, endCol },
                };
            });
        };
        const normalizedIssues = normalizeIssues(result.issues);
        const normalizedRawIssues = normalizeIssues(result.rawIssues);
        const meta = result.metadata ?? {};
        const metadata = {
            validatorVersion: String(meta.validatorVersion ?? ''),
            executionTime: Number(meta.executionTime ?? 0),
            validatorsUsed: Array.isArray(meta.validatorsUsed) ? meta.validatorsUsed : [],
            language: meta.language,
            fileName: meta.fileName ?? result.fileName,
            contentLength: meta.contentLength,
        };
        return {
            ...result,
            issues: normalizedIssues,
            rawIssues: normalizedRawIssues,
            metadata,
        };
    }
    forceUpdate() {
        if (this.lastResult && this.panel) {
            this.panel.webview.postMessage({
                command: 'updateResults',
                data: this.lastResult
            });
        }
    }
    gotoIssue(message) {
        const { fileName, line, column } = message;
        vscode.workspace.openTextDocument(fileName).then(document => {
            vscode.window.showTextDocument(document).then(editor => {
                const safeLine = Math.max(0, (Number(line) || 1) - 1);
                const safeCol = Math.max(0, (Number(column) || 1) - 1);
                const position = new vscode.Position(safeLine, safeCol);
                editor.selection = new vscode.Selection(position, position);
                editor.revealRange(new vscode.Range(position, position));
            });
        });
    }
    getWebviewContent() {
        return `<!DOCTYPE html>
        <html lang="en">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>AI Validator</title>
            <style>
                body {
                    font-family: var(--vscode-font-family);
                    font-size: var(--vscode-font-size);
                    color: var(--vscode-foreground);
                    background-color: var(--vscode-editor-background);
                    padding: 20px;
                    margin: 0;
                }
                h2 {
                    color: var(--vscode-foreground);
                    border-bottom: 1px solid var(--vscode-panel-border);
                    padding-bottom: 10px;
                }
                .stats {
                    display: grid;
                    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
                    gap: 15px;
                    margin: 20px 0;
                }
                .stat-card {
                    background: var(--vscode-editor-background);
                    border: 1px solid var(--vscode-panel-border);
                    border-radius: 4px;
                    padding: 15px;
                    text-align: center;
                }
                .stat-value {
                    font-size: 24px;
                    font-weight: bold;
                    margin-bottom: 5px;
                }
                .stat-label {
                    font-size: 12px;
                    opacity: 0.8;
                    text-transform: uppercase;
                }
                .critical { color: var(--vscode-errorForeground); }
                .major { color: var(--vscode-editorError-foreground); }
                .minor { color: var(--vscode-editorWarning-foreground); }
                .info { color: var(--vscode-editorInfo-foreground); }
                .token-balance { color: var(--vscode-terminal-ansiGreen); }
                .token-balance.low { color: var(--vscode-errorForeground); }
                .issues-list {
                    margin-top: 20px;
                }
                .toolbar {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    gap: 12px;
                    margin: 12px 0 8px;
                }
                .toolbar-status {
                    font-size: 13px;
                    font-weight: 600;
                    color: #10b981;
                    min-height: 20px;
                    padding: 4px 10px;
                    background: rgba(16, 185, 129, 0.1);
                    border-radius: 4px;
                    border: 1px solid rgba(16, 185, 129, 0.3);
                }
                .issue {
                    background: var(--vscode-editor-background);
                    border: 1px solid var(--vscode-panel-border);
                    border-radius: 4px;
                    padding: 10px;
                    margin-bottom: 10px;
                    cursor: pointer;
                    transition: background-color 0.2s;
                    position: relative;
                }
                .issue:hover {
                    background: var(--vscode-list-hoverBackground);
                }
                .issue-header {
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    margin-bottom: 5px;
                }
                .issue-severity {
                    padding: 2px 8px;
                    border-radius: 3px;
                    font-size: 11px;
                    font-weight: bold;
                    text-transform: uppercase;
                }
                .issue-message {
                    margin: 5px 0;
                }
                .issue-location {
                    font-size: 12px;
                    opacity: 0.8;
                }
                .issue-actions {
                    margin-top: 10px;
                    display: flex;
                    gap: 10px;
                    position: relative;
                    z-index: 10;
                }
                .issue-toast {
                    margin-top: 10px;
                    padding: 10px 14px;
                    border-radius: 6px;
                    font-size: 13px;
                    font-weight: 600;
                    color: white;
                    background: #10b981;
                    box-shadow: 0 2px 8px rgba(16, 185, 129, 0.3);
                    border: 2px solid #059669;
                    display: flex;
                    align-items: center;
                    gap: 8px;
                }
                .issue-toast::before {
                    content: '✓';
                    font-size: 16px;
                    font-weight: bold;
                }
                .issue-toast.hidden {
                    display: none;
                }
                button.action-btn {
                    background: #0ea5e9 !important;
                    color: white !important;
                    border: 2px solid #0284c7 !important;
                    padding: 8px 14px !important;
                    border-radius: 6px !important;
                    cursor: pointer !important;
                    font-size: 13px !important;
                    font-weight: 700 !important;
                    text-transform: uppercase !important;
                    letter-spacing: 0.5px !important;
                    box-shadow: 0 2px 8px rgba(14, 165, 233, 0.4) !important;
                    transition: all 0.2s ease !important;
                    display: inline-flex !important;
                    align-items: center !important;
                    gap: 6px !important;
                }
                button.action-btn:hover {
                    background: #0284c7 !important;
                    transform: translateY(-2px) !important;
                    box-shadow: 0 4px 12px rgba(14, 165, 233, 0.5) !important;
                }
                button.action-btn:active {
                    transform: translateY(0) !important;
                }
                button.action-btn.success {
                    background: #10b981 !important;
                    border-color: #059669 !important;
                    box-shadow: 0 2px 8px rgba(16, 185, 129, 0.4) !important;
                }
                button.action-btn.success:hover {
                    background: #059669 !important;
                    box-shadow: 0 4px 12px rgba(16, 185, 129, 0.5) !important;
                }
                .confidence-bar {
                    width: 100%;
                    height: 4px;
                    background: var(--vscode-panel-border);
                    border-radius: 2px;
                    margin: 5px 0;
                    overflow: hidden;
                }
                .confidence-fill {
                    height: 100%;
                    background: var(--vscode-progressBar-background);
                    transition: width 0.3s;
                }
            </style>
        </head>
        <body>
            <h2>AI Validator Results</h2>
            <div class="stats" id="stats">
                <div class="stat-card">
                    <div class="stat-value critical" id="critical-count">0</div>
                    <div class="stat-label">Critical</div>
                </div>
                <div class="stat-card">
                    <div class="stat-value major" id="major-count">0</div>
                    <div class="stat-label">Major</div>
                </div>
                <div class="stat-card">
                    <div class="stat-value minor" id="minor-count">0</div>
                    <div class="stat-label">Minor</div>
                </div>
                <div class="stat-card">
                    <div class="stat-value info" id="info-count">0</div>
                    <div class="stat-label">Info</div>
                </div>
                <div class="stat-card" id="token-card" style="border-color: var(--vscode-focusBorder);">
                    <div class="stat-value token-balance" id="token-balance">—</div>
                    <div class="stat-label">Tokens Left</div>
                </div>
            </div>

            <div class="toolbar" id="toolbar" style="display: none;">
                <div>
                    <button id="copy-all" class="action-btn success">📋 Copy All to AI</button>
                </div>
                <div class="toolbar-status" id="toolbar-status"></div>
            </div>
            
            <div id="runs-container" class="issues-list"></div>

            <script>
                const vscode = acquireVsCodeApi();
                let currentResults = null;
                let runs = [];
                let runCounter = 0;

                function escapeAttr(value) {
                    return String(value || '')
                        .replaceAll('&', '&amp;')
                        .replaceAll('"', '&quot;')
                        .replaceAll("'", '&#39;')
                        .replaceAll('<', '&lt;')
                        .replaceAll('>', '&gt;');
                }

                // MAJOR FIX #66: XSS prevention - escape HTML content
                function escapeHtml(value) {
                    return String(value || '')
                        .replaceAll('&', '&amp;')
                        .replaceAll('<', '&lt;')
                        .replaceAll('>', '&gt;')
                        .replaceAll('"', '&quot;')
                        .replaceAll("'", '&#x27;')
                        .replaceAll('/', '&#x2F;');
                }

                window.addEventListener('message', event => {
                    const message = event.data;
                    if (!message) return;
                    if (message.command === 'setResult') {
                        updateResults(message.data, message.appendToHistory);
                        return;
                    }
                    if (message.command === 'copiedIssue') {
                        showIssueToast(message.issueId, '✅ Copied! Paste into your AI chat (Ctrl+V)');
                        return;
                    }
                    if (message.command === 'copiedAll') {
                        setToolbarStatus('✅ All issues copied! Paste into your AI chat (Ctrl+V)');
                        return;
                    }
                    if (message.command === 'copyError') {
                        setToolbarStatus(String(message.message || 'Copy failed'));
                        return;
                    }
                    if (message.command === 'updateTokenBalance') {
                        const el = document.getElementById('token-balance');
                        if (!el) return;
                        const bal = message.balance;
                        if (bal === null || bal === undefined) { el.textContent = '—'; return; }
                        el.textContent = bal >= 1000000
                            ? (bal / 1000000).toFixed(1) + 'M'
                            : bal >= 1000
                            ? (bal / 1000).toFixed(1) + 'K'
                            : String(bal);
                        el.className = 'stat-value token-balance' + (bal < 1000 ? ' low' : '');
                        return;
                    }
                });

                // Important: only announce readiness after the message listener is registered
                // so we don't miss the first update from the extension.
                setTimeout(() => {
                    vscode.postMessage({ command: 'ready' });
                }, 0);

                function updateResults(results, appendToHistory) {
                    const normalized = results || {};
                    const issues = Array.isArray(normalized?.issues) ? normalized.issues : [];
                    const rawIssues = Array.isArray(normalized?.rawIssues) ? normalized.rawIssues : [];
                    const allIssues = issues.length > 0 ? issues : rawIssues;
                    const fileName = normalized?.fileName || normalized?.metadata?.fileName || '';
                    const timestamp = Date.now();

                    if (!appendToHistory) {
                        runs = [];
                        runCounter = 0;
                    }

                    const runId = String(timestamp) + ':' + String(runCounter++);
                    const run = { id: runId, timestamp, fileName, results: normalized, issues: allIssues };
                    runs.unshift(run);
                    if (runs.length > 20) runs = runs.slice(0, 20);

                    currentResults = normalized;
                    updateTopStats(run);
                    renderRuns();

                    // Show/hide toolbar based on whether there are issues
                    const toolbar = document.getElementById('toolbar');
                    const copyAllBtn = document.getElementById('copy-all');
                    const hasIssues = allIssues.length > 0;
                    if (toolbar) {
                        toolbar.style.display = hasIssues ? 'flex' : 'none';
                    }
                    if (copyAllBtn && hasIssues) {
                        copyAllBtn.onclick = (ev) => {
                            ev.preventDefault();
                            ev.stopPropagation();
                            const newest = runs[0];
                            if (!newest) return;
                            setToolbarStatus('Copying...');
                            vscode.postMessage({
                                command: 'copyAllIssuesToClipboard',
                                issues: newest.issues,
                                fileName: newest.fileName
                            });
                        };
                    }
                }

                function updateTopStats(run) {
                    const allIssues = Array.isArray(run?.issues) ? run.issues : [];
                    const counts = { critical: 0, major: 0, minor: 0, info: 0 };
                    for (const issue of allIssues) {
                        const s = String(issue?.severity ?? 'info').toLowerCase();
                        if (s === 'critical') counts.critical += 1;
                        else if (s === 'major') counts.major += 1;
                        else if (s === 'minor') counts.minor += 1;
                        else counts.info += 1;
                    }

                    const h2 = document.querySelector('h2');
                    if (h2) h2.textContent = 'AI Validator Results (Runs: ' + String(runs.length) + ', Newest issues: ' + String(allIssues.length) + ')';

                    const critEl = document.getElementById('critical-count');
                    const majEl = document.getElementById('major-count');
                    const minEl = document.getElementById('minor-count');
                    const infEl = document.getElementById('info-count');

                    if (critEl) critEl.textContent = String(counts.critical);
                    if (majEl) majEl.textContent = String(counts.major);
                    if (minEl) minEl.textContent = String(counts.minor);
                    if (infEl) infEl.textContent = String(counts.info);
                }

                function renderRuns() {
                    const container = document.getElementById('runs-container');
                    if (!container) return;
                    container.innerHTML = '';

                    if (!runs.length) {
                        container.textContent = 'No issues.';
                        return;
                    }

                    for (let idx = 0; idx < runs.length; idx += 1) {
                        const run = runs[idx];
                        const details = document.createElement('details');
                        details.open = idx === 0;
                        details.className = 'run';

                        const summary = document.createElement('summary');
                        summary.style.cursor = 'pointer';

                        const time = new Date(run.timestamp);
                        const timeLabel = time.toLocaleTimeString();
                        const fileLabel = run.fileName ? run.fileName : 'Unknown file';
                        summary.textContent = fileLabel + ' — ' + timeLabel + ' (' + String(run.issues.length) + ')';
                        details.appendChild(summary);

                        const list = document.createElement('div');
                        list.className = 'issues-list';
                        // Use event delegation for copy buttons
                        list.onclick = (ev) => {
                            const btn = ev.target.closest('button[data-action="copy"]');
                            if (btn) {
                                ev.preventDefault();
                                ev.stopPropagation();
                                const toastId = btn.getAttribute('data-issue-id') || '';
                                const issueIdx = parseInt(btn.getAttribute('data-issue-idx') || '-1');
                                if (issueIdx >= 0 && run.issues[issueIdx]) {
                                    const issue = run.issues[issueIdx];
                                    showIssueToast(toastId, '✅ Copied! Paste into your AI chat (Ctrl+V)');
                                    vscode.postMessage({ command: 'copyIssueToClipboard', issue: issue, toastId: toastId });
                                }
                            }
                        };
                        if (!run.issues.length) {
                            const empty = document.createElement('div');
                            empty.textContent = 'No issues.';
                            list.appendChild(empty);
                        } else {
                            for (let i = 0; i < run.issues.length; i++) {
                                list.appendChild(createIssueElement(run.issues[i], run, i));
                            }
                        }
                        details.appendChild(list);
                        container.appendChild(details);
                    }
                }

                function createIssueElement(issue, run, idx) {
                    const div = document.createElement('div');
                    div.className = 'issue';
                    
                    const severityColor = {
                        critical: 'var(--vscode-errorForeground)',
                        major: 'var(--vscode-editorError-foreground)',
                        minor: 'var(--vscode-editorWarning-foreground)',
                        info: 'var(--vscode-editorInfo-foreground)'
                    }[issue.severity] || 'var(--vscode-editorInfo-foreground)';
                    
                    const line = issue.range?.startLine || issue.line || 1;
                    const column = issue.range?.startCol || issue.column || 1;
                    const fileName = issue.fileName || issue.file || issue.path || '';
                    const source = issue.source || issue.validator || 'AI Validator';
                    const safeSeverity = String(issue.severity || 'info');
                    const issueId = String(issue.id || '');
                    const toastId = String(run?.id || '') + ':' + issueId;
                    
                    // MAJOR FIX #66: XSS prevention - escape all user-controlled content
                    const safeSource = escapeHtml(source);
                    const safeMessage = escapeHtml(issue.message);
                    const safeFileName = escapeHtml(fileName);
                    
                    // Build HTML - note: data-issue-idx is used for event delegation
                    let html = '<div class="issue-header">';
                    html += '<span class="issue-severity ' + escapeAttr(safeSeverity) + '" style="background-color: ' + severityColor + '20; color: ' + severityColor + '">';
                    html += escapeHtml(safeSeverity);
                    html += '</span>';
                    html += '<span class="issue-source">' + safeSource + '</span>';
                    html += '</div>';
                    html += '<div class="issue-message">' + safeMessage + '</div>';
                    html += '<div class="issue-location">' + (safeFileName ? (safeFileName + ' — ') : '') + 'Line ' + line + ', Column ' + column + '</div>';
                    html += '<div class="issue-actions">';
                    html += '<button type="button" class="action-btn primary" data-action="copy" data-issue-id="' + escapeAttr(toastId) + '" data-issue-idx="' + idx + '">📋 Copy to AI</button>';
                    html += '</div>';
                    html += '<div class="issue-toast hidden" id="toast-' + escapeAttr(toastId) + '"></div>';

                    div.innerHTML = html;

                    // Click on issue div navigates to the issue (but not when clicking button)
                    div.onclick = (ev) => {
                        if (!ev.target.closest('button[data-action="copy"]')) {
                            gotoIssue(issue, run);
                        }
                    };

                    return div;
                }

                function showIssueToast(issueId, text) {
                    if (!issueId) {
                        setToolbarStatus(text);
                        return;
                    }
                    const el = document.getElementById('toast-' + issueId);
                    if (!el) {
                        setToolbarStatus(text);
                        return;
                    }
                    el.textContent = String(text || '');
                    el.classList.remove('hidden');
                    // Keep success message visible longer
                    const timeout = text.includes('Copied') ? 5000 : 2500;
                    setTimeout(() => {
                        el.classList.add('hidden');
                    }, timeout);
                }

                function setToolbarStatus(text) {
                    const el = document.getElementById('toolbar-status');
                    if (!el) return;
                    el.textContent = String(text || '');
                    // Clear after longer duration for success messages
                    const timeout = text && text.includes('Copied') ? 6000 : 4000;
                    if (!text) return;
                    setTimeout(() => {
                        if (el.textContent === text) el.textContent = '';
                    }, timeout);
                }

                function gotoIssue(issue, run) {
                    const line = issue.range?.startLine || issue.line || 1;
                    const column = issue.range?.startCol || issue.column || 1;
                    const fileName = issue.fileName || issue.file || issue.path || run?.fileName || currentResults?.fileName || currentResults?.metadata?.fileName || '';
                    
                    vscode.postMessage({
                        command: 'gotoIssue',
                        fileName: fileName,
                        line: line,
                        column: column
                    });
                }
            </script>
        </body>
        </html>`;
    }
    dispose() {
        if (this.panel) {
            this.panel.dispose();
        }
    }
}
exports.ValidationPanel = ValidationPanel;
//# sourceMappingURL=ValidationPanel.js.map