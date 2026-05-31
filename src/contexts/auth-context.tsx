/**
 * Auth Adapter - Bridges VibeSDK Auth Context with Cline Auth System
 * 
 * This adapter connects VibeSDK's cookie-based auth to Cline's token-based auth.
 * It provides a compatible interface for the UI while using Cline's backend.
 */

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router';
import type { AuthUser } from '@/api-types';
import { authApi } from '@/lib/api-client';
import { runFullRestorationFlow } from '@/lib/repo-persistence';

export interface AuthSession {
  userId: string;
  email: string;
  sessionId: string;
  expiresAt: Date;
}

interface AuthContextType {
  user: AuthUser | null;
  token: string | null;
  session: AuthSession | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  
  // Auth provider configuration (Cline supports these)
  authProviders: {
    google: boolean;
    github: boolean;
    email: boolean;
  } | null;
  hasOAuth: boolean;
  requiresEmailAuth: boolean;
  
  // OAuth login method
  login: (provider: 'google' | 'github', redirectUrl?: string) => void;
  
  // Email/password login method
  loginWithEmail: (credentials: { email: string; password: string }) => Promise<void>;
  register: (data: { email: string; password: string; name?: string }) => Promise<void>;
  
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  clearError: () => void;
  
  // Redirect URL management
  setIntendedUrl: (url: string) => void;
  getIntendedUrl: () => string | null;
  clearIntendedUrl: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const AUTH_TOKEN_KEY = 'villa_auth_token';
const REFRESH_TOKEN_KEY = 'villa_refresh_token';
const USER_DATA_KEY = 'villa_user_data';
const INTENDED_URL_KEY = 'villa_intended_url';

// Proactive refresh: fire 6 days after login so the 7-day access token never expires mid-session.
const PROACTIVE_REFRESH_INTERVAL_MS = 6 * 24 * 60 * 60 * 1000;

function normalizeAuthUser(input: any): AuthUser {
  const createdAt = input?.createdAt
    ? new Date(input.createdAt).toISOString()
    : new Date().toISOString();

  return {
    id: String(input?.id ?? input?._id ?? ''),
    email: String(input?.email ?? ''),
    displayName: String(input?.displayName ?? input?.name ?? input?.email ?? 'User'),
    avatar: input?.avatar,
    createdAt,
    isAnonymous: Boolean(input?.isAnonymous ?? false),
    organizations: input?.organizations,
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [refreshTokenState, setRefreshTokenState] = useState<string | null>(null);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  
  // Cline supports all auth methods
  const [authProviders] = useState({
    google: true,
    github: true,
    email: true,
  });
  const [hasOAuth] = useState(true);
  const [requiresEmailAuth] = useState(false);
  
  const navigate = useNavigate();

  // Silent background token refresh — keeps the session alive without user interaction
  const silentRefresh = useCallback(async (): Promise<boolean> => {
    const storedRefresh = localStorage.getItem(REFRESH_TOKEN_KEY);
    if (!storedRefresh) return false;
    try {
      const res = await authApi.refreshTokens(storedRefresh);
      const newToken = (res as any).token || (res as any).accessToken;
      const newRefresh = (res as any).refreshToken;
      if (!newToken) return false;
      localStorage.setItem(AUTH_TOKEN_KEY, newToken);
      if (newRefresh) localStorage.setItem(REFRESH_TOKEN_KEY, newRefresh);
      setToken(newToken);
      if (newRefresh) setRefreshTokenState(newRefresh);
      return true;
    } catch {
      return false;
    }
  }, []);

  // Fetch user profile with token
  const fetchUserProfile = useCallback(async (_authToken: string) => {
    try {
      const response = await authApi.getProfile();
      if (!response.success) {
        return false;
      }

      const rawUser = (response as any).user || (response as any).data?.user;
      if (!rawUser) {
        return false;
      }

      const normalizedUser = normalizeAuthUser(rawUser);
      setUser(normalizedUser);
      setSession({
        userId: normalizedUser.id,
        email: normalizedUser.email,
        sessionId: (response as any).sessionId || (response as any).data?.sessionId || normalizedUser.id,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      });
      localStorage.setItem(USER_DATA_KEY, JSON.stringify(normalizedUser));
      return true;
    } catch (error) {
      console.error('Failed to fetch profile:', error);
      return false;
    }
  }, []);

  // Check auth status on mount — with automatic refresh fallback
  useEffect(() => {
    const checkAuth = async () => {
      const storedToken = localStorage.getItem(AUTH_TOKEN_KEY);
      const storedRefresh = localStorage.getItem(REFRESH_TOKEN_KEY);

      if (storedToken) {
        setToken(storedToken);
        if (storedRefresh) setRefreshTokenState(storedRefresh);

        const valid = await fetchUserProfile(storedToken);
        if (!valid && storedRefresh) {
          // Access token expired — try refreshing silently
          const refreshed = await silentRefresh();
          if (refreshed) {
            const newToken = localStorage.getItem(AUTH_TOKEN_KEY)!;
            await fetchUserProfile(newToken);
          } else {
            localStorage.removeItem(AUTH_TOKEN_KEY);
            localStorage.removeItem(REFRESH_TOKEN_KEY);
            localStorage.removeItem(USER_DATA_KEY);
            setToken(null);
            setUser(null);
          }
        } else if (!valid) {
          localStorage.removeItem(AUTH_TOKEN_KEY);
          localStorage.removeItem(USER_DATA_KEY);
          setToken(null);
          setUser(null);
        }
      } else if (storedRefresh) {
        // No access token but refresh token exists — silently restore session
        setRefreshTokenState(storedRefresh);
        const refreshed = await silentRefresh();
        if (refreshed) {
          const newToken = localStorage.getItem(AUTH_TOKEN_KEY)!;
          await fetchUserProfile(newToken);
        }
      }

      setIsLoading(false);
    };

    checkAuth();
  }, [fetchUserProfile, silentRefresh]);

  // Proactive background refresh every 6 days so the 7-day token never expires mid-session
  useEffect(() => {
    if (!user) return;
    const interval = setInterval(() => {
      silentRefresh().catch(() => {});
    }, PROACTIVE_REFRESH_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [user, silentRefresh]);

  // Redirect URL management
  const setIntendedUrl = useCallback((url: string) => {
    try {
      sessionStorage.setItem(INTENDED_URL_KEY, url);
    } catch (error) {
      console.warn('Failed to store intended URL:', error);
    }
  }, []);

  const getIntendedUrl = useCallback((): string | null => {
    try {
      return sessionStorage.getItem(INTENDED_URL_KEY);
    } catch (error) {
      console.warn('Failed to retrieve intended URL:', error);
      return null;
    }
  }, []);

  const clearIntendedUrl = useCallback(() => {
    try {
      sessionStorage.removeItem(INTENDED_URL_KEY);
    } catch (error) {
      console.warn('Failed to clear intended URL:', error);
    }
  }, []);

  // OAuth login
  const login = useCallback((provider: 'google' | 'github', redirectUrl?: string) => {
    const intendedUrl = redirectUrl || window.location.pathname + window.location.search;
    setIntendedUrl(intendedUrl);
    
    const oauthUrl = new URL(`/api/auth/oauth/${provider}`, window.location.origin);
    oauthUrl.searchParams.set('redirect_url', intendedUrl);
    
    window.location.href = oauthUrl.toString();
  }, [setIntendedUrl]);

  // Email/password login
  const loginWithEmail = useCallback(async (credentials: { email: string; password: string }) => {
    setError(null);
    setIsLoading(true);

    try {
      const result = await authApi.loginWithEmail(credentials);
      const rawUser = (result as any).user || result.data?.user;
      const rawToken = (result as any).token || (result as any).accessToken || result.data?.token || (result.data as any)?.accessToken;
      const rawRefreshToken = (result as any).refreshToken || (result.data as any)?.refreshToken;
      const sessionId = (result as any).sessionId || (result.data as any)?.sessionId || rawToken;
      const expiresAt = (result as any).expiresAt || (result.data as any)?.expiresAt;

      if (!result.success) {
        throw new Error(result.message || 'Login failed');
      }
      if (!rawUser || !rawToken) {
        throw new Error('Invalid server response');
      }

      const normalizedUser = normalizeAuthUser({ ...rawUser, isAnonymous: false });
      setToken(rawToken);
      if (rawRefreshToken) setRefreshTokenState(rawRefreshToken);
      setUser(normalizedUser);
      setSession({
        userId: normalizedUser.id,
        email: normalizedUser.email,
        sessionId,
        expiresAt: new Date(expiresAt || Date.now() + 7 * 24 * 60 * 60 * 1000),
      });

      localStorage.setItem(AUTH_TOKEN_KEY, rawToken);
      if (rawRefreshToken) localStorage.setItem(REFRESH_TOKEN_KEY, rawRefreshToken);
      localStorage.setItem(USER_DATA_KEY, JSON.stringify(normalizedUser));

      // Trigger repository restoration flow after login
      runFullRestorationFlow().then(({ syncResult, restoreStatus }) => {
        if (syncResult.added > 0 || syncResult.updated > 0) {
          console.log(`Synced ${syncResult.added} new, ${syncResult.updated} existing repos to DB`);
        }
        if (restoreStatus.total > 0) {
          console.log(`Restored ${restoreStatus.completed}/${restoreStatus.total} repositories`);
        }
      }).catch(err => {
        console.warn('Repository restoration failed:', err);
      });

      const intendedUrl = getIntendedUrl();
      clearIntendedUrl();
      navigate(intendedUrl || '/');
    } catch (error) {
      console.error('Login error:', error);
      setError(error instanceof Error ? error.message : 'Connection error. Please try again.');
      throw error;
    } finally {
      setIsLoading(false);
    }
  }, [navigate, getIntendedUrl, clearIntendedUrl]);

  // Register
  const register = useCallback(async (data: { email: string; password: string; name?: string }) => {
    setError(null);
    setIsLoading(true);

    try {
      const result = await authApi.register(data);
      const rawUser = (result as any).user || result.data?.user;
      const rawToken = (result as any).token || (result as any).accessToken || result.data?.token || (result.data as any)?.accessToken;
      const rawRefreshToken = (result as any).refreshToken || (result.data as any)?.refreshToken;
      const sessionId = (result as any).sessionId || (result.data as any)?.sessionId || rawToken;
      const expiresAt = (result as any).expiresAt || (result.data as any)?.expiresAt;

      if (!result.success) {
        throw new Error(result.message || 'Registration failed');
      }
      if (!rawUser || !rawToken) {
        throw new Error('Invalid server response');
      }

      const normalizedUser = normalizeAuthUser({ ...rawUser, isAnonymous: false });
      setToken(rawToken);
      if (rawRefreshToken) setRefreshTokenState(rawRefreshToken);
      setUser(normalizedUser);
      setSession({
        userId: normalizedUser.id,
        email: normalizedUser.email,
        sessionId,
        expiresAt: new Date(expiresAt || Date.now() + 7 * 24 * 60 * 60 * 1000),
      });

      localStorage.setItem(AUTH_TOKEN_KEY, rawToken);
      if (rawRefreshToken) localStorage.setItem(REFRESH_TOKEN_KEY, rawRefreshToken);
      localStorage.setItem(USER_DATA_KEY, JSON.stringify(normalizedUser));

      const intendedUrl = getIntendedUrl();
      clearIntendedUrl();
      navigate(intendedUrl || '/');
    } catch (error) {
      console.error('Registration error:', error);
      setError(error instanceof Error ? error.message : 'Connection error. Please try again.');
      throw error;
    } finally {
      setIsLoading(false);
    }
  }, [navigate, getIntendedUrl, clearIntendedUrl]);

  // Logout
  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch (error) {
      console.error('Logout error:', error);
    } finally {
      localStorage.removeItem(AUTH_TOKEN_KEY);
      localStorage.removeItem(REFRESH_TOKEN_KEY);
      localStorage.removeItem(USER_DATA_KEY);
      setUser(null);
      setToken(null);
      setRefreshTokenState(null);
      setSession(null);
      navigate('/');
    }
  }, [navigate]);

  // Refresh user
  const refreshUser = useCallback(async () => {
    if (token) {
      await fetchUserProfile(token);
    }
  }, [token, fetchUserProfile]);

  // Clear error
  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const value: AuthContextType = {
    user,
    token,
    session,
    isAuthenticated: !!user,
    isLoading,
    error,
    authProviders,
    hasOAuth,
    requiresEmailAuth,
    login,
    loginWithEmail,
    register,
    logout,
    refreshUser,
    clearError,
    setIntendedUrl,
    getIntendedUrl,
    clearIntendedUrl,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

// Helper hook for protected routes
export function useRequireAuth(redirectTo = '/') {
  const { isAuthenticated, isLoading } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      navigate(redirectTo);
    }
  }, [isAuthenticated, isLoading, navigate, redirectTo]);

  return { isAuthenticated, isLoading };
}
