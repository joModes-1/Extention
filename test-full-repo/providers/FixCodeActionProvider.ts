import * as vscode from 'vscode';
import { DiagnosticsManager, ExtendedDiagnostic } from '../diagnostics/DiagnosticsManager';

/**
 * Provides quick fix code actions (light bulb menu) for issues
 */
export class FixCodeActionProvider implements vscode.CodeActionProvider {
    public static readonly providedCodeActionKinds = [
        vscode.CodeActionKind.QuickFix
    ];

    constructor(private diagnosticsManager: DiagnosticsManager) {}

    public provideCodeActions(
        document: vscode.TextDocument,
        range: vscode.Range | vscode.Selection,
        context: vscode.CodeActionContext,
        token: vscode.CancellationToken
    ): vscode.CodeAction[] {
        const actions: vscode.CodeAction[] = [];
        const diagnostics = this.diagnosticsManager.getDiagnostics(document.uri);
        
        // Find diagnostics that intersect with the current range/selection
        const relevantDiagnostics = diagnostics.filter(d => 
            d.range.intersection(range) !== undefined
        );
        
        for (const diagnostic of relevantDiagnostics) {
            // If the diagnostic has a suggested fix, create accept/reject actions
            if (diagnostic.issueData?.suggestedFix) {
                // Accept Fix action
                const acceptAction = new vscode.CodeAction(
                    `✅ Accept Fix: ${diagnostic.message.substring(0, 50)}...`,
                    vscode.CodeActionKind.QuickFix
                );
                acceptAction.command = {
                    command: 'aiValidator.acceptFix',
                    title: 'Accept Fix',
                    arguments: [diagnostic.id]
                };
                acceptAction.diagnostics = [diagnostic];
                acceptAction.isPreferred = true;
                
                // Show preview of what will be changed in the title
                if (diagnostic.issueData.suggestedFix.replacement !== undefined) {
                    const preview = diagnostic.issueData.suggestedFix.replacement;
                    const shortPreview = preview.substring(0, 50);
                    acceptAction.title = `✅ Accept Fix: ${shortPreview}${preview.length > 50 ? '...' : ''}`;
                }
                
                actions.push(acceptAction);
                
                // Reject Fix action
                const rejectAction = new vscode.CodeAction(
                    `❌ Reject Fix (Dismiss Issue)`,
                    vscode.CodeActionKind.QuickFix
                );
                rejectAction.command = {
                    command: 'aiValidator.rejectFix',
                    title: 'Reject Fix',
                    arguments: [diagnostic.id]
                };
                rejectAction.diagnostics = [diagnostic];
                
                actions.push(rejectAction);
                
                // Apply All Fixes action if there are multiple issues
                if (relevantDiagnostics.filter(d => d.issueData?.suggestedFix).length > 1) {
                    const applyAllAction = new vscode.CodeAction(
                        `🚀 Apply All Fixes in Selection`,
                        vscode.CodeActionKind.QuickFix
                    );
                    applyAllAction.command = {
                        command: 'aiValidator.applyAllFixesInRange',
                        title: 'Apply All Fixes',
                        arguments: [document.uri, range]
                    };
                    applyAllAction.isPreferred = false;
                    
                    actions.push(applyAllAction);
                }
            } else {
                // Only dismiss action for issues without fixes
                const dismissAction = new vscode.CodeAction(
                    `❌ Dismiss: ${diagnostic.message.substring(0, 50)}...`,
                    vscode.CodeActionKind.QuickFix
                );
                dismissAction.command = {
                    command: 'aiValidator.rejectFix',
                    title: 'Dismiss Issue',
                    arguments: [diagnostic.id]
                };
                dismissAction.diagnostics = [diagnostic];
                
                actions.push(dismissAction);
                
                // Log dismissal action for tracking
                console.log(`[FixCodeActionProvider] Added dismiss action for diagnostic: ${diagnostic.id}`);
            }
        }
        
        // Add a "Fix All Issues in File" action if there are fixable issues
        if (diagnostics.some(d => d.issueData?.suggestedFix) && actions.length > 0) {
            const fixAllAction = new vscode.CodeAction(
                `🔧 Fix All Issues in File`,
                vscode.CodeActionKind.QuickFix
            );
            fixAllAction.command = {
                command: 'aiValidator.fixCurrentFile',
                title: 'Fix All Issues in File',
                arguments: []
            };
            
            actions.push(fixAllAction);
        }
        
        return actionses;
    }
}
