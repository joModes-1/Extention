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
exports.AuthManager = void 0;
const vscode = __importStar(require("vscode"));
const axios_1 = __importDefault(require("axios"));
class AuthManager {
    constructor(context, apiUrl) {
        this.currentUser = null;
        this.context = context;
        this.apiUrl = apiUrl;
        // Check token expiration periodically
        this.startRefreshTimer();
    }
    startRefreshTimer() {
        // Check every 5 minutes if token needs refresh
        this.refreshTimer = setInterval(async () => {
            await this.ensureValidToken();
        }, 5 * 60 * 1000);
    }
    dispose() {
        if (this.refreshTimer) {
            clearInterval(this.refreshTimer);
        }
    }
    async login() {
        const email = await vscode.window.showInputBox({
            prompt: 'Enter your email',
            ignoreFocusOut: true
        });
        if (!email)
            return false;
        const password = await vscode.window.showInputBox({
            prompt: 'Enter your password',
            password: true,
            ignoreFocusOut: true
        });
        if (!password)
            return false;
        try {
            const response = await axios_1.default.post(`${this.apiUrl}/api/v1/auth/login`, {
                email,
                password
            });
            if (response.data?.success && response.data?.data) {
                const { accessToken, refreshToken, user } = response.data.data;
                await this.saveTokens({ accessToken, refreshToken });
                this.currentUser = user;
                vscode.window.showInformationMessage(`Welcome ${user.name || user.email}!`);
                return true;
            }
        }
        catch (error) {
            const message = error.response?.data?.error?.message || error.message || 'Login failed';
            vscode.window.showErrorMessage(`Login failed: ${message}`);
        }
        return false;
    }
    async logout() {
        await this.clearTokens();
        this.currentUser = null;
        vscode.window.showInformationMessage('You have been logged out successfully');
    }
    async getAccessToken() {
        return await this.context.secrets.get('aiValidator.accessToken');
    }
    async getRefreshToken() {
        return await this.context.secrets.get('aiValidator.refreshToken');
    }
    async saveTokens(tokens) {
        await this.context.secrets.store('aiValidator.accessToken', tokens.accessToken);
        await this.context.secrets.store('aiValidator.refreshToken', tokens.refreshToken);
    }
    async clearTokens() {
        await this.context.secrets.delete('aiValidator.accessToken');
        await this.context.secrets.delete('aiValidator.refreshToken');
    }
    async isAuthenticated() {
        const token = await this.getAccessToken();
        if (!token)
            return false;
        // Check if token is expired
        const payload = this.decodeToken(token);
        if (!payload)
            return false;
        const now = Math.floor(Date.now() / 1000);
        return payload.exp > now;
    }
    decodeToken(token) {
        try {
            const parts = token.split('.');
            if (parts.length !== 3)
                return null;
            const payload = JSON.parse(Buffer.from(parts[1], 'base64').toString());
            return payload;
        }
        catch {
            return null;
        }
    }
    async ensureValidToken() {
        const token = await this.getAccessToken();
        console.log(`[AuthManager] ensureValidToken - token exists: ${!!token}`);
        if (!token)
            return null;
        const payload = this.decodeToken(token);
        console.log(`[AuthManager] Decoded payload: ${payload ? 'valid' : 'invalid'}`);
        if (!payload) {
            // Token is malformed, try to refresh
            console.log('[AuthManager] Token malformed, attempting refresh...');
            return await this.refreshAccessToken();
        }
        const now = Math.floor(Date.now() / 1000);
        const timeUntilExpiry = payload.exp - now;
        console.log(`[AuthManager] Token expires in ${timeUntilExpiry}s (exp: ${payload.exp}, now: ${now})`);
        // Refresh if token expires in less than 5 minutes
        if (timeUntilExpiry < 5 * 60) {
            console.log(`[AuthManager] Token expires in ${timeUntilExpiry}s, refreshing...`);
            return await this.refreshAccessToken();
        }
        return token;
    }
    async refreshAccessToken() {
        const refreshToken = await this.getRefreshToken();
        if (!refreshToken) {
            console.log('[AuthManager] No refresh token available');
            return null;
        }
        try {
            const response = await axios_1.default.post(`${this.apiUrl}/api/v1/auth/refresh`, {
                refreshToken
            });
            if (response.data?.success && response.data?.data?.accessToken) {
                const newAccessToken = response.data.data.accessToken;
                await this.context.secrets.store('aiValidator.accessToken', newAccessToken);
                // Update user info if provided
                if (response.data.data.user) {
                    this.currentUser = response.data.data.user;
                }
                console.log('[AuthManager] Token refreshed successfully');
                return newAccessToken;
            }
        }
        catch (error) {
            console.error('[AuthManager] Failed to refresh token:', error.response?.data || error.message);
            // If refresh token is also expired, logout
            if (error.response?.status === 401) {
                await this.logout();
                vscode.window.showErrorMessage('Session expired. Please login again.');
            }
        }
        return null;
    }
    getCurrentUser() {
        return this.currentUser;
    }
    async requireAuth() {
        const isAuth = await this.isAuthenticated();
        if (!isAuth) {
            const result = await vscode.window.showWarningMessage('Authentication required. Please login to continue.', 'Login', 'Cancel');
            if (result === 'Login') {
                return await this.login();
            }
            return false;
        }
        return true;
    }
}
exports.AuthManager = AuthManager;
//# sourceMappingURL=AuthManager.js.map