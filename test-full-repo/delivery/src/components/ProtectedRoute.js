import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

const ProtectedRoute = ({ children }) => {
  // useAuth must be called unconditionally at the top level (React Rules of Hooks)
  const auth = useAuth();

  // Handle case where auth context returns null/undefined
  if (!auth) {
    return <Navigate to="/login" replace />;
  }

  const { isAuthenticated, loading } = auth;
  
  if (loading) {
    // Show loading spinner while checking authentication
    return (
      <div style={{
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        height: '100vh'
      }}>
        <div className="spinner">Checking authentication...</div>
      </div>
    );
  }
  
  if (!isAuthenticated) {
    // Redirect to login if not authenticated
    return <Navigate to="/login" replace />;
  }
  
  // User is authenticated, render the protected component
  return children;
};

export default ProtectedRoute;
