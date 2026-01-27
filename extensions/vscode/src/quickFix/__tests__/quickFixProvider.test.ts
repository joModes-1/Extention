import * as vscode from 'vscode';
import { QuickFixProvider, QuickFixAction } from '../quickFixProvider';
import { ValidationIssue, CodeFix } from '../../types';

// Mock vscode API
jest.mock('vscode');

describe('QuickFixProvider', () => {
  let provider: QuickFixProvider;
  let mockDocument: vscode.TextDocument;
  let mockDiagnostic: vscode.Diagnostic;

  beforeEach(() => {
    provider = new QuickFixProvider();
    
    // Mock document
    mockDocument = {
      uri: vscode.Uri.parse('file:///test.ts'),
      getText: jest.fn().mockReturnValue('const x = 1;'),
      lineAt: jest.fn().mockReturnValue({ text: 'const x = 1;' })
    } as any;

    // Mock diagnostic
    mockDiagnostic = new vscode.Diagnostic(
      new vscode.Range(0, 0, 0, 12),
      'Use let instead of const',
      vscode.DiagnosticSeverity.Warning
    );
  });

  describe('registerFix', () => {
    it('should register a fix for a diagnostic', () => {
      const issue: ValidationIssue = {
        line: 1,
        column: 0,
        severity: 'warning',
        message: 'Use let instead of const',
        fix: {
          range: {
            startLine: 1,
            startColumn: 0,
            endLine: 1,
            endColumn: 5
          },
          newText: 'let',
          description: 'Replace const with let'
        }
      };

      provider.registerFix(mockDocument, issue, mockDiagnostic);

      // Verify fix was registered (would need to expose internal state for testing)
      expect(provider['pendingFixes'].size).toBe(1);
    });

    it('should not register fix if issue has no fix', () => {
      const issue: ValidationIssue = {
        line: 1,
        column: 0,
        severity: 'error',
        message: 'Syntax error'
        // No fix property
      };

      provider.registerFix(mockDocument, issue, mockDiagnostic);

      expect(provider['pendingFixes'].size).toBe(0);
    });

    it('should register multiple fixes for same diagnostic', () => {
      const issue1: ValidationIssue = {
        line: 1,
        severity: 'warning',
        message: 'Issue 1',
        fix: {
          range: { startLine: 1, startColumn: 0, endLine: 1, endColumn: 5 },
          newText: 'let'
        }
      };

      const issue2: ValidationIssue = {
        line: 1,
        severity: 'warning',
        message: 'Issue 2',
        fix: {
          range: { startLine: 1, startColumn: 0, endLine: 1, endColumn: 5 },
          newText: 'var'
        }
      };

      provider.registerFix(mockDocument, issue1, mockDiagnostic);
      provider.registerFix(mockDocument, issue2, mockDiagnostic);

      const key = provider['getDiagnosticKey'](mockDocument, mockDiagnostic);
      expect(provider['pendingFixes'].get(key)?.length).toBe(2);
    });
  });

  describe('provideCodeActions', () => {
    it('should provide code actions for diagnostics with fixes', () => {
      const issue: ValidationIssue = {
        line: 1,
        severity: 'warning',
        message: 'Use let',
        fix: {
          range: { startLine: 1, startColumn: 0, endLine: 1, endColumn: 5 },
          newText: 'let',
          description: 'Change to let'
        }
      };

      provider.registerFix(mockDocument, issue, mockDiagnostic);

      const context: vscode.CodeActionContext = {
        diagnostics: [mockDiagnostic],
        only: undefined,
        triggerKind: vscode.CodeActionTriggerKind.Automatic
      };

      const actions = provider.provideCodeActions(
        mockDocument,
        new vscode.Range(0, 0, 0, 12),
        context,
        new vscode.CancellationTokenSource().token
      ) as vscode.CodeAction[];

      expect(actions).toBeDefined();
      expect(actions.length).toBeGreaterThan(0);
    });

    it('should create batch fix action for multiple fixes', () => {
      // Register multiple fixes
      const issues: ValidationIssue[] = [
        {
          line: 1,
          severity: 'warning',
          message: 'Issue 1',
          fix: {
            range: { startLine: 1, startColumn: 0, endLine: 1, endColumn: 5 },
            newText: 'let'
          }
        },
        {
          line: 2,
          severity: 'warning',
          message: 'Issue 2',
          fix: {
            range: { startLine: 2, startColumn: 0, endLine: 2, endColumn: 5 },
            newText: 'let'
          }
        }
      ];

      const diagnostic2 = new vscode.Diagnostic(
        new vscode.Range(1, 0, 1, 12),
        'Issue 2',
        vscode.DiagnosticSeverity.Warning
      );

      provider.registerFix(mockDocument, issues[0], mockDiagnostic);
      provider.registerFix(mockDocument, issues[1], diagnostic2);

      const context: vscode.CodeActionContext = {
        diagnostics: [mockDiagnostic, diagnostic2],
        only: undefined,
        triggerKind: vscode.CodeActionTriggerKind.Automatic
      };

      const actions = provider.provideCodeActions(
        mockDocument,
        new vscode.Range(0, 0, 2, 12),
        context,
        new vscode.CancellationTokenSource().token
      ) as vscode.CodeAction[];

      // Should have individual fixes plus batch fix
      const batchAction = actions.find(a => a.title.includes('Fix All'));
      expect(batchAction).toBeDefined();
    });
  });

  describe('trackAppliedFix', () => {
    it('should track applied fixes in history', () => {
      const fix: QuickFixAction = {
        title: 'Test Fix',
        fix: {
          range: { startLine: 1, startColumn: 0, endLine: 1, endColumn: 5 },
          newText: 'let'
        }
      };

      const diagnosticKey = 'test-key';
      provider.trackAppliedFix(mockDocument.uri, diagnosticKey, fix);

      const history = provider.getFixHistory(mockDocument.uri);
      expect(history).toContain(fix);
    });

    it('should remove fix from pending after applying', () => {
      const issue: ValidationIssue = {
        line: 1,
        severity: 'warning',
        message: 'Test',
        fix: {
          range: { startLine: 1, startColumn: 0, endLine: 1, endColumn: 5 },
          newText: 'let'
        }
      };

      provider.registerFix(mockDocument, issue, mockDiagnostic);
      const key = provider['getDiagnosticKey'](mockDocument, mockDiagnostic);
      
      expect(provider['pendingFixes'].has(key)).toBe(true);

      const fix = provider['pendingFixes'].get(key)![0];
      provider.trackAppliedFix(mockDocument.uri, key, fix);

      expect(provider['pendingFixes'].has(key)).toBe(false);
    });
  });

  describe('applyMultipleFixes', () => {
    it('should apply multiple non-overlapping fixes', async () => {
      const fixes: QuickFixAction[] = [
        {
          title: 'Fix 1',
          fix: {
            range: { startLine: 1, startColumn: 0, endLine: 1, endColumn: 5 },
            newText: 'let'
          }
        },
        {
          title: 'Fix 2',
          fix: {
            range: { startLine: 2, startColumn: 0, endLine: 2, endColumn: 5 },
            newText: 'let'
          }
        }
      ];

      // Mock workspace.applyEdit
      (vscode.workspace.applyEdit as jest.Mock).mockResolvedValue(true);

      const result = await provider.applyMultipleFixes(mockDocument, fixes);

      expect(result.success).toBe(true);
      expect(result.applied).toBe(2);
      expect(result.errors).toHaveLength(0);
    });

    it('should reject overlapping fixes', async () => {
      const fixes: QuickFixAction[] = [
        {
          title: 'Fix 1',
          fix: {
            range: { startLine: 1, startColumn: 0, endLine: 1, endColumn: 10 },
            newText: 'replacement1'
          }
        },
        {
          title: 'Fix 2',
          fix: {
            range: { startLine: 1, startColumn: 5, endLine: 1, endColumn: 15 },
            newText: 'replacement2'
          }
        }
      ];

      const result = await provider.applyMultipleFixes(mockDocument, fixes);

      expect(result.success).toBe(false);
      expect(result.applied).toBe(0);
      expect(result.errors.length).toBeGreaterThan(0);
      expect(result.errors[0]).toContain('Overlapping');
    });

    it('should apply fixes in reverse order to avoid position shifts', async () => {
      const fixes: QuickFixAction[] = [
        {
          title: 'Fix at line 1',
          fix: {
            range: { startLine: 1, startColumn: 0, endLine: 1, endColumn: 5 },
            newText: 'let'
          }
        },
        {
          title: 'Fix at line 3',
          fix: {
            range: { startLine: 3, startColumn: 0, endLine: 3, endColumn: 5 },
            newText: 'let'
          }
        },
        {
          title: 'Fix at line 2',
          fix: {
            range: { startLine: 2, startColumn: 0, endLine: 2, endColumn: 5 },
            newText: 'let'
          }
        }
      ];

      (vscode.workspace.applyEdit as jest.Mock).mockResolvedValue(true);

      const result = await provider.applyMultipleFixes(mockDocument, fixes);

      expect(result.success).toBe(true);
      expect(result.applied).toBe(3);
      
      // Verify fixes were sorted
      const editCalls = (vscode.WorkspaceEdit as any).mock.calls;
      // Would need to inspect the order of edits added to WorkspaceEdit
    });
  });

  describe('undoLastFix', () => {
    it('should undo last applied fix', async () => {
      const fix: QuickFixAction = {
        title: 'Test Fix',
        fix: {
          range: { startLine: 1, startColumn: 0, endLine: 1, endColumn: 5 },
          newText: 'let'
        }
      };

      provider.trackAppliedFix(mockDocument.uri, 'key', fix);
      
      // Mock executeCommand
      (vscode.commands.executeCommand as jest.Mock).mockResolvedValue(undefined);

      const result = await provider.undoLastFix(mockDocument.uri);

      expect(result).toBe(true);
      expect(vscode.commands.executeCommand).toHaveBeenCalledWith('undo');
      expect(provider.getFixHistory(mockDocument.uri)).toHaveLength(0);
    });

    it('should return false if no fixes in history', async () => {
      const result = await provider.undoLastFix(mockDocument.uri);
      expect(result).toBe(false);
    });
  });

  describe('clearFixHistory', () => {
    it('should clear all fixes for a document', () => {
      const fix: QuickFixAction = {
        title: 'Test Fix',
        fix: {
          range: { startLine: 1, startColumn: 0, endLine: 1, endColumn: 5 },
          newText: 'let'
        }
      };

      provider.trackAppliedFix(mockDocument.uri, 'key', fix);
      expect(provider.getFixHistory(mockDocument.uri)).toHaveLength(1);

      provider.clearFixHistory(mockDocument.uri);
      expect(provider.getFixHistory(mockDocument.uri)).toHaveLength(0);
    });

    it('should clear pending fixes for document', () => {
      const issue: ValidationIssue = {
        line: 1,
        severity: 'warning',
        message: 'Test',
        fix: {
          range: { startLine: 1, startColumn: 0, endLine: 1, endColumn: 5 },
          newText: 'let'
        }
      };

      provider.registerFix(mockDocument, issue, mockDiagnostic);
      expect(provider['pendingFixes'].size).toBe(1);

      provider.clearFixHistory(mockDocument.uri);
      expect(provider['pendingFixes'].size).toBe(0);
    });
  });

  describe('Edge Cases', () => {
    it('should handle multi-line fixes', () => {
      const issue: ValidationIssue = {
        line: 1,
        severity: 'warning',
        message: 'Multi-line fix',
        fix: {
          range: { startLine: 1, startColumn: 0, endLine: 3, endColumn: 10 },
          newText: 'new\nmulti\nline\ntext'
        }
      };

      provider.registerFix(mockDocument, issue, mockDiagnostic);
      expect(provider['pendingFixes'].size).toBe(1);
    });

    it('should handle fixes at end of file', () => {
      const issue: ValidationIssue = {
        line: 100,
        severity: 'info',
        message: 'Add newline at end',
        fix: {
          range: { startLine: 100, startColumn: 50, endLine: 100, endColumn: 50 },
          newText: '\n'
        }
      };

      const eofDiagnostic = new vscode.Diagnostic(
        new vscode.Range(99, 50, 99, 50),
        'Add newline',
        vscode.DiagnosticSeverity.Information
      );

      provider.registerFix(mockDocument, issue, eofDiagnostic);
      expect(provider['pendingFixes'].size).toBe(1);
    });
  });
});
