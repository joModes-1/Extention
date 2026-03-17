import * as vscode from 'vscode';
import * as crypto from 'crypto';
import { DiagnosticsManager } from './diagnostics/DiagnosticsManager';
import { StatusBarManager } from './ui/StatusBarManager';
import { ValidationPanel } from './panel/ValidationPanel';
import { ConfigurationManager } from './config/ConfigurationManager';
import { ValidationClient } from './client/ValidationClient';
import { AuthManager } from './auth/AuthManager';
import { SidebarViewProvider } from './ui/SidebarViewProvider';
import { Issue, ValidationResult } from './types/shared';

// Lazy-loaded components
let validationClient: ValidationClient | undefined;
let diagnosticsManager: DiagnosticsManager | undefined;
let lastValidationResult: unknown = null;
let configManager: ConfigurationManager | undefined;
let isInitialized = false;
let initPromise: Promise<void> | undefined;
let statusBar: StatusBarManager | undefined;
let panel: ValidationPanel | undefined;
let extensionUriForPanel: vscode.Uri | undefined;
let authManager: AuthManager | undefined;

// Timeout utility to prevent hanging
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
    return Promise.race([
        promise,
        new Promise<T>((_, reject) => 
            setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
        )
    ]);
}
let lastValidatedHash: Map<string, string> = new Map();
let validationInProgress = false;
let queuedValidation: (() => Promise<void>) | null = null;

function hashText(text: string): string {
    return crypto.createHash('sha256').update(text).digest('hex');
}

async function runSingleFlight(task: () => Promise<void>): Promise<void> {
    if (validationInProgress) {
        queuedValidation = task;
        return;
    }
    validationInProgress = true;
    try {
        await task();
    } finally {
        validationInProgress = false;
        const nextTask = queuedValidation;
        queuedValidation = null;
        if (nextTask) {
            void runSingleFlight(nextTask);
        }
    }
}

/**
 * Lazy initialization of components
 */
async function ensureInitialized(context: vscode.ExtensionContext): Promise<void> {
    if (isInitialized) {
        return;
    }
    
    // Return existing promise if initialization is in progress
    if (initPromise) {
        return initPromise;
    }
    
    // Wrap initialization with timeout to prevent hanging
    initPromise = withTimeout(
        doInitialize(context),
        30000, // 30 second timeout
        'Extension initialization'
    ).catch((error) => {
        console.error('AI Validator: Initialization timed out or failed:', error);
        // Mark as initialized anyway to prevent repeated attempts
        isInitialized = true;
        // Show error in status bar if available
        if (!statusBar) {
            statusBar = new StatusBarManager();
        }
        statusBar.showLoginPrompt(configManager?.get('apiUrl') as string);
    });
    return initPromise;
}

async function doInitialize(context: vscode.ExtensionContext): Promise<void> {
    try {
        console.log('AI Validator: Starting lazy initialization...');
        
        // Initialize components
        if (!configManager) {
            configManager = new ConfigurationManager();
        }
        const apiUrl = configManager.get('apiUrl') as string;
        
        // Initialize AuthManager and check authentication
        authManager = new AuthManager(context, apiUrl);
        const isAuthenticated = await authManager.isAuthenticated();
        
        if (!validationClient) {
            validationClient = new ValidationClient(configManager);
        }
        
        // If authenticated, set up auth manager for validation client
        if (isAuthenticated) {
            validationClient.setAuthManager(authManager);
        }
        
        diagnosticsManager = new DiagnosticsManager();
        statusBar = new StatusBarManager();
        
        // Update status bar based on auth state
        if (!isAuthenticated) {
            statusBar.showLoginPrompt(apiUrl);
        } else {
            const user = authManager.getCurrentUser();
            statusBar.showAuthenticated(user?.email || 'Ready');
        }
        
        // Defer heavy UI components initialization
        setTimeout(() => {
            if (!panel) {
                panel = new ValidationPanel(context.extensionUri);
            }
            if (configManager && configManager.get('autoValidate')) {
                context.subscriptions.push(
                    vscode.workspace.onDidSaveTextDocument(async (document: vscode.TextDocument) => {
                        await ensureInitialized(context);
                        await validateFile(document);
                    })
                );
            }
        }, 2000);
        
        // Connect to WebSocket in background (non-blocking) only if authenticated
        if (isAuthenticated) {
            setTimeout(() => {
                validationClient?.connectWebSocket();
            }, 500);
        }
        
        isInitialized = true;
        console.log('AI Validator: Initialization complete');
    } catch (error) {
        console.error('AI Validator: Initialization failed', error);
        vscode.window.showErrorMessage('AI Validator failed to initialize properly');
        throw error;
    } finally {
        initPromise = undefined;
    }
}

export function activate(context: vscode.ExtensionContext) {
    try {
        console.log('AI Validator extension activating (fast mode)');
        
        extensionUriForPanel = context.extensionUri;
        
        // Ensure sidebar view provider has a client early (so the view can render immediately)
        if (!configManager) {
            configManager = new ConfigurationManager();
        }
        if (!validationClient) {
            validationClient = new ValidationClient(configManager);
        }

        context.subscriptions.push(
            vscode.window.registerWebviewViewProvider(
                SidebarViewProvider.viewType,
                new SidebarViewProvider(context.extensionUri, validationClient)
            )
        );
        
        // Register URI handler for OAuth callback
        context.subscriptions.push(
            vscode.window.registerUriHandler({
                handleUri(uri: vscode.Uri) {
                    console.log('[AI Validator] Received URI:', uri.toString());
                    
                    if (uri.authority === 'jomodes.villa-code' && uri.path === '/login') {
                        const query = new URLSearchParams(uri.query);
                        const accessToken = query.get('accessToken');
                        const refreshToken = query.get('refreshToken');
                        const email = query.get('email');
                        const userId = query.get('userId');
                        
                        if (accessToken && refreshToken) {
                            // Store tokens
                            context.secrets.store('aiValidator.accessToken', accessToken);
                            context.secrets.store('aiValidator.refreshToken', refreshToken);
                            
                            // Update validation client if initialized
                            if (validationClient && authManager) {
                                validationClient.setAuthManager(authManager);
                            }
                            
                            // Update status bar
                            if (statusBar && email) {
                                statusBar.showAuthenticated(email);
                            }
                            
                            vscode.window.showInformationMessage(`Welcome ${email || 'back'}! AI Validator is now authenticated.`);
                            
                            // Trigger initialization if not done
                            if (!isInitialized && !initPromise) {
                                ensureInitialized(context).catch(console.error);
                            }
                        } else {
                            vscode.window.showErrorMessage('Login failed: Missing tokens from URI');
                        }
                    }
                }
            })
        );
        
        // Start background initialization immediately (non-blocking)
        setTimeout(() => {
            if (!isInitialized && !initPromise) {
                console.log('AI Validator: Starting background preload...');
                ensureInitialized(context).catch(err => 
                    console.error('Background initialization failed:', err)
                );
            }
        }, 0);
        
        // Register commands immediately with lazy initialization
        const commands = [
            vscode.commands.registerCommand('aiValidator.validateSelection', async () => {
                await ensureInitialized(context);
                return validateSelection();
            }),
            vscode.commands.registerCommand('aiValidator.refreshAuth', async () => {
                await ensureInitialized(context);
                return refreshAuthStatus();
            }),
            vscode.commands.registerCommand('aiValidator.validateFile', async () => {
                await ensureInitialized(context);
                return validateFile();
            }),
            vscode.commands.registerCommand('aiValidator.openPanel', async () => {
                await ensureInitialized(context);
                if (!panel) {
                    panel = new ValidationPanel(context.extensionUri);
                }
                panel.show();
            }),
            vscode.commands.registerCommand('aiValidator.debugPanel', async () => {
                await ensureInitialized(context);
                if (!panel) {
                    panel = new ValidationPanel(context.extensionUri);
                }
                panel.show();

                const fakeResult: ValidationResult = {
                    issues: [
                        {
                            id: 'debug-critical',
                            severity: 'critical',
                            message: 'Debug critical issue',
                            source: 'debug',
                            line: 1,
                            column: 1,
                            validator: 'debug',
                            range: { startLine: 1, startCol: 1, endLine: 1, endCol: 1 }
                        },
                        {
                            id: 'debug-major',
                            severity: 'major',
                            message: 'Debug major issue',
                            source: 'debug',
                            line: 2,
                            column: 1,
                            validator: 'debug',
                            range: { startLine: 2, startCol: 1, endLine: 2, endCol: 1 }
                        },
                        {
                            id: 'debug-minor',
                            severity: 'minor',
                            message: 'Debug minor issue',
                            source: 'debug',
                            line: 3,
                            column: 1,
                            validator: 'debug',
                            range: { startLine: 3, startCol: 1, endLine: 3, endCol: 1 }
                        },
                        {
                            id: 'debug-info',
                            severity: 'info',
                            message: 'Debug info issue',
                            source: 'debug',
                            line: 4,
                            column: 1,
                            validator: 'debug',
                            range: { startLine: 4, startCol: 1, endLine: 4, endCol: 1 }
                        }
                    ],
                    rawIssues: [],
                    metadata: {
                        validatorVersion: 'debug',
                        executionTime: 0,
                        validatorsUsed: ['debug']
                    }
                };

                console.log('[AI Validator] debugPanel sending fakeResult:', fakeResult);
                panel.update(fakeResult);
            }),
            vscode.commands.registerCommand('aiValidator.sendFeedback', async (feedback) => {
                await ensureInitialized(context);
                return sendFeedback(feedback);
            }),
            vscode.commands.registerCommand('aiValidator.suppressRule', async (ruleInfo) => {
                await ensureInitialized(context);
                return suppressRule(ruleInfo);
            }),
            vscode.commands.registerCommand('aiValidator.configure', async () => {
                await ensureInitialized(context);
                return configure();
            }),
            vscode.commands.registerCommand('aiValidator.login', async () => {
                await ensureInitialized(context);
                if (!authManager) {
                    vscode.window.showErrorMessage('Extension not initialized');
                    return;
                }
                // Check if already logged in
                const isAuthenticated = await authManager.isAuthenticated();
                if (isAuthenticated) {
                    const user = authManager.getCurrentUser();
                    vscode.window.showInformationMessage(`Already logged in as ${user?.email || 'user'}`);
                    return;
                }
                // Open browser login
                return refreshAuthStatus();
            }),
            vscode.commands.registerCommand('aiValidator.logout', async () => {
                await ensureInitialized(context);
                if (!authManager) {
                    vscode.window.showErrorMessage('Extension not initialized');
                    return;
                }
                await authManager.logout();
                validationClient?.clearAuthManager();
                statusBar?.showLoginPrompt(configManager?.get('apiUrl') as string);
            })
        ];
        
        commands.forEach(cmd => context.subscriptions.push(cmd));
        
        // Quick activation complete
        console.log('AI Validator extension activated (commands registered)');
        
        // No fix/auto-fix providers are registered (read-only validation mode)
    } catch (error) {
        console.error('AI Validator: Activation failed:', error);
        vscode.window.showErrorMessage(`Villa Code failed to activate: ${error}`);
    }
}

async function validateSelection() {
    if (!validationClient || !diagnosticsManager || !statusBar) {
        vscode.window.showErrorMessage('Extension not fully initialized yet');
        return;
    }
    
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
        vscode.window.showWarningMessage('No active editor');
        return;
    }
    
    const document = editor.document;
    const content = document.getText();
    const fileName = document.fileName;
    const language = document.languageId;
    
    // Get selection if any
    const selection = editor.selection;
    let validationContent = content;
    let selectionRanges: Array<{start: number; end: number}> | undefined;
    let validationScope: 'full_file' | 'selection' = 'full_file';
    let selectionLineRange: { startLine: number; endLine: number } | undefined;
    
    if (!selection.isEmpty) {
        validationContent = document.getText(selection);
        validationScope = 'selection';
        selectionRanges = [{
            start: document.offsetAt(selection.start),
            end: document.offsetAt(selection.end)
        }];
        selectionLineRange = {
            startLine: selection.start.line + 1,
            endLine: selection.end.line + 1
        };
    }
    
    statusBar.update('Validating...', true);
    
    try {
        const result = await validationClient.validateSync({
            content: validationContent,
            fileName,
            language,
            preferences: {
                maxIssues: configManager?.get('maxIssues') as number || 100,
                privacyMode: configManager?.get('privacyMode') as string || 'local-first',
                skipArchitectural: true
            },
            validationScope,
            selectionLineRange,
            selectionRanges
        });
        
        if (result) {
            // Store the validation result for Apply Fix and Dismiss buttons
            lastValidationResult = result;
            
            diagnosticsManager.setDiagnostics(document.uri, result.issues || []);
            
            if (panel) {
                panel.update(result);
            }
            
            const issueCount = result.issues?.length || 0;
            if (issueCount === 0) {
                statusBar.update('✓ No issues', false);
                vscode.window.showInformationMessage('No issues found');
            } else {
                const counts = result.issues.reduce(
                    (acc: {critical: number; major: number; minor: number}, issue: {severity?: string}) => {
                        switch (issue.severity) {
                            case 'critical': acc.critical += 1; break;
                            case 'major': acc.major += 1; break;
                            case 'minor': acc.minor += 1; break;
                        }
                        return acc;
                    },
                    { critical: 0, major: 0, minor: 0 }
                );
                const summary = `Found ${counts.critical} critical, ${counts.major} major, ${counts.minor} minor issues`;
                
                if (counts.critical > 0) {
                    vscode.window.showErrorMessage(summary);
                } else if (counts.major > 0) {
                    vscode.window.showWarningMessage(summary);
                } else {
                    vscode.window.showInformationMessage(summary);
                }
                
                statusBar.update(`${result.issues.length} issues found`, false);
            }
        }
    } catch (error: any) {
        // Better error handling with specific messages
        let errorMessage = 'Validation failed';
        
        if (error?.status === 429) {
            const waitMs = Number(error?.retryAfterMs) || 0;
            const waitSeconds = waitMs > 0 ? Math.ceil(waitMs / 1000) : undefined;
            errorMessage = waitSeconds
                ? `Rate limit exceeded. Try again in ${waitSeconds}s.`
                : 'Rate limit exceeded. Please try again later.';
        }
        
        if (error.code === 'ECONNREFUSED') {
            errorMessage = 'Cannot connect to API server. Please ensure the server is running on ' + (configManager?.get('apiUrl') as string || 'http://localhost:3000');
        } else if (error.response) {
            // The request was made and the server responded with error
            const status = error.response.status;
            const data = error.response.data;
            
            if (status === 401) {
                errorMessage = 'Session expired or account deleted. Please login again.';
                // Auto-logout when 401 received
                if (authManager) {
                    await authManager.logout();
                    validationClient?.clearAuthManager();
                    statusBar?.showLoginPrompt(configManager?.get('apiUrl') as string);
                }
            } else if (status === 429) {
                errorMessage = 'Rate limit exceeded. Please try again later.';
            } else if (data?.error?.message) {
                errorMessage = `Server error: ${data.error.message}`;
            } else {
                errorMessage = `Server error (${status}): ${error.message}`;
            }
        } else if (error.request) {
            // Request was made but no response
            errorMessage = 'No response from server. Check your network connection and server status.';
        } else {
            // Something else happened
            errorMessage = `Validation error: ${error.message}`;
        }
        
        vscode.window.showErrorMessage(errorMessage);
        console.error('[AI Validator] Validation error:', error);
        statusBar.update('Error', false);
    }
}

async function validateFile(targetDocument?: vscode.TextDocument) {
    if (!validationClient || !diagnosticsManager || !statusBar) {
        vscode.window.showErrorMessage('Extension not fully initialized yet');
        return;
    }
    
    const editor = vscode.window.activeTextEditor;
    const document = targetDocument ?? editor?.document;
    if (!document) {
        vscode.window.showWarningMessage('No active editor');
        return;
    }

    const content = document.getText();
    const filePath = document.fileName;
    const contentHash = hashText(content);
    if (lastValidatedHash.get(filePath) === contentHash) {
        return;
    }
    
    statusBar.update('Validating...', true);

    try {
        await runSingleFlight(async () => {
            const result = await validationClient!.validateSync({
                content,
                fileName: filePath,
                language: document.languageId,
                preferences: {
                    maxIssues: configManager?.get('maxIssues') as number || 100,
                    privacyMode: configManager?.get('privacyMode') as string || 'local-first',
                    skipArchitectural: true
                }
            });

            // Check if result and issues exist
            if (!result || !result.issues) {
                vscode.window.showWarningMessage('No validation results received');
                statusBar!.update('No issues', false);
                return;
            }

            lastValidatedHash.set(filePath, contentHash);
            
            // Store the validation result for Apply Fix and Dismiss buttons
            lastValidationResult = result;

            // Update diagnostics to show squiggly lines in editor
            diagnosticsManager!.setDiagnostics(document.uri, result.issues);
            
            // Always create/update and show panel with results
            if (!panel) {
                panel = new ValidationPanel(extensionUriForPanel ?? vscode.Uri.file(process.cwd()));
            }
            panel.update(result);
            panel.show();
            
            // Show a message about the results
            const fixableCount = result.issues.filter((i: {suggestedFix?: unknown}) => i.suggestedFix).length;
            if (fixableCount > 0) {
                vscode.window.showInformationMessage(
                    `Found ${result.issues.length} issues (${fixableCount} fixable). Use 'Open Validation Panel' to see details.`,
                    'Open Panel'
                ).then(selection => {
                    if (selection === 'Open Panel') {
                        vscode.commands.executeCommand('aiValidator.openPanel');
                    }
                });
            }
            
            statusBar!.update(`${result.issues.length} issues found`);
        });
    } catch (error: any) {
        // Better error handling with specific messages
        let errorMessage = 'Validation failed';
        
        if (error.code === 'ECONNREFUSED') {
            errorMessage = 'Cannot connect to API server. Please ensure the server is running on ' + (configManager?.get('apiUrl') as string || 'http://localhost:3000');
        } else if (error.response) {
            // The request was made and the server responded with error
            const status = error.response.status;
            const data = error.response.data;
            
            if (status === 401) {
                errorMessage = 'Session expired or account deleted. Please login again.';
                // Auto-logout when 401 received
                if (authManager) {
                    await authManager.logout();
                    validationClient?.clearAuthManager();
                    statusBar?.showLoginPrompt(configManager?.get('apiUrl') as string);
                }
            } else if (status === 429) {
                errorMessage = 'Rate limit exceeded. Please try again later.';
            } else if (data?.error?.message) {
                errorMessage = `Server error: ${data.error.message}`;
            } else {
                errorMessage = `Server error (${status}): ${error.message}`;
            }
        } else if (error.request) {
            // Request was made but no response
            errorMessage = 'No response from server. Check your network connection and server status.';
        } else {
            // Something else happened
            errorMessage = `Validation error: ${error.message}`;
        }
        
        vscode.window.showErrorMessage(errorMessage);
        console.error('[AI Validator] Validation error:', error);
        statusBar.update('Error', false);
    }
}

async function configure() {
    const config = vscode.workspace.getConfiguration('aiValidator');
    
    const items = [
        {
            label: 'Set API Key',
            description: 'Configure your AI Validator API key',
            action: async () => {
                const apiKey = await vscode.window.showInputBox({
                    prompt: 'Enter your API key',
                    password: true,
                    value: config.get('apiKey') as string
                });
                
                if (apiKey) {
                    await config.update('apiKey', apiKey, vscode.ConfigurationTarget.Global);
                    vscode.window.showInformationMessage('API key updated');
                }
            }
        },
        {
            label: 'Privacy Mode',
            description: 'Configure privacy settings',
            action: async () => {
                const mode = await vscode.window.showQuickPick([
                    'local-only',
                    'third-party-allowed',
                    'enterprise'
                ], {
                    placeHolder: 'Select privacy mode'
                });
                
                if (mode) {
                    await config.update('privacyMode', mode, vscode.ConfigurationTarget.Global);
                    vscode.window.showInformationMessage(`Privacy mode set to ${mode}`);
                }
            }
        },
        {
            label: 'Auto Validate',
            description: 'Toggle automatic validation on save',
            action: async () => {
                const current = config.get('autoValidate') as boolean;
                await config.update('autoValidate', !current, vscode.ConfigurationTarget.Global);
                vscode.window.showInformationMessage(`Auto validate ${!current ? 'enabled' : 'disabled'}`);
            }
        }
    ];
    
    const selected = await vscode.window.showQuickPick(items, {
        placeHolder: 'Select configuration option'
    });
    
    if (selected) {
        await selected.action();
    }
}

async function sendFeedback(feedback: { issueId: string; accepted: boolean }) {
    try {
        await validationClient?.sendFeedback(feedback);
        vscode.window.showInformationMessage('Feedback sent successfully');
    } catch (error) {
        console.error('Failed to send feedback:', error);
        vscode.window.showErrorMessage('Failed to send feedback');
    }
}

async function refreshAuthStatus() {
    if (!authManager || !statusBar || !configManager) {
        vscode.window.showErrorMessage('Extension not initialized');
        return;
    }
    
    const isAuthenticated = await authManager.isAuthenticated();
    const apiUrl = configManager.get('apiUrl') as string || 'http://localhost:3000';
    
    if (isAuthenticated) {
        const token = await authManager.getAccessToken();
        if (token && validationClient) {
            validationClient.setAuthManager(authManager);
        }
        const user = authManager.getCurrentUser();
        statusBar.showAuthenticated(user?.email || 'Ready');
        vscode.window.showInformationMessage(`Authenticated as ${user?.email || 'user'}`);
    } else {
        // Not authenticated - open browser with IDE redirect
        // Check config for explicit dashboard URL, else derive from apiUrl
        const explicitDashboardUrl = configManager?.get('dashboardUrl') as string;
        const isProduction = apiUrl.includes('render.com') || apiUrl.includes('vercel.app');
        const dashboardUrl = explicitDashboardUrl || (isProduction 
            ? (configManager?.get('productionDashboardUrl') as string || apiUrl.replace(':3000', ':3002'))
            : apiUrl.replace(':3000', ':3002'));
        
        // Use VS Code's uriScheme which gives correct protocol for VS Code/Cursor/Windsurf
        const protocol = vscode.env.uriScheme; // 'vscode', 'cursor', or 'windsurf'
        const redirectUri = encodeURIComponent(`${protocol}://jomodes.villa-code/login`);
        
        vscode.env.openExternal(vscode.Uri.parse(`${dashboardUrl}/login?ide=${protocol}&redirect=${redirectUri}`));
        vscode.window.showInformationMessage(`Opening browser to login. ${vscode.env.appName} will open automatically after login.`);
    }
}

async function suppressRule(ruleInfo: { ruleId?: string; source: string }) {
    try {
        const config = vscode.workspace.getConfiguration('aiValidator');
        const suppressedRules = config.get('suppressedRules', []) as string[];
        const ruleToSuppress = ruleInfo.ruleId || ruleInfo.source;
        
        if (!suppressedRules.includes(ruleToSuppress)) {
            suppressedRules.push(ruleToSuppress);
            await config.update('suppressedRules', suppressedRules, vscode.ConfigurationTarget.Global);
            vscode.window.showInformationMessage(`Rule ${ruleToSuppress} suppressed`);
        }
    } catch (error) {
        console.error('Failed to suppress rule:', error);
        vscode.window.showErrorMessage('Failed to suppress rule');
    }
}

export function deactivate() {
    authManager?.dispose();
    diagnosticsManager?.dispose();
    panel?.dispose();
    statusBar?.dispose();
    validationClient?.disconnectWebSocket();
}
