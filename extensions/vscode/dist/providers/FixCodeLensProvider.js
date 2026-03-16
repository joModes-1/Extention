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
exports.FixCodeLensProvider = void 0;
const vscode = __importStar(require("vscode"));
/**
 * Provides inline "Accept Fix" and "Reject Fix" buttons above issues in the code
 */
class FixCodeLensProvider {
    constructor(diagnosticsManager) {
        this.diagnosticsManager = diagnosticsManager;
        this._onDidChangeCodeLenses = new vscode.EventEmitter();
        this.onDidChangeCodeLenses = this._onDidChangeCodeLenses.event;
    }
    provideCodeLenses(document, token) {
        const codeLenses = [];
        const diagnostics = this.diagnosticsManager.getDiagnostics(document.uri);
        // Group diagnostics by code blocks (consecutive lines with issues)
        const codeBlocks = [];
        // Sort diagnostics by line
        const sortedDiagnostics = [...diagnostics].sort((a, b) => a.range.start.line - b.range.start.line);
        // Group consecutive lines into blocks
        let currentBlock = null;
        for (const diagnostic of sortedDiagnostics) {
            const line = diagnostic.range.start.line;
            if (!currentBlock || line > currentBlock.endLine + 1) {
                // Start new block if no current block or gap detected
                currentBlock = {
                    startLine: line,
                    endLine: diagnostic.range.end.line,
                    diagnostics: [diagnostic]
                };
                codeBlocks.push(currentBlock);
            }
            else {
                // Add to current block
                currentBlock.endLine = Math.max(currentBlock.endLine, diagnostic.range.end.line);
                currentBlock.diagnostics.push(diagnostic);
            }
        }
        // Create code lenses for each block
        for (const block of codeBlocks) {
            const fixableDiagnostics = block.diagnostics.filter(d => d.issueData?.suggestedFix);
            if (fixableDiagnostics.length > 0) {
                const range = new vscode.Range(block.startLine, 0, block.startLine, 0);
                // Show diff preview in the button text
                const firstFix = fixableDiagnostics[0].issueData.suggestedFix;
                const lineCount = block.endLine - block.startLine + 1;
                const issueCount = fixableDiagnostics.length;
                // Get a preview of what will change
                let preview = '';
                if (firstFix?.replacement) {
                    const original = document.getText(new vscode.Range(block.startLine, 0, block.endLine + 1, 0));
                    const originalPreview = original.substring(0, 30).replace(/\n/g, ' ');
                    const replacementPreview = firstFix.replacement.substring(0, 30).replace(/\n/g, ' ');
                    preview = `${originalPreview} → ${replacementPreview}`;
                }
                // Accept Fix button with preview
                const acceptLens = new vscode.CodeLens(range, {
                    title: `✅ Accept ${issueCount > 1 ? issueCount + ' fixes' : 'fix'} (${lineCount} line${lineCount > 1 ? 's' : ''})`,
                    tooltip: preview || 'Apply all fixes in this block',
                    command: issueCount > 1 ? 'aiValidator.applyAllFixesInRange' : 'aiValidator.acceptFix',
                    arguments: issueCount > 1
                        ? [document.uri, new vscode.Range(block.startLine, 0, block.endLine + 1, 0)]
                        : [fixableDiagnostics[0].id]
                });
                // Reject button
                const rejectLens = new vscode.CodeLens(range, {
                    title: '❌ Reject',
                    tooltip: 'Dismiss all issues in this block',
                    command: 'aiValidator.rejectFix',
                    arguments: [fixableDiagnostics[0].id]
                });
                // Diff preview button
                const diffLens = new vscode.CodeLens(range, {
                    title: '🔍 View Changes',
                    tooltip: 'Show what will change',
                    command: 'aiValidator.showDiff',
                    arguments: [document.uri, block, fixableDiagnostics]
                });
                codeLenses.push(acceptLens, rejectLens, diffLens);
            }
            else if (block.diagnostics.length > 0) {
                // Show issue info for blocks without fixes
                const range = new vscode.Range(block.startLine, 0, block.startLine, 0);
                const issueCount = block.diagnostics.length;
                const infoLens = new vscode.CodeLens(range, {
                    title: `⚠️ ${issueCount} issue${issueCount > 1 ? 's' : ''} (no auto-fix)`,
                    tooltip: block.diagnostics.map(d => d.message).join('\n'),
                    command: '',
                    arguments: []
                });
                const dismissLens = new vscode.CodeLens(range, {
                    title: '❌ Dismiss',
                    tooltip: 'Dismiss all issues',
                    command: 'aiValidator.rejectFix',
                    arguments: [block.diagnostics[0].id]
                });
                codeLenses.push(infoLens, dismissLens);
            }
        }
        return codeLenses;
    }
    refresh() {
        this._onDidChangeCodeLenses.fire();
    }
}
exports.FixCodeLensProvider = FixCodeLensProvider;
//# sourceMappingURL=FixCodeLensProvider.js.map