import axios from 'axios';

export const apiClient = axios.create({
  baseURL: '/api/v1',
  headers: {
    'Content-Type': 'application/json',
  },
});

// MAJOR FIX #33: Track retry count to prevent infinite loops
const retryCount = new Map<string, number>();
const MAX_RETRIES = 1;

// Handle auth errors
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const requestId = error.config?.url || 'unknown';
    const currentRetries = retryCount.get(requestId) || 0;
    
    if (error.response?.status === 401 && currentRetries < MAX_RETRIES) {
      retryCount.set(requestId, currentRetries + 1);
      try {
        const refreshResponse = await fetch('/api/auth/refresh', { method: 'POST' });
        if (!refreshResponse.ok) {
          // Refresh failed, clear retry count and redirect to login
          retryCount.delete(requestId);
          window.location.href = '/login';
          return Promise.reject(error);
        }
        // Retry the original request
        return apiClient.request(error.config);
      } catch {
        retryCount.delete(requestId);
        window.location.href = '/login';
      }
    }
    
    // Clear retry count on non-401 errors or max retries reached
    retryCount.delete(requestId);
    return Promise.reject(error);
  }
);
