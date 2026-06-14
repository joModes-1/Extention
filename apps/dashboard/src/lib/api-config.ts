/**
 * API Configuration for Dashboard
 * Centralized configuration to avoid hardcoded values
 */

// API Base URL - configurable via environment variable
export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000';

// Dashboard authentication uses JWT cookies (set by Next.js API route handlers),
// NOT an API key. This constant is kept for backward compatibility only.
// The 'dashboard-key' fallback was removed — it was a committed known credential (S-28 / CF-05).
export const API_KEY = process.env.NEXT_PUBLIC_API_KEY || '';

// API Endpoints
export const API_ENDPOINTS = {
  validate: `${API_BASE_URL}/api/v1/validate/sync`,
  usage: `${API_BASE_URL}/api/usage`,
  usageHistory: `${API_BASE_URL}/api/usage/history`,
  usageStats: `${API_BASE_URL}/api/usage/stats`,
  auth: {
    me: `${API_BASE_URL}/api/auth/me`,
    login: `${API_BASE_URL}/api/auth/login`,
    refresh: `${API_BASE_URL}/api/auth/refresh`,
  },
} as const;

/**
 * Helper function to make authenticated API requests
 */
export async function apiRequest<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': API_KEY,
      ...options.headers,
    },
  });

  if (!response.ok) {
    throw new Error(`API request failed: ${response.status} ${response.statusText}`);
  }

  return response.json();
}
