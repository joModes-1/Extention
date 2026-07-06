import * as vscode from 'vscode';
import { DiagnosticsManager, ExtendedDiagnostic } from '../diagnostics/DiagnosticsManager';

export class CodeActionProvider implements vscode.CodeActionProvider {
    constructor(private diagnosticsManager: DiagnosticsManager) {}

    provideCodeActions(
        document: vscode.TextDocument,
        range: vscode.Range | vscode.Selection,
        context: vscode.CodeActionContext,
        token: vscode.CancellationToken
    ): vscode.ProviderResult<(vscode.CodeAction | vscode.Command)[]> {
        const actions: vscode.CodeAction[] = [];

        // Get diagnostics in range
        const diagnostics = context.diagnostics.filter(d => 
            (d as ExtendedDiagnostic).issueData !== undefined
        ) as ExtendedDiagnostic[];

        for (const diagnostic of diagnostics) {
            // Create quick fix action if fix is available
            if (diagnostic.issueData.suggestedFix) {
                const fixAction = this.createFixAction(document, diagnostic);
                if (fixAction) {
                    actions.push(fixAction);
                }
            }

            // Create dismiss action
            const dismissAction = this.createDismissAction(diagnostic);
            actions.push(dismissAction);

            // Create suppress rule action
            const suppressAction = this.createSuppressRuleAction(diagnostic);
            actions.push(suppressAction);
        }

        // Add validate selection action if no diagnostics
        if (diagnostics.length === 0 && !range.isEmpty) {
            const validateAction = new vscode.CodeAction(
                'Validate Selection with AI Validator',
                vscode.CodeActionKind.Source
            );
            validateAction.command = {
                command: 'aiValidator.validateSelection',
                title: 'Validate Selection'
            };
            actions.push(validateAction);
        }

        return actions;
    }

    private createFixAction(
        document: vscode.TextDocument,
        diagnostic: ExtendedDiagnostic
    ): vscode.CodeAction | null {
        if (!diagnostic.issueData.suggestedFix) {
            return null;
        }

        const fix = diagnostic.issueData.suggestedFix;
        const action = new vscode.CodeAction(
            `Fix: ${fix.description}`,
            vscode.CodeActionKind.QuickFix
        );

        action.edit = new vscode.WorkspaceEdit();
        const range = fix.range ? 
            new vscode.Range(
                fix.range.start.line - 1,
                fix.range.start.character,
                fix.range.end.line - 1,
                fix.range.end.character
            ) : diagnostic.range;
        
        action.edit.replace(
            document.uri,
            range,
            fix.replacement
        );

        action.diagnostics = [diagnostic];
        action.isPreferred = (diagnostic.issueData.confidence || 0) > 0.8;

        // Add command to send feedback
        action.command = {
            command: 'aiValidator.sendFeedback',
            title: 'Send Feedback',
            arguments: [{
                issueId: diagnostic.id,
                accepted: true
            }]
        };

        return action;
    }

    private createDismissAction(diagnostic: ExtendedDiagnostic): vscode.CodeAction {
        const action = new vscode.CodeAction(
            'Dismiss This Issue',
            vscode.CodeActionKind.QuickFix
        );

        action.command = {
            command: 'aiValidator.rejectFix',
            title: 'Dismiss Issue',
            arguments: [diagnostic.id]
        };

        action.diagnostics = [diagnostic];

        return action;
    }

    private createSuppressRuleAction(diagnostic: ExtendedDiagnostic): vscode.CodeAction {
        const action = new vscode.CodeAction(
            `Suppress Rule: ${diagnostic.issueData.ruleId || diagnostic.issueData.source}`,
            vscode.CodeActionKind.QuickFix
        );

        action.command = {
            command: 'aiValidator.suppressRule',
            title: 'Suppress Rule',
            arguments: [{
                ruleId: diagnostic.issueData.ruleId,
                source: diagnostic.issueData.source
            }]
        };

        action.diagnostics = [diagnostic];

        return action;
    }
}
import * as vscode from 'vscode';

export class ConfigurationManager {
    private configuration: vscode.WorkspaceConfiguration;

    constructor() {
        this.configuration = vscode.workspace.getConfiguration('aiValidator');
        
        // Listen for configuration changes
        vscode.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration('aiValidator')) {
                this.configuration = vscode.workspace.getConfiguration('aiValidator');
            }
        });
    }

    get<T>(key: string): T {
        return this.configuration.get<T>(key) as T;
    }

    async update<T>(key: string, value: T, target: vscode.ConfigurationTarget = vscode.ConfigurationTarget.Global): Promise<void> {
        await this.configuration.update(key, value, target);
    }

    getAll(): Record<string, any> {
        return {
            apiUrl: this.get('apiUrl'),
            apiKey: this.get('apiKey'),
            privacyMode: this.get('privacyMode'),
            autoValidate: this.get('autoValidate'),
            debounceDelay: this.get('debounceDelay'),
            maxIssues: this.get('maxIssues'),
            autoFixEnabled: this.get('autoFixEnabled')
        };
    }

    isConfigured(): boolean {
        const apiKey = this.get<string>('apiKey');
        return !!apiKey && apiKey.length > 0;
    }
}
