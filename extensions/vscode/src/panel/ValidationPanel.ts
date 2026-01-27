import * as vscode from 'vscode';
import { ValidationResult } from '../types/shared';

export class ValidationPanel {
    private panel?: vscode.WebviewPanel;
    private extensionUri: vscode.Uri;
    private lastResult?: ValidationResult;
    private webviewReady: boolean = false;

    constructor(extensionUri: vscode.Uri) {
        this.extensionUri = extensionUri;
    }

    show() {
        if (this.panel) {
            this.panel.reveal();
        } else {
            this.createPanel();
        }
    }

    private createPanel() {
        this.panel = vscode.window.createWebviewPanel(
            'aiValidatorPanel',
            'AI Validator',
            vscode.ViewColumn.Two,
            {
                enableScripts: true,
                retainContextWhenHidden: true
            }
        );

        this.panel.webview.html = this.getWebviewContent();
        this.webviewReady = false;

        this.panel.onDidDispose(() => {
            this.panel = undefined;
            this.webviewReady = false;
        });

        // Handle messages from the webview
        this.panel.webview.onDidReceiveMessage(
            message => {
                switch (message.command) {
                    case 'ready':
                        this.webviewReady = true;
                        if (this.lastResult) {
                            this.panel?.webview.postMessage({
                                command: 'updateResults',
                                data: this.lastResult
                            });
                        }
                        break;
                    case 'applyFix':
                        vscode.commands.executeCommand('aiValidator.acceptFix', message.issueId);
                        break;
                    case 'rejectFix':
                        vscode.commands.executeCommand('aiValidator.rejectFix', message.issueId);
                        break;
                    case 'gotoIssue':
                        this.gotoIssue(message);
                        break;
                }
            }
        );
    }

    update(result: ValidationResult) {
        this.lastResult = result;
        if (!this.panel) {
            this.createPanel();
        }

        if (this.webviewReady) {
            this.panel!.webview.postMessage({
                command: 'updateResults',
                data: result
            });
        }
    }

    private gotoIssue(message: any) {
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

    private getWebviewContent(): string {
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
                .issues-list {
                    margin-top: 20px;
                }
                .issue {
                    background: var(--vscode-editor-background);
                    border: 1px solid var(--vscode-panel-border);
                    border-radius: 4px;
                    padding: 10px;
                    margin-bottom: 10px;
                    cursor: pointer;
                    transition: background-color 0.2s;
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
                }
                button {
                    background: var(--vscode-button-background);
                    color: var(--vscode-button-foreground);
                    border: none;
                    padding: 5px 10px;
                    border-radius: 3px;
                    cursor: pointer;
                    font-size: 12px;
                }
                button:hover {
                    background: var(--vscode-button-hoverBackground);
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
            </div>
            
            <div id="issues-list" class="issues-list"></div>

            <script>
                const vscode = acquireVsCodeApi();
                let currentResults = null;

                vscode.postMessage({ command: 'ready' });

                window.addEventListener('message', event => {
                    const message = event.data;
                    switch (message.command) {
                        case 'updateResults':
                            updateResults(message.data);
                            break;
                    }
                });

                function updateResults(results) {
                    currentResults = results;
                    
                    const issues = (results && results.issues && Array.isArray(results.issues)) ? results.issues : [];
                    let counts = results?.summary?.countsBySeverity;
                    if (!counts) {
                        counts = { critical: 0, major: 0, minor: 0, info: 0 };
                        issues.forEach(issue => {
                            const severity = (issue && issue.severity) ? String(issue.severity).toLowerCase() : 'info';
                            if (severity === 'critical') counts.critical++;
                            else if (severity === 'major') counts.major++;
                            else if (severity === 'minor') counts.minor++;
                            else counts.info++;
                        });
                    }
                    
                    // Update stats safely
                    document.getElementById('critical-count').textContent = counts.critical || 0;
                    document.getElementById('major-count').textContent = counts.major || 0;
                    document.getElementById('minor-count').textContent = counts.minor || 0;
                    document.getElementById('info-count').textContent = counts.info || 0;
                    
                    // Update issues list
                    const issuesList = document.getElementById('issues-list');
                    issuesList.innerHTML = '';
                    
                    issues.forEach(issue => {
                        const issueEl = createIssueElement(issue);
                        issuesList.appendChild(issueEl);
                    });
                }

                function createIssueElement(issue) {
                    const div = document.createElement('div');
                    div.className = 'issue';
                    div.onclick = () => gotoIssue(issue);
                    
                    const severityColor = {
                        critical: 'var(--vscode-errorForeground)',
                        major: 'var(--vscode-editorError-foreground)',
                        minor: 'var(--vscode-editorWarning-foreground)',
                        info: 'var(--vscode-editorInfo-foreground)'
                    }[issue.severity] || 'var(--vscode-editorInfo-foreground)';
                    
                    // Safe access for line and column
                    const line = issue.range?.startLine || issue.line || 1;
                    const column = issue.range?.startCol || issue.column || 1;
                    const source = issue.source || issue.validator || 'AI Validator';
                    const confidence = issue.confidence || 0.5;
                    
                    div.innerHTML = \`
                        <div class="issue-header">
                            <span class="issue-severity \${issue.severity || 'info'}" style="background-color: \${severityColor}20; color: \${severityColor}">
                                \${issue.severity || 'info'}
                            </span>
                            <span class="issue-source">\${source}</span>
                        </div>
                        <div class="issue-message">\${issue.message}</div>
                        <div class="issue-location">Line \${line}, Column \${column}</div>
                        <div class="confidence-bar">
                            <div class="confidence-fill" style="width: \${confidence * 100}%"></div>
                        </div>
                        <div style="font-size: 11px; opacity: 0.7;">Confidence: \${Math.round(confidence * 100)}%</div>
                        \${issue.suggestedFix ? \`
                            <div class="issue-actions">
                                <button onclick="applyFix('\${issue.id}'); event.stopPropagation();">Apply Fix</button>
                                <button onclick="rejectFix('\${issue.id}'); event.stopPropagation();">Dismiss</button>
                            </div>
                        \` : ''}
                    \`;
                    
                    return div;
                }

                function gotoIssue(issue) {
                    const line = issue.range?.startLine || issue.line || 1;
                    const column = issue.range?.startCol || issue.column || 1;
                    
                    vscode.postMessage({
                        command: 'gotoIssue',
                        fileName: currentResults?.fileName || currentResults?.metadata?.fileName || '',
                        line: line,
                        column: column
                    });
                }

                function applyFix(issueId) {
                    vscode.postMessage({
                        command: 'applyFix',
                        issueId: issueId
                    });
                }

                function rejectFix(issueId) {
                    vscode.postMessage({
                        command: 'rejectFix',
                        issueId: issueId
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
