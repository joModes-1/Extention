import * as vscode from 'vscode';
import { ValidationClient } from '../client/ValidationClient';
import { ValidationResult } from '../types/shared';
import { AuthManager } from '../auth/AuthManager';

// XSS sanitization helper
function sanitizeString(input: string | undefined): string {
    if (!input) return '';
    return input
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#x27;')
        .replace(/\//g, '&#x2F;');
}

function sanitizeIssue(issue: any): any {
    if (!issue || typeof issue !== 'object') return issue;
    return {
        ...issue,
        message: sanitizeString(issue.message),
        code: sanitizeString(issue.code),
        fileName: sanitizeString(issue.fileName),
        severity: sanitizeString(issue.severity)
    };
}

export class SidebarViewProvider implements vscode.WebviewViewProvider {
    public static readonly viewType = 'ai-validator-sidebar';

    private view?: vscode.WebviewView;
    private lastResult?: ValidationResult;
    private appendToHistory: boolean = false;
    private webviewReady: boolean = false;
    private pendingSendTimer?: NodeJS.Timeout;
    private authManager?: AuthManager;
    private messageDisposable?: vscode.Disposable;

    constructor(
        private readonly _extensionUri: vscode.Uri,
        private readonly validationClient: ValidationClient,
        authManager?: AuthManager
    ) {
        this.authManager = authManager;
    }

    // FIX: Add dispose method for cleanup
    dispose(): void {
        if (this.pendingSendTimer) {
            clearTimeout(this.pendingSendTimer);
            this.pendingSendTimer = undefined;
        }
        this.messageDisposable?.dispose();
        this.view = undefined;
    }

    resolveWebviewView(webviewView: vscode.WebviewView): void {
        this.view = webviewView;
        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [this._extensionUri]
        };

        webviewView.webview.html = this.getWebviewContent();
        this.webviewReady = false;

        webviewView.webview.onDidReceiveMessage(async (message) => {
            switch (message.command) {
                case 'ready':
                    this.webviewReady = true;
                    this.flush();
                    await this.sendAuthStatus();
                    this.sendSettings();
                    break;
                case 'copyIssueToClipboard':
                    await this.copyIssueToClipboard(message.issue);
                    break;
                case 'copyAllIssuesToClipboard':
                    await this.copyAllIssuesToClipboard(message.issues, message.fileName);
                    break;
                case 'gotoIssue':
                    this.gotoIssue(message);
                    break;
                case 'showSettings':
                    this.showSettingsPanel();
                    break;
                case 'showAccount':
                    this.showAccountPanel();
                    break;
                case 'login':
                    await vscode.commands.executeCommand('aiValidator.login');
                    await this.sendAuthStatus();
                    break;
                case 'logout':
                    await vscode.commands.executeCommand('aiValidator.logout');
                    await this.sendAuthStatus();
                    break;
                case 'refreshAuth':
                    await this.sendAuthStatus();
                    break;
                case 'validateFile':
                    await vscode.commands.executeCommand('aiValidator.validateFile');
                    break;
                case 'validateWorkspace':
                    await vscode.commands.executeCommand('aiValidator.validateWorkspace');
                    break;
                case 'validateCustomFiles':
                    await vscode.commands.executeCommand('aiValidator.validateCustomFiles', message.filePaths);
                    break;
                case 'openSettings':
                    await vscode.commands.executeCommand('workbench.action.openSettings', 'aiValidator');
                    break;
                case 'getSettings':
                    this.sendSettings();
                    break;
                case 'updateSetting':
                    await this.updateSetting(message.key, message.value);
                    break;
            }
        });

        this.flush();
    }

    show(preserveFocus?: boolean) {
        if (this.view?.show) {
            this.view.show(preserveFocus ?? true);
        }
    }

    update(result: ValidationResult, options?: { appendToHistory?: boolean }) {
        this.lastResult = result;
        this.appendToHistory = options?.appendToHistory ?? false;
        this.show();
        this.flush();
    }

    updateDiscoveryInfo(info: {
        fileCount: number;
        totalSizeBytes: number;
        estimatedCost: number;
        estimatedTimeSeconds: number;
        costBreakdown?: any;
        model: string;
    }) {
        if (!this.view) return;
        this.view.webview.postMessage({
            command: 'updateDiscoveryInfo',
            data: info
        });
    }

    private flush() {
        if (!this.view || !this.lastResult) return;

        if (this.pendingSendTimer) {
            clearTimeout(this.pendingSendTimer);
        }

        if (this.webviewReady) {
            this.view.webview.postMessage({
                command: 'setResult',
                data: this.lastResult,
                appendToHistory: this.appendToHistory
            });
            return;
        }

        this.pendingSendTimer = setTimeout(() => {
            if (this.view && this.webviewReady && this.lastResult) {
                this.view.webview.postMessage({
                    command: 'setResult',
                    data: this.lastResult,
                    appendToHistory: this.appendToHistory
                });
            }
        }, 250);
    }

    private async sendAuthStatus() {
        if (!this.view) return;

        const isAuthenticated = this.authManager ? await this.authManager.isAuthenticated() : false;
        const user = isAuthenticated && this.authManager ? this.authManager.getCurrentUser() : null;

        this.view.webview.postMessage({
            command: 'updateAuth',
            isAuthenticated,
            user: user ? { email: user.email, name: user.name } : null
        });
    }

    private sendSettings() {
        if (!this.view) return;

        const config = vscode.workspace.getConfiguration('aiValidator');
        this.view.webview.postMessage({
            command: 'settingsData',
            settings: {
                autoValidate: config.get('autoValidate') ?? false,
                privacyMode: config.get('privacyMode') ?? 'third-party-allowed',
                maxIssues: config.get('maxIssues') ?? -1,
                workspaceMaxFiles: config.get('workspaceMaxFiles') ?? 5,
                workspaceLocalOnly: config.get('workspaceLocalOnly') ?? false,
                apiUrl: config.get('apiUrl') ?? 'http://localhost:3000'
            }
        });
    }

    private async updateSetting(key: string, value: unknown) {
        const config = vscode.workspace.getConfiguration('aiValidator');
        await config.update(key, value, vscode.ConfigurationTarget.Global);
    }

    private formatIssuePrompt(issue: unknown): string {
        const i = issue as Record<string, unknown>;
        const range = i?.range as Record<string, unknown> | undefined;
        const line = Number(range?.startLine ?? i?.line ?? 1);
        const column = Number(range?.startCol ?? i?.column ?? 1);
        const fileName = String(i?.fileName ?? i?.file ?? '').trim();
        const severity = String(i?.severity ?? 'info');
        const source = String(i?.source ?? 'validator');
        const message = String(i?.message ?? '').trim();
        
        let prompt = 'Fix the following issue in my code.\n\n';
        if (fileName) prompt += `File: ${fileName}\n`;
        prompt += `Location: Line ${line}, Column ${column}\n`;
        prompt += `Severity: ${severity}\n`;
        prompt += `Source: ${source}\n\n`;
        prompt += `Issue: ${message || 'Unknown issue'}\n\n`;
        prompt += 'Please explain the root cause and propose a concrete code change.';
        return prompt;
    }

    private formatAllIssuesPrompt(issues: unknown[], fileNameHint?: string): string {
        const fileName = fileNameHint ?? this.lastResult?.metadata?.fileName ?? '';
        let prompt = 'Fix the following issues in my code.\n\n';
        if (fileName) prompt += `File: ${fileName}\n\n`;
        
        const list = Array.isArray(issues) ? issues : [];
        for (let i = 0; i < list.length; i++) {
            const issue = list[i] as Record<string, unknown>;
            const range = issue?.range as Record<string, unknown> | undefined;
            const line = Number(range?.startLine ?? issue?.line ?? 1);
            const severity = String(issue?.severity ?? 'info');
            const source = String(issue?.source ?? 'validator');
            const msg = String(issue?.message ?? '').trim() || 'Unknown issue';
            prompt += `${i + 1}. [${severity}] (${source}) Line ${line}: ${msg}\n`;
        }
        prompt += '\nPlease propose prioritized fixes with concrete code changes.';
        return prompt;
    }

    private async copyIssueToClipboard(issue: unknown) {
        try {
            const prompt = this.formatIssuePrompt(issue);
            await vscode.env.clipboard.writeText(prompt);
            this.view?.webview.postMessage({ command: 'copiedIssue' });
        } catch {
            this.view?.webview.postMessage({ command: 'copyError' });
        }
    }

    private async copyAllIssuesToClipboard(issues: unknown[], fileName?: string) {
        try {
            const prompt = this.formatAllIssuesPrompt(issues, fileName);
            await vscode.env.clipboard.writeText(prompt);
            this.view?.webview.postMessage({ command: 'copiedAll' });
        } catch {
            this.view?.webview.postMessage({ command: 'copyError' });
        }
    }

    private gotoIssue(message: { fileName: string; line: number; column: number }) {
        vscode.workspace.openTextDocument(message.fileName).then(doc => {
            vscode.window.showTextDocument(doc).then(editor => {
                const line = Math.max(0, (message.line || 1) - 1);
                const col = Math.max(0, (message.column || 1) - 1);
                const pos = new vscode.Position(line, col);
                editor.selection = new vscode.Selection(pos, pos);
                editor.revealRange(new vscode.Range(pos, pos));
            });
        });
    }

    private showSettingsPanel() {
        this.view?.webview.postMessage({ command: 'showSettingsPanel' });
    }

    private showAccountPanel() {
        this.view?.webview.postMessage({ command: 'showAccountPanel' });
    }

    private getWebviewContent(): string {
        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Villa Dashboard</title>
    <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { 
            font-family: var(--vscode-font-family); 
            font-size: var(--vscode-font-size); 
            color: var(--vscode-foreground); 
            background: var(--vscode-editor-background); 
            height: 100vh; 
            overflow: hidden;
            display: flex;
            flex-direction: column;
        }
        
        /* Header with icons */
        .header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 8px 12px;
            border-bottom: 1px solid var(--vscode-panel-border);
            flex-shrink: 0;
        }
        .header-title {
            font-size: 13px;
            font-weight: 600;
        }
        .header-icons {
            display: flex;
            gap: 4px;
        }
        .icon-btn {
            width: 28px;
            height: 28px;
            display: flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            border: none;
            background: transparent;
            font-size: 14px;
            border-radius: 4px;
            opacity: 0.7;
            transition: all 0.2s;
        }
        .icon-btn:hover {
            opacity: 1;
            background: var(--vscode-list-hoverBackground);
        }
        
        /* Main content */
        .main-content {
            flex: 1;
            overflow-y: auto;
            padding: 12px;
        }
        
        /* Stats */
        .stats { 
            display: grid; 
            grid-template-columns: repeat(4, 1fr); 
            gap: 6px; 
            margin-bottom: 12px;
        }
        .stat-card { 
            background: var(--vscode-editor-background); 
            border: 1px solid var(--vscode-panel-border); 
            border-radius: 4px; 
            padding: 8px 4px; 
            text-align: center; 
        }
        .stat-value { 
            font-size: 18px; 
            font-weight: bold; 
            line-height: 1;
        }
        .stat-label { 
            font-size: 9px; 
            opacity: 0.7; 
            text-transform: uppercase; 
            margin-top: 4px;
        }
        .critical { color: var(--vscode-errorForeground); }
        .major { color: var(--vscode-charts-red); }
        .minor { color: var(--vscode-editorWarning-foreground); }
        .info { color: var(--vscode-editorInfo-foreground); }
        
        /* Section Headers */
        .section-header {
            font-size: 10px;
            font-weight: 600;
            text-transform: uppercase;
            letter-spacing: 0.5px;
            color: var(--vscode-descriptionForeground);
            margin: 16px 0 8px 0;
            padding-left: 2px;
        }
        .section-header:first-of-type {
            margin-top: 0;
        }
        
        /* Modern Stats Cards */
        .stats { 
            display: grid; 
            grid-template-columns: repeat(4, 1fr); 
            gap: 8px; 
            margin-bottom: 16px;
        }
        .stat-card { 
            background: var(--vscode-editor-background); 
            border: 1px solid var(--vscode-panel-border); 
            border-radius: 8px; 
            padding: 10px 4px; 
            text-align: center;
            transition: all 0.2s ease;
            box-shadow: 0 1px 2px rgba(0,0,0,0.1);
        }
        .stat-card:hover {
            transform: translateY(-1px);
            box-shadow: 0 2px 8px rgba(0,0,0,0.15);
            border-color: var(--vscode-focusBorder);
        }
        .stat-value { 
            font-size: 20px; 
            font-weight: 700; 
            line-height: 1;
        }
        .stat-label { 
            font-size: 9px; 
            font-weight: 500;
            opacity: 0.8; 
            text-transform: uppercase; 
            letter-spacing: 0.3px;
            margin-top: 6px;
        }
        .critical { color: var(--vscode-errorForeground); }
        .major { color: var(--vscode-charts-red); }
        .minor { color: var(--vscode-editorWarning-foreground); }
        .info { color: var(--vscode-editorInfo-foreground); }
        
        /* Action Section */
        .action-section {
            display: flex;
            flex-direction: column;
            gap: 8px;
            margin-bottom: 16px;
        }
        
        /* Modern Button Styles */
        .btn-row {
            display: flex;
            gap: 8px;
        }
        .btn-row.full-width {
            flex-direction: column;
        }
        
        button { 
            background: var(--vscode-button-background); 
            color: var(--vscode-button-foreground); 
            border: none; 
            padding: 8px 14px; 
            border-radius: 6px; 
            cursor: pointer; 
            font-size: 12px;
            font-weight: 500;
            flex: 1;
            transition: all 0.15s ease;
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            box-shadow: 0 1px 2px rgba(0,0,0,0.1);
        }
        button:hover { 
            background: var(--vscode-button-hoverBackground); 
            transform: translateY(-1px);
            box-shadow: 0 3px 8px rgba(0,0,0,0.15);
        }
        button:active {
            transform: translateY(0);
            box-shadow: 0 1px 2px rgba(0,0,0,0.1);
        }
        button.secondary { 
            background: var(--vscode-secondaryButton-background); 
            color: var(--vscode-secondaryButton-foreground);
        }
        button.secondary:hover {
            background: var(--vscode-secondaryButton-hoverBackground, var(--vscode-button-hoverBackground));
        }
        button.primary {
            background: linear-gradient(135deg, var(--vscode-button-background) 0%, var(--vscode-focusBorder) 100%);
            font-weight: 600;
        }
        
        /* Modern Input Field */
        .input-group {
            display: flex;
            gap: 8px;
            align-items: stretch;
        }
        .input-group input {
            flex: 1;
            background: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            border: 1px solid var(--vscode-input-border);
            padding: 8px 12px;
            border-radius: 6px;
            font-size: 12px;
            transition: all 0.2s ease;
        }
        .input-group input:focus {
            outline: none;
            border-color: var(--vscode-focusBorder);
            box-shadow: 0 0 0 2px var(--vscode-focusBorder, rgba(0,122,204,0.2));
        }
        .input-group input::placeholder {
            color: var(--vscode-input-placeholderForeground);
            opacity: 0.6;
        }
        .input-group button {
            flex: 0 0 auto;
            padding: 8px 16px;
            white-space: nowrap;
        }
        
        /* Quick Actions Grid */
        .quick-actions {
            display: grid;
            grid-template-columns: repeat(2, 1fr);
            gap: 8px;
            margin-bottom: 16px;
        }
        .quick-actions .btn-icon {
            font-size: 14px;
        }
        
        /* Issues List */
        .issue-list { 
            display: flex; 
            flex-direction: column; 
            gap: 8px; 
            margin-top: 8px;
        }
        .issue-item { 
            background: var(--vscode-editor-background); 
            border: 1px solid var(--vscode-panel-border); 
            border-radius: 4px; 
            padding: 8px;
            cursor: pointer;
        }
        .issue-item:hover { background: var(--vscode-list-hoverBackground); }
        .issue-header { 
            display: flex; 
            justify-content: space-between; 
            align-items: center; 
            margin-bottom: 4px;
        }
        .issue-severity { 
            font-size: 10px; 
            font-weight: bold; 
            text-transform: uppercase; 
            padding: 2px 6px; 
            border-radius: 2px;
        }
        .issue-severity.critical { background: var(--vscode-errorForeground); color: white; }
        .issue-severity.major { background: var(--vscode-charts-red); color: white; }
        .issue-severity.minor { background: var(--vscode-editorWarning-foreground); color: black; }
        .issue-severity.info { background: var(--vscode-editorInfo-foreground); color: black; }
        .issue-message { font-size: 12px; margin-bottom: 4px; }
        .issue-meta { font-size: 10px; opacity: 0.6; }
        
        /* Panels (Settings/Account) */
        .panel-overlay {
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            bottom: 0;
            background: rgba(0,0,0,0.5);
            display: none;
            align-items: center;
            justify-content: center;
            z-index: 100;
        }
        .panel-overlay.active { display: flex; }
        .panel {
            background: var(--vscode-editor-background);
            border: 1px solid var(--vscode-panel-border);
            border-radius: 8px;
            width: 90%;
            max-height: 80%;
            overflow-y: auto;
            padding: 16px;
        }
        .panel-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 16px;
            padding-bottom: 8px;
            border-bottom: 1px solid var(--vscode-panel-border);
        }
        .panel-title { font-size: 14px; font-weight: 600; }
        .panel-close {
            cursor: pointer;
            font-size: 18px;
            opacity: 0.6;
        }
        .panel-close:hover { opacity: 1; }
        
        /* Settings panel styles */
        .setting-row {
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 10px 0;
            border-bottom: 1px solid var(--vscode-panel-border);
        }
        .setting-info { display: flex; flex-direction: column; }
        .setting-name { font-size: 12px; }
        .setting-desc { font-size: 10px; opacity: 0.6; margin-top: 2px; }
        input[type="text"], input[type="number"], select {
            background: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            border: 1px solid var(--vscode-input-border);
            padding: 4px 8px;
            border-radius: 3px;
            font-size: 12px;
            width: 100px;
        }
        .toggle {
            width: 36px;
            height: 20px;
            background: var(--vscode-button-secondaryBackground);
            border-radius: 10px;
            position: relative;
            cursor: pointer;
            transition: background 0.2s;
        }
        .toggle.active { background: var(--vscode-button-background); }
        .toggle::after {
            content: '';
            position: absolute;
            width: 14px;
            height: 14px;
            background: white;
            border-radius: 50%;
            top: 3px;
            left: 3px;
            transition: transform 0.2s;
        }
        .toggle.active::after { transform: translateX(16px); }
        
        /* Account panel styles */
        .account-status {
            display: flex;
            align-items: center;
            gap: 8px;
            padding: 12px;
            background: var(--vscode-editor-background);
            border: 1px solid var(--vscode-panel-border);
            border-radius: 6px;
            margin-bottom: 12px;
        }
        .status-dot {
            width: 8px;
            height: 8px;
            border-radius: 50%;
        }
        .status-dot.online { background: var(--vscode-testing-iconPassed); }
        .status-dot.offline { background: var(--vscode-errorForeground); }
        .user-email { font-size: 12px; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--vscode-panel-border); }
        .full-width { width: 100%; margin-top: 8px; }
        
        .empty-state {
            text-align: center;
            padding: 40px 20px;
            opacity: 0.5;
        }
        .guide-text { font-size: 12px; line-height: 1.5; }
        .guide-text p { margin: 8px 0; }
        
        /* Corner badge for file count and cost info */
        .corner-badge {
            position: absolute;
            top: 8px;
            right: 8px;
            background: var(--vscode-badge-background);
            color: var(--vscode-badge-foreground);
            padding: 4px 8px;
            border-radius: 12px;
            font-size: 11px;
            font-weight: 600;
            display: flex;
            align-items: center;
            gap: 6px;
            box-shadow: 0 2px 4px rgba(0,0,0,0.2);
            z-index: 100;
            max-width: 200px;
            flex-wrap: wrap;
            justify-content: flex-end;
        }
        .corner-badge .file-count {
            background: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            padding: 2px 6px;
            border-radius: 8px;
            font-size: 10px;
        }
        .corner-badge .cost-info {
            opacity: 0.9;
            font-size: 10px;
        }
        .corner-badge .model-tag {
            background: var(--vscode-charts-blue);
            color: white;
            padding: 1px 4px;
            border-radius: 4px;
            font-size: 9px;
        }
        .header {
            position: relative;
        }
    </style>
</head>
<body>
    <!-- Header with title and icons -->
    <div class="header">
        <span class="header-title">🏛️ Villa Results</span>
        <div class="header-icons">
            <button class="icon-btn" onclick="toggleSettings()" title="Settings">⚙️</button>
            <button class="icon-btn" onclick="toggleAccount()" title="Account">👤</button>
        </div>
        <!-- Corner badge for file count and cost estimate -->
        <div id="corner-badge" class="corner-badge" style="display: none;">
            <span id="badge-file-count" class="file-count">0 files</span>
            <span id="badge-cost" class="cost-info">$0.00</span>
            <span id="badge-model" class="model-tag">Default</span>
        </div>
    </div>
    
    <!-- Main Results Content -->
    <div class="main-content">
        <div class="section-header">📊 Summary</div>
        <div class="stats">
            <div class="stat-card"><div class="stat-value critical" id="count-critical">0</div><div class="stat-label">Critical</div></div>
            <div class="stat-card"><div class="stat-value major" id="count-major">0</div><div class="stat-label">Major</div></div>
            <div class="stat-card"><div class="stat-value minor" id="count-minor">0</div><div class="stat-label">Minor</div></div>
            <div class="stat-card"><div class="stat-value info" id="count-info">0</div><div class="stat-label">Info</div></div>
        </div>
        
        <div class="section-header">⚡ Quick Actions</div>
        <div class="quick-actions">
            <button class="primary" onclick="validateFile()">
                <span class="btn-icon">▶</span> Validate File
            </button>
            <button class="secondary" onclick="validateWorkspace()">
                <span class="btn-icon">📁</span> Validate Project
            </button>
        </div>
        
        <div class="section-header">🎯 Custom Validation</div>
        <div class="input-group">
            <input type="text" id="custom-files-input" placeholder="path/to/file.ts, another/file.js..." onkeypress="if(event.key==='Enter') validateCustomFiles()">
            <button onclick="validateCustomFiles()">Validate</button>
        </div>
        
        <div class="section-header">📋 Results</div>
        <div class="btn-row" style="margin-bottom: 12px;">
            <button class="secondary" onclick="copyAll()">📋 Copy All Issues</button>
        </div>
        <div id="issue-list" class="issue-list">
            <div class="empty-state">
                <div style="font-size: 32px; margin-bottom: 12px;">🔍</div>
                <div>No validation results yet</div>
                <div style="font-size: 11px; margin-top: 8px;">Open a file and click Validate</div>
            </div>
        </div>
    </div>
    
    <!-- Settings Panel Overlay -->
    <div id="settings-panel" class="panel-overlay" onclick="closePanel(event, 'settings-panel')">
        <div class="panel" onclick="event.stopPropagation()">
            <div class="panel-header">
                <span class="panel-title">⚙️ Settings</span>
                <span class="panel-close" onclick="hidePanel('settings-panel')">✕</span>
            </div>
            <div class="setting-row">
                <div class="setting-info">
                    <span class="setting-name">Auto Validate</span>
                    <span class="setting-desc">Validate on file save</span>
                </div>
                <div class="toggle" id="toggle-autoValidate" onclick="toggleSetting('autoValidate')"></div>
            </div>
            <div class="setting-row">
                <div class="setting-info">
                    <span class="setting-name">Max Issues</span>
                    <span class="setting-desc">Limit displayed issues</span>
                </div>
                <input type="number" id="input-maxIssues" value="-1" onchange="updateNumber('maxIssues', this.value)">
            </div>
            <div class="setting-row">
                <div class="setting-info">
                    <span class="setting-name">Max Files 💰</span>
                    <span class="setting-desc">Workspace limit (save tokens)</span>
                </div>
                <input type="number" id="input-workspaceMaxFiles" value="5" min="1" max="50" onchange="updateNumber('workspaceMaxFiles', this.value)">
            </div>
            <div class="setting-row">
                <div class="setting-info">
                    <span class="setting-name">Local Only Mode</span>
                    <span class="setting-desc">Skip AI in workspace</span>
                </div>
                <div class="toggle" id="toggle-workspaceLocalOnly" onclick="toggleSetting('workspaceLocalOnly')"></div>
            </div>
            <div class="setting-row">
                <div class="setting-info">
                    <span class="setting-name">Privacy Mode</span>
                </div>
                <select id="select-privacyMode" onchange="updateString('privacyMode', this.value)">
                    <option value="third-party-allowed">Third Party</option>
                    <option value="local-only">Local Only</option>
                    <option value="enterprise">Enterprise</option>
                </select>
            </div>
            <button class="secondary full-width" onclick="openFullSettings()">Open Full Settings</button>
        </div>
    </div>
    
    <!-- Account Panel Overlay -->
    <div id="account-panel" class="panel-overlay" onclick="closePanel(event, 'account-panel')">
        <div class="panel" onclick="event.stopPropagation()">
            <div class="panel-header">
                <span class="panel-title">👤 Account</span>
                <span class="panel-close" onclick="hidePanel('account-panel')">✕</span>
            </div>
            <div class="account-status">
                <div id="account-dot" class="status-dot offline"></div>
                <span id="account-text">Not logged in</span>
            </div>
            <div id="account-email" class="user-email" style="display: none;"></div>
            <button id="btn-login" class="full-width" onclick="login()" style="display: block;">🔑 Login</button>
            <button id="btn-logout" class="secondary full-width" onclick="logout()" style="display: none;">Logout</button>
            <button class="secondary full-width" onclick="refreshAuth()">Refresh</button>
            
            <div style="margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--vscode-panel-border);">
                <div class="guide-text">
                    <p><strong>🔍 Smart Validation</strong><br>AI-powered code analysis</p>
                    <p><strong>⚡ Auto-Fix</strong><br>One-click suggestions</p>
                    <p><strong>📊 Workspace</strong><br>Full project analysis</p>
                </div>
            </div>
        </div>
    </div>

    <script>
        const vscode = acquireVsCodeApi();
        let currentResults = null;
        let runs = [];
        
        // Panel toggles
        function toggleSettings() {
            const panel = document.getElementById('settings-panel');
            panel.classList.toggle('active');
        }
        
        function toggleAccount() {
            const panel = document.getElementById('account-panel');
            panel.classList.toggle('active');
        }
        
        function hidePanel(id) {
            document.getElementById(id).classList.remove('active');
        }
        
        function closePanel(event, id) {
            if (event.target.id === id) {
                hidePanel(id);
            }
        }
        
        // VS Code messages
        window.addEventListener('message', event => {
            const msg = event.data;
            switch (msg.command) {
                case 'setResult':
                    updateResults(msg.data, msg.appendToHistory);
                    break;
                case 'updateAuth':
                    updateAuthUI(msg.isAuthenticated, msg.user);
                    break;
                case 'settingsData':
                    applySettings(msg.settings);
                    break;
                case 'updateDiscoveryInfo':
                    updateCornerBadge(msg.data);
                    break;
            }
        });
        
        vscode.postMessage({ command: 'ready' });
        
        // Corner badge update function
        function updateCornerBadge(info) {
            const badge = document.getElementById('corner-badge');
            const fileCountEl = document.getElementById('badge-file-count');
            const costEl = document.getElementById('badge-cost');
            const modelEl = document.getElementById('badge-model');
            
            if (!badge || !fileCountEl || !costEl || !modelEl) return;
            
            fileCountEl.textContent = info.fileCount + ' file' + (info.fileCount !== 1 ? 's' : '');
            costEl.textContent = '$' + info.estimatedCost.toFixed(2);
            
            const modelName = info.costBreakdown?.description || info.model || 'Default';
            modelEl.textContent = modelName.length > 15 ? modelName.substring(0, 15) + '...' : modelName;
            
            badge.style.display = 'flex';
            
            // Auto-hide after 30 seconds or keep visible during validation
            setTimeout(() => {
                // Only hide if no validation is in progress
                if (!document.querySelector('.validation-progress')) {
                    badge.style.display = 'none';
                }
            }, 30000);
        }
        
        // Results functions
        function updateResults(results, appendToHistory) {
            const normalized = results || {};
            const issues = Array.isArray(normalized.issues) ? normalized.issues : [];
            
            if (!appendToHistory) runs = [];
            runs.unshift({
                timestamp: Date.now(),
                fileName: normalized.fileName || normalized.metadata?.fileName || '',
                issues: issues
            });
            if (runs.length > 10) runs = runs.slice(0, 10);
            
            currentResults = normalized;
            
            // Update stats
            const counts = { critical: 0, major: 0, minor: 0, info: 0 };
            issues.forEach(i => {
                const s = (i.severity || 'info').toLowerCase();
                if (s === 'critical') counts.critical++;
                else if (s === 'major') counts.major++;
                else if (s === 'minor') counts.minor++;
                else counts.info++;
            });
            document.getElementById('count-critical').textContent = counts.critical;
            document.getElementById('count-major').textContent = counts.major;
            document.getElementById('count-minor').textContent = counts.minor;
            document.getElementById('count-info').textContent = counts.info;
            
            // Render issues
            const container = document.getElementById('issue-list');
            if (issues.length === 0) {
                container.innerHTML = '<div class="empty-state"><div style="font-size: 32px; margin-bottom: 12px;">✅</div><div>No issues found!</div></div>';
                return;
            }
            
            container.innerHTML = issues.map(issue => {
                const severity = (issue.severity || 'info').toLowerCase();
                const line = issue.range?.startLine || issue.line || 1;
                const file = issue.fileName?.split('/').pop() || '';
                return '<div class="issue-item" onclick="gotoIssue(' + line + ', ' + (issue.range?.startCol || issue.column || 1) + ', ' + JSON.stringify(issue.fileName || '').replace(/"/g, '&quot;') + ')">' +
                    '<div class="issue-header"><span class="issue-severity ' + severity + '">' + severity + '</span><span style="font-size:10px;opacity:0.6;">' + (issue.source || 'Villa') + '</span></div>' +
                    '<div class="issue-message">' + (issue.message || '').replace(/</g, '&lt;') + '</div>' +
                    '<div class="issue-meta">' + (file ? file + ' — ' : '') + 'Line ' + line + '</div>' +
                    '</div>';
            }).join('');
        }
        
        function gotoIssue(line, col, fileName) {
            vscode.postMessage({
                command: 'gotoIssue',
                line: line,
                column: col,
                fileName: fileName || currentResults?.metadata?.fileName || ''
            });
        }
        
        function copyAll() {
            const newest = runs[0];
            if (!newest || !newest.issues.length) return;
            vscode.postMessage({
                command: 'copyAllIssuesToClipboard',
                issues: newest.issues,
                fileName: newest.fileName
            });
        }
        
        function validateFile() {
            vscode.postMessage({ command: 'validateFile' });
        }
        
        function validateWorkspace() {
            vscode.postMessage({ command: 'validateWorkspace' });
        }
        
        function validateCustomFiles() {
            const input = document.getElementById('custom-files-input');
            const filePaths = input.value.trim();
            if (!filePaths) {
                return;
            }
            vscode.postMessage({ command: 'validateCustomFiles', filePaths: filePaths });
            input.value = '';
        }
        
        // Account functions
        function login() {
            vscode.postMessage({ command: 'login' });
        }
        
        function logout() {
            vscode.postMessage({ command: 'logout' });
        }
        
        function refreshAuth() {
            vscode.postMessage({ command: 'refreshAuth' });
        }
        
        function updateAuthUI(isAuthenticated, user) {
            const dot = document.getElementById('account-dot');
            const text = document.getElementById('account-text');
            const email = document.getElementById('account-email');
            const loginBtn = document.getElementById('btn-login');
            const logoutBtn = document.getElementById('btn-logout');
            
            if (isAuthenticated && user) {
                dot.className = 'status-dot online';
                text.textContent = 'Logged in';
                email.textContent = user.email || user.name || 'User';
                email.style.display = 'block';
                loginBtn.style.display = 'none';
                logoutBtn.style.display = 'block';
            } else {
                dot.className = 'status-dot offline';
                text.textContent = 'Not logged in';
                email.style.display = 'none';
                loginBtn.style.display = 'block';
                logoutBtn.style.display = 'none';
            }
        }
        
        // Settings functions
        function toggleSetting(key) {
            const el = document.getElementById('toggle-' + key);
            const newValue = !el.classList.contains('active');
            el.classList.toggle('active');
            vscode.postMessage({ command: 'updateSetting', key: key, value: newValue });
        }
        
        function updateNumber(key, value) {
            vscode.postMessage({ command: 'updateSetting', key: key, value: parseInt(value) });
        }
        
        function updateString(key, value) {
            vscode.postMessage({ command: 'updateSetting', key: key, value: value });
        }
        
        function openFullSettings() {
            vscode.postMessage({ command: 'openSettings' });
        }
        
        function applySettings(settings) {
            if (settings.autoValidate) document.getElementById('toggle-autoValidate').classList.add('active');
            if (settings.workspaceLocalOnly) document.getElementById('toggle-workspaceLocalOnly').classList.add('active');
            document.getElementById('input-maxIssues').value = settings.maxIssues;
            document.getElementById('input-workspaceMaxFiles').value = settings.workspaceMaxFiles;
            document.getElementById('select-privacyMode').value = settings.privacyMode;
        }
    </script>
</body>
</html>`;
    }
}
