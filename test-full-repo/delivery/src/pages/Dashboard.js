import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useAuth, api } from '../context/AuthContext';
import Header from '../components/Header';
import './Dashboard.css';

const API_BASE_URL = process.env.REACT_APP_API_BASE_URL || 'http://localhost:4000/api';

const Dashboard = () => {
  const { user } = useAuth();
  const [stats, setStats] = useState({
    todayDeliveries: 0,
    pendingDeliveries: 0,
    totalDeliveries: 0,
    earnings: 0,
    weeklyEarnings: 0,
    averageDeliveryTime: 0,
    completionRate: 0
  });
  const [recentOrders, setRecentOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');
  const requestIdRef = useRef(0);
  const maxRequestIdRef = useRef(1000000); // Prevent overflow

  const fetchDashboardData = useCallback(async (signal) => {
    const requestId = ++requestIdRef.current;
    try {
      setFetchError('');
      
      const [statsResponse, ordersResponse] = await Promise.all([
        api.get(`/delivery/stats`, { signal }),
        api.get(`/delivery/recent-orders`, { signal })
      ]);

      if (requestId !== requestIdRef.current || signal?.aborted) {
        return;
      }

      // Validate API responses before setting state
      const validStats = statsResponse.data && typeof statsResponse.data === 'object'
        ? statsResponse.data
        : {
            todayDeliveries: 0,
            pendingDeliveries: 0,
            totalDeliveries: 0,
            earnings: 0,
            weeklyEarnings: 0,
            averageDeliveryTime: 0,
            completionRate: 0
          };
      
      const validOrders = Array.isArray(ordersResponse.data)
        ? ordersResponse.data
        : [];

      setStats(validStats);
      setRecentOrders(validOrders);
    } catch (error) {
      if (requestId !== requestIdRef.current || signal?.aborted) {
        return;
      }
      // Defensive error logging - handle null/undefined error
      const errorMessage = error && typeof error === 'object' 
        ? (error.message || 'Unknown error')
        : 'Unknown error';
      console.error('Failed to fetch dashboard data:', errorMessage);
      setFetchError('Failed to load dashboard data. Please try again.');
    } finally {
      if (requestId === requestIdRef.current && !signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const abortController = new AbortController();
    fetchDashboardData(abortController.signal);
    
    return () => {
      abortController.abort();
    };
  }, [user?._id, fetchDashboardData]);

  if (loading) {
    return (
      <div>
        <Header />
        <div className="loading-container">
          <div className="spinner"></div>
          <p>Loading dashboard...</p>
        </div>
      </div>
    );
  }

  if (fetchError) {
    return (
      <div>
        <Header />
        <div className="main-content">
          <div className="container">
            <div className="error-container">
              <div className="alert alert-error">
                {fetchError}
              </div>
              <button
                onClick={() => {
                  setLoading(true);
                  fetchDashboardData();
                }}
                className="btn btn-primary"
                disabled={loading}
              >
                Retry
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <Header />
      <div className="main-content">
        <div className="container">
          <div className="dashboard-content">
            <div className="dashboard-header">
              <h1>Welcome back, {typeof user?.name === 'string' ? user.name.replace(/[<>]/g, '') : 'User'}! 👋</h1>
              <p>Ready to make some deliveries today?</p>
            </div>

          {/* Stats Cards */}
          <div className="stats-grid">
            <div className="stat-card">
              <div className="stat-icon">📦</div>
              <div className="stat-info">
                <h3>{stats.todayDeliveries}</h3>
                <p>Today's Deliveries</p>
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-icon">⏳</div>
              <div className="stat-info">
                <h3>{stats.pendingDeliveries}</h3>
                <p>Pending Deliveries</p>
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-icon">✅</div>
              <div className="stat-info">
                <h3>{stats.totalDeliveries}</h3>
                <p>Total Deliveries</p>
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-icon">💰</div>
              <div className="stat-info">
                <h3>UGX {(typeof stats.earnings === 'number' ? stats.earnings : 0).toLocaleString()}</h3>
                <p>Today's Earnings</p>
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="action-buttons">
            <Link to="/map" className="btn btn-primary btn-large">
              🗺️ View Available Deliveries
            </Link>
            <Link to="/scanner" className="btn btn-secondary btn-large">
              📱 Scan QR Code
            </Link>
          </div>

          {/* Recent Orders */}
          <div className="recent-orders">
            <h2>Recent Orders</h2>
            {recentOrders.length > 0 ? (
              <div className="orders-list">
                {recentOrders.map(order => (
                  <Link 
                    key={order._id} 
                    to={`/order/${order._id}`}
                    className="order-card"
                  >
                    <div className="order-info">
                      <h4>Order #{order.orderNumber}</h4>
                      <p>{order.buyerName}</p>
                      <p>{order.deliveryAddress}</p>
                    </div>
                    <div className="order-status">
                      <span className={`status-badge ${order.status}`}>
                        {order.status}
                      </span>
                      <p>UGX {order.totalAmount?.toLocaleString()}</p>
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <div className="empty-state">
                <p>No recent orders</p>
                <p>Scan QR codes to start delivering!</p>
              </div>
            )}
          </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Dashboard;
