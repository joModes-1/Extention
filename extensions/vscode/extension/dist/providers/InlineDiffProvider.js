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
exports.InlineDiffProvider = void 0;
const vscode = __importStar(require("vscode"));
const Diff = __importStar(require("diff"));
/**
 * InlineDiffProvider — safer, non-overlapping inline diffs inspired by Windsurf/Cursor
 *
 * Key fixes made:
 * - Avoid inserting newlines inside decoration contentText (that caused visual overlap)
 * - Render "removed" virtual text above the affected line using a zero-width range at line start
 * - Render "added" preview as a faint `after` decoration on the same line (no newline)
 * - Use WorkspaceEdit for atomic multi-line replacements when accepting changes
 * - Avoid active editor mismatches by resolving the document text via uri
 * - Store and clear only decorations we created for the document
 */
class InlineDiffProvider {
    constructor() {
        this.pendingDiffs = new Map();
        // Decoration types for showing changes (Cursor-style)
        this.decorationTypes = {
            // Green background for NEW/ADDED lines
            added: vscode.window.createTextEditorDecorationType({
                backgroundColor: 'rgba(0, 255, 0, 0.06)',
                isWholeLine: true,
                overviewRulerColor: 'rgba(0, 255, 0, 0.6)'
            }),
            // Subtle red background for OLD lines
            removedLine: vscode.window.createTextEditorDecorationType({
                backgroundColor: 'rgba(255, 0, 0, 0.04)',
                isWholeLine: true,
                overviewRulerColor: 'rgba(255, 0, 0, 0.6)'
            }),
            // Virtual text showing removed text (displayed BEFORE the line start)
            removedVirtual: vscode.window.createTextEditorDecorationType({
                before: {
                    margin: '0 6px 0 0'
                }
            }),
            // Green inline preview (appears on next line via "before") 
            addedPreview: vscode.window.createTextEditorDecorationType({
                before: {
                    margin: '0'
                }
            }),
            // Small left indicator border for changed lines
            changedIndicator: vscode.window.createTextEditorDecorationType({
                border: '0 0 0 3px solid rgba(0, 200, 0, 0.3)',
                isWholeLine: true
            })
        };
    }
    escapeMarkdownCodeFence(input) {
        return String(input ?? '').split('```').join('``\u200b`');
    }
    /**
     * Show inline diff for specific line changes (Windsurf-style)
     */
    async showLineDiffs(document, changes) {
        const editor = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === document.uri.toString());
        if (!editor)
            return;
        if (document.lineCount <= 0) {
            this.clearDiffs(document.uri);
            return;
        }
        const key = document.uri.toString();
        // Clear any existing diffs for this file
        this.clearDiffs(document.uri);
        // Store the pending changes
        const pending = {
            uri: document.uri,
            changes: changes.slice(0),
            decorations: {}
        };
        const addedDecorations = [];
        const removedDecorations = [];
        const removedVirtualDecorations = [];
        const changedIndicatorDecorations = [];
        for (const change of changes) {
            const lineNum = Math.max(0, Math.min(change.lineNumber, document.lineCount - 1));
            const line = document.lineAt(lineNum);
            // mark the original line subtly as removedLine (so it stays visible but flagged)
            removedDecorations.push({
                range: line.range,
                hoverMessage: new vscode.MarkdownString(`**Will be replaced:**\n\n\`\`\`\n${this.escapeMarkdownCodeFence(change.originalText)}\n\`\`\`\n\n**With:**\n\n\`\`\`\n${this.escapeMarkdownCodeFence(change.newText)}\n\`\`\``)
            });
            // Show a left red virtual text with the removed content (shortened)
            const strippedRemoved = change.originalText.replace(/\s+/g, ' ').trim();
            if (strippedRemoved.length > 0) {
                const maxLen = 120;
                const preview = strippedRemoved.length > maxLen ? strippedRemoved.slice(0, maxLen) + '…' : strippedRemoved;
                // Use a zero-width range at line start so this "before" text doesn't push content
                const zeroRange = new vscode.Range(lineNum, 0, lineNum, 0);
                removedVirtualDecorations.push({
                    range: zeroRange,
                    renderOptions: {
                        before: {
                            contentText: `- ${preview}`,
                            color: '#ff6b6b'
                        }
                    },
                    hoverMessage: new vscode.MarkdownString('Removed:\n\n```\n' + this.escapeMarkdownCodeFence(change.originalText) + '\n```')
                });
            }
            // Show the added preview inline after the current line (same line as red)
            const strippedAdded = change.newText.replace(/\s+/g, ' ').trim();
            if (strippedAdded.length > 0 && strippedAdded !== strippedRemoved) {
                const maxLen = 120;
                const preview = strippedAdded.length > maxLen ? strippedAdded.slice(0, maxLen) + '…' : strippedAdded;
                // Attach to the SAME line (not offset) to avoid breaking validator
                addedDecorations.push({
                    range: line.range,
                    renderOptions: {
                        after: {
                            contentText: ` → ${preview}`,
                            color: '#2ec4b6',
                            fontStyle: 'italic'
                        }
                    },
                    hoverMessage: new vscode.MarkdownString('Suggested:\n\n```\n' + this.escapeMarkdownCodeFence(change.newText) + '\n```')
                });
                // small indicator to the left on the original line
                changedIndicatorDecorations.push({ range: line.range });
            }
        }
        // Apply decorations and store them in pending map
        editor.setDecorations(this.decorationTypes.removedLine, removedDecorations);
        editor.setDecorations(this.decorationTypes.removedVirtual, removedVirtualDecorations);
        editor.setDecorations(this.decorationTypes.addedPreview, addedDecorations);
        editor.setDecorations(this.decorationTypes.changedIndicator, changedIndicatorDecorations);
        pending.decorations = {
            added: addedDecorations,
            removed: removedDecorations,
            changedIndicator: changedIndicatorDecorations
        };
        this.pendingDiffs.set(key, pending);
    }
    /**
     * Accept all pending changes using a WorkspaceEdit (atomic apply)
     */
    async acceptChanges(uri) {
        const key = uri.toString();
        const pendingDiff = this.pendingDiffs.get(key);
        if (!pendingDiff || pendingDiff.changes.length === 0)
            return false;
        const document = await vscode.workspace.openTextDocument(uri);
        // Build a WorkspaceEdit and apply edits in descending line order so ranges stay valid
        const edits = new vscode.WorkspaceEdit();
        const sortedChanges = [...pendingDiff.changes].sort((a, b) => b.lineNumber - a.lineNumber);
        for (const change of sortedChanges) {
            const startLine = Math.max(0, Math.min(change.lineNumber, document.lineCount - 1));
            const start = new vscode.Position(startLine, 0);
            // Try to replace the entire logical block represented by originalText
            // Find how many lines the original occupied (fallback to 1)
            const origLines = change.originalText.split(/\r?\n/).length || 1;
            const endLine = Math.min(document.lineCount - 1, startLine + origLines - 1);
            const end = new vscode.Position(endLine, document.lineAt(endLine).text.length);
            const range = new vscode.Range(start, end);
            edits.replace(uri, range, change.newText);
        }
        const applied = await vscode.workspace.applyEdit(edits);
        if (applied) {
            // Optionally save the document
            const editor = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri.toString());
            if (editor)
                await editor.document.save();
            // Clear decorations and pending diffs
            this.clearDiffs(uri);
            vscode.window.showInformationMessage('Accepted ' + pendingDiff.changes.length + ' AI suggestions');
        }
        return applied;
    }
    /**
     * Accept a specific line change
     */
    async acceptLineChange(uri, lineNumber) {
        const key = uri.toString();
        const pendingDiff = this.pendingDiffs.get(key);
        if (!pendingDiff)
            return false;
        const change = pendingDiff.changes.find(c => c.lineNumber === lineNumber);
        if (!change)
            return false;
        const document = await vscode.workspace.openTextDocument(uri);
        const startLine = Math.max(0, Math.min(lineNumber, document.lineCount - 1));
        const start = new vscode.Position(startLine, 0);
        const origLines = change.originalText.split(/\r?\n/).length || 1;
        const endLine = Math.min(document.lineCount - 1, startLine + origLines - 1);
        const end = new vscode.Position(endLine, document.lineAt(endLine).text.length);
        const range = new vscode.Range(start, end);
        const edits = new vscode.WorkspaceEdit();
        edits.replace(uri, range, change.newText);
        const applied = await vscode.workspace.applyEdit(edits);
        if (applied) {
            // update pending changes
            pendingDiff.changes = pendingDiff.changes.filter(c => c.lineNumber !== lineNumber);
            if (pendingDiff.changes.length === 0) {
                this.clearDiffs(uri);
            }
            else {
                // refresh decorations
                this.showLineDiffs(await vscode.workspace.openTextDocument(uri), pendingDiff.changes);
            }
            vscode.window.showInformationMessage('Change accepted');
        }
        return applied;
    }
    /**
     * Reject all pending changes
     */
    rejectChanges(uri) {
        this.clearDiffs(uri);
        vscode.window.showInformationMessage('AI suggestions rejected');
    }
    /**
     * Clear all decorations and pending diffs for the given uri
     */
    clearDiffs(uri) {
        const editor = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri.toString());
        if (editor) {
            editor.setDecorations(this.decorationTypes.addedPreview, []);
            editor.setDecorations(this.decorationTypes.removedLine, []);
            editor.setDecorations(this.decorationTypes.removedVirtual, []);
            editor.setDecorations(this.decorationTypes.changedIndicator, []);
        }
        this.pendingDiffs.delete(uri.toString());
    }
    hasPendingDiff(uri) {
        const diff = this.pendingDiffs.get(uri.toString());
        return diff !== undefined && diff.changes.length > 0;
    }
    getPendingDiff(uri) {
        return this.pendingDiffs.get(uri.toString());
    }
    getPendingChangeLines(uri) {
        const diff = this.pendingDiffs.get(uri.toString());
        return diff ? diff.changes.map(c => c.lineNumber) : [];
    }
    computeCharacterDiff(oldText, newText) {
        return Diff.diffWords(oldText, newText);
    }
    generateDiffMarkdown(oldText, newText) {
        const changes = this.computeCharacterDiff(oldText, newText);
        let diffOutput = '';
        let hasChanges = false;
        for (const change of changes) {
            if (change.added) {
                diffOutput += '**<span style="color: #2ec4b6">+ ' + this.escapeHtml(change.value || '') + '</span>**';
                hasChanges = true;
            }
            else if (change.removed) {
                diffOutput += '**<span style="color: #ff6b6b; text-decoration: line-through">- ' + this.escapeHtml(change.value || '') + '</span>**';
                hasChanges = true;
            }
            else {
                diffOutput += this.escapeHtml(change.value || '');
            }
        }
        return hasChanges ? diffOutput : 'No character-level changes detected';
    }
    escapeHtml(input) {
        return input.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
    /**
     * Show diff for already-applied changes (Windsurf-style)
     */
    async showAppliedDiff(document, changes, originalContent) {
        try {
            const editor = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === document.uri.toString());
            if (!editor) {
                console.warn('[InlineDiffProvider] No active editor or document mismatch');
                return;
            }
            if (!changes || changes.length === 0)
                return;
            if (!originalContent)
                return;
            // Store for revert
            this.pendingDiffs.set(document.uri.toString(), {
                uri: document.uri,
                changes,
                originalContent
            });
            // Reuse showLineDiffs to visualize differences — but ensure we pass current document
            this.showLineDiffs(document, changes);
        }
        catch (error) {
            console.error('[InlineDiffProvider] Error showing applied diff:', error);
        }
    }
    /**
     * Revert to original content
     */
    async revertChanges(uri) {
        try {
            const key = uri.toString();
            const pendingDiff = this.pendingDiffs.get(key);
            if (!pendingDiff || !pendingDiff.originalContent)
                return false;
            const document = await vscode.workspace.openTextDocument(uri);
            const editor = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri.toString());
            if (!editor)
                return false;
            if (document.lineCount <= 0) {
                this.clearDiffs(uri);
                return true;
            }
            const fullRange = new vscode.Range(0, 0, document.lineCount - 1, document.lineAt(document.lineCount - 1).text.length);
            const edits = new vscode.WorkspaceEdit();
            edits.replace(uri, fullRange, pendingDiff.originalContent);
            const applied = await vscode.workspace.applyEdit(edits);
            if (applied) {
                await (await vscode.window.showTextDocument(document)).document.save();
                this.clearDiffs(uri);
                vscode.window.showInformationMessage('Reverted to original code');
            }
            return applied;
        }
        catch (error) {
            console.error('[InlineDiffProvider] Error reverting changes:', error);
            return false;
        }
    }
    dispose() {
        this.pendingDiffs.clear();
        this.decorationTypes.added.dispose();
        this.decorationTypes.removedLine.dispose();
        this.decorationTypes.removedVirtual.dispose();
        this.decorationTypes.addedPreview.dispose();
        this.decorationTypes.changedIndicator.dispose();
    }
}
exports.InlineDiffProvider = InlineDiffProvider;
//# sourceMappingURL=InlineDiffProvider.js.map