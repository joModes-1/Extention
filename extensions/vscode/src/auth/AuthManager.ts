import * as vscode from 'vscode';

import axios from 'axios';



interface AuthTokens {

    accessToken: string;

    refreshToken: string;

}



interface UserInfo {

    id: string;

    email: string;

    name?: string;

    plan: string;

}



interface TokenPayload {

    sub: string;

    email: string;

    plan: string;

    exp: number;

    iat: number;

}



export class AuthManager {

    private context: vscode.ExtensionContext;

    private apiUrl: string;

    private currentUser: UserInfo | null = null;

    private refreshTimer?: NodeJS.Timeout;



    constructor(context: vscode.ExtensionContext, apiUrl: string) {

        this.context = context;

        this.apiUrl = apiUrl;

        // Check token expiration periodically

        this.startRefreshTimer();

    }



    private startRefreshTimer(): void {

        // Check every 5 minutes if token needs refresh

        this.refreshTimer = setInterval(async () => {

            await this.ensureValidToken();

        }, 5 * 60 * 1000);

    }



    dispose(): void {

        if (this.refreshTimer) {

            clearInterval(this.refreshTimer);

        }

    }



    async login(): Promise<boolean> {

        const email = await vscode.window.showInputBox({

            prompt: 'Enter your email',

            ignoreFocusOut: true

        });

        if (!email) return false;



        const password = await vscode.window.showInputBox({

            prompt: 'Enter your password',

            password: true,

            ignoreFocusOut: true

        });

        if (!password) return false;



        try {

            const response = await axios.post(`${this.apiUrl}/api/v1/auth/login`, {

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

        } catch (error: any) {

            const message = error.response?.data?.error?.message || error.message || 'Login failed';

            vscode.window.showErrorMessage(`Login failed: ${message}`);

        }

        return false;

    }



    async logout(): Promise<void> {

        await this.clearTokens();

        this.currentUser = null;

        vscode.window.showInformationMessage('Logged out successfully');

    }



    async getAccessToken(): Promise<string | undefined> {

        return await this.context.secrets.get('aiValidator.accessToken');

    }



    async getRefreshToken(): Promise<string | undefined> {

        return await this.context.secrets.get('aiValidator.refreshToken');

    }



    private async saveTokens(tokens: AuthTokens): Promise<void> {

        await this.context.secrets.store('aiValidator.accessToken', tokens.accessToken);

        await this.context.secrets.store('aiValidator.refreshToken', tokens.refreshToken);

    }



    private async clearTokens(): Promise<void> {

        await this.context.secrets.delete('aiValidator.accessToken');

        await this.context.secrets.delete('aiValidator.refreshToken');

    }



    async isAuthenticated(): Promise<boolean> {

        const token = await this.getAccessToken();

        if (!token) return false;

        

        // Check if token is expired

        const payload = this.decodeToken(token);

        if (!payload) return false;

        

        const now = Math.floor(Date.now() / 1000);

        return payload.exp > now;

    }



    private decodeToken(token: string): TokenPayload | null {

        try {

            const parts = token.split('.');

            if (parts.length !== 3) return null;

            

            const payload = JSON.parse(Buffer.from(parts[1], 'base64').toString());

            return payload as TokenPayload;

        } catch {

            return null;

        }

    }



    async ensureValidToken(): Promise<string | null> {

        const token = await this.getAccessToken();

        console.log(`[AuthManager] ensureValidToken - token exists: ${!!token}`);

        if (!token) return null;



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



    async refreshAccessToken(): Promise<string | null> {

        const refreshToken = await this.getRefreshToken();

        if (!refreshToken) {

            console.log('[AuthManager] No refresh token available');

            return null;

        }



        try {

            const response = await axios.post(`${this.apiUrl}/api/v1/auth/refresh`, {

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

        } catch (error: any) {

            console.error('[AuthManager] Failed to refresh token:', error.response?.data || error.message);

            

            // If refresh token is also expired, logout

            if (error.response?.status === 401) {

                await this.logout();

                vscode.window.showErrorMessage('Session expired. Please login again.');

            }

        }

        return null;

    }



    getCurrentUser(): UserInfo | null {

        return this.currentUser;

    }



    async requireAuth(): Promise<boolean> {

        const isAuth = await this.isAuthenticated();

        if (!isAuth) {

            const result = await vscode.window.showWarningMessage(

                'Authentication required. Please login to continue.',

                'Login',

                'Cancel'

            );

            if (result === 'Login') {

                return await this.login();

            }

            return false;

        }

        return true;

    }

}

