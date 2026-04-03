/**
 * Auth Adapter - Bridges VibeSDK Auth Context with Cline Auth System
 * 
 * This adapter connects VibeSDK's cookie-based auth to Cline's token-based auth.
 * It provides a compatible interface for the UI while using Cline's backend.
 */

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router';

// User type matching VibeSDK's AuthUser but adapted for Cline
export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  avatar?: string;
  createdAt: string;
  isAnonymous: boolean;
  organizations?: Array<{
    active: boolean;
    memberId: string;
    name: string;
    organizationId: string;
    roles: string[];
  }>;
}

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
const USER_DATA_KEY = 'villa_user_data';
const INTENDED_URL_KEY = 'villa_intended_url';

const BACKEND_BASE_URL = import.meta.env.VITE_BACKEND_BASE_URL as string | undefined

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "")
}

function buildApiUrl(pathname: string): string {
  if (!BACKEND_BASE_URL) {
    return `/api${pathname}`
  }
  const base = normalizeBaseUrl(BACKEND_BASE_URL)
  return `${base}/api${pathname}`
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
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

  // Load token from storage
  useEffect(() => {
    const storedToken = localStorage.getItem(AUTH_TOKEN_KEY);
    if (storedToken) {
      setToken(storedToken);
    }
  }, []);

  // Fetch user profile with token
  const fetchUserProfile = useCallback(async (authToken: string) => {
    try {
      const response = await fetch(buildApiUrl('/auth/profile'), {
        headers: {
          'Authorization': `Bearer ${authToken}`,
        },
      });
      
      if (response.ok) {
        const data = await response.json();
        setUser(data.user);
        setSession({
          userId: data.user.id,
          email: data.user.email,
          sessionId: data.sessionId || data.user.id,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        });
        localStorage.setItem(USER_DATA_KEY, JSON.stringify(data.user));
        return true;
      }
      return false;
    } catch (error) {
      console.error('Failed to fetch profile:', error);
      return false;
    }
  }, []);

  // Check auth status on mount
  useEffect(() => {
    const checkAuth = async () => {
      const storedToken = localStorage.getItem(AUTH_TOKEN_KEY);
      const storedUser = localStorage.getItem(USER_DATA_KEY);
      
      if (storedToken) {
        const valid = await fetchUserProfile(storedToken);
        if (!valid) {
          // Token expired or invalid
          localStorage.removeItem(AUTH_TOKEN_KEY);
          localStorage.removeItem(USER_DATA_KEY);
          setToken(null);
          setUser(null);
        }
      } else if (storedUser) {
        // Use cached user data temporarily
        setUser(JSON.parse(storedUser));
      }
      
      setIsLoading(false);
    };
    
    checkAuth();
  }, [fetchUserProfile]);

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
    
    const oauthUrl = new URL(buildApiUrl(`/auth/oauth/${provider}`), window.location.origin);
    oauthUrl.searchParams.set('redirect_url', intendedUrl);
    
    window.location.href = oauthUrl.toString();
  }, [setIntendedUrl]);

  // Email/password login
  const loginWithEmail = useCallback(async (credentials: { email: string; password: string }) => {
    setError(null);
    setIsLoading(true);

    try {
      const response = await fetch(buildApiUrl('/auth/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(credentials),
      });

      const data = await response.json();
      console.log('[Auth] Login response:', data);

      // Handle both formats: direct or wrapped in data property
      const user = data.user || data.data?.user;
      const token = data.token || data.data?.token;
      const sessionId = data.sessionId || data.data?.sessionId || token;
      const expiresAt = data.expiresAt || data.data?.expiresAt;

      if (response.ok && data.success) {
        if (!user || !user.id) {
          console.error('[Auth] Invalid login response:', data);
          throw new Error(`Invalid server response: missing user data. Got: ${JSON.stringify(data)}`);
        }
        setToken(token);
        setUser({ ...user, isAnonymous: false });
        setSession({
          userId: user.id,
          email: user.email,
          sessionId: sessionId,
          expiresAt: new Date(expiresAt || Date.now() + 24 * 60 * 60 * 1000),
        });
        
        localStorage.setItem(AUTH_TOKEN_KEY, token);
        localStorage.setItem(USER_DATA_KEY, JSON.stringify({ ...user, isAnonymous: false }));
        
        const intendedUrl = getIntendedUrl();
        clearIntendedUrl();
        navigate(intendedUrl || '/');
      } else {
        throw new Error(data.message || 'Login failed');
      }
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
      const response = await fetch(buildApiUrl('/auth/register'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });

      const result = await response.json();
      console.log('[Auth] Register response:', result);

      // Handle both formats: direct or wrapped in data
      const user = result.user || result.data?.user;
      const token = result.token || result.data?.token;
      const sessionId = result.sessionId || result.data?.sessionId || token;
      const expiresAt = result.expiresAt || result.data?.expiresAt;

      if (response.ok && result.success) {
        if (!user || !user.id) {
          console.error('[Auth] Invalid response structure:', result);
          throw new Error(`Invalid server response: missing user data. Got: ${JSON.stringify(result)}`);
        }
        setToken(token);
        setUser({ ...user, isAnonymous: false });
        setSession({
          userId: user.id,
          email: user.email,
          sessionId: sessionId,
          expiresAt: new Date(expiresAt || Date.now() + 24 * 60 * 60 * 1000),
        });
        
        localStorage.setItem(AUTH_TOKEN_KEY, token);
        localStorage.setItem(USER_DATA_KEY, JSON.stringify({ ...user, isAnonymous: false }));
        
        const intendedUrl = getIntendedUrl();
        clearIntendedUrl();
        navigate(intendedUrl || '/');
      } else {
        throw new Error(result.message || 'Registration failed');
      }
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
      await fetch(buildApiUrl('/auth/logout'), {
        method: 'POST',
        headers: token ? { 'Authorization': `Bearer ${token}` } : {},
      });
    } catch (error) {
      console.error('Logout error:', error);
    } finally {
      localStorage.removeItem(AUTH_TOKEN_KEY);
      localStorage.removeItem(USER_DATA_KEY);
      setUser(null);
      setToken(null);
      setSession(null);
      navigate('/');
    }
  }, [navigate, token]);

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
