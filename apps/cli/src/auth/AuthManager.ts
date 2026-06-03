import axios from 'axios';
import { loadConfig, saveConfig, unsetConfigKeys } from '../utils/config.js';

/**
 * CLI auth — a terminal port of the extension's AuthManager
 * (extensions/vscode/src/auth/AuthManager.ts).
 *
 * Same backend contract:
 *   POST /api/v1/auth/login    { email, password } → { accessToken, refreshToken, user }
 *   POST /api/v1/auth/refresh  { refreshToken }     → { accessToken, refreshToken? }
 *
 * Tokens are persisted in ~/.ai-validator/config.json (0600) instead of the
 * OS keychain. Concurrent 401s coalesce into a single refresh (refreshWithLock)
 * so single-use refresh-token backends don't reject parallel refreshes.
 */

interface TokenPayload {
  sub: string;
  email: string;
  plan: string;
  exp: number;
  iat: number;
}

export interface UserInfo {
  id: string;
  email: string;
  name?: string;
  plan: string;
}

export class AuthManager {
  private refreshInProgress: Promise<string | null> | null = null;

  private get apiUrl(): string {
    return loadConfig().apiUrl;
  }

  /** Interactive/credential login. Returns the user on success. */
  async login(email: string, password: string): Promise<UserInfo> {
    try {
      const response = await axios.post(`${this.apiUrl}/api/v1/auth/login`, {
        email,
        password,
      });

      if (response.data?.success && response.data?.data) {
        const { accessToken, refreshToken, user } = response.data.data;
        saveConfig({
          accessToken,
          refreshToken,
          email: user?.email ?? email,
          userPlan: user?.plan,
        });
        return user as UserInfo;
      }

      throw new Error(response.data?.error?.message || 'Login failed');
    } catch (error: any) {
      // Surface the backend's real reason (e.g. "Invalid credentials",
      // "Please verify your email") rather than a generic axios message.
      const data = error.response?.data;
      const serverMsg = data?.error?.message || data?.message;
      const code = data?.error?.code;
      if (serverMsg) {
        throw new Error(code ? `${serverMsg} (${code})` : serverMsg);
      }
      if (error.code === 'ECONNREFUSED' || error.code === 'ECONNABORTED') {
        throw new Error(`Cannot reach the API at ${this.apiUrl}. Is it running?`);
      }
      throw new Error(error.message || 'Login failed');
    }
  }

  logout(): void {
    unsetConfigKeys([
      'accessToken',
      'refreshToken',
      'apiKey',
      'byokApiKey',
      'email',
      'userPlan',
      'provider',
      'model',
    ]);
  }

  getAccessToken(): string | undefined {
    return loadConfig().accessToken;
  }

  getRefreshToken(): string | undefined {
    return loadConfig().refreshToken;
  }

  getApiKey(): string | undefined {
    return loadConfig().apiKey;
  }

  /** Auth headers for backend calls: a refreshed JWT, else X-API-Key. */
  async authHeaders(): Promise<Record<string, string>> {
    const headers: Record<string, string> = {};
    const token = await this.ensureValidToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    } else {
      const apiKey = this.getApiKey();
      if (apiKey) headers['X-API-Key'] = apiKey;
    }
    return headers;
  }

  /** True if we have any usable credential (JWT, API key, or BYOK). */
  hasCredential(): boolean {
    const cfg = loadConfig();
    return Boolean(cfg.accessToken || cfg.apiKey || (cfg.byokApiKey && cfg.provider));
  }

  isAuthenticated(): boolean {
    const token = this.getAccessToken();
    if (!token) return Boolean(this.getApiKey());
    const payload = this.decodeToken(token);
    if (!payload) return false;
    return payload.exp > Math.floor(Date.now() / 1000);
  }

  private decodeToken(token: string): TokenPayload | null {
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return null;
      return JSON.parse(Buffer.from(parts[1], 'base64url').toString()) as TokenPayload;
    } catch {
      return null;
    }
  }

  /**
   * Return a valid access token, refreshing if it expires within 5 minutes.
   * Returns null when there's no JWT (caller falls back to X-API-Key).
   */
  async ensureValidToken(): Promise<string | null> {
    const token = this.getAccessToken();
    if (!token) return null;

    const payload = this.decodeToken(token);
    if (!payload) return this.refreshWithLock();

    const timeUntilExpiry = payload.exp - Math.floor(Date.now() / 1000);
    if (timeUntilExpiry < 5 * 60) return this.refreshWithLock();

    return token;
  }

  /** Coalesce concurrent refreshes into one in-flight call. */
  async refreshWithLock(): Promise<string | null> {
    if (this.refreshInProgress) return this.refreshInProgress;
    this.refreshInProgress = this.refreshAccessToken();
    try {
      return await this.refreshInProgress;
    } finally {
      this.refreshInProgress = null;
    }
  }

  private async refreshAccessToken(): Promise<string | null> {
    const refreshToken = this.getRefreshToken();
    if (!refreshToken) return null;

    try {
      const response = await axios.post(
        `${this.apiUrl}/api/v1/auth/refresh`,
        { refreshToken },
        { timeout: 10000 },
      );

      if (response.data?.success && response.data?.data?.accessToken) {
        const newAccessToken = response.data.data.accessToken as string;
        const patch: Record<string, string> = { accessToken: newAccessToken };
        // Persist a rotated refresh token if the server issued one.
        if (response.data.data.refreshToken) {
          patch.refreshToken = response.data.data.refreshToken;
        }
        saveConfig(patch);
        return newAccessToken;
      }
      return null;
    } catch (error: any) {
      // Only a 401 means the refresh token itself is dead → force logout.
      if (error.response?.status === 401) {
        this.logout();
      }
      return null;
    }
  }
}

export const authManager = new AuthManager();
