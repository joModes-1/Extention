import * as vscode from 'vscode';
import { ValidationIssue, CodeFix } from '../types';

export interface QuickFixContext {
  document: vscode.TextDocument;
  issue: ValidationIssue;
  diagnostic: vscode.Diagnostic;
}

export interface QuickFixAction {
  title: string;
  fix: CodeFix;
  isPreferred?: boolean;
  preview?: string;
}

/**
 * Provider for quick-fix code actions in VS Code
 */
export class QuickFixProvider implements vscode.CodeActionProvider {
  private fixHistory: Map<string, QuickFixAction[]> = new Map();
  private pendingFixes: Map<string, QuickFixAction[]> = new Map();
  private appliedFixes: Set<string> = new Set();

  public static readonly providedCodeActionKinds = [
    vscode.CodeActionKind.QuickFix,
    vscode.CodeActionKind.RefactorRewrite
  ];

  /**
   * Provide code actions for diagnostics
   */
  public provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range | vscode.Selection,
    context: vscode.CodeActionContext,
    token: vscode.CancellationToken
  ): vscode.ProviderResult<(vscode.CodeAction | vscode.Command)[]> {
    const codeActions: vscode.CodeAction[] = [];

    // Process each diagnostic in the context
    for (const diagnostic of context.diagnostics) {
      const actions = this.createQuickFixActions(document, diagnostic);
      codeActions.push(...actions);
    }

    // Add batch fix action if multiple fixes are available
    if (codeActions.length > 1) {
      const batchAction = this.createBatchFixAction(document, codeActions);
      if (batchAction) {
        codeActions.unshift(batchAction);
      }
    }

    return codeActions;
  }

  /**
   * Create quick-fix actions for a diagnostic
   */
  private createQuickFixActions(
    document: vscode.TextDocument,
    diagnostic: vscode.Diagnostic
  ): vscode.CodeAction[] {
    const actions: vscode.CodeAction[] = [];

    // Get stored fixes for this diagnostic
    const diagnosticKey = this.getDiagnosticKey(document, diagnostic);
    const storedFixes = this.pendingFixes.get(diagnosticKey) || [];

    for (const fix of storedFixes) {
      const action = new vscode.CodeAction(
        fix.title,
        vscode.CodeActionKind.QuickFix
      );

      action.diagnostics = [diagnostic];
      action.isPreferred = fix.isPreferred;

      // Create workspace edit
      const edit = new vscode.WorkspaceEdit();
      const range = this.createRange(fix.fix.range);
      
      edit.replace(document.uri, range, fix.fix.newText);
      action.edit = edit;

      // Add command to track applied fixes
      action.command = {
        command: 'aiValidator.trackFix',
        title: 'Track Applied Fix',
        arguments: [document.uri, diagnosticKey, fix]
      };

      actions.push(action);

      // Add preview action
      if (fix.preview) {
        const previewAction = this.createPreviewAction(document, diagnostic, fix);
        actions.push(previewAction);
      }
    }

    // Add accept/reject actions
    if (actions.length > 0) {
      actions.push(this.createAcceptAction(document, diagnostic, storedFixes[0]));
      actions.push(this.createRejectAction(document, diagnostic));
    }

    return actions;
  }

  /**
   * Create a preview action for a fix
   */
  private createPreviewAction(
    document: vscode.TextDocument,
    diagnostic: vscode.Diagnostic,
    fix: QuickFixAction
  ): vscode.CodeAction {
    const action = new vscode.CodeAction(
      `👁 Preview: ${fix.title}`,
      vscode.CodeActionKind.QuickFix
    );

    action.command = {
      command: 'aiValidator.previewFix',
      title: 'Preview Fix',
      arguments: [document.uri, diagnostic, fix]
    };

    return action;
  }

  /**
   * Create accept action
   */
  private createAcceptAction(
    document: vscode.TextDocument,
    diagnostic: vscode.Diagnostic,
    fix: QuickFixAction
  ): vscode.CodeAction {
    const action = new vscode.CodeAction(
      '✅ Accept Fix',
      vscode.CodeActionKind.QuickFix
    );

    action.diagnostics = [diagnostic];
    action.kind = vscode.CodeActionKind.QuickFix;

    const edit = new vscode.WorkspaceEdit();
    const range = this.createRange(fix.fix.range);
    edit.replace(document.uri, range, fix.fix.newText);
    action.edit = edit;

    action.command = {
      command: 'aiValidator.acceptFix',
      title: 'Accept Fix',
      arguments: [document.uri, diagnostic, fix]
    };

    return action;
  }

  /**
   * Create reject action
   */
  private createRejectAction(
    document: vscode.TextDocument,
    diagnostic: vscode.Diagnostic
  ): vscode.CodeAction {
    const action = new vscode.CodeAction(
      '❌ Reject Fix',
      vscode.CodeActionKind.QuickFix
    );

    action.command = {
      command: 'aiValidator.rejectFix',
      title: 'Reject Fix',
      arguments: [document.uri, diagnostic]
    };

    return action;
  }

  /**
   * Create batch fix action for multiple fixes
   */
  private createBatchFixAction(
    document: vscode.TextDocument,
    individualActions: vscode.CodeAction[]
  ): vscode.CodeAction | null {
    const validActions = individualActions.filter(a => a.edit);
    if (validActions.length < 2) return null;

    const batchAction = new vscode.CodeAction(
      `🔧 Fix All (${validActions.length} issues)`,
      vscode.CodeActionKind.QuickFix
    );

    const edit = new vscode.WorkspaceEdit();
    const edits: { range: vscode.Range; newText: string }[] = [];

    // Collect all edits
    for (const action of validActions) {
      if (action.edit) {
        const entries = action.edit.entries();
        for (const [uri, textEdits] of entries) {
          if (uri.toString() === document.uri.toString()) {
            for (const textEdit of textEdits) {
              edits.push({
                range: textEdit.range,
                newText: textEdit.newText
              });
            }
          }
        }
      }
    }

    // Sort edits by position (reverse order to avoid position shifts)
    edits.sort((a, b) => b.range.start.compareTo(a.range.start));

    // Check for overlapping edits
    if (this.hasOverlappingEdits(edits)) {
      return null;
    }

    // Apply all edits
    for (const editItem of edits) {
      edit.replace(document.uri, editItem.range, editItem.newText);
    }

    batchAction.edit = edit;
    batchAction.isPreferred = true;

    return batchAction;
  }

  /**
   * Check if edits overlap
   */
  private hasOverlappingEdits(edits: { range: vscode.Range; newText: string }[]): boolean {
    for (let i = 0; i < edits.length - 1; i++) {
      for (let j = i + 1; j < edits.length; j++) {
        if (edits[i].range.intersection(edits[j].range)) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Register a fix for a diagnostic
   */
  public registerFix(
    document: vscode.TextDocument,
    issue: ValidationIssue,
    diagnostic: vscode.Diagnostic
  ): void {
    if (!issue.fix) return;

    const key = this.getDiagnosticKey(document, diagnostic);
    const fixes = this.pendingFixes.get(key) || [];

    const quickFix: QuickFixAction = {
      title: issue.fix.description || `Fix: ${issue.message}`,
      fix: issue.fix,
      isPreferred: issue.fix.description?.includes('recommended') || false,
      preview: this.generatePreview(document, issue.fix)
    };

    fixes.push(quickFix);
    this.pendingFixes.set(key, fixes);
  }

  /**
   * Generate preview of the fix
   */
  private generatePreview(document: vscode.TextDocument, fix: CodeFix): string {
    const range = this.createRange(fix.range);
    const originalText = document.getText(range);
    
    const maxLength = 100;
    const preview = fix.newText.length > maxLength 
      ? fix.newText.substring(0, maxLength) + '...'
      : fix.newText;

    return `Original: "${originalText}"\nReplacement: "${preview}"`;
  }

  /**
   * Track applied fix
   */
  public trackAppliedFix(
    documentUri: vscode.Uri,
    diagnosticKey: string,
    fix: QuickFixAction
  ): void {
    this.appliedFixes.add(diagnosticKey);
    
    // Add to history
    const history = this.fixHistory.get(documentUri.toString()) || [];
    history.push(fix);
    this.fixHistory.set(documentUri.toString(), history);

    // Remove from pending
    this.pendingFixes.delete(diagnosticKey);

    // Update diagnostics
    this.updateDiagnosticsAfterFix(documentUri, diagnosticKey);
  }

  /**
   * Track rejected fix
   */
  public trackRejectedFix(documentUri: vscode.Uri, diagnostic: vscode.Diagnostic): void {
    const key = this.getDiagnosticKey(
      vscode.workspace.textDocuments.find(d => d.uri.toString() === documentUri.toString())!,
      diagnostic
    );
    
    this.pendingFixes.delete(key);
  }

  /**
   * Update diagnostics after applying a fix
   */
  private updateDiagnosticsAfterFix(documentUri: vscode.Uri, diagnosticKey: string): void {
    // Get the diagnostic collection (assumed to be injected or accessible)
    // This would typically be passed in or accessed through a service
    vscode.commands.executeCommand('aiValidator.refreshDiagnostics', documentUri);
  }

  /**
   * Create range from fix range
   */
  private createRange(range: CodeFix['range']): vscode.Range {
    return new vscode.Range(
      new vscode.Position(range.startLine - 1, range.startColumn),
      new vscode.Position(range.endLine - 1, range.endColumn)
    );
  }

  /**
   * Get unique key for diagnostic
   */
  private getDiagnosticKey(document: vscode.TextDocument, diagnostic: vscode.Diagnostic): string {
    return `${document.uri.toString()}:${diagnostic.range.start.line}:${diagnostic.range.start.character}:${diagnostic.message}`;
  }

  /**
   * Get fix history for a document
   */
  public getFixHistory(documentUri: vscode.Uri): QuickFixAction[] {
    return this.fixHistory.get(documentUri.toString()) || [];
  }

  /**
   * Clear fix history for a document
   */
  public clearFixHistory(documentUri: vscode.Uri): void {
    this.fixHistory.delete(documentUri.toString());
    
    // Clear pending fixes for this document
    const keysToDelete: string[] = [];
    for (const key of this.pendingFixes.keys()) {
      if (key.startsWith(documentUri.toString())) {
        keysToDelete.push(key);
      }
    }
    
    for (const key of keysToDelete) {
      this.pendingFixes.delete(key);
    }
  }

  /**
   * Undo last fix
   */
  public async undoLastFix(documentUri: vscode.Uri): Promise<boolean> {
    const history = this.fixHistory.get(documentUri.toString());
    
    if (!history || history.length === 0) {
      return false;
    }

    const lastFix = history.pop();
    if (!lastFix) return false;

    // Execute undo command
    await vscode.commands.executeCommand('undo');
    
    // Update history
    this.fixHistory.set(documentUri.toString(), history);
    
    return true;
  }

  /**
   * Apply multiple fixes safely
   */
  public async applyMultipleFixes(
    document: vscode.TextDocument,
    fixes: QuickFixAction[]
  ): Promise<{ success: boolean; applied: number; errors: string[] }> {
    const errors: string[] = [];
    let applied = 0;

    // Sort fixes by position (reverse order)
    const sortedFixes = [...fixes].sort((a, b) => {
      return b.fix.range.startLine - a.fix.range.startLine ||
             b.fix.range.startColumn - a.fix.range.startColumn;
    });

    // Check for overlaps
    for (let i = 0; i < sortedFixes.length - 1; i++) {
      for (let j = i + 1; j < sortedFixes.length; j++) {
        const range1 = this.createRange(sortedFixes[i].fix.range);
        const range2 = this.createRange(sortedFixes[j].fix.range);
        
        if (range1.intersection(range2)) {
          errors.push(`Overlapping fixes detected: "${sortedFixes[i].title}" and "${sortedFixes[j].title}"`);
          return { success: false, applied: 0, errors };
        }
      }
    }

    // Apply fixes
    const edit = new vscode.WorkspaceEdit();
    
    for (const fix of sortedFixes) {
      try {
        const range = this.createRange(fix.fix.range);
        edit.replace(document.uri, range, fix.fix.newText);
        applied++;
      } catch (error: any) {
        errors.push(`Failed to apply fix "${fix.title}": ${error.message}`);
      }
    }

    if (applied > 0) {
      const success = await vscode.workspace.applyEdit(edit);
      return { success, applied, errors };
    }

    return { success: false, applied: 0, errors };
  }
}
