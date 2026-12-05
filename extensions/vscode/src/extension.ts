import * as vscode from 'vscode';

import * as crypto from 'crypto';

import * as path from 'path';

import * as fs from 'fs';

import EventSource from 'eventsource';

import { DiagnosticsManager } from './diagnostics/DiagnosticsManager';

import { StatusBarManager } from './ui/StatusBarManager';

import { ValidationPanel } from './panel/ValidationPanel';

import { ConfigurationManager } from './config/ConfigurationManager';

import { ValidationClient } from './client/ValidationClient';

import { AuthManager } from './auth/AuthManager';

import * as secretsManager from './auth/SecretsManager';

import { SidebarViewProvider } from './ui/SidebarViewProvider';

import { ClineIncrementalValidator } from './incremental/ClineIncrementalValidator';

import { Issue, ValidationResult } from './types/shared';

import { ExtensionMemoryManager } from './memory/ExtensionMemoryManager';
import { InlineDiffProvider } from './providers/InlineDiffProvider';

import { QuickFixProvider } from './quickFix/quickFixProvider';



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

let sidebarProvider: SidebarViewProvider | undefined;

let clineIncrementalValidator: ClineIncrementalValidator | undefined;

let memoryManager: ExtensionMemoryManager | undefined;
let inlineDiffProvider: InlineDiffProvider | undefined;

let extensionContext: vscode.ExtensionContext | undefined;

let lastKnownCreditBalance: number | null = null;



// Streaming validation state flags (prevent duplicate clicks)

let isDiscoveryRunning = false;

let isValidationRunning = false;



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

let queuedValidations: Array<() => Promise<void>> = [];

const MAX_QUEUE_SIZE = 10;



function hashText(text: string): string {

    return crypto.createHash('sha256').update(text).digest('hex');

}



/**

 * Check if user is authenticated and has API key.

 * If not, opens the sidebar account panel and returns false.

 */

async function requireAuthAndApiKey(): Promise<boolean> {
    console.log('[VillaExtension] requireAuthAndApiKey() called');

    if (!authManager || !configManager) {
        console.log('[VillaExtension] authManager or configManager not initialized');
        vscode.window.showErrorMessage('Extension not fully initialized yet');
        return false;
    }

    const isAuthenticated = await authManager.isAuthenticated();
    const hasApiKey = configManager.isConfigured();

    if (!isAuthenticated) {
        console.log('[VillaExtension] Not authenticated, showing login side');
        sidebarProvider?.showInlineAuthRequired(false, false, false);
        return false;
    }

    // Kick off a balance fetch in the background — never block the validate click on it.
    // The sidebar polls every 30s and updates lastKnownCreditBalance via callback.
    if (lastKnownCreditBalance === null) {
        void (async () => {
            try {
                const token = await authManager!.ensureValidToken();
                if (!token) return;
                const apiUrl = ((configManager!.get('apiUrl') as string) || 'https://extention-4ky7.onrender.com').replace(/\/$/, '');
                const ctrl = new AbortController();
                setTimeout(() => ctrl.abort(), 5000);
                const resp = await fetch(`${apiUrl}/api/v1/usage/credits`, {
                    headers: { 'Authorization': `Bearer ${token}` },
                    signal: ctrl.signal
                });
                if (resp.ok) {
                    const json = await resp.json();
                    lastKnownCreditBalance = json.data?.creditBalance ?? null;
                    console.log(`[VillaExtension] Background credit balance fetch: ${lastKnownCreditBalance}`);
                }
            } catch {
                // Non-critical
            }
        })();
    }

    console.log(`[VillaExtension] Auth check: isAuthenticated=${isAuthenticated}, hasApiKey=${hasApiKey}, creditBalance=${lastKnownCreditBalance}`);

    // Block if credits are exhausted (0 or negative)
    if (lastKnownCreditBalance !== null && lastKnownCreditBalance <= 0) {
        console.log('[VillaExtension] Credits exhausted, showing upgrade prompt');
        sidebarProvider?.showInlineAuthRequired(true, true, true);
        return false;
    }

    console.log('[VillaExtension] Auth check passed');
    return true;
}



async function runSingleFlight(task: () => Promise<void>): Promise<void> {

    if (validationInProgress) {

        if (queuedValidations.length < MAX_QUEUE_SIZE) {

            queuedValidations.push(task);

        } else {

            vscode.window.showWarningMessage('Validation queue is full. Please wait for current validation to complete.');

        }

        // throw so the caller's catch block can reset the status bar
        throw new Error('Validation already in progress');

    }

    validationInProgress = true;

    // Safety valve: never stay stuck indefinitely. MUST be longer than the
    // ValidationClient wait timeout (TIMEOUT_MS = 10 min) — otherwise this fires
    // mid-validation, flips validationInProgress back to false, and a second
    // request for the SAME file slips through while the first is still running
    // (the duplicate validation + double token charge we saw in the logs). The
    // real `finally` block below normally clears the flag well before this.
    const stuckTimer = setTimeout(() => {
        validationInProgress = false;
        queuedValidations = [];
    }, 11 * 60 * 1000);

    try {

        await task();

    } finally {

        clearTimeout(stuckTimer);
        validationInProgress = false;

        const nextTask = queuedValidations.shift();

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

    

    // FIX: Atomic check - prevent race condition on initPromise

    if (initPromise) {

        await initPromise;

        return;

    }

    

    // Create initialization promise with proper error handling

    const initExecution = async () => {

        try {

            await doInitialize(context);

            isInitialized = true;

        } catch (error: any) {

            console.error('AI Validator: Initialization failed:', error);

            // FIX: Don't mark as initialized on failure, allow retry

            isInitialized = false;

            if (!statusBar) {

                statusBar = new StatusBarManager();

            }

            const apiUrl = (configManager?.get('apiUrl') as string) || 'https://extention-4ky7.onrender.com';

            statusBar.showLoginPrompt(apiUrl);

            throw error; // Re-throw so callers know init failed

        } finally {

            // Clear promise after completion (success or failure)

            initPromise = undefined;

        }

    };

    

    // Wrap with timeout

    initPromise = withTimeout(

        initExecution(),

        30000,

        'Extension initialization'

    );

    

    await initPromise;

}



async function doInitialize(context: vscode.ExtensionContext): Promise<void> {

    try {

        console.log('AI Validator: Starting lazy initialization...');

        

        // Initialize components

        if (!configManager) {

            configManager = new ConfigurationManager();

        }

        const apiUrl = configManager.get('apiUrl') as string;

        

        console.log('AI Validator: Initializing components with API URL:', apiUrl);

        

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

        clineIncrementalValidator = new ClineIncrementalValidator(diagnosticsManager.getCollection(), context);

        memoryManager = new ExtensionMemoryManager(context);

        

        // Ensure sidebar is registered early if not already

        if (!sidebarProvider) {

            console.log('AI Validator: Registering sidebar provider during initialization');

            sidebarProvider = new SidebarViewProvider(context.extensionUri, validationClient, authManager, (balance) => { lastKnownCreditBalance = balance; panel?.updateTokenBalance(balance); }, context.globalState);
            sidebarProvider.setInlineDiff(() => inlineDiffProvider);

            context.subscriptions.push(

                vscode.window.registerWebviewViewProvider(

                    SidebarViewProvider.viewType,

                    sidebarProvider,

                    // Keep the chat/panel DOM alive when the view is hidden (user switches to
                    // Explorer / another extension) so the conversation and any running scan
                    // don't get wiped and reset to the empty "start" state on return.
                    { webviewOptions: { retainContextWhenHidden: true } }

                )

            );

        }

        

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

            context.subscriptions.push(

                vscode.workspace.onDidSaveTextDocument(async (document: vscode.TextDocument) => {

                    await ensureInitialized(context);

                    const enabled = Boolean(configManager?.get('autoValidate'));

                    if (!enabled) {

                        return;

                    }

                    await validateFile(document, { appendToHistory: true });

                })

            );

        }, 2000);

        

        // Connect to WebSocket in background (non-blocking) only if authenticated

        if (isAuthenticated) {

            setTimeout(async () => {

                try {

                    await validationClient?.connectWebSocket();

                } catch (e) {

                    console.error('[AI Validator] WebSocket connection failed:', e);

                }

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



async function validateCustomFiles(filePaths: string) {

    if (!await requireAuthAndApiKey()) return;

    if (!validationClient || !diagnosticsManager || !statusBar) {

        vscode.window.showErrorMessage('Extension not fully initialized yet');

        return;

    }



    const vc = validationClient;

    const dm = diagnosticsManager;

    const sb = statusBar;



    const paths = filePaths.split(',').map(p => p.trim()).filter(p => p.length > 0);

    if (paths.length === 0) {

        vscode.window.showWarningMessage('No file paths provided');

        return;

    }



    const aggregatedIssues: Issue[] = [];

    let validatedCount = 0;



    await vscode.window.withProgress(

        {

            location: vscode.ProgressLocation.Notification,

            title: 'AI Validator: Validate Custom Files',

            cancellable: true

        },

        async (progress, token) => {

            const total = paths.length;

            sb.update(`Validating files... 0/${total}`, true);

            progress.report({ message: `Validated 0 / ${total}` });



    // Prepare files for batch validation
    const filesToValidate: Array<{ content: string; fileName: string; language: string }> = [];
    const notFound: string[] = [];
    const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

    for (const filePath of paths) {
        if (token.isCancellationRequested) break;

        // 1) Try the path exactly as given (absolute, or relative to the workspace root).
        let fullPath: string | null = null;
        if (path.isAbsolute(filePath)) {
            if (filePath.includes('..')) { console.warn(`[AI Validator] Path traversal blocked: ${filePath}`); continue; }
            const norm = path.normalize(filePath);
            if (fs.existsSync(norm)) fullPath = norm;
        } else {
            const base = workspaceRoot || process.cwd();
            const resolved = path.resolve(base, filePath);
            const resolvedWorkspace = path.resolve(base);
            if (!resolved.startsWith(resolvedWorkspace + path.sep) && resolved !== resolvedWorkspace) {
                console.warn(`[AI Validator] Relative path traversal blocked: ${filePath}`);
                continue;
            }
            if (fs.existsSync(resolved)) fullPath = resolved;
        }

        // 2) Fallback: not at that location — search the workspace for a file whose path
        //    ends with what was pasted (handles paths that are correct but nested deeper,
        //    e.g. "app/Http/Middleware/SetTenantContext.php" living under a service folder).
        if (!fullPath && workspaceRoot) {
            const rel = filePath.replace(/^[A-Za-z]:[\\/]/, '').replace(/\\/g, '/').replace(/^\.?\/+/, '');
            try {
                const matches = await vscode.workspace.findFiles(`**/${rel}`, '**/{node_modules,vendor,dist,.next,.nuxt,.git}/**', 5);
                if (matches.length >= 1) {
                    fullPath = matches[0].fsPath;
                    if (matches.length > 1) console.warn(`[AI Validator] "${filePath}" matched ${matches.length} files; using ${fullPath}`);
                }
            } catch { /* ignore */ }
        }

        if (!fullPath) { notFound.push(filePath); continue; }

        try {
            const content = fs.readFileSync(fullPath, 'utf-8');
            const ext = path.extname(fullPath).slice(1);
            const languageId = ext === 'ts' ? 'typescript' : ext === 'tsx' ? 'typescriptreact' : ext === 'js' ? 'javascript' : ext === 'jsx' ? 'javascriptreact' : ext === 'py' ? 'python' : ext;

            filesToValidate.push({ content, fileName: fullPath, language: languageId });
        } catch (fileError) {
            console.warn('[AI Validator] Failed to read file:', fullPath, fileError);
            notFound.push(filePath);
        }
    }

    if (notFound.length > 0) {
        vscode.window.showWarningMessage(
            `AI Validator: ${notFound.length} file(s) not found in the workspace and skipped: ${notFound.slice(0, 4).join(', ')}${notFound.length > 4 ? ` (+${notFound.length - 4} more)` : ''}. Check the path, or paste it relative to the workspace.`
        );
    }

    if (filesToValidate.length === 0) {
        sb.update('Ready', false);
        vscode.window.showErrorMessage('AI Validator: none of the pasted files were found in the workspace. Nothing to validate.');
        return;
    }

    try {
        sb.update(`Validating ${filesToValidate.length} files...`, true);

        // Stream results per file: as each file finishes, set its diagnostics and
        // push it into the sidebar immediately — so you see findings appear file
        // by file instead of waiting for the whole batch to complete.
        await vc.validateMultiFile(filesToValidate, {
            onFileComplete: ({ fileName, issues, error, completed, total: t }) => {
                if (error) {
                    console.warn(`[AI Validator] ${fileName} failed: ${error}`);
                } else if (issues.length > 0) {
                    const tagged = issues.map((i: any) => ({ ...i, fileName: i?.fileName || fileName }));
                    aggregatedIssues.push(...(tagged as any));
                    dm.setDiagnostics(vscode.Uri.file(fileName), tagged as any);
                    // Push the running aggregate to the sidebar so it updates live.
                    sidebarProvider?.update(
                        { issues: aggregatedIssues, rawIssues: [], metadata: { validatorVersion: '1.0', executionTime: 0, validatorsUsed: ['ai-validator'] } },
                        { appendToHistory: true }
                    );
                }
                validatedCount = completed;
                sb.update(`Validating files... ${completed}/${t}`, true);
                progress.report({ message: `Validated ${completed} / ${t}` });
            }
        });
    } catch (err) {
        console.error('[AI Validator] Batch validation failed', err);
        vscode.window.showErrorMessage('Batch validation failed. Please try again.');
    }

        }

    );



    if (aggregatedIssues.length > 0) {

        sidebarProvider?.update({ issues: aggregatedIssues, rawIssues: [], metadata: { validatorVersion: '1.0', executionTime: 0, validatorsUsed: ['ai-validator'] } }, { appendToHistory: true });

    }



    const count = aggregatedIssues.length;

    if (count === 0) {

        sb.update('✓ No issues', false);

        vscode.window.showInformationMessage(`Validated ${validatedCount} files. No issues found.`);

    } else {

        sb.update(`${count} issues found`, false);

        vscode.window.showInformationMessage(`Validated ${validatedCount} files. Found ${count} issues.`);

    }

}



let _activated = false;

export async function activate(context: vscode.ExtensionContext) {

    if (_activated) {
        console.log('AI Validator: already activated, skipping duplicate activation');
        return;
    }
    _activated = true;

    try {

        extensionContext = context;

        // Load both API keys from SecretStorage (and migrate any legacy values
        // out of the visible Settings UI on first run). Awaiting this here means
        // every later reader sees the cached values immediately — no races.
        await secretsManager.initialize(context);

        console.log('AI Validator extension activating (fast mode)');

        

        extensionUriForPanel = context.extensionUri;

        // Cursor-style review of engine edits: green new lines, Accept / Reject per change.
        // /fix hands it the files it changed (SidebarViewProvider.chatRunFix).
        if (!inlineDiffProvider) {
            inlineDiffProvider = new InlineDiffProvider();
            context.subscriptions.push(inlineDiffProvider);
        }

        // Ensure sidebar view provider has a client early (so the view can render immediately)

        if (!configManager) {

            configManager = new ConfigurationManager();

        }

        if (!validationClient) {

            validationClient = new ValidationClient(configManager);

        }



        // Register sidebar view provider with auth manager

        if (!authManager) {

            authManager = new AuthManager(context, configManager.get('apiUrl') as string);

        }

        if (!sidebarProvider) {

            console.log('AI Validator: Registering sidebar provider in activate');

            sidebarProvider = new SidebarViewProvider(context.extensionUri, validationClient, authManager, (balance) => { lastKnownCreditBalance = balance; panel?.updateTokenBalance(balance); }, context.globalState);
            sidebarProvider.setInlineDiff(() => inlineDiffProvider);

            context.subscriptions.push(

                vscode.window.registerWebviewViewProvider(

                    SidebarViewProvider.viewType,

                    sidebarProvider,

                    // Keep the chat/panel DOM alive when the view is hidden (user switches to
                    // Explorer / another extension) so the conversation and any running scan
                    // don't get wiped and reset to the empty "start" state on return.
                    { webviewOptions: { retainContextWhenHidden: true } }

                )

            );

        }

        

        // Register URI handler for OAuth callback

        context.subscriptions.push(

            vscode.window.registerUriHandler({

                async handleUri(uri: vscode.Uri) {

                    console.log('[AI Validator] Received URI:', uri.toString());

                    

                    if (uri.authority === 'ai-validator.villa-code' && uri.path === '/login') {

                        // Some browsers double-encode custom protocol URIs, turning '=' into
                        // '%3D' and '&' into '%26'. Detect and fix that before parsing.
                        let query = new URLSearchParams(uri.query);
                        if (!query.get('accessToken') && uri.query.includes('%3D')) {
                            try {
                                query = new URLSearchParams(decodeURIComponent(uri.query));
                            } catch {
                                // Keep original if decode fails
                            }
                        }

                        const accessToken = query.get('accessToken');

                        const refreshToken = query.get('refreshToken');

                        const email = query.get('email');

                        const userId = query.get('userId');

                        

                        if (accessToken && refreshToken) {

                            // SECURITY: Validate JWT format and structure before storing

                            const isValidJWT = (token: string): boolean => {

                                // Check JWT structure: header.payload.signature

                                const parts = token.split('.');

                                if (parts.length !== 3) return false;

                                

                                const [header, payload, signature] = parts;

                                

                                // Check each part is non-empty Base64URL encoded

                                const base64UrlPattern = /^[A-Za-z0-9_-]+$/;

                                if (!header || !payload || !signature) return false;

                                if (!base64UrlPattern.test(header) || !base64UrlPattern.test(payload)) return false;

                                

                                // Try to decode and validate header structure

                                try {

                                    const decodedHeader = JSON.parse(Buffer.from(header, 'base64url').toString());
                                    // Validate header has required JWT fields (alg)
                                    // typ is optional in many JWT implementations
                                    if (!decodedHeader.alg || typeof decodedHeader.alg !== 'string') return false;
                                } catch {

                                    return false; // Invalid Base64 or JSON

                                }

                                

                                // Try to decode payload to check expiration

                                try {

                                    const decodedPayload = JSON.parse(Buffer.from(payload, 'base64url').toString());

                                    // Check if token is expired

                                    if (decodedPayload.exp && typeof decodedPayload.exp === 'number') {

                                        const now = Math.floor(Date.now() / 1000);

                                        if (decodedPayload.exp < now) {

                                            console.log('[AI Validator] Token expired');

                                            return false;

                                        }

                                    }

                                } catch {

                                    return false; // Invalid Base64 or JSON

                                }

                                

                                return true;

                            };

                            

                            if (!isValidJWT(accessToken) || !isValidJWT(refreshToken)) {

                                vscode.window.showErrorMessage('Login failed: Invalid or expired token');

                                return;

                            }

                            

                            // Store tokens securely

                            await context.secrets.store('aiValidator.accessToken', accessToken);

                            await context.secrets.store('aiValidator.refreshToken', refreshToken);

                            // Bind this machine to the account — blocks a second account logging in
                            // on the same device. Non-fatal: if the call fails we still let the
                            // user in; the binding will be retried on the next login.
                            try {
                                const bindApiUrl = (configManager?.get('apiUrl') as string || 'http://localhost:3000').replace(/\/$/, '');
                                const bindResp = await fetch(`${bindApiUrl}/api/v1/auth/bind-machine`, {
                                    method: 'POST',
                                    headers: {
                                        'Content-Type': 'application/json',
                                        'Authorization': `Bearer ${accessToken}`
                                    },
                                    body: JSON.stringify({ machineId: vscode.env.machineId })
                                });
                                if (!bindResp.ok) {
                                    const bindData = await bindResp.json().catch(() => null);
                                    const code = bindData?.error?.code;
                                    if (code === 'MACHINE_MISMATCH' || code === 'MACHINE_ALREADY_REGISTERED') {
                                        // Revoke stored tokens — this account can't be used on this machine
                                        await context.secrets.delete('aiValidator.accessToken');
                                        await context.secrets.delete('aiValidator.refreshToken');
                                        vscode.window.showErrorMessage(bindData?.error?.message || 'This account is already linked to a different device.');
                                        return;
                                    }
                                }
                            } catch (bindErr) {
                                console.error('[AI Validator] bind-machine failed (non-fatal):', bindErr);
                            }

                            // Update validation client if initialized

                            if (validationClient && authManager) {

                                validationClient.setAuthManager(authManager);

                            }



                            // Update status bar

                            if (statusBar && email) {

                                statusBar.showAuthenticated(email);

                            }

                            // Refresh sidebar auth state so validate buttons become active
                            if (sidebarProvider) {
                                const authedUser = email ? { email } : null;
                                const hasApiKey = secretsManager.getApiKey().length > 0;
                                sidebarProvider.updateAuthState(true, hasApiKey, authedUser);
                            }

                            vscode.window.showInformationMessage(`Welcome ${email || 'back'}! AI Validator is now authenticated.`);

                            

                            // Trigger initialization if not done

                            if (!isInitialized && !initPromise) {

                                ensureInitialized(context).catch(console.error);

                            }

                        } else {

                            // URI arrived without tokens — this is normal for cancelled
                            // browser logins or mis-fired redirects. Just log it silently;
                            // the user can try again without seeing a scary error.
                            console.log('[AI Validator] URI callback received without tokens — ignoring (likely cancelled login)');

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

                if (!vscode.window.activeTextEditor) {
                    vscode.window.showInformationMessage('Open a code file first, then click Validate File.');
                    return;
                }

                await ensureInitialized(context);

                return validateFile();

            }),

            vscode.commands.registerCommand('aiValidator.validateWorkspace', async () => {

                await ensureInitialized(context);

                return validateWorkspace();

            }),

            // Review a specific document WITHOUT requiring an active editor. This is the
            // CLI-faithful path the Chat panel uses: it picks/opens a file itself and
            // submits its contents to the API directly. No "open a file first" warning.
            vscode.commands.registerCommand('aiValidator.validateDocument', async (document: vscode.TextDocument) => {

                if (!document) {
                    vscode.window.showWarningMessage('No document provided to validate');
                    return;
                }

                await ensureInitialized(context);

                return validateFile(document, { appendToHistory: true });

            }),

            vscode.commands.registerCommand('aiValidator.validateCustomFiles', async (filePaths: string) => {

                await ensureInitialized(context);

                return validateCustomFiles(filePaths);

            }),

            vscode.commands.registerCommand('aiValidator.openPanel', async () => {

                await ensureInitialized(context);

                sidebarProvider?.show(false);

            }),

            vscode.commands.registerCommand('aiValidator.debugPanel', async () => {

                await ensureInitialized(context);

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

                sidebarProvider?.update(fakeResult, { appendToHistory: false });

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

            }),

            vscode.commands.registerCommand('aiValidator.signup', async () => {

                await ensureInitialized(context);

                if (!authManager || !configManager) {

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

                // Open browser signup with OAuth redirect
                const apiUrl = configManager.get('apiUrl') as string || 'http://localhost:3000';

                const explicitDashboardUrl = configManager?.get('dashboardUrl') as string;

                const isProduction = apiUrl.includes('render.com') || apiUrl.includes('vercel.app');

                const dashboardUrl = explicitDashboardUrl || (isProduction

                    ? (configManager?.get('productionDashboardUrl') as string || apiUrl.replace(':3000', ':3002'))

                    : apiUrl.replace(':3000', ':3002'));

                const protocol = vscode.env.uriScheme;

                const redirectUri = encodeURIComponent(`${protocol}://ai-validator.villa-code/login`);

                const machineId = encodeURIComponent(vscode.env.machineId);
                vscode.env.openExternal(vscode.Uri.parse(`${dashboardUrl}/signup?ide=${protocol}&redirect=${redirectUri}&machineId=${machineId}`));

                vscode.window.showInformationMessage(`Opening browser to sign up. ${vscode.env.appName} will open automatically after registration and login.`);

            }),

            vscode.commands.registerCommand('aiValidator.openApiKeyPage', async () => {

                await ensureInitialized(context);

                if (!configManager) {

                    vscode.window.showErrorMessage('Extension not initialized');

                    return;

                }

                const apiUrl = configManager.get('apiUrl') as string || 'http://localhost:3000';

                const explicitDashboardUrl = configManager?.get('dashboardUrl') as string;

                const isProduction = apiUrl.includes('render.com') || apiUrl.includes('vercel.app');

                const dashboardUrl = explicitDashboardUrl || (isProduction

                    ? (configManager?.get('productionDashboardUrl') as string || apiUrl.replace(':3000', ':3002'))

                    : apiUrl.replace(':3000', ':3002'));



                vscode.env.openExternal(vscode.Uri.parse(`${dashboardUrl}/model-providers`));

            }),

            // Memory/Checkpoint commands

            vscode.commands.registerCommand('aiValidator.memory.timeline', async () => {

                await ensureInitialized(context);

                if (!memoryManager) {

                    vscode.window.showErrorMessage('Memory manager not initialized');

                    return;

                }

                const editor = vscode.window.activeTextEditor;

                const filePath = editor?.document.fileName;

                const timeline = memoryManager.getTimeline(filePath);

                

                if (timeline.length === 0) {

                    vscode.window.showInformationMessage('No validation history found' + (filePath ? ` for ${path.basename(filePath)}` : ''));

                    return;

                }

                

                const items = timeline.slice(0, 20).map(entry => ({

                    label: `${new Date(entry.timestamp).toLocaleString()}`,

                    description: `${entry.validationResult?.issues?.length || 0} issues`,

                    detail: entry.hasFixes ? 'Has AI fixes' : entry.restored ? 'Restored' : 'Validated',

                    entry

                }));

                

                const selected = await vscode.window.showQuickPick(items, {

                    placeHolder: 'Select validation to view diff or restore'

                });

                

                if (selected?.entry.snapshot) {

                    const action = await vscode.window.showQuickPick([

                        { label: 'View Diff', action: 'diff' },

                        { label: 'Restore Original', action: 'restore' }

                    ], { placeHolder: 'Select action' });

                    

                    if (action?.action === 'diff') {

                        await memoryManager.showDiff(selected.entry.snapshot.timestamp);

                    } else if (action?.action === 'restore') {

                        await memoryManager.restoreSnapshot(selected.entry.snapshot.timestamp);

                    }

                }

            }),

            vscode.commands.registerCommand('aiValidator.memory.restore', async () => {

                await ensureInitialized(context);

                if (!memoryManager) {

                    vscode.window.showErrorMessage('Memory manager not initialized');

                    return;

                }

                const editor = vscode.window.activeTextEditor;

                const filePath = editor?.document.fileName;

                const snapshots = memoryManager.getSnapshots(filePath);

                

                if (snapshots.length === 0) {

                    vscode.window.showInformationMessage('No snapshots found' + (filePath ? ` for ${path.basename(filePath)}` : ''));

                    return;

                }

                

                const items = snapshots.map(s => ({

                    label: `${new Date(s.timestamp).toLocaleString()}`,

                    description: `${s.issuesFound} issues found`,

                    timestamp: s.timestamp

                }));

                

                const selected = await vscode.window.showQuickPick(items, {

                    placeHolder: 'Select snapshot to restore'

                });

                

                if (selected) {

                    await memoryManager.restoreSnapshot(selected.timestamp);

                }

            }),

            vscode.commands.registerCommand('aiValidator.memory.stats', async () => {

                await ensureInitialized(context);

                const stats = memoryManager?.getStats();

                if (stats) {

                    vscode.window.showInformationMessage(

                        `Memory: ${stats.validations} validations, ${stats.snapshots} snapshots, ${stats.files} files tracked`

                    );

                }

            })

        ];

        

        commands.forEach(cmd => context.subscriptions.push(cmd));

        

        // Register QuickFix code-action provider (D-05).
        // QuickFixProvider was implemented in src/quickFix/ but never registered here.
        // Uses static import at top of file (dynamic import unsupported by ts-loader).
        context.subscriptions.push(
            vscode.languages.registerCodeActionsProvider(
                ['typescript', 'typescriptreact', 'javascript', 'javascriptreact',
                 'python', 'java', 'csharp', 'cpp', 'c'],
                new QuickFixProvider(),
                { providedCodeActionKinds: QuickFixProvider.providedCodeActionKinds }
            )
        );

        // Quick activation complete

        console.log('AI Validator extension activated (commands registered)');

    } catch (error) {

        console.error('AI Validator: Activation failed:', error);

        vscode.window.showErrorMessage(`Villa Code failed to activate: ${error}`);

    }

}



async function validateSelection() {

    console.log('[VillaExtension] validateSelection() called');

    if (!await requireAuthAndApiKey()) return;

    

    if (!validationClient || !diagnosticsManager || !statusBar) {

        console.error('[VillaExtension] Extension not fully initialized yet');

        vscode.window.showErrorMessage('Extension not fully initialized yet');

        return;

    }

    

    const editor = vscode.window.activeTextEditor;

    if (!editor) {

        console.warn('[VillaExtension] No active editor');

        vscode.window.showWarningMessage('No active editor');

        return;

    }

    

    const document = editor.document;

    const content = document.getText();

    const fileName = document.fileName;

    const language = document.languageId;

    

    console.log(`[VillaExtension] Validating file: ${fileName} (${language})`);

    console.log(`[VillaExtension] Content length: ${content.length} chars`);

    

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

        console.log(`[VillaExtension] Selection mode: lines ${selectionLineRange.startLine}-${selectionLineRange.endLine}`);

    } else {

        console.log('[VillaExtension] Full file mode');

    }

    

    statusBar.update('Validating...', true);

    

    try {

        console.log('[VillaExtension] Calling validationClient.validateSync...');

        const result = await validationClient.validateSync({

            content: validationContent,

            fileName,

            language,

            preferences: {

                maxIssues: configManager?.get('maxIssues') as number || 100,

                privacyMode: configManager?.get('privacyMode') as string || 'third-party-allowed',

                skipArchitectural: true

            },

            validationScope,

            selectionLineRange,

            selectionRanges

        });

        

        console.log(`[VillaExtension] Validation complete: ${result?.issues?.length || 0} issues found`);

        

        if (result) {

            // Store the validation result for Apply Fix and Dismiss buttons

            lastValidationResult = result;

            

            diagnosticsManager.setDiagnostics(document.uri, result.issues || []);

            

            sidebarProvider?.update(result, { appendToHistory: false });

            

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

        console.error('[VillaExtension] Validation error:', error);

        // No credits — show the upgrade/BYOK popup instead of a generic error
        const _status = error.response?.status ?? error.status;
        const _code = error.response?.data?.error?.code;
        if (_status === 403 && _code === 'INSUFFICIENT_CREDITS') {
            statusBar?.update('No credits', false);
            sidebarProvider?.showInlineAuthRequired(true, false, true);
            return;
        }

        let errorMessage = 'Validation failed';

        if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
            errorMessage = 'Connection timed out or was closed. Please check your network and try again.';
        } else if (error?.status === 429) {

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

        statusBar?.update('Error', false);

    }

}



async function validateFile(

    targetDocument?: vscode.TextDocument,

    options?: { appendToHistory?: boolean }

) {

    console.log('[VillaExtension] validateFile() called');

    if (!await requireAuthAndApiKey()) return;

    

    if (!validationClient || !diagnosticsManager || !statusBar) {

        console.error('[VillaExtension] Extension not fully initialized yet');

        vscode.window.showErrorMessage('Extension not fully initialized yet');

        return;

    }

    

    const editor = vscode.window.activeTextEditor;

    const document = targetDocument ?? editor?.document;

    if (!document) {

        console.warn('[VillaExtension] No active editor');

        vscode.window.showWarningMessage('No active editor');

        return;

    }



    const filePath = document.fileName;

    const contentHash = hashText(document.getText());

    

    console.log(`[VillaExtension] Validating file: ${filePath}`);

    console.log(`[VillaExtension] Content hash: ${contentHash}`);

    

    statusBar.update('Validating...', true);



    try {

        await runSingleFlight(async () => {

            console.log('[VillaExtension] Running validation...');

            

            // Use incremental validation if we have previous content for this file

            let result: ValidationResult;

            

            if (clineIncrementalValidator) {

                console.log('[VillaExtension] Using Cline incremental validation');

                result = await clineIncrementalValidator.validate(

                    document,

                    async (content: string, filePath: string, lineRanges?: Array<{startLine: number, endLine: number}>) => {

                        console.log(`[VillaExtension] Validation callback, content length: ${content.length}`);

                        if (lineRanges) {

                            console.log(`[VillaExtension] Partial validation with ${lineRanges.length} range(s)`);

                        }

                        

                        // Build validation request

                        const validationRequest: any = {

                            content: content,

                            fileName: filePath,

                            language: document.languageId,

                            preferences: {

                                maxIssues: configManager?.get('maxIssues') as number || 100,

                                privacyMode: configManager?.get('privacyMode') as string || 'third-party-allowed',

                                skipArchitectural: true

                            }

                        };

                        

                        // Add line ranges for partial validation if provided

                        if (lineRanges && lineRanges.length > 0) {

                            // Use the first range for now (API supports single range)

                            // Or combine multiple ranges into one

                            const minStart = Math.min(...lineRanges.map(r => r.startLine));

                            const maxEnd = Math.max(...lineRanges.map(r => r.endLine));

                            validationRequest.selectionLineRange = {

                                startLine: minStart,

                                endLine: maxEnd

                            };

                            console.log(`[VillaExtension] Sending partial validation for lines ${minStart}-${maxEnd}`);

                        }

                        

                        const partialResult = await validationClient!.validateSync(validationRequest);

                        return partialResult;

                    }

                );

            } else {

                console.log('[VillaExtension] Using full validation (no Cline incremental validator)');

                // Fallback to full validation if incremental validator not initialized

                result = await validationClient!.validateSync({

                    content: document.getText(),

                    fileName: filePath,

                    language: document.languageId,

                    preferences: {

                        maxIssues: configManager?.get('maxIssues') as number || 100,

                        privacyMode: configManager?.get('privacyMode') as string || 'third-party-allowed',

                        skipArchitectural: true

                    }

                });

            }



            console.log(`[VillaExtension] Validation complete: ${result?.issues?.length || 0} issues found`);



            // Check if result and issues exist

            if (!result || !result.issues) {

                console.warn('[VillaExtension] No validation results received');

                vscode.window.showWarningMessage('No validation results received');

                statusBar!.update('No issues', false);

                return;

            }



            // Store the validation result for Apply Fix and Dismiss buttons

            lastValidationResult = result;



            // Record in memory timeline

            memoryManager?.recordValidation(document, result);



            // Update diagnostics to show squiggly lines in editor

            diagnosticsManager!.setDiagnostics(document.uri, result.issues);

            

            // Always create/update and show panel with results

            sidebarProvider?.update(result, { appendToHistory: Boolean(options?.appendToHistory) });

            

            // Show a message about the results

            const fixableCount = result.issues.filter((i: {suggestedFix?: unknown}) => i.suggestedFix).length;

            console.log(`[VillaExtension] Fixable issues: ${fixableCount}`);

            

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

            

            statusBar?.update(`${result.issues.length} issues found`, false);

        });

    } catch (error: any) {

        console.error('[VillaExtension] Validation error:', error);

        // Queued — just silently reset the spinner; another validation is running
        if (error?.message === 'Validation already in progress') {
            statusBar?.update('Ready', false);
            return;
        }

        // No credits — show the upgrade/BYOK popup instead of a generic error
        const status = error.response?.status ?? error.status;
        const code = error.response?.data?.error?.code;
        if (status === 403 && code === 'INSUFFICIENT_CREDITS') {
            statusBar?.update('No credits', false);
            sidebarProvider?.showInlineAuthRequired(true, false, true);
            return;
        }

        let errorMessage = 'Validation failed';

        if (error.code === 'ECONNREFUSED') {
            errorMessage = 'Cannot connect to API server. Please ensure the server is running on ' + (configManager?.get('apiUrl') as string || 'http://localhost:3000');
        } else if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
            errorMessage = 'Connection timed out or was closed. Please check your network and try again.';
        } else if (error.response) {

            const data = error.response.data;

            if (status === 401) {

                errorMessage = 'Session expired or account deleted. Please login again.';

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

            errorMessage = 'No response from server. Check your network connection and server status.';

        } else {

            errorMessage = `Validation error: ${error.message}`;

        }

        vscode.window.showErrorMessage(errorMessage);

        console.error('[AI Validator] Validation error:', error);

        statusBar.update('Error', false);

    }

}



async function validateWorkspace() {

    if (!await requireAuthAndApiKey()) return;

    if (!validationClient || !diagnosticsManager || !statusBar || !configManager) {

        vscode.window.showErrorMessage('Extension not fully initialized yet');

        return;

    }



    const vc = validationClient;

    const dm = diagnosticsManager;

    const sb = statusBar;



    const folders = vscode.workspace.workspaceFolders;

    if (!folders || folders.length === 0) {

        vscode.window.showWarningMessage('No workspace folder is open');

        return;

    }



    const workspaceRoot = folders[0].uri.fsPath;



    // Check if workspace folder actually exists

    const fs = require('fs');

    if (!fs.existsSync(workspaceRoot)) {

        vscode.window.showErrorMessage(`Workspace folder does not exist: ${workspaceRoot}. Please open a valid workspace.`);

        return;

    }

    if (isDiscoveryRunning || isValidationRunning) {

        vscode.window.showWarningMessage('Validation already in progress');

        return;

    }



    isDiscoveryRunning = true;

    sb.update('Scanning...', true);



    try {

        // Phase 1: Discovery - Fast workspace scan with cost estimation (client-side)

        // Get AI model for provider-aware cost estimation

        const aiModel = await vc.getAiModelForEstimation();

        

        // Use local file discovery that reads content, works with both local and remote APIs.
        // Cap is configurable (aiValidator.workspaceScanLimit, default 1000). Validate Project
        // loads ALL file contents into memory and sends them in one session, so it does not
        // scale to thousands of files — very large repos should use /validate-full instead.

        const scanLimit = (configManager.get('workspaceScanLimit') as number) || 1000;

        const discoveryResponse = await vc.discoverFilesLocal(workspaceRoot, scanLimit, aiModel);



        if (!discoveryResponse.success) {

            throw new Error(discoveryResponse.error || 'Discovery failed');

        }



        const discovery = discoveryResponse.data;

        isDiscoveryRunning = false;



        if (discovery.fileCount === 0) {

            vscode.window.showInformationMessage('No supported source files found in workspace');

            sb.update('No files', false);

            return;

        }



        // If discovery hit the cap, files beyond it WON'T be validated — say so instead of
        // silently under-covering. For full coverage of a large repo, use /validate-full.
        if (discovery.fileCount >= scanLimit) {
            vscode.window.showWarningMessage(
                `AI Validator: this workspace has at least ${discovery.fileCount} files — Validate Project will only scan the first ${scanLimit} (cap). ` +
                `The rest are skipped. For full coverage of a large repo, use Villa Chat → /validate-full.`
            );
        }

        // Send discovery info to sidebar for corner badge display

        sidebarProvider?.updateDiscoveryInfo({

            fileCount: discovery.fileCount,

            totalSizeBytes: discovery.totalSizeBytes,

            estimatedCost: discovery.estimatedCost,

            estimatedTimeSeconds: discovery.estimatedTimeSeconds,

            costBreakdown: discovery.costBreakdown,

            model: aiModel

        });



        // Show confirmation toast with Accept/Decline buttons

        const modelDesc = discovery.costBreakdown?.description || aiModel || 'Default';

        const confirmMsg = `Validate ${discovery.fileCount} files? Est. cost: $${discovery.estimatedCost.toFixed(2)} (${modelDesc})`;

        

        const userChoice = await vscode.window.showInformationMessage(

            confirmMsg,

            { modal: false },

            'Accept',

            'Decline'

        );

        

        if (userChoice !== 'Accept') {

            isDiscoveryRunning = false;

            sb.update('Validation cancelled', false);

            return;

        }



        // Phase 2: Create stream session with file contents

        isValidationRunning = true;

        sb.update(`Starting validation...`, true);



        // Send files with content to support remote APIs

        const filesWithContent = discovery.files.map((f: any) => ({

            path: f.path,

            relativePath: f.relativePath,

            content: f.content,

            language: f.language

        }));

        // BYOK: if the user has their own provider key, run the entire workspace scan locally.
        // Skip the SSE stream session entirely — no backend involvement at all.
        // Key lives in SecretStorage (not the Settings UI); provider/model are
        // non-sensitive metadata so they stay in regular config.
        const byokKey = secretsManager.getByokApiKey();
        const byokProvider = (configManager?.get<string>('provider') || '').trim();
        const byokModel = configManager?.get<string>('model') as string | undefined;

        if (byokKey.length > 10 && byokProvider) {
            console.log(`[Workspace] BYOK active (${byokProvider}). Local workspace scan for ${filesWithContent.length} files.`);
            const { LocalAIClient } = require('./client/LocalAIClient');
            const localClient = new LocalAIClient(byokProvider, byokKey, byokModel);

            const aggregatedIssues: any[] = [];
            const totalFiles = filesWithContent.length;

            await vscode.window.withProgress(
                {
                    location: vscode.ProgressLocation.Notification,
                    title: 'AI Validator: Local Workspace Validation (BYOK)',
                    cancellable: true
                },
                async (progress, token) => {
                    progress.report({ message: `Validating 0 / ${totalFiles}...` });
                    await localClient.validateMultipleLocally(filesWithContent, {
                        concurrency: 3,
                        shouldCancel: () => token.isCancellationRequested,
                        onFileComplete: ({ file, issues, completed, total }: any) => {
                            const withFile = issues.map((i: any) => ({ ...i, fileName: file.relativePath || file.fileName }));
                            aggregatedIssues.push(...withFile);

                            if (withFile.length > 0 && file.path) {
                                try {
                                    const uri = vscode.Uri.file(file.path);
                                    dm.setDiagnostics(uri, withFile);
                                } catch (e) {
                                    console.error('[Workspace BYOK] Failed to set diagnostics:', e);
                                }
                            }

                            const partialResult: ValidationResult = {
                                issues: aggregatedIssues as any,
                                rawIssues: [],
                                metadata: {
                                    validatorVersion: `local-${byokProvider}`,
                                    executionTime: 0,
                                    validatorsUsed: [`local-${byokProvider}`],
                                    fileName: `Workspace (${completed}/${total} files)`
                                } as any
                            };
                            sidebarProvider?.update(partialResult, { appendToHistory: false });

                            sb.update(`Validated ${completed}/${total} (${aggregatedIssues.length} issues)`, true);
                            progress.report({
                                message: `${completed}/${total} files — ${aggregatedIssues.length} issues`,
                                increment: total > 0 ? 100 / total : 0
                            });
                        }
                    });
                }
            );

            const finalResult: ValidationResult = {
                issues: aggregatedIssues as any,
                rawIssues: [],
                metadata: {
                    validatorVersion: `local-${byokProvider}`,
                    executionTime: 0,
                    validatorsUsed: [`local-${byokProvider}`],
                    fileName: `Workspace (${totalFiles} files)`
                } as any
            };
            sidebarProvider?.update(finalResult, { appendToHistory: true });
            sb.update(`Done: ${aggregatedIssues.length} issues in ${totalFiles} files (BYOK)`, false);
            isValidationRunning = false;
            return;
        }

        const sessionResponse = await vc.createStreamSessionWithFiles(filesWithContent);



        if (!sessionResponse.success) {

            throw new Error(sessionResponse.error || 'Failed to create stream session');

        }



        const { sessionId, streamUrl } = sessionResponse.data;



        // Build full SSE URL (API returns relative path)

        const apiUrl = configManager?.get('apiUrl') as string || 'http://localhost:3000';

        const baseUrl = apiUrl.replace(/\/$/, '');

        const fullStreamUrl = streamUrl.startsWith('http') ? streamUrl : `${baseUrl}${streamUrl}`;



        const accessToken = await validationClient?.getAccessTokenAsync?.();

        const authStreamUrl = accessToken ? `${fullStreamUrl}?token=${accessToken}` : fullStreamUrl;



        console.log('[Stream] Connecting to:', authStreamUrl);



        // Phase 3: Connect to SSE stream and validate

        const aggregatedIssues: any[] = [];

        let validatedCount = 0;

        let totalFiles = discovery.fileCount;



        await vscode.window.withProgress(

            {

                location: vscode.ProgressLocation.Notification,

                title: 'AI Validator: Streaming Validation',

                cancellable: true

            },

            async (progress, token) => {

                return new Promise<void>((resolve, reject) => {

                    // Connect to SSE stream with auth token in URL

                    let eventSource = new EventSource(authStreamUrl);

                    let cancelled = false;

                    let settled = false;



                    const settleResolve = () => {

                        if (settled) return;

                        settled = true;

                        resolve();

                    };



                    const settleReject = (err: Error) => {

                        if (settled) return;

                        settled = true;

                        reject(err);

                    };



                    const safeJsonParse = (event: MessageEvent): any | null => {

                        try {

                            return JSON.parse(event.data);

                        } catch (parseError) {

                            console.error('[Stream] Failed to parse event data:', parseError);

                            return null;

                        }

                    };



                    const onConnected = (event: MessageEvent) => {

                        console.log('[Stream] Connected:', event.data);

                    };



                    const onFileStart = (event: MessageEvent) => {

                        const data = safeJsonParse(event);

                        if (!data) return;

                        sb.update(`Validating ${data.progress?.currentFile}/${data.progress?.totalFiles}...`, true);

                        const denom = Number(data.progress?.totalFiles ?? totalFiles) || 0;

                        progress.report({

                            message: `Validating ${data.relativePath || 'file'}...`,

                            increment: denom > 0 ? 100 / denom : 0

                        });

                    };



                    const onFileComplete = (event: MessageEvent) => {

                        const data = safeJsonParse(event);

                        if (!data) return;

                        validatedCount++;



                        // Aggregate issues with file path

                        const issues = (data.result?.issues || []).map((i: any) => ({

                            ...i,

                            fileName: data.relativePath

                        }));

                        aggregatedIssues.push(...issues);



                        // Update diagnostics in real-time

                        if (issues.length > 0) {

                            if (data.filePath && typeof data.filePath === 'string') {

                                const uri = vscode.Uri.file(data.filePath);

                                dm.setDiagnostics(uri, issues);

                            }

                        }



                        // Update sidebar in real-time with accumulated results

                        const partialResult: ValidationResult = {

                            issues: aggregatedIssues as any,

                            rawIssues: [],

                            metadata: {

                                validatorVersion: 'streaming',

                                executionTime: 0,

                                validatorsUsed: ['streaming'],

                                fileName: `Workspace (${validatedCount}/${totalFiles} files)`

                            } as any

                        };

                        sidebarProvider?.update(partialResult, { appendToHistory: false });



                        sb.update(`Validated ${validatedCount}/${totalFiles} (${aggregatedIssues.length} issues)`, true);

                        progress.report({ 

                            message: `Found ${aggregatedIssues.length} issues in ${validatedCount} files`,

                            increment: 0 

                        });

                    };



                    const onFileError = (event: MessageEvent) => {

                        const data = safeJsonParse(event);

                        if (!data) return;

                        console.error('[Stream] File error:', data?.error);

                        validatedCount++;

                    };



                    const cleanup = () => {

                        // FIX: Properly remove all event listeners and close connection

                        try {

                            eventSource.removeEventListener('connected', onConnected as any);

                            eventSource.removeEventListener('file-start', onFileStart as any);

                            eventSource.removeEventListener('file-complete', onFileComplete as any);

                            eventSource.removeEventListener('file-error', onFileError as any);

                            eventSource.removeEventListener('stream-complete', onStreamComplete as any);

                            eventSource.removeEventListener('stream-error', onStreamError as any);

                            // FIX: Also clear the onerror handler

                            eventSource.onerror = null;

                        } catch (err) {

                            console.error('[Stream] Error during cleanup:', err);

                        }

                        // FIX: Always close the EventSource to free resources

                        try {

                            eventSource.close();

                            console.log('[Stream] EventSource closed successfully');

                        } catch (err) {

                            console.error('[Stream] Error closing EventSource:', err);

                        }

                    };



                    const onStreamComplete = (_event: MessageEvent) => {

                        cleanup();

                        settleResolve();

                    };



                    const onStreamError = (event: MessageEvent) => {

                        const data = safeJsonParse(event);

                        cleanup();

                        settleReject(new Error(data?.error || 'Stream error'));

                    };



                    eventSource.addEventListener('connected', onConnected);

                    eventSource.addEventListener('file-start', onFileStart);

                    eventSource.addEventListener('file-complete', onFileComplete);

                    eventSource.addEventListener('file-error', onFileError);

                    eventSource.addEventListener('stream-complete', onStreamComplete);

                    eventSource.addEventListener('stream-error', onStreamError);



                    // FIX: Add exponential backoff retry logic for transient errors

                    let retryCount = 0;

                    const MAX_RETRIES = 3;

                    const RETRY_DELAYS = [1000, 2000, 4000]; // Exponential backoff: 1s, 2s, 4s

                    

                    eventSource.onerror = (error: Event) => {

                        if (cancelled || settled) {

                            return; // Don't retry if already cancelled or settled

                        }

                        

                        console.error(`[Stream] SSE error (retry ${retryCount}/${MAX_RETRIES}):`, error);

                        

                        if (retryCount < MAX_RETRIES) {

                            const delay = RETRY_DELAYS[retryCount] || 4000;

                            retryCount++;

                            console.log(`[Stream] Retrying connection in ${delay}ms...`);

                            

                            // Close current connection and retry

                            eventSource.close();

                            

                            setTimeout(() => {

                                if (!cancelled && !settled) {

                                    // Reconnect - create new EventSource

                                    try {

                                        const newEventSource = new EventSource(authStreamUrl);

                                        // Copy all handlers to new connection

                                        newEventSource.addEventListener('connected', onConnected);

                                        newEventSource.addEventListener('file-start', onFileStart);

                                        newEventSource.addEventListener('file-complete', onFileComplete);

                                        newEventSource.addEventListener('file-error', onFileError);

                                        newEventSource.addEventListener('stream-complete', onStreamComplete);

                                        newEventSource.addEventListener('stream-error', onStreamError);

                                        newEventSource.onerror = eventSource.onerror;

                                        // Replace reference

                                        (eventSource as any) = newEventSource;

                                    } catch (err) {

                                        console.error('[Stream] Failed to reconnect:', err);

                                        cleanup();

                                        settleReject(new Error('Failed to reconnect to stream'));

                                    }

                                }

                            }, delay);

                        } else {

                            // Max retries exceeded

                            console.error('[Stream] Max retries exceeded, giving up');

                            cleanup();

                            settleReject(new Error('Connection lost after multiple retries'));

                        }

                    };



                    token.onCancellationRequested(async () => {

                        if (cancelled) return;

                        cancelled = true;

                        cleanup();

                        try {

                            await vc.cancelStream(sessionId);

                        } catch (cancelError) {

                            console.error('[Stream] Failed to cancel stream:', cancelError);

                        }

                        settleResolve();

                    });

                });

            }

        );



        isValidationRunning = false;



        // Show final results

        const aggregateResult: ValidationResult = {

            issues: aggregatedIssues as any,

            rawIssues: [],

            metadata: {

                validatorVersion: 'streaming',

                executionTime: 0,

                validatorsUsed: ['streaming'],

                fileName: `Workspace (${validatedCount} files)`

            } as any

        };



        lastValidationResult = aggregateResult;

        sidebarProvider?.update(aggregateResult, { appendToHistory: false });



        const count = aggregatedIssues.length;

        const costInfo = discovery.costBreakdown 

            ? `Cost: $${discovery.estimatedCost.toFixed(2)} (${discovery.costBreakdown.description})`

            : `Cost: $${discovery.estimatedCost.toFixed(2)}`;

        

        if (count === 0) {

            statusBar.update('✓ No issues', false);

            vscode.window.showInformationMessage(`Workspace validated (${validatedCount} files, ${costInfo}). No issues found.`);

        } else {

            statusBar.update(`${count} issues found`, false);

            vscode.window.showInformationMessage(`Workspace validated (${validatedCount} files, ${costInfo}). Found ${count} issues.`);

        }



    } catch (error: any) {

        isDiscoveryRunning = false;

        isValidationRunning = false;

        console.error('[AI Validator] validateWorkspace failed:', error);

        vscode.window.showErrorMessage(`Validation failed: ${error.message}`);

        statusBar?.update('Error', false);

    }

}



async function configure() {

    const config = vscode.workspace.getConfiguration('aiValidator');

    

    const items = [

        {

            label: 'Set API Key',

            description: 'Configure your AI Validator API key (stored encrypted, never in settings.json)',

            action: async () => {

                const apiKey = await vscode.window.showInputBox({

                    prompt: 'Enter your API key',

                    password: true,

                    value: secretsManager.getApiKey()

                });



                if (apiKey !== undefined) {

                    await secretsManager.setApiKey(apiKey);

                    vscode.window.showInformationMessage(apiKey ? 'API key updated securely' : 'API key cleared');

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

        // Check config for explicit dashboard URL, else derive from apiUrl.
        // Replace whatever port the API is on with 3000 (Next.js dashboard default).
        // For production URLs (render.com / vercel.app) use the productionDashboardUrl setting.
        const explicitDashboardUrl = configManager?.get('dashboardUrl') as string;

        const isProduction = apiUrl.includes('render.com') || apiUrl.includes('vercel.app');

        const derivedDashboardUrl = (() => {
            try {
                const u = new URL(apiUrl);
                u.port = '3000'; // dashboard always runs on 3000 locally
                return u.toString().replace(/\/$/, '');
            } catch {
                return apiUrl.replace(/:\d+/, ':3000');
            }
        })();

        const dashboardUrl = explicitDashboardUrl || (isProduction
            ? (configManager?.get('productionDashboardUrl') as string || derivedDashboardUrl)
            : derivedDashboardUrl);

        

        // Use VS Code's uriScheme which gives correct protocol for VS Code/Cursor/Windsurf

        const protocol = vscode.env.uriScheme; // 'vscode', 'cursor', or 'windsurf'

        const redirectUri = encodeURIComponent(`${protocol}://ai-validator.villa-code/login`);

        

        const loginMachineId = encodeURIComponent(vscode.env.machineId);
        vscode.env.openExternal(vscode.Uri.parse(`${dashboardUrl}/login?ide=${protocol}&redirect=${redirectUri}&machineId=${loginMachineId}`));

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

