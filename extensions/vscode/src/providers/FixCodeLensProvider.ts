import * as vscode from 'vscode';
import { DiagnosticsManager, ExtendedDiagnostic } from '../diagnostics/DiagnosticsManager';

/**
 * Provides inline "Accept Fix" and "Reject Fix" buttons above issues in the code
 */
export class FixCodeLensProvider implements vscode.CodeLensProvider {
    private _onDidChangeCodeLenses: vscode.EventEmitter<void> = new vscode.EventEmitter<void>();
    public readonly onDidChangeCodeLenses: vscode.Event<void> = this._onDidChangeCodeLenses.event;

    constructor(private diagnosticsManager: DiagnosticsManager) {}

    public provideCodeLenses(
        document: vscode.TextDocument,
        token: vscode.CancellationToken
    ): vscode.CodeLens[] {
        const codeLenses: vscode.CodeLens[] = [];
        const diagnostics = this.diagnosticsManager.getDiagnostics(document.uri);
        
        // Group diagnostics by code blocks (consecutive lines with issues)
        const codeBlocks: Array<{
            startLine: number;
            endLine: number;
            diagnostics: ExtendedDiagnostic[];
        }> = [];
        
        // Sort diagnostics by line
        const sortedDiagnostics = [...diagnostics].sort((a, b) => 
            a.range.start.line - b.range.start.line
        );
        
        // Group consecutive lines into blocks
        let currentBlock: typeof codeBlocks[0] | null = null;
        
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
            } else {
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
            } else if (block.diagnostics.length > 0) {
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

    public refresh(): void {
        this._onDidChangeCodeLenses.fire();
    }
}
