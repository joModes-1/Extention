/**
 * Authentication Guard Hook
 * Provides easy authentication checks and login prompts for protected actions
 */

import { useCallback } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../contexts/auth-context';
import { AuthUser } from '@/api-types';

export interface AuthGuardOptions {
  requireFullAuth?: boolean; // If true, anonymous users are not allowed
  actionContext?: string; // Context message for the login modal
  onSuccess?: () => void; // Callback to execute after successful authentication
  intendedUrl?: string; // URL to redirect to after authentication
}

export interface AuthGuardReturn {
  isAuthenticated: boolean;
  user: AuthUser | null;
  requireAuth: (options?: AuthGuardOptions) => boolean;
}

/**
 * Hook that provides authentication guard functionality
 */
export function useAuthGuard(): AuthGuardReturn {
  const { isAuthenticated, user, setIntendedUrl } = useAuth();
  const navigate = useNavigate();

  const requireAuth = useCallback((options: AuthGuardOptions = {}) => {
    // If already authenticated, check if anonymous users are allowed
    if (isAuthenticated) {
      if (options.requireFullAuth && user?.isAnonymous) {
        const currentUrl = options.intendedUrl || window.location.pathname + window.location.search;
        setIntendedUrl(currentUrl);
        navigate('/login', { replace: true });
        return false;
      }
      // User is authenticated and meets requirements, execute success callback immediately
      if (options.onSuccess) {
        options.onSuccess();
      }
      return true;
    }

    // Store intended URL and redirect to login for consistency with ProtectedRoute
    const currentUrl = options.intendedUrl || window.location.pathname + window.location.search;
    setIntendedUrl(currentUrl);
    navigate('/login', { replace: true });
    return false;
  }, [isAuthenticated, user?.isAnonymous, setIntendedUrl, navigate]);

  return {
    isAuthenticated,
    user,
    requireAuth,
  };
}