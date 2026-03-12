import axios, { AxiosInstance, AxiosError } from 'axios';
import { io, Socket } from 'socket.io-client';
import * as vscode from 'vscode';
import { ValidationRequest, ValidationResult, AsyncValidationResponse, ValidationOptions } from '../types/shared';
import { ConfigurationManager } from '../config/ConfigurationManager';
import { AuthManager } from '../auth/AuthManager';

export class ValidationClient {
    private axios: AxiosInstance;
    private socket?: Socket;
    private config: ConfigurationManager;
    private apiUrl: string;
    private fallbackUrl: string = 'http://localhost:3000';
    private usingFallback: boolean = false;
    private apiKey: string;
    private accessToken?: string;
    private jobCallbacks: Map<string, (result: ValidationResult) => void> = new Map();
    private rateLimitedUntilMs: number = 0;
    private lastRateLimitNoticeMs: number = 0;
    private authManager?: AuthManager;
    private isRefreshing: boolean = false;
    private refreshSubscribers: ((token: string) => void)[] = [];

    constructor(config: ConfigurationManager) {
        this.config = config;
        this.apiUrl = config.get('apiUrl') as string || 'https://extention-2-6j5l.onrender.com';
        // Use 'test-api-key' in development if no key is configured
        this.apiKey = config.get('apiKey') as string || 'test-api-key';

        this.axios = axios.create({
            baseURL: `${this.apiUrl}/api/v1`,
            timeout: 10000,
            validateStatus: (status) => status < 500
        });

        // Add response interceptor to handle connection failures and fallback
        this.axios.interceptors.response.use(
            response => response,
            async (error: AxiosError) => {
                // If connection failed and not already using fallback, try localhost
                if (!this.usingFallback && 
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

    async validateSync(request: ValidationRequest): Promise<ValidationResult> {
        this.throwIfRateLimited();
        const maxIssues = this.config.get('maxIssues');

        // Detect large files (>15 functions) and enable chunked mode
        const functionCount = this.countFunctions(request.content, request.language);
        const shouldUseChunkedMode = functionCount > 15;

        if (shouldUseChunkedMode) {
            console.log(`[ValidationClient] Large file detected (${functionCount} functions), enabling chunked progressive validation`);
        }

        const resp = await this.axios.post('/validate/sync', {
            ...request,
            preferences: {
                ...request.preferences,
                // Pass undefined if maxIssues is -1 (unlimited)
                maxIssues: maxIssues === -1 ? undefined : maxIssues
            },
            options: {
                ...request.options,
                chunkedMode: shouldUseChunkedMode
            }
        });

        if (resp.status === 429) {
            return this.handle429AndThrow(resp);
        }

        // If backend returns a structured error payload, surface it as an exception
        const payload = (resp as any)?.data;
        if (payload && payload.success === false) {
            const msg = payload?.error?.message || payload?.data?.message || 'Validation failed';
            const err: any = new Error(msg);
            err.status = resp.status;
            throw err;
        }

        return payload?.data ?? payload;
    }

    private countFunctions(content: string, language?: string): number {
        // Count function declarations, expressions, and arrow functions
        let count = 0;
        
        // Match various function patterns
        const patterns = [
            /function\s+\w+\s*\(/g,           // function declarations
            /const\s+\w+\s*=\s*function/g,   // const x = function
            /const\s+\w+\s*=\s*\(/g,          // const x = (...
            /let\s+\w+\s*=\s*function/g,     // let x = function  
            /let\s+\w+\s*=\s*\(/g,           // let x = (...
            /var\s+\w+\s*=\s*function/g,     // var x = function
            /\w+\s*:\s*function/g,           // method: function
            /\w+\s*\([^)]*\)\s*=>/g,         // arrow functions with params
            /async\s+function/g,             // async functions
            /async\s+\w+\s*\(/g,              // async arrow/declarations
        ];

        for (const pattern of patterns) {
            const matches = content.match(pattern);
            if (matches) {
                count += matches.length;
            }
        }

        // For TypeScript, also count interface methods and class methods
        if (language === 'typescript' || language === 'ts') {
            const tsPatterns = [
                /\w+\s*\([^)]*\)\s*:\s*\w+/g,  // method(): type
                /constructor\s*\(/g,             // constructor
            ];
            for (const pattern of tsPatterns) {
                const matches = content.match(pattern);
                if (matches) {
                    count += matches.length;
                }
            }
        }

        return count;
    }

    async validateAsync(request: ValidationRequest): Promise<string> {
        this.throwIfRateLimited();
        const maxIssues = this.config.get('maxIssues');

        // Detect large files (>15 functions) and enable chunked mode
        const functionCount = this.countFunctions(request.content, request.language);
        const shouldUseChunkedMode = functionCount > 15;

        if (shouldUseChunkedMode) {
            console.log(`[ValidationClient] Large file detected (${functionCount} functions), enabling chunked progressive validation (async)`);
        }

        const resp = await this.axios.post<AsyncValidationResponse>('/validate/async', {
            ...request,
            preferences: {
                ...request.preferences,
                // Pass undefined if maxIssues is -1 (unlimited)
                maxIssues: maxIssues === -1 ? undefined : maxIssues
            },
            options: {
                ...request.options,
                chunkedMode: shouldUseChunkedMode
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

    connectWebSocket(): void {
        // Non-blocking WebSocket connection
        setImmediate(() => {
            try {
                this.socket = io(this.apiUrl, {
                    transports: ['websocket'],
                    extraHeaders: { 'X-API-Key': this.apiKey },
                    reconnection: true,
                    reconnectionAttempts: 3,
                    reconnectionDelay: 1000,
                    timeout: 0,  // 15 second timeout for complex validation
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
