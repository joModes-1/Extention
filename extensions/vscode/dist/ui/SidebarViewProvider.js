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
exports.SidebarViewProvider = void 0;
const vscode = __importStar(require("vscode"));
class SidebarViewProvider {
    constructor(_extensionUri, validationClient) {
        this._extensionUri = _extensionUri;
        this.validationClient = validationClient;
    }
    resolveWebviewView(webviewView) {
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
            }
        });
    }
    getWebviewContent() {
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
                </script>
            </body>
            </html>
        `;
    }
}
exports.SidebarViewProvider = SidebarViewProvider;
SidebarViewProvider.viewType = 'ai-validator-sidebar';
//# sourceMappingURL=SidebarViewProvider.js.map