import * as vscode from 'vscode';
import { ValidationClient } from '../client/ValidationClient';

export class SidebarViewProvider implements vscode.WebviewViewProvider {
    public static readonly viewType = 'ai-validator-sidebar';

    constructor(private readonly _extensionUri: vscode.Uri, private validationClient: ValidationClient) {}

    resolveWebviewView(webviewView: vscode.WebviewView): void {
        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [this._extensionUri]
        };

        webviewView.webview.html = this.getWebviewContent();

        // Handle messages from webview
        webviewView.webview.onDidReceiveMessage(async (message) => {
            switch (message.command) {
                case 'validateSelection':
                    vscode.commands.executeCommand('aiValidator.validateSelection');
                    break;
                case 'validateFile':
                    vscode.commands.executeCommand('aiValidator.validateFile');
                    break;
                case 'toggleAutoFix':
                    vscode.commands.executeCommand('aiValidator.toggleAutoFix');
                    break;
            }
        });
    }

    private getWebviewContent(): string {
        return `
            <!DOCTYPE html>
            <html>
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <style>
                    body {
                        font-family: var(--vscode-font-family);
                        font-size: var(--vscode-font-size);
                        color: var(--vscode-foreground);
                        background-color: var(--vscode-editor-background);
                        padding: 16px;
                    }
                    .header {
                        font-size: 18px;
                        font-weight: bold;
                        margin-bottom: 16px;
                        color: var(--vscode-textLink-foreground);
                    }
                    .button {
                        width: 100%;
                        padding: 8px 12px;
                        margin: 4px 0;
                        background-color: var(--vscode-button-background);
                        color: var(--vscode-button-foreground);
                        border: none;
                        border-radius: 4px;
                        cursor: pointer;
                    }
                    .button:hover {
                        background-color: var(--vscode-button-hoverBackground);
                    }
                    .status {
                        margin-top: 16px;
                        padding: 8px;
                        background-color: var(--vscode-textBlockQuote-background);
                        border-radius: 4px;
                    }
                </style>
            </head>
            <body>
                <div class="header">🤖 AI Validator</div>
                <button class="button" onclick="validateSelection()">Validate Selection</button>
                <button class="button" onclick="validateFile()">Validate File</button>
                <button class="button" onclick="toggleAutoFix()">Toggle Auto-Fix</button>
                <div class="status">
                    <strong>Status:</strong> Ready<br>
                    <strong>Mode:</strong> Manual
                </div>
                <script>
                    const vscode = acquireVsCodeApi();

                    function validateSelection() {
                        vscode.postMessage({ command: 'validateSelection' });
                    }

                    function validateFile() {
                        vscode.postMessage({ command: 'validateFile' });
                    }

                    function toggleAutoFix() {
                        vscode.postMessage({ command: 'toggleAutoFix' });
                    }
                </script>
            </body>
            </html>
        `;
    }
}
