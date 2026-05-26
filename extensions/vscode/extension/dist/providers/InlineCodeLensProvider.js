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
exports.InlineCodeLensProvider = void 0;
const vscode = __importStar(require("vscode"));
/**
 * Provides inline Accept/Reject buttons for AI edits (exactly like Windsurf/Cursor)
 */
class InlineCodeLensProvider {
    constructor(inlineDiffProvider) {
        this.inlineDiffProvider = inlineDiffProvider;
        this._onDidChangeCodeLenses = new vscode.EventEmitter();
        this.onDidChangeCodeLenses = this._onDidChangeCodeLenses.event;
    }
    provideCodeLenses(document, token) {
        const codeLenses = [];
        // Check if this document has applied AI changes
        if (!this.inlineDiffProvider.hasPendingDiff(document.uri)) {
            return codeLenses;
        }
        const pendingDiff = this.inlineDiffProvider.getPendingDiff(document.uri);
        if (!pendingDiff || pendingDiff.changes.length === 0) {
            return codeLenses;
        }
        // Check if these are applied changes (Windsurf-style)
        const hasAppliedChanges = pendingDiff.originalContent !== undefined;
        if (hasAppliedChanges) {
            // Show single set of buttons at the top of the file for applied changes
            const range = new vscode.Range(0, 0, 0, 0);
            // Windsurf-style Accept button (keep the applied changes)
            const acceptLens = new vscode.CodeLens(range, {
                title: '$(check) Accept',
                tooltip: 'Keep the AI fixes',
                command: 'aiValidator.acceptInlineEdit',
                arguments: [document.uri]
            });
            // Windsurf-style Revert button (undo the applied changes)
            const revertLens = new vscode.CodeLens(range, {
                title: '$(x) Revert',
                tooltip: 'Revert to original code',
                command: 'aiValidator.rejectInlineEdit',
                arguments: [document.uri]
            });
            // Info about what was changed
            const infoLens = new vscode.CodeLens(range, {
                title: `$(sparkle) AI applied ${pendingDiff.changes.length} fix${pendingDiff.changes.length > 1 ? 'es' : ''}`,
                tooltip: 'AI fixes have been applied. Accept to keep or Revert to undo.',
                command: '',
                arguments: []
            });
            codeLenses.push(infoLens, acceptLens, revertLens);
        }
        else {
            // Original preview mode (for future use if needed)
            // Group consecutive line changes into blocks
            const changeBlocks = [];
            let currentBlock = null;
            const sortedChanges = [...pendingDiff.changes].sort((a, b) => a.lineNumber - b.lineNumber);
            for (const change of sortedChanges) {
                if (!currentBlock || change.lineNumber > currentBlock.end + 1) {
                    currentBlock = {
                        start: change.lineNumber,
                        end: change.lineNumber,
                        changes: [change]
                    };
                    changeBlocks.push(currentBlock);
                }
                else {
                    currentBlock.end = change.lineNumber;
                    currentBlock.changes.push(change);
                }
            }
            for (const block of changeBlocks) {
                const firstLine = Math.max(0, block.start - 1);
                const range = new vscode.Range(firstLine, 0, firstLine, 0);
                const acceptLens = new vscode.CodeLens(range, {
                    title: '$(check) Apply',
                    tooltip: `Apply ${block.changes.length} fix${block.changes.length > 1 ? 'es' : ''}`,
                    command: 'aiValidator.acceptInlineEdit',
                    arguments: [document.uri]
                });
                const rejectLens = new vscode.CodeLens(range, {
                    title: '$(x) Dismiss',
                    tooltip: 'Dismiss suggestions',
                    command: 'aiValidator.rejectInlineEdit',
                    arguments: [document.uri]
                });
                codeLenses.push(acceptLens, rejectLens);
            }
        }
        return codeLenses;
    }
    refresh() {
        this._onDidChangeCodeLenses.fire();
    }
}
exports.InlineCodeLensProvider = InlineCodeLensProvider;
//# sourceMappingURL=InlineCodeLensProvider.js.map