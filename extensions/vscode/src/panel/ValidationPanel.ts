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

        // Always try to send - if webview not ready, it will be sent when ready
        this.panel!.webview.postMessage({
            command: 'updateResults',
            data: result
        });
    }

    forceUpdate() {
        if (this.lastResult && this.panel) {
            this.panel.webview.postMessage({
                command: 'updateResults',
                data: this.lastResult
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

                window.addEventListener('message', event => {
                    const message = event.data;
                    switch (message.command) {
                        case 'updateResults':
                            updateResults(message.data);
                            break;
                    }
                });

                // Important: only announce readiness after the message listener is registered
                // so we don't miss the first update from the extension.
                setTimeout(() => {
                    vscode.postMessage({ command: 'ready' });
                }, 0);

                function updateResults(results) {
                    currentResults = results;
                    
                    // DEBUG: Log what we received
                    console.log('[AI Validator Panel] Received results:', results);
                    console.log('[AI Validator Panel] results.issues:', results?.issues);
                    console.log('[AI Validator Panel] results.issues type:', typeof results?.issues);
                    console.log('[AI Validator Panel] Array.isArray(results.issues):', Array.isArray(results?.issues));
                    
                    const issues = (results && results.issues && Array.isArray(results.issues)) ? results.issues : [];

                    const rawIssues = (results && results.rawIssues && Array.isArray(results.rawIssues)) ? results.rawIssues : [];
                    const allIssues = issues.length > 0 ? issues : rawIssues;

                    const normalizeSeverity = (severityRaw) => {
                        const s = String(severityRaw || 'info').toLowerCase();
                        if (s === 'critical' || s === 'major' || s === 'minor' || s === 'info') return s;
                        if (s === 'error') return 'major';
                        if (s === 'warning') return 'minor';
                        // Fallbacks for common AI/Linter outputs
                        if (s.includes('error')) return 'major';
                        if (s.includes('warn')) return 'minor';
                        if (s.includes('info')) return 'info';
                        return 'info';
                    };

                    const getIssueRangeKey = (issue) => {
                        const r = issue && issue.range ? issue.range : {};
                        const sl = Number(r.startLine || issue.line || 1);
                        const sc = Number(r.startCol || issue.column || 1);
                        const el = Number(r.endLine || sl);
                        const ec = Number(r.endCol || sc);
                        return String(sl) + ':' + String(sc) + '-' + String(el) + ':' + String(ec);
                    };

                    const getBaseMessage = (issue) => {
                        const msg = String((issue && issue.message) || '').trim();
                        if (!msg) return '';
                        const prefixMatch = msg.match(/^AI assessment\s*\([^)]*\):\s*/i);
                        const withoutPrefix = prefixMatch ? msg.replace(prefixMatch[0], '') : msg;
                        const beforeImpact = withoutPrefix.split('|')[0];
                        return String(beforeImpact).trim();
                    };

                    const deduped = new Map();
                    allIssues.forEach((issue) => {
                        if (!issue) return;
                        const normalized = {
                            ...issue,
                            severity: normalizeSeverity(issue.severity),
                            message: String(issue.message || '').trim() || 'Unknown issue'
                        };

                        // Use unique ID if available, otherwise build key
                        const rangeKey = getIssueRangeKey(normalized);
                        const baseMessage = getBaseMessage(normalized) || normalized.message;
                        const ruleId = String(normalized.ruleId || '');
                        const source = String(normalized.source || '');
                        const key = normalized.id || (String(baseMessage) + '|' + String(rangeKey) + '|' + String(ruleId) + '|' + source);

                        const existing = deduped.get(key);
                        if (!existing) {
                            deduped.set(key, normalized);
                            return;
                        }

                        // Keep highest confidence
                        const existingConf = Number(existing.confidence || 0);
                        const nextConf = Number(normalized.confidence || 0);
                        if (nextConf > existingConf) {
                            deduped.set(key, normalized);
                        }
                    });

                    const issuesToRender = Array.from(deduped.values());

                    const isReadOnly = !!(results && (results.readOnly === true || results.metadata?.readOnly === true));

                    const counts = { critical: 0, major: 0, minor: 0, info: 0 };
                    issuesToRender.forEach(issue => {
                        const severity = normalizeSeverity(issue && issue.severity);
                        if (severity === 'critical') counts.critical++;
                        else if (severity === 'major') counts.major++;
                        else if (severity === 'minor') counts.minor++;
                        else counts.info++;
                    });
                    
                    // Update stats safely
                    console.log('[AI Validator Panel] Final counts before DOM update:', JSON.stringify(counts));
                    console.log('[AI Validator Panel] issuesToRender length:', issuesToRender.length);
                    
                    const critEl = document.getElementById('critical-count');
                    const majEl = document.getElementById('major-count');
                    const minEl = document.getElementById('minor-count');
                    const infEl = document.getElementById('info-count');
                    
                    console.log('[AI Validator Panel] DOM Elements found:', !!critEl, !!majEl, !!minEl, !!infEl);
                    
                    if (critEl) critEl.textContent = counts.critical || 0;
                    if (majEl) majEl.textContent = counts.major || 0;
                    if (minEl) minEl.textContent = counts.minor || 0;
                    if (infEl) infEl.textContent = counts.info || 0;
                    
                    // Update issues list
                    const issuesList = document.getElementById('issues-list');
                    
                    // Add empty state message when no issues
                    if (issuesToRender.length === 0) {
                        issuesList.innerHTML = '<div style="text-align: center; padding: 40px; opacity: 0.6;">No issues found yet. Validating files...</div>';
                    } else {
                        issuesList.innerHTML = '';
                        issuesToRender.forEach(issue => {
                            const issueEl = createIssueElement(issue, isReadOnly);
                            issuesList.appendChild(issueEl);
                        });
                    }
                }

                function createIssueElement(issue, isReadOnly) {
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
                    const fileName = issue.fileName || issue.file || issue.path || '';
                    const source = issue.source || issue.validator || 'AI Validator';
                    const confidence = issue.confidence || 0.5;

                    const actionsHtml = (!isReadOnly && issue.suggestedFix)
                        ? '<div class="issue-actions">'
                            + '<button onclick="applyFix(\'' + String(issue.id) + '\'); event.stopPropagation();">Apply Fix</button>'
                            + '<button onclick="rejectFix(\'' + String(issue.id) + '\'); event.stopPropagation();">Dismiss</button>'
                          + '</div>'
                        : '';
                    
                    // Build HTML using string concatenation to avoid nested template literal issues
                    let html = '<div class="issue-header">';
                    html += '<span class="issue-severity ' + (issue.severity || 'info') + '" style="background-color: ' + severityColor + '20; color: ' + severityColor + '">';
                    html += (issue.severity || 'info');
                    html += '</span>';
                    html += '<span class="issue-source">' + source + '</span>';
                    html += '</div>';
                    html += '<div class="issue-message">' + issue.message + '</div>';
                    html += '<div class="issue-location">' + (fileName ? (fileName + ' — ') : '') + 'Line ' + line + ', Column ' + column + '</div>';
                    html += '<div class="confidence-bar">';
                    html += '<div class="confidence-fill" style="width: ' + (confidence * 100) + '%"></div>';
                    html += '</div>';
                    html += '<div style="font-size: 11px; opacity: 0.7;">Confidence: ' + Math.round(confidence * 100) + '%</div>';
                    html += actionsHtml;
                    
                    div.innerHTML = html;
                    
                    return div;
                }

                function gotoIssue(issue) {
                    const line = issue.range?.startLine || issue.line || 1;
                    const column = issue.range?.startCol || issue.column || 1;
                    
                    vscode.postMessage({
                        command: 'gotoIssue',
                        fileName: issue.fileName || issue.file || issue.path || currentResults?.fileName || currentResults?.metadata?.fileName || '',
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
