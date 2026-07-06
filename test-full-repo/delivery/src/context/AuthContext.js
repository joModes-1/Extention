import React, { createContext, useContext, useState, useEffect } from 'react';
import axios from 'axios';

const AuthContext = createContext();

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

const API_BASE_URL = process.env.REACT_APP_API_BASE_URL || 'http://localhost:4000/api';

export const api = axios.create({
  baseURL: API_BASE_URL
});

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(localStorage.getItem('delivery_token'));
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const interceptorId = api.interceptors.request.use(
      (config) => {
        if (token) {
          config.headers = {
            ...(config.headers || {}),
            Authorization: `Bearer ${token}`
          };
        } else if (config?.headers?.Authorization) {
          const { Authorization, ...rest } = config.headers;
          config.headers = rest;
        }
        return config;
      },
      (error) => Promise.reject(error)
    );

    return () => {
      api.interceptors.request.eject(interceptorId);
    };
  }, [token]);

  // Check if user is authenticated on app load
  useEffect(() => {
    const checkAuth = async () => {
      try {
        if (token) {
          // Restore user from localStorage instead of hitting a non-existent profile endpoint
          const savedUser = localStorage.getItem('delivery_user');
          if (savedUser) {
            try {
              const parsedUser = JSON.parse(savedUser);
              if (parsedUser && typeof parsedUser === 'object') {
                setUser(parsedUser);
              } else {
                throw new Error('Invalid user data structure');
              }
            } catch (e) {
              console.error('Failed to parse saved user:', e);
              // Clear both user and token to maintain consistent state
              localStorage.removeItem('delivery_user');
              localStorage.removeItem('delivery_token');
              setUser(null);
              setToken(null);
            }
          } else {
            // Token exists but no user data - clear token to maintain consistency
            console.warn('Token exists but no user data found');
            localStorage.removeItem('delivery_token');
            localStorage.removeItem('delivery_user');
            setToken(null);
            setUser(null);
          }
        } else {
          setUser(null);
          localStorage.removeItem('delivery_user');
        }
      } catch (error) {
        console.error('Auth check failed:', error);
        // Hard reset auth state if anything goes wrong
        setToken(null);
        setUser(null);
        localStorage.removeItem('delivery_token');
        localStorage.removeItem('delivery_user');
      } finally {
        setLoading(false);
      }
    };
    checkAuth();
  }, [token]);

  const login = async (credentials) => {
    try {
      // For now, use email/password login for delivery personnel
      // TODO: Implement OTP verification later
      const response = await api.post(`/delivery/login`, {
        email: credentials.email,
        password: credentials.password
      });
      
      // Validate response structure before destructuring
      if (!response.data || typeof response.data !== 'object') {
        throw new Error('Invalid response from server');
      }
      
      const { token: newToken, user: userData } = response.data;
      
      if (!newToken || typeof newToken !== 'string') {
        throw new Error('Invalid token received from server');
      }
      
      if (!userData || typeof userData !== 'object') {
        throw new Error('Invalid user data received from server');
      }
      
      setToken(newToken);
      setUser(userData);
      localStorage.setItem('delivery_token', newToken);
      localStorage.setItem('delivery_user', JSON.stringify(userData));
      
      return response.data;
    } catch (error) {
      console.error('Login failed:', error);
      throw error;
    }
  };

  const logout = () => {
    setToken(null);
    setUser(null);
    localStorage.removeItem('delivery_token');
    localStorage.removeItem('delivery_user');
  };

  const value = {
    user,
    token,
    loading,
    login,
    logout,
    isAuthenticated: !!token && !!user
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};
