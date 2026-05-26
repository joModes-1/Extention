import * as vscode from 'vscode';
import { ValidationClient } from '../client/ValidationClient';
import { ValidationResult } from '../types/shared';
import { AuthManager } from '../auth/AuthManager';
import * as secretsManager from '../auth/SecretsManager';

// XSS sanitization helper
function sanitizeString(input: string | undefined): string {
    if (!input) return '';
    return input
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#x27;')
        .replace(/\//g, '&#x2F;');
}

function sanitizeIssue(issue: any): any {
    if (!issue || typeof issue !== 'object') return issue;
    return {
        ...issue,
        message: sanitizeString(issue.message),
        code: sanitizeString(issue.code),
        fileName: sanitizeString(issue.fileName),
        severity: sanitizeString(issue.severity)
    };
}

export class SidebarViewProvider implements vscode.WebviewViewProvider {
    public static readonly viewType = 'ai-validator-sidebar';

    private view?: vscode.WebviewView;
    private lastResult?: ValidationResult;
    private appendToHistory: boolean = false;
    private webviewReady: boolean = false;
    private pendingSendTimer?: NodeJS.Timeout;
    private authManager?: AuthManager;
    private messageDisposable?: vscode.Disposable;
    private onTokenBalance?: (balance: number | null) => void;
    private balancePollingInterval?: NodeJS.Timeout;
    // Last time we hit /model-providers, in ms. Throttles dashboard sync so
    // sendAuthStatus (which fires often) doesn't hammer the endpoint.
    private lastDashboardSyncAt = 0;
    private static readonly DASHBOARD_SYNC_THROTTLE_MS = 60_000;

    constructor(
        private readonly _extensionUri: vscode.Uri,
        private readonly validationClient: ValidationClient,
        authManager?: AuthManager,
        onTokenBalance?: (balance: number | null) => void
    ) {
        this.authManager = authManager;
        this.onTokenBalance = onTokenBalance;
    }

    // FIX: Add dispose method for cleanup
    dispose(): void {
        if (this.pendingSendTimer) {
            clearTimeout(this.pendingSendTimer);
            this.pendingSendTimer = undefined;
        }
        if (this.balancePollingInterval) {
            clearInterval(this.balancePollingInterval);
            this.balancePollingInterval = undefined;
        }
        this.messageDisposable?.dispose();
        this.view = undefined;
    }

    resolveWebviewView(webviewView: vscode.WebviewView): void {
        this.view = webviewView;
        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [this._extensionUri]
        };

        webviewView.webview.html = this.getWebviewContent();
        this.webviewReady = false;

        webviewView.webview.onDidReceiveMessage(async (message) => {
            switch (message.command) {
                case 'ready':
                    this.webviewReady = true;
                    this.flush();
                    await this.sendAuthStatus();
                    this.sendSettings();
                    this.startBalancePolling();
                    break;
                case 'copyIssueToClipboard':
                    await this.copyIssueToClipboard(message.issue);
                    break;
                case 'copyAllIssuesToClipboard':
                    await this.copyAllIssuesToClipboard(message.issues, message.fileName);
                    break;
                case 'gotoIssue':
                    this.gotoIssue(message);
                    break;
                case 'showSettings':
                    this.showSettingsPanel();
                    break;
                case 'showAccount':
                    this.showAccountPanel();
                    break;
                case 'login':
                    await vscode.commands.executeCommand('aiValidator.login');
                    await this.sendAuthStatus();
                    break;
                case 'signup':
                    await vscode.commands.executeCommand('aiValidator.signup');
                    break;
                case 'logout':
                    await vscode.commands.executeCommand('aiValidator.logout');
                    await this.sendAuthStatus();
                    break;
                case 'refreshAuth':
                    await this.sendAuthStatus();
                    break;
                case 'openApiKeyPage':
                    await vscode.commands.executeCommand('aiValidator.openApiKeyPage');
                    break;
                case 'openSubscribePage': {
                    const cfg = vscode.workspace.getConfiguration('aiValidator');
                    const apiUrl = (cfg.get('apiUrl') as string || 'https://extention-4ky7.onrender.com').replace(/\/+$/, '');
                    const explicitDashboardUrl = cfg.get('dashboardUrl') as string | undefined;
                    const isProduction = apiUrl.includes('render.com') || apiUrl.includes('vercel.app');
                    const dashUrl = explicitDashboardUrl || (isProduction
                        ? (cfg.get('productionDashboardUrl') as string || apiUrl.replace(':3000', ':3002'))
                        : apiUrl.replace(':3000', ':3002'));
                    await vscode.env.openExternal(vscode.Uri.parse(`${dashUrl}/usage`));
                    break;
                }
                case 'fetchModels':
                    await this.fetchModels(message.provider, message.apiKey);
                    break;
                case 'saveApiKey':
                    await this.saveApiKey(message.provider, message.apiKey, message.model);
                    break;
                case 'validateFile':
                    await vscode.commands.executeCommand('aiValidator.validateFile');
                    break;
                case 'validateWorkspace':
                    await vscode.commands.executeCommand('aiValidator.validateWorkspace');
                    break;
                case 'validateCustomFiles':
                    await vscode.commands.executeCommand('aiValidator.validateCustomFiles', message.filePaths);
                    break;
                case 'openSettings':
                    await vscode.commands.executeCommand('workbench.action.openSettings', 'aiValidator');
                    break;
                case 'getSettings':
                    this.sendSettings();
                    break;
                case 'updateSetting':
                    await this.updateSetting(message.key, message.value);
                    break;
            }
        });

        this.flush();
    }

    show(preserveFocus?: boolean) {
        if (this.view?.show) {
            this.view.show(preserveFocus ?? true);
        }
    }

    showAccountPanel() {
        this.show();
        if (!this.view) return;
        // Refresh auth + balance before the popup is visible, so the user sees
        // the actual current state instead of whatever updateAuthUI was last
        // called with. Race-fix: if the initial sendAuthStatus on startup hit
        // the brief window where isAuthenticated hadn't loaded or the credit
        // fetch timed out, the popup would stay stuck on "Not logged in" forever
        // until the user clicked the in-panel Refresh button.
        this.sendAuthStatus().catch(() => {});
        this.view.webview.postMessage({ command: 'showAccountPanel' });
    }

    showInlineAuthRequired(isAuthenticated: boolean = false, hasApiKey: boolean = false, outOfCredits: boolean = false) {
        console.log(`[SidebarViewProvider] showInlineAuthRequired called: isAuthenticated=${isAuthenticated}, hasApiKey=${hasApiKey}, outOfCredits=${outOfCredits}`);
        this.show();
        if (this.view) {
            console.log('[SidebarViewProvider] Sending showInlineAuthRequired message to webview');
            this.view.webview.postMessage({
                command: 'showInlineAuthRequired',
                isAuthenticated,
                hasApiKey,
                outOfCredits
            });
        } else {
            console.error('[SidebarViewProvider] Cannot show auth required - webview view is undefined');
        }
    }

    hideInlineAuthRequired() {
        if (this.view) {
            this.view.webview.postMessage({ command: 'hideInlineAuthRequired' });
        }
    }

    async updateAuthState(isAuthenticated: boolean, hasApiKey: boolean, user: { email?: string; name?: string } | null) {
        if (!this.view) return;
        this.view.webview.postMessage({
            command: 'updateAuth',
            isAuthenticated,
            hasApiKey,
            user
        });
    }

    update(result: ValidationResult, options?: { appendToHistory?: boolean }) {
        this.lastResult = result;
        this.appendToHistory = options?.appendToHistory ?? false;
        this.show();
        this.flush();
    }

    updateDiscoveryInfo(info: {
        fileCount: number;
        totalSizeBytes: number;
        estimatedCost: number;
        estimatedTimeSeconds: number;
        costBreakdown?: any;
        model: string;
    }) {
        if (!this.view) return;
        this.view.webview.postMessage({
            command: 'updateDiscoveryInfo',
            data: info
        });
    }

    private flush() {
        if (!this.view || !this.lastResult) return;

        if (this.pendingSendTimer) {
            clearTimeout(this.pendingSendTimer);
        }

        if (this.webviewReady) {
            this.view.webview.postMessage({
                command: 'setResult',
                data: this.lastResult,
                appendToHistory: this.appendToHistory
            });
            // Refresh balance ~1s after result arrives (let server finish credit deduction)
            setTimeout(() => this.refreshCreditBalance(), 1000);
            return;
        }

        this.pendingSendTimer = setTimeout(() => {
            if (this.view && this.webviewReady && this.lastResult) {
                this.view.webview.postMessage({
                    command: 'setResult',
                    data: this.lastResult,
                    appendToHistory: this.appendToHistory
                });
                setTimeout(() => this.refreshCreditBalance(), 1000);
            }
        }, 250);
    }

    private async sendAuthStatus() {
        if (!this.view) return;

        try {
            const isAuthenticated = this.authManager ? await this.authManager.isAuthenticated() : false;
            const user = isAuthenticated && this.authManager ? this.authManager.getCurrentUser() : null;
            const config = vscode.workspace.getConfiguration('aiValidator');
            // Both keys live in SecretStorage now — they are NOT in the Settings UI.
            const legacyApiKey = secretsManager.getApiKey();
            const byokKey = secretsManager.getByokApiKey();
            const byokProvider = (config.get<string>('provider') || '').trim();

            // Fetch credit balance if authenticated.
            // The 5s timeout used to be too tight on cold-start: the API would
            // respond at ~6-8s and the AbortController killed the fetch, the
            // catch silently swallowed it, balance stayed null, and the webview's
            // updateBalance ignores null — which is why the badge never appeared
            // until the user clicked refresh. Bumped to 15s and we retry one
            // more time on failure before giving up.
            let creditBalance: number | null = null;
            let plan: string | null = null;
            if (isAuthenticated && this.authManager) {
                const fetched = await this.fetchCreditsWithRetry();
                creditBalance = fetched.creditBalance;
                plan = fetched.plan;
            }

            // `hasApiKey` here means "user has a valid pathway to validate" — NOT just the
            // legacy X-API-Key. A JWT-authenticated free user with credits can validate via
            // the backend; a BYOK user can validate locally. Either path satisfies the UI's
            // "ready to validate" state, so we don't nag them with "API Key Required".
            // Credit exhaustion (creditBalance <= 0) is handled at validate-time elsewhere.
            const hasLegacyApiKey = legacyApiKey.length > 0;
            const hasByokConfigured = byokKey.length > 10 && byokProvider.length > 0;
            const hasApiKey = isAuthenticated || hasLegacyApiKey || hasByokConfigured;

            // Notify panel with token balance
            if (this.onTokenBalance) this.onTokenBalance(creditBalance);

            // Send auth status immediately
            this.view.webview.postMessage({
                command: 'updateAuth',
                isAuthenticated,
                hasApiKey,
                user: user ? { email: user.email, name: user.name } : null,
                creditBalance,
                plan
            });

            // Dashboard is the source of truth for BYOK. Sync on every auth-status
            // refresh so a key change (or removal) in the dashboard propagates to
            // the extension automatically. Throttled inside the method so frequent
            // sendAuthStatus calls don't hammer /model-providers.
            if (isAuthenticated) {
                this.syncApiKeyFromDashboard().catch(() => {});
            }
        } catch (err) {
            console.error('[SidebarViewProvider] Error in sendAuthStatus:', err);
            // Send fallback state
            this.view.webview.postMessage({
                command: 'updateAuth',
                isAuthenticated: false,
                hasApiKey: false,
                user: null
            });
        }
    }

    /**
     * Shared credit fetch with retry. Returns { creditBalance, plan } where
     * both are null when the call fails after all retries. Used by both
     * sendAuthStatus (initial load) and refreshCreditBalance (polling +
     * post-validation refresh) so they have identical behaviour.
     *
     * Per-attempt timeout: 15s (was 5s — too tight on cold start, see
     * sendAuthStatus comment). Retries once on any failure (network, abort,
     * non-OK status). Total worst case ~30s, still well under the 30s
     * polling cadence so we don't queue calls.
     */
    private async fetchCreditsWithRetry(maxAttempts: number = 2): Promise<{ creditBalance: number | null; plan: string | null }> {
        if (!this.authManager) return { creditBalance: null, plan: null };

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
                const token = await this.authManager.ensureValidToken();
                if (!token) return { creditBalance: null, plan: null };

                let apiUrl = vscode.workspace.getConfiguration('aiValidator').get('apiUrl') as string || 'https://extention-4ky7.onrender.com';
                apiUrl = apiUrl.replace(/\/$/, '');

                const ctrl = new AbortController();
                const timer = setTimeout(() => ctrl.abort(), 15000);
                try {
                    const resp = await fetch(`${apiUrl}/api/v1/usage/credits`, {
                        signal: ctrl.signal,
                        headers: { 'Authorization': `Bearer ${token}` }
                    });
                    if (resp.ok) {
                        const json = await resp.json();
                        return {
                            creditBalance: json.data?.creditBalance ?? null,
                            plan: json.data?.plan ?? null
                        };
                    }
                    // 401 here means the access token was rejected. ensureValidToken
                    // refreshes when <5min from expiry — the next attempt will get
                    // a fresh token from secrets (forced by ensureValidToken's
                    // refresh path if the current one is dead).
                } finally {
                    clearTimeout(timer);
                }
            } catch {
                // Swallow and retry — network errors, aborts, JSON parse failures.
            }
            // Brief backoff before retry. Skipped on the last attempt.
            if (attempt < maxAttempts) {
                await new Promise(r => setTimeout(r, 1000));
            }
        }
        return { creditBalance: null, plan: null };
    }

    private async refreshCreditBalance(): Promise<void> {
        if (!this.view || !this.authManager) return;
        const { creditBalance, plan } = await this.fetchCreditsWithRetry();
        if (creditBalance === null) return;
        if (this.onTokenBalance) this.onTokenBalance(creditBalance);
        this.view.webview.postMessage({ command: 'updateBalance', creditBalance, plan });
    }

    private startBalancePolling(): void {
        if (this.balancePollingInterval) return;
        this.balancePollingInterval = setInterval(() => {
            this.refreshCreditBalance();
        }, 30000);
    }

    private async syncApiKeyFromDashboard(): Promise<string | null> {
        if (!this.authManager) return null;

        // Throttle: at most one fetch per DASHBOARD_SYNC_THROTTLE_MS. The gate
        // protects /model-providers when sendAuthStatus fires repeatedly (sidebar
        // refresh, auth events, periodic polls). Stamp BEFORE the network call so
        // concurrent callers all see the same "recent" timestamp.
        const now = Date.now();
        if (now - this.lastDashboardSyncAt < SidebarViewProvider.DASHBOARD_SYNC_THROTTLE_MS) {
            return null;
        }
        this.lastDashboardSyncAt = now;

        try {
            const token = await this.authManager.ensureValidToken();
            if (!token) return null;

            let apiUrl = vscode.workspace.getConfiguration('aiValidator').get('apiUrl') as string || 'https://extention-4ky7.onrender.com';
            apiUrl = apiUrl.replace(/\/$/, '');
            
            // Fetch model providers from dashboard with timeout
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 5000); // 5 second timeout
            
            const response = await fetch(`${apiUrl}/api/v1/model-providers`, {
                signal: controller.signal,
                method: 'GET',
                headers: {
                    'Authorization': `Bearer ${token}`
                }
            });
            clearTimeout(timeoutId);

            const data = await response.json();
            const config = vscode.workspace.getConfiguration('aiValidator');

            if (data.success && Array.isArray(data.data) && data.data.length > 0 && data.data[0].apiKey) {
                const provider = data.data[0];
                // Key → SecretStorage (never in settings.json). Provider/model are
                // non-sensitive metadata and stay in regular config.
                await secretsManager.setByokApiKey(provider.apiKey);
                await config.update('provider', provider.provider, vscode.ConfigurationTarget.Global);
                await config.update('model', provider.defaultModel, vscode.ConfigurationTarget.Global);

                console.log('[SidebarViewProvider] Synced BYOK key from dashboard');
                return provider.apiKey;
            }

            // Backend says this user has no BYOK provider configured. Clear any stale local BYOK
            // so a previously-BYOK user (or another account on this machine) doesn't keep
            // bypassing the backend with leftover credentials.
            if (secretsManager.getByokApiKey()) {
                await secretsManager.clearByokApiKey();
                await config.update('provider', '', vscode.ConfigurationTarget.Global);
                await config.update('model', '', vscode.ConfigurationTarget.Global);
                console.log('[SidebarViewProvider] Cleared stale BYOK — current user has no provider on dashboard');
            }
        } catch (error) {
            console.error('[SidebarViewProvider] Failed to sync API key from dashboard:', error);
        }

        return null;
    }

    private sendSettings() {
        if (!this.view) return;

        const config = vscode.workspace.getConfiguration('aiValidator');
        this.view.webview.postMessage({
            command: 'settingsData',
            settings: {
                autoValidate: config.get('autoValidate') ?? false,
                privacyMode: config.get('privacyMode') ?? 'third-party-allowed',
                maxIssues: config.get('maxIssues') ?? -1,
                workspaceMaxFiles: config.get('workspaceMaxFiles') ?? 5,
                workspaceLocalOnly: config.get('workspaceLocalOnly') ?? false,
                apiUrl: config.get('apiUrl') ?? 'https://extention-4ky7.onrender.com'
            }
        });
    }

    private async updateSetting(key: string, value: unknown) {
        const config = vscode.workspace.getConfiguration('aiValidator');
        await config.update(key, value, vscode.ConfigurationTarget.Global);
    }

    private formatIssuePrompt(issue: unknown): string {
        const i = issue as Record<string, unknown>;
        const range = i?.range as Record<string, unknown> | undefined;
        const line = Number(range?.startLine ?? i?.line ?? 1);
        const column = Number(range?.startCol ?? i?.column ?? 1);
        const fileName = String(i?.fileName ?? i?.file ?? '').trim();
        const severity = String(i?.severity ?? 'info');
        const source = String(i?.source ?? 'validator');
        const message = String(i?.message ?? '').trim();
        
        let prompt = 'Fix the following issue in my code.\n\n';
        if (fileName) prompt += `File: ${fileName}\n`;
        prompt += `Location: Line ${line}, Column ${column}\n`;
        prompt += `Severity: ${severity}\n`;
        prompt += `Source: ${source}\n\n`;
        prompt += `Issue: ${message || 'Unknown issue'}\n\n`;
        prompt += 'Please explain the root cause and propose a concrete code change.';
        return prompt;
    }

    private formatAllIssuesPrompt(issues: unknown[], fileNameHint?: string): string {
        const fileName = fileNameHint ?? this.lastResult?.metadata?.fileName ?? '';
        let prompt = 'Fix the following issues in my code.\n\n';
        if (fileName) prompt += `File: ${fileName}\n\n`;
        
        const list = Array.isArray(issues) ? issues : [];
        for (let i = 0; i < list.length; i++) {
            const issue = list[i] as Record<string, unknown>;
            const range = issue?.range as Record<string, unknown> | undefined;
            const line = Number(range?.startLine ?? issue?.line ?? 1);
            const severity = String(issue?.severity ?? 'info');
            const source = String(issue?.source ?? 'validator');
            const msg = String(issue?.message ?? '').trim() || 'Unknown issue';
            prompt += `${i + 1}. [${severity}] (${source}) Line ${line}: ${msg}\n`;
        }
        prompt += '\nPlease propose prioritized fixes with concrete code changes.';
        return prompt;
    }

    private async copyIssueToClipboard(issue: unknown) {
        try {
            const prompt = this.formatIssuePrompt(issue);
            await vscode.env.clipboard.writeText(prompt);
            this.view?.webview.postMessage({ command: 'copiedIssue' });
        } catch {
            this.view?.webview.postMessage({ command: 'copyError' });
        }
    }

    private async copyAllIssuesToClipboard(issues: unknown[], fileName?: string) {
        try {
            const prompt = this.formatAllIssuesPrompt(issues, fileName);
            await vscode.env.clipboard.writeText(prompt);
            this.view?.webview.postMessage({ command: 'copiedAll' });
        } catch {
            this.view?.webview.postMessage({ command: 'copyError' });
        }
    }

    private gotoIssue(message: { fileName: string; line: number; column: number }) {
        vscode.workspace.openTextDocument(message.fileName).then(doc => {
            vscode.window.showTextDocument(doc).then(editor => {
                const line = Math.max(0, (message.line || 1) - 1);
                const col = Math.max(0, (message.column || 1) - 1);
                const pos = new vscode.Position(line, col);
                editor.selection = new vscode.Selection(pos, pos);
                editor.revealRange(new vscode.Range(pos, pos));
            });
        });
    }

    private showSettingsPanel() {
        this.view?.webview.postMessage({ command: 'showSettingsPanel' });
    }

    private async fetchModels(provider: string, apiKey: string) {
        if (!this.authManager) {
            this.view?.webview.postMessage({ command: 'modelFetchError', message: 'Not authenticated' });
            return;
        }

        try {
            const token = await this.authManager.ensureValidToken();
            if (!token) {
                this.view?.webview.postMessage({ command: 'modelFetchError', message: 'Not authenticated' });
                return;
            }

            let apiUrl = vscode.workspace.getConfiguration('aiValidator').get('apiUrl') as string || 'https://extention-4ky7.onrender.com';
            apiUrl = apiUrl.replace(/\/$/, '');
            
            const response = await fetch(`${apiUrl}/api/v1/model-providers/models`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({ provider, apiKey })
            });

            const data = await response.json();
            
            if (data.success && data.data?.models) {
                this.view?.webview.postMessage({ 
                    command: 'displayModels', 
                    models: data.data.models 
                });
            } else {
                this.view?.webview.postMessage({ 
                    command: 'modelFetchError', 
                    message: data.warning?.message || 'Failed to fetch models' 
                });
            }
        } catch (error) {
            console.error('[SidebarViewProvider] Failed to fetch models:', error);
            this.view?.webview.postMessage({ 
                command: 'modelFetchError', 
                message: 'Network error. Check your connection.' 
            });
        }
    }

    private async saveApiKey(provider: string, apiKey: string, model: string) {
        if (!this.authManager) {
            vscode.window.showErrorMessage('Not authenticated');
            return;
        }

        try {
            const token = await this.authManager.ensureValidToken();
            if (!token) {
                vscode.window.showErrorMessage('Not authenticated');
                return;
            }

            let apiUrl = vscode.workspace.getConfiguration('aiValidator').get('apiUrl') as string || 'https://extention-4ky7.onrender.com';
            // Remove trailing slash if present
            apiUrl = apiUrl.replace(/\/$/, '');
            
            // Save the model provider to backend
            const response = await fetch(`${apiUrl}/api/v1/model-providers`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({
                    provider,
                    name: `${provider} - ${model}`,
                    apiKey,
                    defaultModel: model
                })
            });

            let data;
            const responseText = await response.text();
            try {
                data = JSON.parse(responseText);
            } catch {
                data = { success: false, error: { message: `Server error: ${response.status} - ${responseText.substring(0, 100)}` } };
            }
            
            if (data.success) {
                // Key → SecretStorage; provider/model are non-sensitive metadata.
                const config = vscode.workspace.getConfiguration('aiValidator');
                await secretsManager.setByokApiKey(apiKey);
                await config.update('provider', provider, vscode.ConfigurationTarget.Global);
                await config.update('model', model, vscode.ConfigurationTarget.Global);

                vscode.window.showInformationMessage('API key saved successfully!');

                // Dismiss inline auth-required overlay so validate buttons are visible again
                this.hideInlineAuthRequired();

                // Refresh auth status to update UI
                await this.sendAuthStatus();
            } else {
                const errorMsg = data.error?.message || data.message || `Failed to save API key (${response.status})`;
                vscode.window.showErrorMessage(errorMsg);
            }
        } catch (error: any) {
            console.error('[SidebarViewProvider] Failed to save API key:', error);
            vscode.window.showErrorMessage(`Failed to save API key: ${error.message || 'Check your connection'}`);
        }
    }

    private getWebviewContent(): string {
        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Villa Dashboard</title>
    <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { 
            font-family: var(--vscode-font-family); 
            font-size: var(--vscode-font-size); 
            color: var(--vscode-foreground); 
            background: var(--vscode-editor-background); 
            height: 100vh; 
            overflow: hidden;
            display: flex;
            flex-direction: column;
        }
        
        /* Header with icons */
        .header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 8px 12px;
            border-bottom: 1px solid var(--vscode-panel-border);
            flex-shrink: 0;
        }
        .header-title {
            font-size: 13px;
            font-weight: 600;
        }
        .header-icons {
            display: flex;
            gap: 4px;
        }
        .icon-btn {
            width: 28px;
            height: 28px;
            display: flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            border: none;
            background: transparent;
            font-size: 14px;
            border-radius: 4px;
            opacity: 0.7;
            transition: all 0.2s;
        }
        .icon-btn:hover {
            opacity: 1;
            background: var(--vscode-list-hoverBackground);
        }
        
        /* Main content */
        .main-content {
            flex: 1;
            overflow-y: auto;
            padding: 12px;
        }
        
        /* Stats */
        .stats { 
            display: grid; 
            grid-template-columns: repeat(4, 1fr); 
            gap: 6px; 
            margin-bottom: 12px;
        }
        .stat-card { 
            background: var(--vscode-editor-background); 
            border: 1px solid var(--vscode-panel-border); 
            border-radius: 4px; 
            padding: 8px 4px; 
            text-align: center; 
        }
        .stat-value { 
            font-size: 18px; 
            font-weight: bold; 
            line-height: 1;
        }
        .stat-label { 
            font-size: 9px; 
            opacity: 0.7; 
            text-transform: uppercase; 
            margin-top: 4px;
        }
        .critical { color: var(--vscode-errorForeground); }
        .major { color: var(--vscode-charts-red); }
        .minor { color: var(--vscode-editorWarning-foreground); }
        .info { color: var(--vscode-editorInfo-foreground); }
        
        /* Section Headers */
        .section-header {
            font-size: 10px;
            font-weight: 600;
            text-transform: uppercase;
            letter-spacing: 0.5px;
            color: var(--vscode-descriptionForeground);
            margin: 16px 0 8px 0;
            padding-left: 2px;
        }
        .section-header:first-of-type {
            margin-top: 0;
        }
        
        /* Modern Stats Cards */
        .stats { 
            display: grid; 
            grid-template-columns: repeat(4, 1fr); 
            gap: 8px; 
            margin-bottom: 16px;
        }
        .stat-card { 
            background: var(--vscode-editor-background); 
            border: 1px solid var(--vscode-panel-border); 
            border-radius: 8px; 
            padding: 10px 4px; 
            text-align: center;
            transition: all 0.2s ease;
            box-shadow: 0 1px 2px rgba(0,0,0,0.1);
        }
        .stat-card:hover {
            transform: translateY(-1px);
            box-shadow: 0 2px 8px rgba(0,0,0,0.15);
            border-color: var(--vscode-focusBorder);
        }
        .stat-value { 
            font-size: 20px; 
            font-weight: 700; 
            line-height: 1;
        }
        .stat-label { 
            font-size: 9px; 
            font-weight: 500;
            opacity: 0.8; 
            text-transform: uppercase; 
            letter-spacing: 0.3px;
            margin-top: 6px;
        }
        .critical { color: var(--vscode-errorForeground); }
        .major { color: var(--vscode-charts-red); }
        .minor { color: var(--vscode-editorWarning-foreground); }
        .info { color: var(--vscode-editorInfo-foreground); }
        
        /* Action Section */
        .action-section {
            display: flex;
            flex-direction: column;
            gap: 8px;
            margin-bottom: 16px;
        }
        
        /* Modern Button Styles */
        .btn-row {
            display: flex;
            gap: 8px;
        }
        .btn-row.full-width {
            flex-direction: column;
        }
        
        button { 
            background: var(--vscode-button-background); 
            color: var(--vscode-button-foreground); 
            border: none; 
            padding: 8px 14px; 
            border-radius: 6px; 
            cursor: pointer; 
            font-size: 12px;
            font-weight: 500;
            flex: 1;
            transition: all 0.15s ease;
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            box-shadow: 0 1px 2px rgba(0,0,0,0.1);
        }
        button:hover { 
            background: var(--vscode-button-hoverBackground); 
            transform: translateY(-1px);
            box-shadow: 0 3px 8px rgba(0,0,0,0.15);
        }
        button:active {
            transform: translateY(0);
            box-shadow: 0 1px 2px rgba(0,0,0,0.1);
        }
        button.secondary { 
            background: var(--vscode-secondaryButton-background); 
            color: var(--vscode-secondaryButton-foreground);
        }
        button.secondary:hover {
            background: var(--vscode-secondaryButton-hoverBackground, var(--vscode-button-hoverBackground));
        }
        button.primary {
            background: linear-gradient(135deg, var(--vscode-button-background) 0%, var(--vscode-focusBorder) 100%);
            font-weight: 600;
        }
        
        /* Modern Input Field */
        .input-group {
            display: flex;
            gap: 8px;
            align-items: stretch;
        }
        .input-group input {
            flex: 1;
            background: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            border: 1px solid var(--vscode-input-border);
            padding: 8px 12px;
            border-radius: 6px;
            font-size: 12px;
            transition: all 0.2s ease;
        }
        .input-group input:focus {
            outline: none;
            border-color: var(--vscode-focusBorder);
            box-shadow: 0 0 0 2px var(--vscode-focusBorder, rgba(0,122,204,0.2));
        }
        .input-group input::placeholder {
            color: var(--vscode-input-placeholderForeground);
            opacity: 0.6;
        }
        .input-group button {
            flex: 0 0 auto;
            padding: 8px 16px;
            white-space: nowrap;
        }
        
        /* Quick Actions Grid */
        .quick-actions {
            display: grid;
            grid-template-columns: repeat(2, 1fr);
            gap: 8px;
            margin-bottom: 16px;
        }
        .quick-actions .btn-icon {
            font-size: 14px;
        }
        
        /* Issues List */
        .issue-list { 
            display: flex; 
            flex-direction: column; 
            gap: 8px; 
            margin-top: 8px;
        }
        .issue-item { 
            background: var(--vscode-editor-background); 
            border: 1px solid var(--vscode-panel-border); 
            border-radius: 4px; 
            padding: 8px;
            cursor: pointer;
        }
        .issue-item:hover { background: var(--vscode-list-hoverBackground); }
        .issue-header { 
            display: flex; 
            justify-content: space-between; 
            align-items: center; 
            margin-bottom: 4px;
        }
        .issue-severity { 
            font-size: 10px; 
            font-weight: bold; 
            text-transform: uppercase; 
            padding: 2px 6px; 
            border-radius: 2px;
        }
        .issue-severity.critical { background: var(--vscode-errorForeground); color: white; }
        .issue-severity.major { background: var(--vscode-charts-red); color: white; }
        .issue-severity.minor { background: var(--vscode-editorWarning-foreground); color: black; }
        .issue-severity.info { background: var(--vscode-editorInfo-foreground); color: black; }
        .issue-message { font-size: 12px; margin-bottom: 4px; }
        .issue-meta { font-size: 10px; opacity: 0.6; }
        
        /* Panels (Settings/Account) */
        .panel-overlay {
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            bottom: 0;
            background: rgba(0,0,0,0.5);
            display: none;
            align-items: center;
            justify-content: center;
            z-index: 100;
        }
        .panel-overlay.active { display: flex; }
        .panel {
            background: var(--vscode-editor-background);
            border: 1px solid var(--vscode-panel-border);
            border-radius: 8px;
            width: 90%;
            max-height: 80%;
            overflow-y: auto;
            padding: 16px;
        }
        .panel-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 16px;
            padding-bottom: 8px;
            border-bottom: 1px solid var(--vscode-panel-border);
        }
        .panel-title { font-size: 14px; font-weight: 600; }
        .panel-close {
            cursor: pointer;
            font-size: 18px;
            opacity: 0.6;
        }
        .panel-close:hover { opacity: 1; }
        
        /* Settings panel styles */
        .setting-row {
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 10px 0;
            border-bottom: 1px solid var(--vscode-panel-border);
        }
        .setting-info { display: flex; flex-direction: column; }
        .setting-name { font-size: 12px; }
        .setting-desc { font-size: 10px; opacity: 0.6; margin-top: 2px; }
        input[type="text"], input[type="number"], select {
            background: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            border: 1px solid var(--vscode-input-border);
            padding: 4px 8px;
            border-radius: 3px;
            font-size: 12px;
            width: 100px;
        }
        .toggle {
            width: 36px;
            height: 20px;
            background: var(--vscode-button-secondaryBackground);
            border-radius: 10px;
            position: relative;
            cursor: pointer;
            transition: background 0.2s;
        }
        .toggle.active { background: var(--vscode-button-background); }
        .toggle::after {
            content: '';
            position: absolute;
            width: 14px;
            height: 14px;
            background: white;
            border-radius: 50%;
            top: 3px;
            left: 3px;
            transition: transform 0.2s;
        }
        .toggle.active::after { transform: translateX(16px); }
        
        /* Account panel styles */
        .account-status {
            display: flex;
            align-items: center;
            gap: 8px;
            padding: 12px;
            background: var(--vscode-editor-background);
            border: 1px solid var(--vscode-panel-border);
            border-radius: 6px;
            margin-bottom: 12px;
        }
        .status-dot {
            width: 8px;
            height: 8px;
            border-radius: 50%;
        }
        .status-dot.online { background: var(--vscode-testing-iconPassed); }
        .status-dot.offline { background: var(--vscode-errorForeground); }
        .user-email { font-size: 12px; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--vscode-panel-border); }
        .full-width { width: 100%; margin-top: 8px; }
        
        .empty-state {
            text-align: center;
            padding: 40px 20px;
            opacity: 0.5;
        }
        .guide-text { font-size: 12px; line-height: 1.5; }
        .guide-text p { margin: 8px 0; }
        
        /* Corner badge for file count and cost info */
        .corner-badge {
            position: absolute;
            top: 8px;
            right: 8px;
            background: var(--vscode-badge-background);
            color: var(--vscode-badge-foreground);
            padding: 4px 8px;
            border-radius: 12px;
            font-size: 11px;
            font-weight: 600;
            display: flex;
            align-items: center;
            gap: 6px;
            box-shadow: 0 2px 4px rgba(0,0,0,0.2);
            z-index: 100;
            max-width: 200px;
            flex-wrap: wrap;
            justify-content: flex-end;
        }
        .corner-badge .file-count {
            background: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            padding: 2px 6px;
            border-radius: 8px;
            font-size: 10px;
        }
        .corner-badge .cost-info {
            opacity: 0.9;
            font-size: 10px;
        }
        .corner-badge .model-tag {
            background: var(--vscode-charts-blue);
            color: white;
            padding: 1px 4px;
            border-radius: 4px;
            font-size: 9px;
        }
        .header {
            position: relative;
        }
    </style>
</head>
<body>
    <!-- Header with title and icons -->
    <div class="header">
        <span class="header-title">🏛️ Villa Results</span>
        <div class="header-icons">
            <button class="icon-btn" onclick="toggleSettings()" title="Settings">⚙️</button>
            <button class="icon-btn" onclick="toggleAccount()" title="Account">👤</button>
        </div>
        <!-- Corner badge for file count and cost estimate -->
        <div id="corner-badge" class="corner-badge" style="display: none;">
            <span id="badge-file-count" class="file-count">0 files</span>
            <span id="badge-cost" class="cost-info">$0.00</span>
            <span id="badge-model" class="model-tag">Default</span>
        </div>
    </div>
    
    <!-- Main Results Content -->
    <div class="main-content">
        <div class="section-header" style="display:flex;justify-content:space-between;align-items:center;">
            <span>📊 Summary</span>
            <span id="summary-token-balance" style="display:none;font-size:10px;font-weight:600;padding:1px 7px;border-radius:10px;background:var(--vscode-badge-background);color:var(--vscode-badge-foreground);letter-spacing:0;text-transform:none;"></span>
        </div>
        <div class="stats">
            <div class="stat-card"><div class="stat-value critical" id="count-critical">0</div><div class="stat-label">Critical</div></div>
            <div class="stat-card"><div class="stat-value major" id="count-major">0</div><div class="stat-label">Major</div></div>
            <div class="stat-card"><div class="stat-value minor" id="count-minor">0</div><div class="stat-label">Minor</div></div>
            <div class="stat-card"><div class="stat-value info" id="count-info">0</div><div class="stat-label">Info</div></div>
        </div>
        
        <div class="section-header">⚡ Quick Actions</div>
        <div class="quick-actions">
            <button class="primary" onclick="validateFile()">
                <span class="btn-icon">▶</span> Validate File
            </button>
            <button class="secondary" onclick="validateWorkspace()">
                <span class="btn-icon">📁</span> Validate Project
            </button>
        </div>
        
        <div class="section-header">🎯 Custom Validation</div>
        <div class="input-group">
            <input type="text" id="custom-files-input" placeholder="path/to/file.ts, another/file.js..." onkeypress="if(event.key==='Enter') validateCustomFiles()">
            <button onclick="validateCustomFiles()">Validate</button>
        </div>
        
        <div class="section-header">📋 Results</div>
        <div class="btn-row" style="margin-bottom: 12px;">
            <button class="secondary" onclick="copyAll()">📋 Copy All Issues</button>
        </div>
        <div id="issue-list" class="issue-list">
            <div class="empty-state">
                <div style="font-size: 32px; margin-bottom: 12px;">🔍</div>
                <div>No validation results yet</div>
                <div style="font-size: 11px; margin-top: 8px;">Open a file and click Validate</div>
            </div>
        </div>
        
        <!-- Inline Auth Required State -->
        <div id="main-auth-required" style="display: none; margin-top: 20px; padding: 16px; background: var(--vscode-input-background); border: 1px solid var(--vscode-panel-border); border-radius: 8px; text-align: center; position: relative;">
            <div style="position: absolute; top: 8px; right: 8px; cursor: pointer; font-size: 16px; opacity: 0.6;" onclick="hideInlineAuthRequired()" title="Close">✕</div>
            
            <!-- Side 1: Not Logged In -->
            <div id="main-auth-login-side" style="display: block;">
                <div style="font-size: 24px; margin-bottom: 8px;">🔒</div>
                <div style="font-size: 14px; font-weight: 600; margin-bottom: 4px;">Authentication Required</div>
                <div style="font-size: 11px; opacity: 0.7; margin-bottom: 12px;">Please login to perform AI validation</div>
                <div class="btn-row">
                    <button class="primary" onclick="login()">🔑 Login</button>
                    <button class="secondary" onclick="signup()">✨ Sign Up</button>
                </div>
            </div>
            
            <!-- Side 2: Logged In But No API Key -->
            <div id="main-auth-apikey-side" style="display: none;">
                <div style="font-size: 24px; margin-bottom: 8px;">🔑</div>
                <div style="font-size: 14px; font-weight: 600; margin-bottom: 4px;">API Key Required</div>
                <div style="font-size: 11px; opacity: 0.7; margin-bottom: 12px;">Add an API key to perform validations</div>
                
                <div style="margin-top: 12px; text-align: left;">
                    <select id="inline-api-provider" style="width: 100%; margin-bottom: 8px; padding: 6px; background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); border: 1px solid var(--vscode-dropdown-border); border-radius: 4px; font-size: 12px;" onchange="onInlineProviderChange()">
                        <option value="openai">OpenAI</option>
                        <option value="anthropic">Anthropic</option>
                        <option value="openrouter">OpenRouter</option>
                        <option value="google">Google</option>
                        <option value="azure">Azure</option>
                    </select>
                    
                    <input type="password" id="inline-api-key-input" placeholder="Enter your API key" style="width: 100%; margin-bottom: 8px; padding: 6px; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border); border-radius: 4px; font-size: 12px;">
                    
                    <button class="primary full-width" onclick="fetchInlineModels()" style="margin-bottom: 8px; width: 100%;">
                        🔍 Fetch Models
                    </button>
                    
                    <div id="inline-model-selection" style="display: none; margin-top: 8px;">
                        <select id="inline-model-select" style="width: 100%; margin-bottom: 8px; padding: 6px; background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); border: 1px solid var(--vscode-dropdown-border); border-radius: 4px; font-size: 12px;">
                            <option value="">Select a model...</option>
                        </select>
                        <button class="primary full-width" onclick="saveInlineApiKey()" style="width: 100%;">💾 Save & Continue</button>
                    </div>
                    
                    <div id="inline-api-key-error" style="display: none; color: var(--vscode-errorForeground); font-size: 11px; margin-top: 8px;"></div>
                    <div id="inline-api-key-loading" style="display: none; color: var(--vscode-descriptionForeground); font-size: 11px; margin-top: 8px;">⏳ Loading...</div>
                </div>
                
                <div style="margin-top: 12px; font-size: 11px; opacity: 0.7;">
                    Or <a href="#" onclick="openApiKeyPage(); return false;" style="color: var(--vscode-textLink-foreground);">open dashboard</a> to configure
                </div>
            </div>

            <!-- Side 3: Out of Credits -->
            <div id="main-auth-nocredits-side" style="display: none;">
                <div style="font-size: 24px; margin-bottom: 8px;">💳</div>
                <div style="font-size: 14px; font-weight: 600; margin-bottom: 4px;">Credits Exhausted</div>
                <div style="font-size: 11px; opacity: 0.7; margin-bottom: 16px;">You have no credits remaining. Subscribe to Pro or use your own API key to keep validating.</div>
                <div class="btn-row" style="flex-direction: column; gap: 8px;">
                    <button class="primary full-width" onclick="openSubscribePage()" style="width: 100%;">⬆️ Subscribe to Pro</button>
                    <button class="secondary full-width" onclick="showByokFromCredits()" style="width: 100%;">🔑 Bring Your Own Key</button>
                </div>
            </div>
        </div>
    </div>
    
    <!-- Settings Panel Overlay -->
    <div id="settings-panel" class="panel-overlay" onclick="closePanel(event, 'settings-panel')">
        <div class="panel" onclick="event.stopPropagation()">
            <div class="panel-header">
                <span class="panel-title">⚙️ Settings</span>
                <span class="panel-close" onclick="hidePanel('settings-panel')">✕</span>
            </div>
            <div class="setting-row">
                <div class="setting-info">
                    <span class="setting-name">Auto Validate</span>
                    <span class="setting-desc">Validate on file save</span>
                </div>
                <div class="toggle" id="toggle-autoValidate" onclick="toggleSetting('autoValidate')"></div>
            </div>
            <div class="setting-row">
                <div class="setting-info">
                    <span class="setting-name">Max Issues</span>
                    <span class="setting-desc">Limit displayed issues</span>
                </div>
                <input type="number" id="input-maxIssues" value="-1" onchange="updateNumber('maxIssues', this.value)">
            </div>
            <div class="setting-row">
                <div class="setting-info">
                    <span class="setting-name">Max Files 💰</span>
                    <span class="setting-desc">Workspace limit (save tokens)</span>
                </div>
                <input type="number" id="input-workspaceMaxFiles" value="5" min="1" max="50" onchange="updateNumber('workspaceMaxFiles', this.value)">
            </div>
            <div class="setting-row">
                <div class="setting-info">
                    <span class="setting-name">Local Only Mode</span>
                    <span class="setting-desc">Skip AI in workspace</span>
                </div>
                <div class="toggle" id="toggle-workspaceLocalOnly" onclick="toggleSetting('workspaceLocalOnly')"></div>
            </div>
            <div class="setting-row">
                <div class="setting-info">
                    <span class="setting-name">Privacy Mode</span>
                </div>
                <select id="select-privacyMode" onchange="updateString('privacyMode', this.value)">
                    <option value="third-party-allowed">Third Party</option>
                    <option value="local-only">Local Only</option>
                    <option value="enterprise">Enterprise</option>
                </select>
            </div>
            <button class="secondary full-width" onclick="openFullSettings()">Open Full Settings</button>
        </div>
    </div>
    
    <!-- Account Panel Overlay -->
    <div id="account-panel" class="panel-overlay" onclick="closePanel(event, 'account-panel')">
        <div class="panel" onclick="event.stopPropagation()">
            <div class="panel-header">
                <span class="panel-title">👤 Account</span>
                <span class="panel-close" onclick="hidePanel('account-panel')">✕</span>
            </div>

            <!-- State 1: Not logged in -->
            <div id="auth-not-logged-in" style="display: block;">
                <div class="account-status">
                    <div class="status-dot offline"></div>
                    <span>Not logged in</span>
                </div>
                <div style="text-align: center; padding: 12px 0; opacity: 0.7; font-size: 11px;">
                    Login or create an account to use AI validation
                </div>
                <div class="btn-row" style="margin-bottom: 8px;">
                    <button class="primary" onclick="login()">🔑 Login</button>
                    <button class="secondary" onclick="signup()">✨ Sign Up</button>
                </div>
            </div>

            <!-- State 2: Logged in but no API key -->
            <div id="auth-no-api-key" style="display: none;">
                <div class="account-status">
                    <div class="status-dot online"></div>
                    <span>Logged in</span>
                </div>
                <div id="account-email-no-key" class="user-email"></div>
                <div style="text-align: center; padding: 12px 0; margin-top: 8px; background: var(--vscode-input-background); border: 1px solid var(--vscode-editorWarning-foreground); border-radius: 6px;">
                    <div style="font-size: 14px; margin-bottom: 4px;">🔑</div>
                    <div style="font-size: 12px; font-weight: 600;">API Key Required</div>
                    <div style="font-size: 10px; opacity: 0.7; margin-top: 4px;">Add an API key to perform validations</div>
                </div>
                
                <!-- Inline API Key Entry Form -->
                <div style="margin-top: 12px; padding: 12px; background: var(--vscode-input-background); border-radius: 6px;">
                    <div style="font-size: 11px; font-weight: 600; margin-bottom: 8px;">Configure Provider</div>
                    
                    <select id="api-provider" style="width: 100%; margin-bottom: 8px; padding: 6px; background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); border: 1px solid var(--vscode-dropdown-border); border-radius: 4px; font-size: 12px;" onchange="onProviderChange()">
                        <option value="openai">OpenAI</option>
                        <option value="anthropic">Anthropic</option>
                        <option value="openrouter">OpenRouter</option>
                        <option value="google">Google</option>
                        <option value="azure">Azure</option>
                    </select>
                    
                    <input type="password" id="api-key-input" placeholder="Enter your API key" style="width: 100%; margin-bottom: 8px; padding: 6px; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border); border-radius: 4px; font-size: 12px;">
                    
                    <button class="primary full-width" onclick="fetchModels()" style="margin-bottom: 8px;">
                        🔍 Fetch Models
                    </button>
                    
                    <div id="model-selection" style="display: none; margin-top: 8px;">
                        <select id="model-select" style="width: 100%; margin-bottom: 8px; padding: 6px; background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); border: 1px solid var(--vscode-dropdown-border); border-radius: 4px; font-size: 12px;">
                            <option value="">Select a model...</option>
                        </select>
                        <button class="primary full-width" onclick="saveApiKey()">💾 Save & Continue</button>
                    </div>
                    
                    <div id="api-key-error" style="display: none; color: var(--vscode-errorForeground); font-size: 11px; margin-top: 8px;"></div>
                    <div id="api-key-loading" style="display: none; color: var(--vscode-descriptionForeground); font-size: 11px; margin-top: 8px;">⏳ Loading...</div>
                </div>
                
                <button class="secondary full-width" onclick="openApiKeyPage()" style="margin-top: 8px;">🔑 Open Dashboard</button>
                <button class="secondary full-width" onclick="logout()" style="margin-top: 8px;">Logout</button>
            </div>

            <!-- State 3: Fully authenticated -->
            <div id="auth-authenticated" style="display: none;">
                <div class="account-status">
                    <div class="status-dot online"></div>
                    <span>Logged in</span>
                </div>
                <div id="account-email" class="user-email"></div>
                <div id="credit-balance-box" style="display:none; margin: 10px 0; padding: 10px 12px; background: var(--vscode-input-background); border: 1px solid var(--vscode-panel-border); border-radius: 6px;">
                    <div style="font-size: 10px; opacity: 0.6; margin-bottom: 2px; text-transform: uppercase; letter-spacing: 0.5px;">Credits</div>
                    <div style="display: flex; align-items: baseline; gap: 6px;">
                        <span id="credit-balance-value" style="font-size: 18px; font-weight: 700; color: var(--vscode-terminal-ansiGreen);">—</span>
                        <span style="font-size: 10px; opacity: 0.6;">credits</span>
                    </div>
                    <div id="credit-plan-label" style="font-size: 10px; opacity: 0.5; margin-top: 2px;"></div>
                </div>
                <button class="secondary full-width" onclick="logout()">Logout</button>
            </div>

            <button class="secondary full-width" onclick="refreshAuth()" style="margin-top: 8px;">Refresh</button>

            <div style="margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--vscode-panel-border);">
                <div class="guide-text">
                    <p><strong>🔍 Smart Validation</strong><br>AI-powered code analysis</p>
                    <p><strong>⚡ Auto-Fix</strong><br>One-click suggestions</p>
                    <p><strong>📊 Workspace</strong><br>Full project analysis</p>
                </div>
            </div>
        </div>
    </div>

    <script>
        const vscode = acquireVsCodeApi();
        let currentResults = null;
        let runs = [];
        
        // Panel toggles
        function toggleSettings() {
            const panel = document.getElementById('settings-panel');
            panel.classList.toggle('active');
        }
        
        function toggleAccount() {
            const panel = document.getElementById('account-panel');
            const willOpen = !panel.classList.contains('active');
            panel.classList.toggle('active');
            // When opening, ask the host to push fresh auth + credit state.
            // Without this, opens triggered purely from the webview (clicking
            // the account icon) would show stale auth state from the last time
            // updateAuthUI fired.
            if (willOpen) {
                try { vscode.postMessage({ command: 'refreshAuth' }); } catch {}
            }
        }
        
        let currentAuthState = { isAuthenticated: false, hasApiKey: false };
        
        function showInlineAuthRequired(isAuthenticated = false, hasApiKey = false, outOfCredits = false) {
            console.log('[Webview] showInlineAuthRequired: isAuthenticated=' + isAuthenticated + ', hasApiKey=' + hasApiKey + ', outOfCredits=' + outOfCredits);

            currentAuthState = { isAuthenticated, hasApiKey };

            // Hide main content
            document.getElementById('issue-list').style.display = 'none';
            document.querySelector('.stats').style.display = 'none';
            document.querySelector('.quick-actions').style.display = 'none';
            document.querySelector('.input-group').style.display = 'none';

            const authDiv = document.getElementById('main-auth-required');
            if (!authDiv) { return; }
            authDiv.style.display = 'block';

            const loginSide = document.getElementById('main-auth-login-side');
            const apiKeySide = document.getElementById('main-auth-apikey-side');
            const noCreditsSide = document.getElementById('main-auth-nocredits-side');

            // Hide all sides first
            if (loginSide) loginSide.style.display = 'none';
            if (apiKeySide) apiKeySide.style.display = 'none';
            if (noCreditsSide) noCreditsSide.style.display = 'none';

            if (outOfCredits) {
                console.log('[Webview] Showing out-of-credits side');
                if (noCreditsSide) noCreditsSide.style.display = 'block';
            } else if (isAuthenticated && !hasApiKey) {
                console.log('[Webview] Showing API key side');
                if (apiKeySide) apiKeySide.style.display = 'block';
            } else {
                console.log('[Webview] Showing login side');
                if (loginSide) loginSide.style.display = 'block';
            }
        }

        function openSubscribePage() {
            vscode.postMessage({ command: 'openSubscribePage' });
        }

        function showByokFromCredits() {
            // Switch to the BYOK entry side from the out-of-credits side
            const noCreditsSide = document.getElementById('main-auth-nocredits-side');
            const apiKeySide = document.getElementById('main-auth-apikey-side');
            if (noCreditsSide) noCreditsSide.style.display = 'none';
            if (apiKeySide) apiKeySide.style.display = 'block';
        }
        
        function hideInlineAuthRequired() {
            // Show normal UI
            document.getElementById('issue-list').style.display = 'block';
            document.querySelector('.stats').style.display = 'flex';
            document.querySelector('.quick-actions').style.display = 'block';
            document.querySelector('.input-group').style.display = 'block';
            
            // Hide auth required message
            const authDiv = document.getElementById('main-auth-required');
            authDiv.style.display = 'none';
        }
        
        function hidePanel(id) {
            document.getElementById(id).classList.remove('active');
        }
        
        function closePanel(event, id) {
            if (event.target.id === id) {
                hidePanel(id);
            }
        }
        
        // VS Code messages
        window.addEventListener('message', event => {
            const msg = event.data;
            switch (msg.command) {
                case 'setResult':
                    updateResults(msg.data, msg.appendToHistory);
                    break;
                case 'updateAuth':
                    updateAuthUI(msg.isAuthenticated, msg.hasApiKey, msg.user, msg.creditBalance, msg.plan);
                    break;
                case 'settingsData':
                    applySettings(msg.settings);
                    break;
                case 'updateDiscoveryInfo':
                    updateCornerBadge(msg.data);
                    break;
                case 'showAccountPanel':
                    toggleAccount();
                    break;
                case 'showInlineAuthRequired':
                    showInlineAuthRequired(msg.isAuthenticated, msg.hasApiKey, msg.outOfCredits);
                    break;
                case 'hideInlineAuthRequired':
                    hideInlineAuthRequired();
                    break;
                case 'showSettingsPanel':
                    toggleSettings();
                    break;
                case 'displayModels':
                    displayModels(msg.models);
                    break;
                case 'modelFetchError':
                    showModelFetchError(msg.message);
                    break;
                case 'updateBalance':
                    updateBalance(msg.creditBalance, msg.plan);
                    break;
            }
        });
        
        vscode.postMessage({ command: 'ready' });
        
        // Corner badge update function
        function updateCornerBadge(info) {
            const badge = document.getElementById('corner-badge');
            const fileCountEl = document.getElementById('badge-file-count');
            const costEl = document.getElementById('badge-cost');
            const modelEl = document.getElementById('badge-model');
            
            if (!badge || !fileCountEl || !costEl || !modelEl) return;
            
            fileCountEl.textContent = info.fileCount + ' file' + (info.fileCount !== 1 ? 's' : '');
            costEl.textContent = '$' + info.estimatedCost.toFixed(2);
            
            const modelName = info.costBreakdown?.description || info.model || 'Default';
            modelEl.textContent = modelName.length > 15 ? modelName.substring(0, 15) + '...' : modelName;
            
            badge.style.display = 'flex';
            
            // Auto-hide after 30 seconds or keep visible during validation
            setTimeout(() => {
                // Only hide if no validation is in progress
                if (!document.querySelector('.validation-progress')) {
                    badge.style.display = 'none';
                }
            }, 30000);
        }
        
        // Results functions
        function updateResults(results, appendToHistory) {
            const normalized = results || {};
            const issues = Array.isArray(normalized.issues) ? normalized.issues : [];
            
            if (!appendToHistory) runs = [];
            runs.unshift({
                timestamp: Date.now(),
                fileName: normalized.fileName || normalized.metadata?.fileName || '',
                issues: issues
            });
            if (runs.length > 10) runs = runs.slice(0, 10);
            
            currentResults = normalized;
            
            // Update stats
            const counts = { critical: 0, major: 0, minor: 0, info: 0 };
            issues.forEach(i => {
                const s = (i.severity || 'info').toLowerCase();
                if (s === 'critical') counts.critical++;
                else if (s === 'major') counts.major++;
                else if (s === 'minor') counts.minor++;
                else counts.info++;
            });
            document.getElementById('count-critical').textContent = counts.critical;
            document.getElementById('count-major').textContent = counts.major;
            document.getElementById('count-minor').textContent = counts.minor;
            document.getElementById('count-info').textContent = counts.info;
            
            // Render issues
            const container = document.getElementById('issue-list');
            if (issues.length === 0) {
                container.innerHTML = '<div class="empty-state"><div style="font-size: 32px; margin-bottom: 12px;">✅</div><div>No issues found!</div></div>';
                return;
            }
            
            container.innerHTML = issues.map(issue => {
                const severity = (issue.severity || 'info').toLowerCase();
                const line = issue.range?.startLine || issue.line || 1;
                const file = issue.fileName?.split('/').pop() || '';
                return '<div class="issue-item" onclick="gotoIssue(' + line + ', ' + (issue.range?.startCol || issue.column || 1) + ', ' + JSON.stringify(issue.fileName || '').replace(/"/g, '&quot;') + ')">' +
                    '<div class="issue-header"><span class="issue-severity ' + severity + '">' + severity + '</span><span style="font-size:10px;opacity:0.6;">' + (issue.source || 'Villa') + '</span></div>' +
                    '<div class="issue-message">' + (issue.message || '').replace(/</g, '&lt;') + '</div>' +
                    '<div class="issue-meta">' + (file ? file + ' — ' : '') + 'Line ' + line + '</div>' +
                    '</div>';
            }).join('');
        }
        
        function gotoIssue(line, col, fileName) {
            vscode.postMessage({
                command: 'gotoIssue',
                line: line,
                column: col,
                fileName: fileName || currentResults?.metadata?.fileName || ''
            });
        }
        
        function copyAll() {
            const newest = runs[0];
            if (!newest || !newest.issues.length) return;
            vscode.postMessage({
                command: 'copyAllIssuesToClipboard',
                issues: newest.issues,
                fileName: newest.fileName
            });
        }
        
        function validateFile() {
            vscode.postMessage({ command: 'validateFile' });
        }
        
        function validateWorkspace() {
            vscode.postMessage({ command: 'validateWorkspace' });
        }
        
        function validateCustomFiles() {
            const input = document.getElementById('custom-files-input');
            const filePaths = input.value.trim();
            if (!filePaths) {
                return;
            }
            vscode.postMessage({ command: 'validateCustomFiles', filePaths: filePaths });
            input.value = '';
        }
        
        // Account functions
        function login() {
            vscode.postMessage({ command: 'login' });
        }
        
        function signup() {
            vscode.postMessage({ command: 'signup' });
        }
        
        function logout() {
            vscode.postMessage({ command: 'logout' });
        }
        
        function refreshAuth() {
            vscode.postMessage({ command: 'refreshAuth' });
        }
        
        function openApiKeyPage() {
            vscode.postMessage({ command: 'openApiKeyPage' });
        }
        
        function onProviderChange() {
            // Reset model selection when provider changes
            document.getElementById('model-selection').style.display = 'none';
            document.getElementById('api-key-error').style.display = 'none';
        }
        
        function onInlineProviderChange() {
            // Reset model selection when provider changes
            document.getElementById('inline-model-selection').style.display = 'none';
            document.getElementById('inline-api-key-error').style.display = 'none';
        }
        
        async function fetchInlineModels() {
            const provider = document.getElementById('inline-api-provider').value;
            const apiKey = document.getElementById('inline-api-key-input').value.trim();
            const errorDiv = document.getElementById('inline-api-key-error');
            const loadingDiv = document.getElementById('inline-api-key-loading');
            const modelSelection = document.getElementById('inline-model-selection');
            
            if (!apiKey) {
                errorDiv.textContent = 'Please enter an API key';
                errorDiv.style.display = 'block';
                return;
            }
            
            errorDiv.style.display = 'none';
            loadingDiv.style.display = 'block';
            modelSelection.style.display = 'none';
            
            // Send message to VS Code to fetch models
            vscode.postMessage({ 
                command: 'fetchModels', 
                provider: provider,
                apiKey: apiKey
            });
        }
        
        function displayInlineModels(models) {
            const loadingDiv = document.getElementById('inline-api-key-loading');
            const modelSelection = document.getElementById('inline-model-selection');
            const modelSelect = document.getElementById('inline-model-select');
            const errorDiv = document.getElementById('inline-api-key-error');
            
            loadingDiv.style.display = 'none';
            
            if (!models || models.length === 0) {
                errorDiv.textContent = 'No models found. Check your API key.';
                errorDiv.style.display = 'block';
                return;
            }
            
            // Populate model dropdown
            modelSelect.innerHTML = '<option value="">Select a model...</option>';
            models.forEach(model => {
                const option = document.createElement('option');
                option.value = model;
                option.textContent = model;
                modelSelect.appendChild(option);
            });
            
            modelSelection.style.display = 'block';
            errorDiv.style.display = 'none';
        }
        
        function showInlineModelFetchError(message) {
            const loadingDiv = document.getElementById('inline-api-key-loading');
            const errorDiv = document.getElementById('inline-api-key-error');
            const modelSelection = document.getElementById('inline-model-selection');
            
            loadingDiv.style.display = 'none';
            modelSelection.style.display = 'none';
            errorDiv.textContent = message || 'Failed to fetch models. Check your API key.';
            errorDiv.style.display = 'block';
        }
        
        function saveInlineApiKey() {
            const provider = document.getElementById('inline-api-provider').value;
            const apiKey = document.getElementById('inline-api-key-input').value.trim();
            const model = document.getElementById('inline-model-select').value;
            const errorDiv = document.getElementById('inline-api-key-error');
            
            if (!apiKey) {
                errorDiv.textContent = 'Please enter an API key';
                errorDiv.style.display = 'block';
                return;
            }
            
            if (!model) {
                errorDiv.textContent = 'Please select a model';
                errorDiv.style.display = 'block';
                return;
            }
            
            errorDiv.style.display = 'none';
            
            // Send message to VS Code to save the provider settings
            vscode.postMessage({ 
                command: 'saveApiKey', 
                provider: provider,
                apiKey: apiKey,
                model: model
            });
        }
        
        async function fetchModels() {
            const provider = document.getElementById('api-provider').value;
            const apiKey = document.getElementById('api-key-input').value.trim();
            const errorDiv = document.getElementById('api-key-error');
            const loadingDiv = document.getElementById('api-key-loading');
            const modelSelection = document.getElementById('model-selection');
            
            if (!apiKey) {
                errorDiv.textContent = 'Please enter an API key';
                errorDiv.style.display = 'block';
                return;
            }
            
            errorDiv.style.display = 'none';
            loadingDiv.style.display = 'block';
            modelSelection.style.display = 'none';
            
            // Send message to VS Code to fetch models
            vscode.postMessage({ 
                command: 'fetchModels', 
                provider: provider,
                apiKey: apiKey
            });
        }
        
        function displayModels(models) {
            const loadingDiv = document.getElementById('api-key-loading');
            const modelSelection = document.getElementById('model-selection');
            const modelSelect = document.getElementById('model-select');
            const errorDiv = document.getElementById('api-key-error');
            
            loadingDiv.style.display = 'none';
            
            if (!models || models.length === 0) {
                errorDiv.textContent = 'No models found. Check your API key.';
                errorDiv.style.display = 'block';
                return;
            }
            
            // Populate model dropdown
            modelSelect.innerHTML = '<option value="">Select a model...</option>';
            models.forEach(model => {
                const option = document.createElement('option');
                option.value = model;
                option.textContent = model;
                modelSelect.appendChild(option);
            });
            
            modelSelection.style.display = 'block';
            errorDiv.style.display = 'none';
        }
        
        function showModelFetchError(message) {
            const loadingDiv = document.getElementById('api-key-loading');
            const errorDiv = document.getElementById('api-key-error');
            const modelSelection = document.getElementById('model-selection');
            
            loadingDiv.style.display = 'none';
            modelSelection.style.display = 'none';
            errorDiv.textContent = message || 'Failed to fetch models. Check your API key.';
            errorDiv.style.display = 'block';
        }
        
        function saveApiKey() {
            const provider = document.getElementById('api-provider').value;
            const apiKey = document.getElementById('api-key-input').value.trim();
            const model = document.getElementById('model-select').value;
            const errorDiv = document.getElementById('api-key-error');
            
            if (!apiKey) {
                errorDiv.textContent = 'Please enter an API key';
                errorDiv.style.display = 'block';
                return;
            }
            
            if (!model) {
                errorDiv.textContent = 'Please select a model';
                errorDiv.style.display = 'block';
                return;
            }
            
            errorDiv.style.display = 'none';
            
            // Send message to VS Code to save the provider settings
            vscode.postMessage({ 
                command: 'saveApiKey', 
                provider: provider,
                apiKey: apiKey,
                model: model
            });
        }
        
        function updateBalance(creditBalance, plan) {
            const summaryBadge = document.getElementById('summary-token-balance');
            if (summaryBadge && creditBalance !== null && creditBalance !== undefined) {
                summaryBadge.textContent = creditBalance.toLocaleString() + ' credits';
                summaryBadge.style.display = 'inline-block';
                summaryBadge.style.background = creditBalance < 5
                    ? 'var(--vscode-errorForeground)' : 'var(--vscode-badge-background)';
                summaryBadge.style.color = creditBalance < 5
                    ? 'white' : 'var(--vscode-badge-foreground)';
            }
            const balanceBox = document.getElementById('credit-balance-box');
            const balanceVal = document.getElementById('credit-balance-value');
            const planLabel = document.getElementById('credit-plan-label');
            if (balanceVal && creditBalance !== null && creditBalance !== undefined) {
                if (balanceBox) balanceBox.style.display = 'block';
                balanceVal.textContent = creditBalance.toLocaleString();
                balanceVal.style.color = creditBalance < 5
                    ? 'var(--vscode-errorForeground)' : 'var(--vscode-terminal-ansiGreen)';
                if (planLabel && plan) {
                    planLabel.textContent = plan.charAt(0).toUpperCase() + plan.slice(1) + ' plan';
                }
            }
        }

        function updateAuthUI(isAuthenticated, hasApiKey, user, creditBalance, plan) {
            // Update inline token badge next to SUMMARY heading
            const summaryBadge = document.getElementById('summary-token-balance');
            if (summaryBadge) {
                if (isAuthenticated && creditBalance !== null && creditBalance !== undefined) {
                    summaryBadge.textContent = creditBalance.toLocaleString() + ' credits';
                    summaryBadge.style.display = 'inline-block';
                    summaryBadge.style.background = creditBalance < 5
                        ? 'var(--vscode-errorForeground)'
                        : 'var(--vscode-badge-background)';
                    summaryBadge.style.color = creditBalance < 5
                        ? 'white'
                        : 'var(--vscode-badge-foreground)';
                } else {
                    summaryBadge.style.display = 'none';
                }
            }

            // AUTO-CLOSE logic: If we are fully authenticated and have a key, close all popups/overlays
            if (isAuthenticated && hasApiKey) {
                hideInlineAuthRequired();
                hidePanel('account-panel');
                hidePanel('settings-panel');
            } else if (isAuthenticated && !hasApiKey) {
                // If logged in but missing key, make sure the overlay is showing the key side
                showInlineAuthRequired(true, false, false);
            }

            const notLoggedIn = document.getElementById('auth-not-logged-in');
            const noApiKey = document.getElementById('auth-no-api-key');
            const authenticated = document.getElementById('auth-authenticated');

            // Hide all states first
            if (notLoggedIn) notLoggedIn.style.display = 'none';
            if (noApiKey) noApiKey.style.display = 'none';
            if (authenticated) authenticated.style.display = 'none';

            if (!isAuthenticated) {
                // State 1: Not logged in
                if (notLoggedIn) notLoggedIn.style.display = 'block';
            } else if (!hasApiKey) {
                // State 2: Logged in but no API key
                if (noApiKey) noApiKey.style.display = 'block';
                const emailEl = document.getElementById('account-email-no-key');
                if (emailEl && user) {
                    emailEl.textContent = user.email || user.name || 'User';
                }
            } else {
                // State 3: Fully authenticated
                if (authenticated) authenticated.style.display = 'block';
                const emailEl = document.getElementById('account-email');
                if (emailEl && user) {
                    emailEl.textContent = user.email || user.name || 'User';
                }
                // Show credit balance if available
                const balanceBox = document.getElementById('credit-balance-box');
                const balanceVal = document.getElementById('credit-balance-value');
                const planLabel = document.getElementById('credit-plan-label');
                if (balanceBox && balanceVal && creditBalance !== null && creditBalance !== undefined) {
                    balanceBox.style.display = 'block';
                    balanceVal.textContent = creditBalance.toLocaleString();
                    if (planLabel && plan) {
                        planLabel.textContent = plan.charAt(0).toUpperCase() + plan.slice(1) + ' plan';
                    }
                    // Turn red when low
                    balanceVal.style.color = creditBalance < 5
                        ? 'var(--vscode-errorForeground)'
                        : 'var(--vscode-terminal-ansiGreen)';
                }
            }
        }
        
        // Settings functions
        function toggleSetting(key) {
            const el = document.getElementById('toggle-' + key);
            const newValue = !el.classList.contains('active');
            el.classList.toggle('active');
            vscode.postMessage({ command: 'updateSetting', key: key, value: newValue });
        }
        
        function updateNumber(key, value) {
            vscode.postMessage({ command: 'updateSetting', key: key, value: parseInt(value) });
        }
        
        function updateString(key, value) {
            vscode.postMessage({ command: 'updateSetting', key: key, value: value });
        }
        
        function openFullSettings() {
            vscode.postMessage({ command: 'openSettings' });
        }
        
        function applySettings(settings) {
            if (settings.autoValidate) document.getElementById('toggle-autoValidate').classList.add('active');
            if (settings.workspaceLocalOnly) document.getElementById('toggle-workspaceLocalOnly').classList.add('active');
            document.getElementById('input-maxIssues').value = settings.maxIssues;
            document.getElementById('input-workspaceMaxFiles').value = settings.workspaceMaxFiles;
            document.getElementById('select-privacyMode').value = settings.privacyMode;
        }
    </script>
</body>
</html>`;
    }
}
