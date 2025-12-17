import * as vscode from 'vscode';
import { InlineDiffProvider } from './InlineDiffProvider';

/**
 * Provides inline Accept/Reject buttons for AI edits (exactly like Windsurf/Cursor)
 */
export class InlineCodeLensProvider implements vscode.CodeLensProvider {
    private _onDidChangeCodeLenses: vscode.EventEmitter<void> = new vscode.EventEmitter<void>();
    public readonly onDidChangeCodeLenses: vscode.Event<void> = this._onDidChangeCodeLenses.event;

    constructor(private inlineDiffProvider: InlineDiffProvider) {}

    public provideCodeLenses(
        document: vscode.TextDocument,
        token: vscode.CancellationToken
    ): vscode.CodeLens[] {
        const codeLenses: vscode.CodeLens[] = [];
        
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
        } else {
            // Original preview mode (for future use if needed)
            // Group consecutive line changes into blocks
            const changeBlocks: Array<{ start: number, end: number, changes: any[] }> = [];
            let currentBlock: { start: number, end: number, changes: any[] } | null = null;
            
            const sortedChanges = [...pendingDiff.changes].sort((a, b) => a.lineNumber - b.lineNumber);
            
            for (const change of sortedChanges) {
                if (!currentBlock || change.lineNumber > currentBlock.end + 1) {
                    currentBlock = {
                        start: change.lineNumber,
                        end: change.lineNumber,
                        changes: [change]
                    };
                    changeBlocks.push(currentBlock);
                } else {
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

    public refresh(): void {
        this._onDidChangeCodeLenses.fire();
    }
}
