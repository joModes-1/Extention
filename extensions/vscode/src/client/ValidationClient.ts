import axios, { AxiosInstance, AxiosError } from 'axios';
import { io, Socket } from 'socket.io-client';
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { ValidationRequest, ValidationResult, AsyncValidationResponse, ValidationOptions } from '../types/shared';
import { ConfigurationManager } from '../config/ConfigurationManager';
import { AuthManager } from '../auth/AuthManager';

export class ValidationClient {
    private axios: AxiosInstance;
    private socket?: Socket;
    private config: ConfigurationManager; 
    private apiUrl: string;
    private fallbackUrl?: string;
    private usingFallback: boolean = false;
    private apiKey: string;
    private accessToken?: string;
    private jobCallbacks: Map<string, (result: ValidationResult) => void> = new Map();
    private rateLimitedUntilMs: number = 0;
    private lastRateLimitNoticeMs: number = 0;
    private authManager?: AuthManager;
    private isRefreshing: boolean = false;
    private refreshSubscribers: ((token: string) => void)[] = [];
    private logFilePath: string;

    constructor(config: ConfigurationManager) {
        this.config = config;
        const configuredApiUrl = (config.get('apiUrl') as string | undefined) || '';
        const normalizedApiUrl = configuredApiUrl.trim().replace(/\/+$/, '');
        this.apiUrl = normalizedApiUrl || 'http://localhost:3000';

        const enableLocalFallback = Boolean(config.get<boolean>('enableLocalFallback'));
        this.fallbackUrl = enableLocalFallback ? 'http://localhost:3000' : undefined;

        // Use 'test-api-key' in development if no key is configured
        this.apiKey = config.get('apiKey') as string || 'test-api-key';

        this.axios = axios.create({
            baseURL: `${this.apiUrl}/api/v1`,
            validateStatus: (status) => status < 500
        });

        // Set up log file path (same folder as workspace)
        this.logFilePath = path.join(process.cwd(), 'validation-extension.log');

        // Add response interceptor to handle connection failures and fallback
        this.axios.interceptors.response.use(
            response => response,
            async (error: AxiosError) => {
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
                    
                    // Retry the original request with fallback
                    if (error.config) {
                        error.config.baseURL = `${this.fallbackUrl}/api/v1`;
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

        // Add request interceptor to set auth headers (with proactive token refresh)
        this.axios.interceptors.request.use(async (config) => {
            console.log('[ValidationClient] Request interceptor - checking auth...');
            // Try to get a valid token (proactively refresh if needed)
            if (this.authManager) {
                console.log('[ValidationClient] AuthManager exists, calling ensureValidToken...');
                const validToken = await this.authManager.ensureValidToken();
                if (validToken) {
                    this.accessToken = validToken;
                    console.log('[ValidationClient] Got valid token');
                } else {
                    console.log('[ValidationClient] No valid token returned');
                }
            } else {
                console.log('[ValidationClient] No authManager set!');
            }
            
            if (this.accessToken) {
                config.headers['Authorization'] = `Bearer ${this.accessToken}`;
                console.log('[ValidationClient] Using Bearer token');
            } else {
                config.headers['X-API-Key'] = this.apiKey;
                console.log('[ValidationClient] Using API key fallback');
            }
            return config;
        });

        // Response interceptor for automatic token refresh on 401
        this.axios.interceptors.response.use(
            response => response,
            async (error: AxiosError) => {
                const originalRequest = error.config as any;
                
                if (error?.response?.status === 401 && this.authManager && !originalRequest?._retry) {
                    if (this.isRefreshing) {
                        // Wait for refresh to complete
                        return new Promise((resolve) => {
                            this.refreshSubscribers.push((token: string) => {
                                if (originalRequest) {
                                    originalRequest.headers['Authorization'] = `Bearer ${token}`;
                                    resolve(this.axios(originalRequest));
                                }
                            });
                        });
                    }
                    
                    originalRequest._retry = true;
                    this.isRefreshing = true;
                    
                    try {
                        const newToken = await this.authManager.refreshAccessToken();
                        if (newToken) {
                            this.accessToken = newToken;
                            originalRequest.headers['Authorization'] = `Bearer ${newToken}`;
                            // Notify subscribers
                            this.refreshSubscribers.forEach(callback => callback(newToken));
                            this.refreshSubscribers = [];
                            return this.axios(originalRequest);
                        } else {
                            // Refresh failed, logout
                            await this.authManager.logout();
                            vscode.window.showErrorMessage('Session expired. Please login again.');
                        }
                    } catch (refreshError) {
                        console.error('Token refresh failed:', refreshError);
                    } finally {
                        this.isRefreshing = false;
                    }
                } else if (error?.response?.status === 401) {
                    vscode.window.showErrorMessage('Authentication failed. Please check your API key.');
                } else if (error?.response?.status === 429) {
                    vscode.window.showWarningMessage('Rate limit exceeded. Please try again later.');
                }
                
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

        // Default to 60s when server doesn't provide Retry-After
        const retryAfterMs = Number.isFinite(retryAfterSeconds)
            ? Math.max(0, retryAfterSeconds) * 1000
            : 60_000;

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

    async validateSync(request: ValidationRequest): Promise<ValidationResult> {
        this.throwIfRateLimited();
        const maxIssues = this.config.get('maxIssues');

        console.log(`[VillaExtension] validateSync called for: ${request.fileName}`);
        console.log(`[VillaExtension] Content length: ${request.content?.length || 0} chars`);
        console.log(`[VillaExtension] Language: ${request.language}`);

        // Log the validation request
        this.logValidationRequest(request);

        console.log('[VillaExtension] Sending request to API...');
        const resp = await this.axios.post('/validate/sync', {
            ...request,
            preferences: {
                ...request.preferences,
                maxIssues: maxIssues === -1 ? undefined : maxIssues
            }
        });

        console.log(`[VillaExtension] API response status: ${resp.status}`);

        if (resp.status === 429) {
            console.warn('[VillaExtension] Rate limited!');
            return this.handle429AndThrow(resp);
        }

        // If backend returns a structured error payload, surface it as an exception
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

    async createStreamSession(workspaceRoot: string, filePaths: string[]): Promise<any> {
        this.throwIfRateLimited();
        
        console.log('[VillaExtension] Creating stream session for', filePaths.length, 'files');
        
        const resp = await this.axios.post('/validate/stream-session', {
            workspaceRoot,
            filePaths,
            userPlan: 'pro',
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

    async cancelStream(sessionId: string): Promise<void> {
        try {
            await this.axios.delete(`/validate/stream/${sessionId}`);
        } catch (error) {
            console.error('[VillaExtension] Failed to cancel stream:', error);
        }
    }

    connectWebSocket(): void {
        // Non-blocking WebSocket connection
        setImmediate(() => {
            try {
                const wsTimeoutMsRaw = this.config.get<number>('wsTimeoutMs');
                const wsTimeoutMs = Number.isFinite(wsTimeoutMsRaw) ? Math.max(0, wsTimeoutMsRaw) : 20_000;
                this.socket = io(this.apiUrl, {
                    transports: ['websocket'],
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
}
