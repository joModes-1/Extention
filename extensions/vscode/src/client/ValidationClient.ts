import axios, { AxiosInstance, AxiosError } from 'axios';

import { io, Socket } from 'socket.io-client';

import * as vscode from 'vscode';

import * as fs from 'fs';

import * as path from 'path';

import { ValidationRequest, ValidationResult, AsyncValidationResponse, ValidationOptions, WebSocketEvent, Issue } from '../types/shared';

import { ConfigurationManager } from '../config/ConfigurationManager';

import { AuthManager } from '../auth/AuthManager';

import * as secretsManager from '../auth/SecretsManager';



export class ValidationClient {

    private axios: AxiosInstance;

    private socket?: Socket;

    private config: ConfigurationManager; 

    private apiUrl: string;

    private primaryApiUrl: string; // Store original primary URL

    private fallbackUrl?: string;

    private usingFallback: boolean = false;

    private apiKey: string;

    private accessToken?: string;

    private jobCallbacks: Map<string, (result: ValidationResult) => void> = new Map();

    private rateLimitedUntilMs: number = 0;

    private lastRateLimitNoticeMs: number = 0;

    private authManager?: AuthManager;

    private isRefreshing: boolean = false;

    // null = refresh failed; subscriber rejects the queued request. Without this
    // widening, a failed refresh would either hang subscribers until the 30s
    // timeout or force us to logout to avoid the hang.
    private refreshSubscribers: ((token: string | null) => void)[] = [];

    private logFilePath: string;

    private healthCheckTimer?: NodeJS.Timeout;



    private cachedAiModelForEstimation?: { value: string; ts: number };



    // FIX: Add dispose method for proper cleanup

    dispose(): void {

        // Clear health check timer

        if (this.healthCheckTimer) {

            clearInterval(this.healthCheckTimer);

            this.healthCheckTimer = undefined;

        }

        

        // Close WebSocket connection

        if (this.socket) {

            try {

                this.socket.close();

            } catch {

                // ignore

            }

            this.socket = undefined;

        }

        

        // Clear job callbacks to prevent memory leaks

        this.jobCallbacks.clear();

        

        // Clear refresh subscribers

        this.refreshSubscribers = [];

        

        // Clear auth manager reference

        this.authManager = undefined;

    }



    constructor(config: ConfigurationManager) {

        this.config = config;

        const configuredApiUrl = (config.get('apiUrl') as string | undefined) || '';

        const normalizedApiUrl = configuredApiUrl.trim().replace(/\/+$/, '');

        // Hard fallback to https://extention-4ky7.onrender.com — process.env.API_URL is undefined in the
        // bundled extension (no DefinePlugin), so without this any empty/missing config
        // would cause requests to be sent to "undefined/api/v1/..." and hang.
        this.apiUrl = normalizedApiUrl || 'https://extention-4ky7.onrender.com';
        this.primaryApiUrl = this.apiUrl; // Store primary URL for recovery

        const enableLocalFallback = Boolean(config.get<boolean>('enableLocalFallback'));

        this.fallbackUrl = enableLocalFallback ? 'https://extention-4ky7.onrender.com' : undefined;



        // API key now lives in SecretStorage (see SecretsManager). It's loaded
        // synchronously from the in-memory cache populated during activation.
        // Stay subscribed to changes so a "Set API Key" command takes effect
        // immediately without restarting the extension.

        const isLocalDevelopment = this.apiUrl.includes('localhost') || this.apiUrl.includes('127.0.0.1');

        this.apiKey = secretsManager.getApiKey();

        secretsManager.onDidChangeSecret((evt) => {
            if (evt.key === 'apiKey') this.apiKey = evt.value;
        });



        console.log(`[ValidationClient] Configured baseURL: ${this.apiUrl}/api/v1`);

        this.axios = axios.create({

            baseURL: `${this.apiUrl}/api/v1`,

            // Route 401 through the axios error interceptor below so the
            // refresh-and-retry logic actually runs. With the old `< 500`
            // predicate, axios treated 401 as a successful response, the error
            // interceptor's refresh handler never fired, and a stale Bearer
            // token turned every subsequent request into "Invalid or expired
            // token" until the user manually re-logged.
            //
            // Other 4xx (403, 404, 429) still pass through as success so
            // callers can handle their payloads — e.g. handle429AndThrow.

            validateStatus: (status) => (status < 500 && status !== 401),

            // No timeout — wait indefinitely for validation to complete.
            // AI validators (Claude, etc.) can take 30-120s.
            timeout: 0

        });



        // Set up log file path (same folder as workspace)

        this.logFilePath = path.join(process.cwd(), 'validation-extension.log');



        // Add response interceptor to handle connection failures and fallback

        this.axios.interceptors.response.use(

            response => response,

            async (error: AxiosError) => {

                // Track retry count to prevent infinite loops

                const retryCount = (error.config as any)?._retryCount || 0;

                if (retryCount >= 2) {

                    console.error('[ValidationClient] Max retries exceeded, giving up');

                    return Promise.reject(error);

                }



                // If connection failed and not already using fallback, try localhost

                if (!this.usingFallback && this.fallbackUrl &&

                    (error.code === 'ECONNREFUSED' || 

                     error.code === 'ENOTFOUND' || 

                     error.code === 'ETIMEDOUT' ||

                     (error.response?.status && error.response.status >= 500))) {

                    

                    console.log(`[ValidationClient] Production API unreachable, falling back to ${this.fallbackUrl}`);

                    this.usingFallback = true;

                    this.apiUrl = this.fallbackUrl;

                    

                    // Update axios baseURL to fallback

                    this.axios.defaults.baseURL = `${this.fallbackUrl}/api/v1`;

                    

                    // Start periodic health check to revert to primary when it recovers

                    this.startPrimaryHealthCheck();

                    

                    // Retry the original request with fallback

                    if (error.config) {

                        error.config.baseURL = `${this.fallbackUrl}/api/v1`;

                        (error.config as any)._retryCount = retryCount + 1;

                        return this.axios.request(error.config);

                    }

                }



                // Enrich network errors with the attempted URL to make debugging easier

                try {

                    const baseURL = (error.config as any)?.baseURL || this.axios.defaults.baseURL;

                    const url = (error.config as any)?.url;

                    (error as any).message = `${error.message}${baseURL ? ` (baseURL: ${baseURL}${url ? `, url: ${url}` : ''})` : ''}`;

                } catch {}

                return Promise.reject(error);

            }

        );



        // Attach auth headers per-request. We read fresh from AuthManager's
        // secrets store on every call — caching the token in `this.accessToken`
        // caused stale-token bugs: AuthManager's 5-min timer would refresh the
        // token in secrets, but ValidationClient kept sending the old one until
        // it hit a 401. Combined with validateStatus<500 hiding 401 from the
        // error interceptor, this looked like "auth expired" with no recovery.
        //
        // getAccessToken is async; axios supports async request interceptors.

        this.axios.interceptors.request.use(async (config) => {

            const liveToken = this.authManager ? await this.authManager.getAccessToken() : undefined;

            // Keep the local mirror in sync for any code path that still reads it.

            if (liveToken) this.accessToken = liveToken;

            if (liveToken) {

                config.headers['Authorization'] = `Bearer ${liveToken}`;

            } else if (this.apiKey) {

                config.headers['X-API-Key'] = this.apiKey;

            }

            return config;

        });



        // Response interceptor for automatic token refresh on 401

        this.axios.interceptors.response.use(

            response => response,

            async (error: AxiosError) => {

                const originalRequest = error.config as any;



                // 401 on an authenticated request — try once to refresh the
                // access token and retry transparently. We do NOT call logout
                // from here; AuthManager.refreshAccessToken is the single
                // decider for that (only on /auth/refresh itself returning 401).

                if (error?.response?.status === 401 && this.authManager && !originalRequest?._retry) {

                    if (this.isRefreshing) {

                        // Wait for the in-flight refresh and then retry with whatever
                        // it produced. A null token means refresh failed transiently
                        // (network / 5xx) or hard (server 401, in which case AuthManager
                        // already cleared credentials + notified). Either way, we fail
                        // the current request — no double-notification, no logout here.

                        return new Promise((resolve, reject) => {

                            const timeoutId = setTimeout(() => {

                                const index = this.refreshSubscribers.indexOf(subscriber);

                                if (index > -1) {

                                    this.refreshSubscribers.splice(index, 1);

                                }

                                reject(new Error('Token refresh timeout'));

                            }, 30000);



                            const subscriber = (token: string | null) => {

                                clearTimeout(timeoutId);

                                if (token && originalRequest) {

                                    originalRequest.headers['Authorization'] = `Bearer ${token}`;

                                    resolve(this.axios(originalRequest));

                                } else {

                                    reject(error);

                                }

                            };

                            this.refreshSubscribers.push(subscriber);

                        });

                    }



                    originalRequest._retry = true;

                    this.isRefreshing = true;



                    try {

                        // Go through the lock so concurrent 401s coalesce into one
                        // /auth/refresh call. Without this, single-use refresh-token
                        // servers reject the second concurrent call and we end up
                        // logged out under load.

                        const newToken = await this.authManager.refreshWithLock();

                        if (newToken) {

                            this.accessToken = newToken;

                            originalRequest.headers['Authorization'] = `Bearer ${newToken}`;

                            this.refreshSubscribers.forEach(cb => cb(newToken));

                            this.refreshSubscribers = [];

                            return this.axios(originalRequest);

                        }



                        // Refresh failed. AuthManager decided whether this is a
                        // hard logout (refresh-token 401) or transient. Either way
                        // we just fail the current request — keep cached token
                        // intact for transient failures so the next attempt can
                        // try refreshing again instead of guaranteeing a 401.

                        this.refreshSubscribers.forEach(cb => cb(null));

                        this.refreshSubscribers = [];

                    } catch (refreshError) {

                        console.error('Token refresh failed:', refreshError);

                        this.refreshSubscribers.forEach(cb => cb(null));

                        this.refreshSubscribers = [];

                    } finally {

                        this.isRefreshing = false;

                    }

                } else if (error?.response?.status === 429) {

                    vscode.window.showWarningMessage('Rate limit exceeded. Please try again later.');

                }

                // Note: no global "Authentication failed" popup on plain 401 from
                // protected endpoints anymore — it was firing for every concurrent
                // request when a token expired, drowning the user in popups.



                return Promise.reject(error);

            }

        );

    }



    setAuthManager(authManager: AuthManager) {

        this.authManager = authManager;

        // Set initial token from authManager

        authManager.getAccessToken().then(token => {

            if (token) this.accessToken = token;

        });

    }



    clearAuthManager() {

        this.authManager = undefined;

        this.accessToken = undefined;

    }



    setAccessToken(token: string | undefined) {

        this.accessToken = token;

    }



    getAccessToken(): string | undefined {

        return this.accessToken;

    }

    async getAccessTokenAsync(): Promise<string | undefined> {

        if (this.accessToken) return this.accessToken;

        if (this.authManager) {
            const token = await this.authManager.getAccessToken();
            if (token) this.accessToken = token;
            return token;
        }

        return undefined;

    }



    private throwIfRateLimited(): void {

        const now = Date.now();

        if (now < this.rateLimitedUntilMs) {

            const waitMs = this.rateLimitedUntilMs - now;

            const err: any = new Error(`Rate limited. Try again in ${Math.ceil(waitMs / 1000)}s.`);

            err.status = 429;

            err.retryAfterMs = waitMs;

            throw err;

        }

    }



    private handle429AndThrow(resp: any): never {

        const now = Date.now();



        // Axios normalizes header keys to lowercase

        const retryAfterHeader = resp?.headers?.['retry-after'];

        const retryAfterSeconds = retryAfterHeader != null ? Number(retryAfterHeader) : NaN;



        // Default to 5s when server doesn't provide Retry-After

        const retryAfterMs = Number.isFinite(retryAfterSeconds)

            ? Math.max(0, retryAfterSeconds) * 1000

            : 5_000;



        this.rateLimitedUntilMs = Math.max(this.rateLimitedUntilMs, now + retryAfterMs);



        // Avoid spamming the user with popups

        if (now - this.lastRateLimitNoticeMs > 10_000) {

            this.lastRateLimitNoticeMs = now;

            vscode.window.showWarningMessage(

                `AI Validator rate limit hit. Pausing requests for ${Math.ceil(retryAfterMs / 1000)}s.`

            );

        }



        const err: any = new Error('Rate limit exceeded');

        err.status = 429;

        err.retryAfterMs = retryAfterMs;

        throw err;

    }



    /**

     * Start periodic health check to detect when primary API recovers

     * and automatically revert from fallback

     */

    private startPrimaryHealthCheck(): void {

        // Clear any existing timer

        if (this.healthCheckTimer) {

            clearInterval(this.healthCheckTimer);

        }



        // Check every 30 seconds

        this.healthCheckTimer = setInterval(async () => {

            if (!this.usingFallback || !this.fallbackUrl) {

                // No longer in fallback mode, stop checking

                if (this.healthCheckTimer) {

                    clearInterval(this.healthCheckTimer);

                    this.healthCheckTimer = undefined;

                }

                return;

            }



            try {

                // Try a lightweight health check on primary API

                const healthUrl = `${this.primaryApiUrl}/health`;

                const response = await axios.get(healthUrl, { timeout: 5000 });

                

                if (response.status === 200) {

                    console.log('[ValidationClient] Primary API recovered, reverting from fallback');

                    

                    // Revert to primary

                    this.usingFallback = false;

                    this.apiUrl = this.primaryApiUrl;

                    this.axios.defaults.baseURL = `${this.primaryApiUrl}/api/v1`;

                    

                    // Stop health check

                    if (this.healthCheckTimer) {

                        clearInterval(this.healthCheckTimer);

                        this.healthCheckTimer = undefined;

                    }

                    

                    vscode.window.showInformationMessage('AI Validator: Connection to primary server restored');

                }

            } catch (error) {

                // Primary still down, continue using fallback

                console.log('[ValidationClient] Primary API still unavailable, staying on fallback');

            }

        }, 30000); // Check every 30 seconds

    }



    private writeToLog(level: string, message: string, data?: any): void {

        try {

            const timestamp = new Date().toISOString();

            const logEntry = `[${timestamp}] [${level.toUpperCase()}] ${message}`;

            const dataStr = data ? '\n' + JSON.stringify(data, null, 2) : '';

            const fullLine = logEntry + dataStr + '\n';

            fs.appendFileSync(this.logFilePath, fullLine);

        } catch (err) {

            console.error('Failed to write to log file:', err);

        }

    }



    private logValidationRequest(request: ValidationRequest): void {

        const req = request as any;

        this.writeToLog('info', '=== VALIDATION REQUEST ===', {

            fileName: request.fileName,

            language: request.language,

            multiFileMode: req.multiFileMode,

            fileListCount: req.fileList?.length,

            timestamp: new Date().toISOString()

        });

    }



    private logValidationResponse(result: ValidationResult): void {

        this.writeToLog('info', '=== VALIDATION RESPONSE ===', {

            issuesFound: result.issues?.length || 0,

            timestamp: new Date().toISOString()

        });

    }



    async validateMultiFile(
        files: Array<{ content: string; fileName: string; language: string }>,
        options: {
            onFileComplete?: (info: {
                fileName: string;
                issues: Issue[];
                error?: string;
                completed: number;
                total: number;
            }) => void;
        } = {}
    ): Promise<ValidationResult> {
        this.throwIfRateLimited();
        const maxIssues = this.config.get('maxIssues');
        const onFileComplete = options.onFileComplete;

        console.log(`[ValidationClient] validateMultiFile called for ${files.length} files`);

        // BYOK: same gate as validateSync — if the user has their own provider key configured,
        // run the entire multi-file scan against their AI provider directly. No backend hit.
        const localApiKey = secretsManager.getByokApiKey();
        const localProvider = (this.config.get<string>('provider') || '').trim();
        const localModel = this.config.get<string>('model');

        if (localApiKey.length > 10 && localProvider) {
            console.log(`[ValidationClient] BYOK active (${localProvider}). Multi-file local scan for ${files.length} files, no backend hit.`);
            const { LocalAIClient } = require('./LocalAIClient');
            const localClient = new LocalAIClient(localProvider, localApiKey, localModel);
            const result = await localClient.validateMultipleLocally(files, {
                onFileComplete: onFileComplete
                    ? (info: any) => onFileComplete({
                          fileName: info.file?.fileName ?? info.fileName,
                          issues: info.issues ?? [],
                          error: info.error,
                          completed: info.completed,
                          total: info.total,
                      })
                    : undefined,
            });
            console.log(`[ValidationClient] BYOK multi-file complete: ${result.issues?.length || 0} issues across ${files.length} files`);
            return result;
        }

        // Platform/async path: validate ONE FILE PER JOB so each result streams
        // back as soon as that file finishes (incremental), instead of waiting
        // for the whole batch. The old single-job batch returned only when ALL
        // files were done — that's the "waits till all files finish" behavior.
        const startedAt = Date.now();
        const allIssues: Issue[] = [];
        const failed: string[] = [];
        let completed = 0;
        const total = files.length;

        for (const f of files) {
            try {
                const result = await this.validateSync({
                    content: f.content,
                    fileName: f.fileName,
                    language: f.language,
                    source: 'manual',
                    preferences: { maxIssues: maxIssues === -1 ? undefined : maxIssues },
                } as ValidationRequest);
                const issues = (result?.issues ?? []).map((i: any) => ({
                    ...i,
                    fileName: i?.fileName || f.fileName,
                }));
                allIssues.push(...issues);
                completed++;
                onFileComplete?.({ fileName: f.fileName, issues, completed, total });
            } catch (err: any) {
                failed.push(f.fileName);
                completed++;
                const msg = err?.message || String(err);
                console.error(`[ValidationClient] Multi-file: ${f.fileName} failed: ${msg}`);
                onFileComplete?.({ fileName: f.fileName, issues: [], error: msg, completed, total });
            }
        }

        if (failed.length > 0) {
            console.warn(`[ValidationClient] Multi-file: ${failed.length}/${files.length} files failed`);
        }
        console.log(`[ValidationClient] Multi-file validation complete: ${allIssues.length} issues across ${files.length} files`);

        return {
            issues: allIssues,
            rawIssues: [],
            metadata: {
                validatorVersion: '1.0',
                executionTime: Date.now() - startedAt,
                validatorsUsed: ['ai-validator'],
            },
        };
    }

    /**
     * Wait for a job result using WebSocket "Hooks" or Polling Fallback.
     * (The WebSocket push path isn't actually wired up server-side yet — this
     * always falls through to polling in practice; see apps/api/src/websocket/index.ts.)
     *
     * Auth-fatal HTTP codes (401/403/404) stop polling immediately instead of looping —
     * a JWT that has expired mid-validation will keep returning 401 forever otherwise,
     * because the catch block used to swallow every error.
     */
    private async waitForJobResult(jobId: string): Promise<ValidationResult> {
        // 10 min. The server now enforces a 90s-per-validator timeout by default
        // (VALIDATOR_TIMEOUT_MS, apps/api/src/orchestrator/runner.ts — previously
        // disabled entirely, which let a stuck AI call hang a job forever). Large
        // files still validate in sequential AI slices (~100s each), so a
        // multi-slice file can legitimately take a few minutes — this client-side
        // cap is a last resort if the worker (apps/worker, polling MongoDB via
        // Agenda — no Redis involved) is down or the job was dropped.
        const TIMEOUT_MS = 10 * 60 * 1000;
        // 3s was the original; lowered to 1s so users see the completion
        // status within ~1s of the worker finishing instead of up to 3s later.
        // The /validate/result endpoint is a single indexed Mongo lookup, so
        // 1s polling is cheap for the API too. Drop to 500ms only if profiling
        // says Mongo lookups are still the bottleneck.
        const POLL_INTERVAL_MS = 1000;
        let lastSeenStatus: string | undefined;
        let consecutiveAuthFailures = 0;

        return new Promise((resolve, reject) => {
            let settled = false;

            const cleanup = () => {
                this.socket?.off(WebSocketEvent.VALIDATION_RESULT, handleResult);
                this.socket?.off('validation.failed', handleFailure);
                clearInterval(pollingInterval);
                clearTimeout(timeoutHandle);
            };

            const safeResolve = (value: ValidationResult) => {
                if (settled) return;
                settled = true;
                cleanup();
                resolve(value);
            };

            const safeReject = (err: Error) => {
                if (settled) return;
                settled = true;
                cleanup();
                reject(err);
            };

            // The worker persists job results as `{ success, result, creditsUsed }`
            // (apps/worker/src/worker.ts). The API and WS layers pass that envelope
            // through verbatim. Callers of waitForJobResult expect a bare
            // ValidationResult, so unwrap one level if the envelope is present.
            const unwrapJobResult = (raw: any): ValidationResult => {
                if (raw && typeof raw === 'object' && 'result' in raw && raw.result && typeof raw.result === 'object' && 'issues' in raw.result) {
                    return raw.result as ValidationResult;
                }
                return raw as ValidationResult;
            };

            const handleResult = (data: any) => {
                if (data.jobId === jobId) {
                    console.log(`[ValidationClient] Received result via Hook for ${jobId}`);
                    safeResolve(unwrapJobResult(data.result));
                }
            };

            const handleFailure = (data: any) => {
                if (data.jobId === jobId) {
                    console.error(`[ValidationClient] Job ${jobId} failed:`, data.error);
                    safeReject(new Error(data.error || 'Job execution failed'));
                }
            };

            // 1. Setup WebSocket Hook (Primary)
            if (this.socket && this.socket.connected) {
                this.socket.emit('subscribe:validation', jobId);
                this.socket.on(WebSocketEvent.VALIDATION_RESULT, handleResult);
                this.socket.on('validation.failed', handleFailure);
            }

            // 2. Setup Polling Fallback (Secondary)
            const pollingInterval = setInterval(async () => {
                try {
                    const resp = await this.axios.get(`/validate/result/${jobId}`);
                    const { status, result, error: jobError } = resp.data?.data || {};
                    if (status && status !== lastSeenStatus) {
                        console.log(`[ValidationClient] Job ${jobId} status: ${status}`);
                        lastSeenStatus = status;
                    }

                    // Reset auth failure streak on any successful response.
                    consecutiveAuthFailures = 0;

                    if (status === 'completed' && result) {
                        console.log(`[ValidationClient] Received result via Polling for ${jobId}`);
                        safeResolve(unwrapJobResult(result));
                    } else if (status === 'failed') {
                        safeReject(new Error(jobError ? `Job failed: ${jobError}` : 'Job failed during polling'));
                    }
                } catch (err: any) {
                    const status = err?.response?.status;

                    if (status === 401) {
                        // The axios interceptor already tried a refresh+retry on
                        // this poll request and we still got 401 back. That means
                        // either the refresh-token is genuinely dead (in which
                        // case AuthManager.refreshAccessToken already logged the
                        // user out and notified) or it's a transient race. Either
                        // way, don't kill the entire validation here — let the
                        // TIMEOUT_MS guard be the only terminal failure. If the
                        // user truly got logged out, the next poll will just keep
                        // returning 401 until the timeout fires.
                        consecutiveAuthFailures++;
                    } else if (status === 403) {
                        safeReject(new Error('Access denied to this validation job.'));
                    } else if (status === 404) {
                        safeReject(new Error(
                            `Validation job no longer exists on the server (jobId: ${jobId}). ` +
                            `The queue may have been cleared or the worker dropped the job.`
                        ));
                    }
                    // Any other transient error: let the timeout below cap the wait.
                }
            }, POLL_INTERVAL_MS);

            // 3. Hard timeout — last line of defence against a stuck worker / dead queue.
            const timeoutHandle = setTimeout(() => {
                const stuckStatus = lastSeenStatus || 'unknown';
                safeReject(new Error(
                    `Validation timed out after ${Math.round(TIMEOUT_MS / 1000)}s ` +
                    `(job ${jobId} last status: ${stuckStatus}). ` +
                    `The backend worker (apps/worker, polling MongoDB via Agenda — this ` +
                    `project doesn't use Redis) may be down, stuck on this job, or an AI ` +
                    `provider call never returned. Check the worker's logs for job ${jobId}. ` +
                    `If you have your own AI API key, configure BYOK to validate locally instead.`
                ));
            }, TIMEOUT_MS);
        });
    }

    /**
     * Ask the backend planner how to fulfil a chat request — same endpoint the
     * CLI chatbot uses (apps/cli ChatAgent.planViaBackend → POST /agent/plan).
     * Returns null if the backend declines (so the caller falls back to the
     * deterministic heuristic planner). Never throws — chat must keep working.
     */
    async plan(
        message: string,
        candidateFiles: string[],
    ): Promise<{ scope: string; paths?: string[]; patterns?: string[]; reply: string } | null> {
        try {
            const resp = await this.axios.post('/agent/plan', {
                message,
                candidateFiles: candidateFiles.slice(0, 300),
            });
            const data = resp.data?.data ?? resp.data;
            if (!data || data.fallback) return null;
            const scope = ['file', 'files', 'project', 'git-changed', 'none'].includes(data.scope)
                ? data.scope
                : 'none';
            return {
                scope,
                paths: Array.isArray(data.paths) ? data.paths.map(String) : undefined,
                patterns: Array.isArray(data.patterns) ? data.patterns.map(String) : undefined,
                reply: typeof data.reply === 'string' && data.reply.trim() ? data.reply.trim() : 'On it.',
            };
        } catch {
            return null;
        }
    }

    async validateSync(request: ValidationRequest): Promise<ValidationResult> {
        this.throwIfRateLimited();
        const maxIssues = this.config.get('maxIssues');

        // BYOK: bypass backend ONLY when the user has explicitly configured their own provider key.
        // Plan is intentionally NOT part of this gate — BYOK is a per-key decision, not a per-plan one.
        // Stale BYOK config from a previous session is cleared on logout and on dashboard re-sync,
        // so reaching this branch means the current user actually has BYOK configured right now.
        const localApiKey = secretsManager.getByokApiKey();
        const localProvider = (this.config.get<string>('provider') || '').trim();
        const localModel = this.config.get<string>('model');

        if (localApiKey.length > 10 && localProvider) {
            console.log(`[ValidationClient] BYOK active (${localProvider}). Validating locally, no backend hit.`);
            const { LocalAIClient } = require('./LocalAIClient');
            const localClient = new LocalAIClient(localProvider, localApiKey, localModel);
            const result = await localClient.validateLocally({
                ...request,
                preferences: {
                    ...request.preferences,
                    maxIssues: maxIssues === -1 ? undefined : maxIssues
                }
            });
            console.log(`[ValidationClient] Local validation complete: ${result.issues?.length || 0} issues found`);
            return result;
        }

        console.log(`[VillaExtension] validateSync called for: ${request.fileName}`);

        console.log(`[VillaExtension] Content length: ${request.content?.length || 0} chars`);

        console.log(`[VillaExtension] Language: ${request.language}`);



        // Log the validation request

        this.logValidationRequest(request);



        // INDUSTRIAL SCALE: Use /async route to free up server connections
        const startedAt = Date.now();
        let resp;
        try {
            resp = await this.axios.post('/validate/async', {
                ...request,
                preferences: {
                    ...request.preferences,
                    maxIssues: maxIssues === -1 ? undefined : maxIssues
                }
            });
        } catch (postErr: any) {
            // Fallback to sync if async is not available on this server version
            if (postErr?.response?.status === 404) {
                console.log('[ValidationClient] /async not found, falling back to /sync');
                resp = await this.axios.post('/validate/sync', request);
            } else {
                console.error(`[ValidationClient] Async request failed: ${postErr?.message}`);
                throw postErr;
            }
        }

        if (resp.status === 429) return this.handle429AndThrow(resp);

        // If we got a jobId, wait for the result via Hook or Polling
        if (resp.data?.data?.jobId) {
            const jobId = resp.data.data.jobId;
            console.log(`[ValidationClient] Job enqueued: ${jobId}. Waiting for Hook...`);
            return this.waitForJobResult(jobId);
        }

        const payload = (resp as any)?.data;

        if (payload && payload.success === false) {

            const msg = payload?.error?.message || payload?.data?.message || 'Validation failed';

            console.error(`[VillaExtension] Validation failed: ${msg}`);

            const err: any = new Error(msg);

            err.status = resp.status;

            throw err;

        }



        const result = payload?.data ?? payload;

        console.log(`[VillaExtension] Validation complete: ${result.issues?.length || 0} issues found`);

        

        // Log the response

        this.logValidationResponse(result);



        return result;

    }



    async validateAsync(request: ValidationRequest): Promise<string> {

        this.throwIfRateLimited();

        const maxIssues = this.config.get('maxIssues');



        const resp = await this.axios.post<AsyncValidationResponse>('/validate/async', {

            ...request,

            preferences: {

                ...request.preferences,

                maxIssues: maxIssues === -1 ? undefined : maxIssues

            }

        });



        if ((resp as any).status === 429) {

            return this.handle429AndThrow(resp);

        }



        const payload = (resp as any)?.data;

        if (payload && (payload as any).success === false) {

            const msg = (payload as any)?.error?.message || (payload as any)?.data?.message || 'Async validation failed';

            const err: any = new Error(msg);

            err.status = (resp as any).status;

            throw err;

        }



        return (resp.data as any)?.data?.jobId ?? (resp.data as any)?.jobId;

    }



    async getJobStatus(jobId: string): Promise<ValidationResult | null> {

        const resp = await this.axios.get(`/jobs/${jobId}/status`);

        return resp.data?.data ?? resp.data ?? null;

    }



    async sendFeedback(feedback: any): Promise<void> {

        await this.axios.post('/feedback', feedback);

    }



    // ============================================================================

    // Phase 1-3: Streaming Validation API

    // ============================================================================



    async discoverFiles(workspaceRoot: string): Promise<any> {

        this.throwIfRateLimited();



        console.log('[VillaExtension] Discovering files for workspace:', workspaceRoot);



        const resp = await this.axios.post('/validate/discover', {

            workspaceRoot,

            maxFiles: 1000

        });



        if (resp.status === 429) {

            return this.handle429AndThrow(resp);

        }



        return resp.data;

    }



    // Client-side file discovery for remote API support

    // Scans files locally and returns file list with metadata

    async discoverFilesLocal(workspaceRoot: string, maxFiles: number = 1000, aiModel?: string): Promise<any> {

        const files: Array<{ path: string; relativePath: string; size: number; language: string; content: string }> = [];

        const largeFiles: Array<{ path: string; relativePath: string; size: number }> = [];

        const entryPoints: string[] = [];

        const languages = new Map<string, number>();



        const SUPPORTED_EXTENSIONS = new Map([

            ['.ts', 'typescript'], ['.tsx', 'typescript'],

            ['.js', 'javascript'], ['.jsx', 'javascript'],

            ['.mjs', 'javascript'], ['.cjs', 'javascript'],

            ['.py', 'python'], ['.java', 'java'],

            ['.go', 'go'], ['.rs', 'rust'],

            ['.cpp', 'cpp'], ['.cc', 'cpp'], ['.cxx', 'cpp'],

            ['.c', 'c'], ['.cs', 'csharp'],

            ['.rb', 'ruby'], ['.php', 'php'],

            ['.swift', 'swift'], ['.kt', 'kotlin'],

            ['.scala', 'scala'], ['.vue', 'vue'],

            ['.svelte', 'svelte']

        ]);



        const EXCLUDE_PATTERNS = [

            'node_modules',

            'bower_components',

            'jspm_packages',

            '.pnpm-store',

            'vendor',

            'dist',

            'build',

            'out',

            '.output',

            '.nuxt',

            '.next',

            '.vercel',

            '.serverless',

            'target',

            'bin',

            'obj',

            'coverage',

            '.nyc_output',

            '__pycache__',

            '.pytest_cache',

            '.tox',

            '__tests__',

            '__mocks__',

            '__fixtures__',

            'cypress',

            'playwright-report',

            'test-results',

            'tests',

            'test',

            'spec',

            '*.spec.*',

            '*.test.*',

            'e2e',

            '.git',

            '.vscode',

            '.idea',

            '.cache',

            '.turbo',

            '*.log',

            '*.lock',

            '*.min.js',

            '*.min.css',

            '*.md',

            '*.markdown',

            '*.txt',

            '*.json',

            '*.yaml',

            '*.yml',

            '.env*',

            '*.png',

            '*.jpg',

            '*.jpeg',

            '*.gif',

            '*.svg',

            '*.ico',

            '*.webp',

            '*.pdf'

        ];



        const ENTRY_PATTERNS = [

            /index\.(ts|tsx|js|jsx|mjs)$/i,

            /main\.(ts|tsx|js|jsx|mjs)$/i,

            /app\.(ts|tsx|js|jsx|mjs)$/i,

            /server\.(ts|tsx|js|jsx|mjs)$/i,

            /cli\.(ts|tsx|js|jsx|mjs)$/i

        ];



        const MAX_FILE_SIZE = 1024 * 1024; // 1MB



        function shouldExclude(name: string, relativePath: string): boolean {

            const normalizedPath = relativePath.replace(/\\/g, '/');

            return EXCLUDE_PATTERNS.some(pattern => {

                if (pattern.includes('*')) {

                    const regex = new RegExp(pattern.replace(/\*/g, '.*').replace(/\./g, '\\.'));

                    return regex.test(name) || regex.test(normalizedPath);

                }

                return name === pattern ||

                       normalizedPath.includes(`/${pattern}/`) ||

                       (pattern.startsWith('.') && name.startsWith(pattern));

            });

        }



        function detectLanguage(fileName: string): string | null {

            const ext = path.extname(fileName).toLowerCase();

            return SUPPORTED_EXTENSIONS.get(ext) || null;

        }



        function isEntryPoint(fileName: string, relativePath: string): boolean {

            const normalizedPath = relativePath.replace(/\\/g, '/');

            return ENTRY_PATTERNS.some(pattern => pattern.test(normalizedPath));

        }



        async function scanDirectory(currentDir: string, relativeDir: string): Promise<void> {

            if (files.length >= maxFiles) return;



            const fullDirPath = path.join(currentDir, relativeDir);

            const entries = await fs.promises.readdir(fullDirPath, { withFileTypes: true });



            for (const entry of entries) {

                if (files.length >= maxFiles) break;



                const relativePath = relativeDir

                    ? path.join(relativeDir, entry.name)

                    : entry.name;



                if (shouldExclude(entry.name, relativePath)) continue;



                if (entry.isDirectory()) {

                    await scanDirectory(currentDir, relativePath);

                } else if (entry.isFile()) {

                    const fullPath = path.join(currentDir, relativePath);

                    const stats = await fs.promises.stat(fullPath);



                    if (stats.size > MAX_FILE_SIZE) {

                        largeFiles.push({

                            path: fullPath,

                            relativePath,

                            size: stats.size

                        });

                        continue;

                    }



                    const language = detectLanguage(entry.name);

                    if (!language) continue;



                    try {

                        const content = await fs.promises.readFile(fullPath, 'utf-8');

                        files.push({

                            path: fullPath,

                            relativePath,

                            size: stats.size,

                            language,

                            content

                        });



                        languages.set(language, (languages.get(language) || 0) + 1);



                        if (isEntryPoint(entry.name, relativePath)) {

                            entryPoints.push(relativePath);

                        }

                    } catch (err) {

                        console.warn(`[VillaExtension] Failed to read file: ${fullPath}`, err);

                    }

                }

            }

        }



        try {

            await scanDirectory(workspaceRoot, '');

        } catch (err) {

            console.error('[VillaExtension] Failed to scan workspace:', err);

            throw new Error(`Failed to scan workspace: ${err}`);

        }



        const MODEL_PRICING: Record<string, { input: number; output: number; description: string }> = {

            'claude-3-opus': { input: 0.015, output: 0.075, description: 'Claude 3 Opus' },

            'claude-3-sonnet': { input: 0.003, output: 0.015, description: 'Claude 3 Sonnet' },

            'claude-3-haiku': { input: 0.00025, output: 0.00125, description: 'Claude 3 Haiku' },

            'gpt-4': { input: 0.03, output: 0.06, description: 'GPT-4' },

            'gpt-4-turbo': { input: 0.01, output: 0.03, description: 'GPT-4 Turbo' },

            'gpt-3.5-turbo': { input: 0.0005, output: 0.0015, description: 'GPT-3.5 Turbo' },

            'groq-llama-3-70b': { input: 0.0007, output: 0.0009, description: 'Groq Llama 3 70B' },

            'groq-llama-3-8b': { input: 0.0002, output: 0.0002, description: 'Groq Llama 3 8B' },

            'default': { input: 0.003, output: 0.012, description: 'Default (Sonnet-level)' }

        };

        const TOKENS_PER_LINE = 4.5;



        const totalLines = files.reduce((sum, f) => sum + f.content.split(/\r?\n/).length, 0);

        const totalSizeBytes = files.reduce((sum, f) => sum + f.size, 0);



        const normalizedModel = this.normalizeAiModel(aiModel);

        const pricing = MODEL_PRICING[normalizedModel] || MODEL_PRICING.default;

        const estimatedInputTokens = totalLines * TOKENS_PER_LINE;

        const estimatedOutputTokens = files.length * 500;

        const inputCost = (estimatedInputTokens / 1000) * pricing.input;

        const outputCost = (estimatedOutputTokens / 1000) * pricing.output;

        const estimatedCost = Math.round((inputCost + outputCost) * 100) / 100;

        const estimatedTimeSeconds = Math.round(files.length * 2.5);



        return {

            success: true,

            data: {

                fileCount: files.length,

                totalLines,

                totalSizeBytes,

                estimatedCost,

                estimatedTimeSeconds,

                files,

                largeFiles,

                entryPoints,

                languages: Object.fromEntries(languages),

                costBreakdown: {

                    model: normalizedModel,

                    inputTokens: Math.round(totalLines * 4.5),

                    outputTokens: files.length * 500,

                    inputCost: Math.round(inputCost * 1000) / 1000,

                    outputCost: Math.round(outputCost * 1000) / 1000,

                    description: pricing.description

                }

            }

        };

    }



    async createStreamSession(workspaceRoot: string, filePaths: string[]): Promise<any> {

        this.throwIfRateLimited();



        console.log('[VillaExtension] Creating stream session for', filePaths.length, 'files');



        // Plan is read from the JWT server-side; sending it here was a client-trust
        // hole (a client could spoof a higher tier).
        const resp = await this.axios.post('/validate/stream-session', {

            workspaceRoot,

            filePaths,

            options: {

                maxConcurrency: 3,

                batchSize: 5,

                enablePrioritization: true,

                cacheValidations: true,

                stopOnError: false

            }

        });



        if (resp.status === 429) {

            return this.handle429AndThrow(resp);

        }



        return resp.data;

    }



    // Create stream session with file contents (for remote API support)

    async createStreamSessionWithFiles(files: Array<{ path: string; relativePath: string; content: string; language: string }>): Promise<any> {

        this.throwIfRateLimited();



        console.log('[VillaExtension] Creating stream session with', files.length, 'files (with content)');



        try {

            // Plan comes from the JWT server-side; sending it here was a client-trust hole.
            const resp = await this.axios.post('/validate/stream-session-files', {

                files,

                options: {

                    maxConcurrency: 10,

                    batchSize: 5,

                    enablePrioritization: true,

                    cacheValidations: true,

                    stopOnError: false

                }

            });



            if (resp.status === 429) {

                return this.handle429AndThrow(resp);

            }



            // Log response for debugging

            console.log('[VillaExtension] Stream session response:', {

                status: resp.status,

                success: resp.data?.success,

                hasData: !!resp.data?.data,

                error: resp.data?.error

            });



            // Handle non-2xx responses

            if (resp.status >= 400) {

                const errorMsg = resp.data?.error?.message || resp.data?.message || `HTTP ${resp.status}`;

                console.error('[VillaExtension] Stream session failed:', errorMsg);

                return { success: false, error: errorMsg };

            }



            return resp.data;

        } catch (error: any) {

            console.error('[VillaExtension] Stream session error:', error?.message);

            // Return structured error so caller can check success field

            return { 

                success: false, 

                error: error?.response?.data?.error?.message || error?.response?.data?.message || error?.message || 'Request failed' 

            };

        }

    }



    async cancelStream(sessionId: string): Promise<void> {

        try {

            await this.axios.delete(`/validate/stream/${sessionId}`);

        } catch (error) {

            console.error('[VillaExtension] Failed to cancel stream:', error);

        }

    }



    async connectWebSocket(): Promise<void> {
        // Fetch token before connecting
        const token = await this.getAccessTokenAsync();
        
        // Non-blocking WebSocket connection
        setImmediate(() => {
            try {
                const wsTimeoutMsRaw = this.config.get<number>('wsTimeoutMs');
                const wsTimeoutMs = Number.isFinite(wsTimeoutMsRaw) ? Math.max(0, wsTimeoutMsRaw) : 20_000;
                this.socket = io(this.apiUrl, {
                    transports: ['websocket'],
                    auth: { token: token },
                    extraHeaders: { 'X-API-Key': this.apiKey },
                    reconnection: true,
                    reconnectionAttempts: 3,
                    reconnectionDelay: 1000,
                    timeout: wsTimeoutMs,
                    autoConnect: true
                });



                this.socket.on('connect', () => {

                    console.log('[AI Validator] WebSocket connected');

                });



                this.socket.on('disconnect', () => {

                    console.log('[AI Validator] WebSocket disconnected');

                });



                this.socket.on('connect_error', (err) => {

                    console.warn('[AI Validator] WebSocket error', err?.message);

                });



                this.socket.on('validation.result', (payload: { jobId: string; result: ValidationResult }) => {

                    const cb = this.jobCallbacks.get(payload.jobId);

                    if (cb) {

                        cb(payload.result);

                        this.jobCallbacks.delete(payload.jobId);

                    }

                });

            } catch (e) {

                console.warn('[AI Validator] Failed to connect WebSocket', (e as Error).message);

            }

        });

    }



    disconnectWebSocket(): void {

        try {

            this.socket?.close();

            this.socket = undefined;

        } catch {}

    }



    private normalizeAiModel(model: string | undefined): string {

        const m = (model || '').toLowerCase();

        if (!m) return 'default';

        

        // Claude models (including newer 3.5 variants)

        if (m.includes('claude-3') && m.includes('opus')) return 'claude-3-opus';

        if ((m.includes('claude-3') || m.includes('claude3')) && m.includes('sonnet')) return 'claude-3-sonnet';

        if ((m.includes('claude-3') || m.includes('claude3')) && m.includes('haiku')) return 'claude-3-haiku';

        

        // GPT-4 models (including 4o, 4-turbo, 4o-mini)

        if (m.includes('gpt-4o-mini') || m.includes('4o-mini')) return 'gpt-4-turbo'; // Similar pricing

        if (m.includes('gpt-4o') || m.includes('4o')) return 'gpt-4-turbo'; // GPT-4o uses similar pricing tier

        if (m.includes('gpt-4') && (m.includes('turbo') || m.includes('preview'))) return 'gpt-4-turbo';

        if (m.includes('gpt-4')) return 'gpt-4';

        

        // GPT-3.5 models

        if (m.includes('gpt-3.5') || m.includes('gpt3.5') || m.includes('gpt35')) return 'gpt-3.5-turbo';

        

        // Llama models (Groq and others)

        if (m.includes('llama') && (m.includes('70b') || m.includes('70'))) return 'groq-llama-3-70b';

        if (m.includes('llama') && (m.includes('8b') || m.includes('8') || m.includes('llama3'))) return 'groq-llama-3-8b';

        if (m.includes('llama')) return 'groq-llama-3-70b'; // Default to 70B for unspecified Llama

        

        // Gemini models

        if (m.includes('gemini') && m.includes('pro')) return 'gpt-4-turbo'; // Similar pricing tier

        if (m.includes('gemini')) return 'gpt-3.5-turbo'; // Flash = cheaper tier

        

        return 'default';

    }



    async getAiModelForEstimation(): Promise<string> {

        const now = Date.now();

        if (this.cachedAiModelForEstimation && now - this.cachedAiModelForEstimation.ts < 60_000) {

            return this.cachedAiModelForEstimation.value;

        }



        try {

            const resp = await this.axios.get('/model-providers');

            const items = resp.data?.data;

            const first = Array.isArray(items) ? items[0] : undefined;

            const model = first?.defaultModel || first?.model || first?.name;

            const normalized = this.normalizeAiModel(model);

            this.cachedAiModelForEstimation = { value: normalized, ts: now };

            return normalized;

        } catch {

            const normalized = 'default';

            this.cachedAiModelForEstimation = { value: normalized, ts: now };

            return normalized;

        }

    }

}

