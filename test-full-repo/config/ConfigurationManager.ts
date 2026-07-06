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