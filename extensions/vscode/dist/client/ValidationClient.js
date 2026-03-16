"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ValidationClient = void 0;
const axios_1 = __importDefault(require("axios"));
const socket_io_client_1 = require("socket.io-client");
const vscode = __importStar(require("vscode"));
class ValidationClient {
    constructor(config) {
        this.fallbackUrl = 'http://localhost:3000';
        this.usingFallback = false;
        this.jobCallbacks = new Map();
        this.rateLimitedUntilMs = 0;
        this.lastRateLimitNoticeMs = 0;
        this.isRefreshing = false;
        this.refreshSubscribers = [];
        this.config = config;
        this.apiUrl = config.get('apiUrl') || 'https://extention-2-6j5l.onrender.com';
        // Use 'test-api-key' in development if no key is configured
        this.apiKey = config.get('apiKey') || 'test-api-key';
        this.axios = axios_1.default.create({
            baseURL: `${this.apiUrl}/api/v1`,
            timeout: 10000,
            validateStatus: (status) => status < 500
        });
        // Add response interceptor to handle connection failures and fallback
        this.axios.interceptors.response.use(response => response, async (error) => {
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
        });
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
                }
                else {
                    console.log('[ValidationClient] No valid token returned');
                }
            }
            else {
                console.log('[ValidationClient] No authManager set!');
            }
            if (this.accessToken) {
                config.headers['Authorization'] = `Bearer ${this.accessToken}`;
                console.log('[ValidationClient] Using Bearer token');
            }
            else {
                config.headers['X-API-Key'] = this.apiKey;
                console.log('[ValidationClient] Using API key fallback');
            }
            return config;
        });
        // Response interceptor for automatic token refresh on 401
        this.axios.interceptors.response.use(response => response, async (error) => {
            const originalRequest = error.config;
            if (error?.response?.status === 401 && this.authManager && !originalRequest?._retry) {
                if (this.isRefreshing) {
                    // Wait for refresh to complete
                    return new Promise((resolve) => {
                        this.refreshSubscribers.push((token) => {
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
                    }
                    else {
                        // Refresh failed, logout
                        await this.authManager.logout();
                        vscode.window.showErrorMessage('Session expired. Please login again.');
                    }
                }
                catch (refreshError) {
                    console.error('Token refresh failed:', refreshError);
                }
                finally {
                    this.isRefreshing = false;
                }
            }
            else if (error?.response?.status === 401) {
                vscode.window.showErrorMessage('Authentication failed. Please check your API key.');
            }
            else if (error?.response?.status === 429) {
                vscode.window.showWarningMessage('Rate limit exceeded. Please try again later.');
            }
            return Promise.reject(error);
        });
    }
    setAuthManager(authManager) {
        this.authManager = authManager;
        // Set initial token from authManager
        authManager.getAccessToken().then(token => {
            if (token)
                this.accessToken = token;
        });
    }
    setAccessToken(token) {
        this.accessToken = token;
    }
    throwIfRateLimited() {
        const now = Date.now();
        if (now < this.rateLimitedUntilMs) {
            const waitMs = this.rateLimitedUntilMs - now;
            const err = new Error(`Rate limited. Try again in ${Math.ceil(waitMs / 1000)}s.`);
            err.status = 429;
            err.retryAfterMs = waitMs;
            throw err;
        }
    }
    handle429AndThrow(resp) {
        const now = Date.now();
        // Axios normalizes header keys to lowercase
        const retryAfterHeader = resp?.headers?.['retry-after'];
        const retryAfterSeconds = retryAfterHeader != null ? Number(retryAfterHeader) : NaN;
        // Default to 60s when server doesn't provide Retry-After
        const retryAfterMs = Number.isFinite(retryAfterSeconds)
            ? Math.max(0, retryAfterSeconds) * 1000
            : 60000;
        this.rateLimitedUntilMs = Math.max(this.rateLimitedUntilMs, now + retryAfterMs);
        // Avoid spamming the user with popups
        if (now - this.lastRateLimitNoticeMs > 10000) {
            this.lastRateLimitNoticeMs = now;
            vscode.window.showWarningMessage(`AI Validator rate limit hit. Pausing requests for ${Math.ceil(retryAfterMs / 1000)}s.`);
        }
        const err = new Error('Rate limit exceeded');
        err.status = 429;
        err.retryAfterMs = retryAfterMs;
        throw err;
    }
    async validateSync(request) {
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
        const payload = resp?.data;
        if (payload && payload.success === false) {
            const msg = payload?.error?.message || payload?.data?.message || 'Validation failed';
            const err = new Error(msg);
            err.status = resp.status;
            throw err;
        }
        return payload?.data ?? payload;
    }
    countFunctions(content, language) {
        // Count function declarations, expressions, and arrow functions
        let count = 0;
        // Match various function patterns
        const patterns = [
            /function\s+\w+\s*\(/g, // function declarations
            /const\s+\w+\s*=\s*function/g, // const x = function
            /const\s+\w+\s*=\s*\(/g, // const x = (...
            /let\s+\w+\s*=\s*function/g, // let x = function  
            /let\s+\w+\s*=\s*\(/g, // let x = (...
            /var\s+\w+\s*=\s*function/g, // var x = function
            /\w+\s*:\s*function/g, // method: function
            /\w+\s*\([^)]*\)\s*=>/g, // arrow functions with params
            /async\s+function/g, // async functions
            /async\s+\w+\s*\(/g, // async arrow/declarations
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
                /\w+\s*\([^)]*\)\s*:\s*\w+/g, // method(): type
                /constructor\s*\(/g, // constructor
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
    async validateAsync(request) {
        this.throwIfRateLimited();
        const maxIssues = this.config.get('maxIssues');
        // Detect large files (>15 functions) and enable chunked mode
        const functionCount = this.countFunctions(request.content, request.language);
        const shouldUseChunkedMode = functionCount > 15;
        if (shouldUseChunkedMode) {
            console.log(`[ValidationClient] Large file detected (${functionCount} functions), enabling chunked progressive validation (async)`);
        }
        const resp = await this.axios.post('/validate/async', {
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
        const payload = resp?.data;
        if (payload && payload.success === false) {
            const msg = payload?.error?.message || payload?.data?.message || 'Async validation failed';
            const err = new Error(msg);
            err.status = resp.status;
            throw err;
        }
        return resp.data?.data?.jobId ?? resp.data?.jobId;
    }
    async getJobStatus(jobId) {
        const resp = await this.axios.get(`/jobs/${jobId}/status`);
        return resp.data?.data ?? resp.data ?? null;
    }
    async sendFeedback(feedback) {
        await this.axios.post('/feedback', feedback);
    }
    connectWebSocket() {
        // Non-blocking WebSocket connection
        setImmediate(() => {
            try {
                this.socket = (0, socket_io_client_1.io)(this.apiUrl, {
                    transports: ['websocket'],
                    extraHeaders: { 'X-API-Key': this.apiKey },
                    reconnection: true,
                    reconnectionAttempts: 3,
                    reconnectionDelay: 1000,
                    timeout: 0, // 15 second timeout for complex validation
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
                this.socket.on('validation.result', (payload) => {
                    const cb = this.jobCallbacks.get(payload.jobId);
                    if (cb) {
                        cb(payload.result);
                        this.jobCallbacks.delete(payload.jobId);
                    }
                });
            }
            catch (e) {
                console.warn('[AI Validator] Failed to connect WebSocket', e.message);
            }
        });
    }
    disconnectWebSocket() {
        try {
            this.socket?.close();
            this.socket = undefined;
        }
        catch { }
    }
}
exports.ValidationClient = ValidationClient;
//# sourceMappingURL=ValidationClient.js.map