import React from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

const Header = () => {
  const { user, logout } = useAuth();

  const handleLogout = async () => {
    try {
      if (typeof logout === 'function') {
        await logout();
      }
    } catch (error) {
      console.error('Logout failed:', error);
      // Force local cleanup even if server logout fails
      localStorage.removeItem('delivery_token');
      localStorage.removeItem('delivery_user');
      window.location.href = '/login';
    }
  };

  return (
    <header className="app-header">
      <div className="header-content">
        <Link to="/" className="logo">
          📦 Ujii Delivery
        </Link>
        
        {user && (
          <div className="user-info">
            <span>Welcome, {typeof user?.name === 'string' ? user.name.replace(/[<>]/g, '') : 'User'}</span>
            <button onClick={handleLogout} className="logout-btn">
              Logout
            </button>
          </div>
        )}
      </div>
    </header>
  );
};

export default Header;
