import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useLocation, useNavigate } from 'react-router-dom';
import Header from '../components/Header';
import axios from 'axios';
import './OrderDetails.css';

const API_BASE_URL = process.env.REACT_APP_API_BASE_URL || 'http://localhost:5000/api';

const OrderDetails = () => {
  const { orderId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();

  const safeOrderId = typeof orderId === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(orderId) ? orderId : null;
  const getAuthHeaders = () => {
    const token = localStorage.getItem('delivery_token');
    return token ? { Authorization: `Bearer ${token}` } : {};
  };
  
  const [order, setOrder] = useState(location.state?.orderData || null);
  const [loading, setLoading] = useState(!order);
  const [error, setError] = useState('');
  const [delivering, setDelivering] = useState(false);
  const [paymentProcessing, setPaymentProcessing] = useState(false);

  const fetchOrderDetails = useCallback(async () => {
    try {
      setError('');
      if (!safeOrderId) {
        throw new Error('Invalid order ID');
      }
      const response = await axios.get(`${API_BASE_URL}/delivery/order/${safeOrderId}`, {
        headers: getAuthHeaders()
      });
      setOrder(response.data?.order || null);
    } catch (err) {
      console.error('Failed to fetch order details:', err);
      setError(err?.response?.data?.message || err?.message || 'Failed to load order details');
    } finally {
      setLoading(false);
    }
  }, [safeOrderId]);

  // Effect to fetch order when orderId changes or when no cached order exists
  useEffect(() => {
    if (!order) {
      fetchOrderDetails();
    } else {
      // Clear any previous errors when using cached order data
      setError('');
    }
    // Only depend on orderId and fetchOrderDetails, not on order itself
    // This prevents the effect from re-running when order state updates
  }, [orderId, fetchOrderDetails]);

  const handleMarkDelivered = async () => {
    if (!order) return;

    setDelivering(true);
    setError('');

    try {
      // First, process payment BEFORE marking delivered
      // This ensures we don't mark delivered if payment fails
      const orderSnapshot = {
        _id: order._id,
        sellerId: order.sellerId,
        totalAmount: order.totalAmount
      };
      
      // Validate required fields before processing
      if (!orderSnapshot._id || !orderSnapshot.sellerId || typeof orderSnapshot.totalAmount !== 'number') {
        throw new Error('Invalid order data for payment processing');
      }
      
      await processPayment(orderSnapshot);
      
      // Only mark as delivered if payment succeeded
      const response = await axios.post(
        `${API_BASE_URL}/delivery/mark-delivered`,
        {
          orderId: order._id,
          orderNumber: order.orderNumber
        },
        { headers: getAuthHeaders() }
      );

      if (response.data.success) {
        const nextOrder = {
          ...order,
          status: 'delivered',
          deliveredAt: new Date().toISOString()
        };
        setOrder(nextOrder);
      } else {
        setError(response.data.message || 'Failed to mark order as delivered');
      }
    } catch (err) {
      console.error('Delivery marking error:', err);
      setError(err.response?.data?.message || err.message || 'Failed to process delivery. Please try again.');
    } finally {
      setDelivering(false);
    }
  };

  const processPayment = async (orderSnapshot) => {
    setPaymentProcessing(true);

    try {
      // Defensive validation of orderSnapshot
      if (!orderSnapshot || typeof orderSnapshot !== 'object') {
        throw new Error('Invalid order snapshot');
      }
      if (!orderSnapshot._id) {
        throw new Error('Order ID is required for payment processing');
      }
      if (!orderSnapshot.sellerId) {
        throw new Error('Seller ID is required for payment processing');
      }
      if (typeof orderSnapshot.totalAmount !== 'number' || orderSnapshot.totalAmount < 0) {
        throw new Error('Valid amount is required for payment processing');
      }

      const response = await axios.post(
        `${API_BASE_URL}/delivery/process-payment`,
        {
          orderId: orderSnapshot._id,
          sellerId: orderSnapshot.sellerId,
          amount: orderSnapshot.totalAmount
        },
        { headers: getAuthHeaders() }
      );

      if (response.data?.success) {
        // Payment processed successfully
        console.log('Payment processed:', response.data);
      } else {
        throw new Error(response.data?.message || 'Payment processing failed');
      }
    } catch (err) {
      console.error('Payment processing error:', err);
      setError(err?.response?.data?.message || err?.message || 'Payment processing failed. Please contact support.');
      throw err;
    } finally {
      setPaymentProcessing(false);
    }
  };

  if (loading) {
    return (
      <div>
        <Header />
        <div className="loading-container">
          <div className="spinner"></div>
          <p>Loading order details...</p>
        </div>
      </div>
    );
  }

  if (error && !order) {
    return (
      <div>
        <Header />
        <div className="main-content">
          <div className="container">
            <div className="error-container">
              <div className="alert alert-error">
                {error}
              </div>
              <button 
                onClick={() => navigate('/')}
                className="btn btn-primary"
              >
                Back to Dashboard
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
          <div className="order-details-container">
            
            {location.state?.justScanned && (
              <div className="alert alert-success">
                QR Code scanned successfully!
              </div>
            )}

            {error && (
              <div className="alert alert-error">
                {error}
              </div>
            )}

            <div className="order-header">
              <h1>{order?.orderNumber ? `Order #${order.orderNumber}` : 'Order Details'}</h1>
              <span className={`status-badge ${order?.status}`}>
                {order?.status}
              </span>
            </div>

            <div className="order-content">
              {/* Customer Information */}
              <div className="info-section">
                <h3> Customer Information</h3>
                <div className="info-grid">
                  <div className="info-item">
                    <label>Name</label>
                    <p>{order?.buyerName}</p>
                  </div>
                  <div className="info-item">
                    <label>Phone</label>
                    <p>{order?.buyerPhone}</p>
                  </div>
                  <div className="info-item">
                    <label>Email</label>
                    <p>{order?.buyerEmail}</p>
                  </div>
                </div>
              </div>

              {/* Delivery Information */}
              <div className="info-section">
                <h3> Delivery Information</h3>
                <div className="info-grid">
                  <div className="info-item">
                    <label>Address</label>
                    <p>{order?.deliveryAddress}</p>
                  </div>
                  <div className="info-item">
                    <label>City</label>
                    <p>{order?.deliveryCity}</p>
                  </div>
                  <div className="info-item">
                    <label>Phone</label>
                    <p>{order?.deliveryPhone}</p>
                  </div>
                </div>
              </div>

              {/* Order Items */}
              <div className="info-section">
                <h3> Order Items</h3>
                <div className="items-list">
                  {order?.items?.map((item, index) => (
                    <div key={index} className="item-card">
                      <div className="item-info">
                        <h4>{item.productName}</h4>
                        <p>Quantity: {item.quantity} {item.unit}</p>
                        <p>Price: UGX {item.price?.toLocaleString()}</p>
                      </div>
                      <div className="item-total">
                        <strong>UGX {(item.quantity * item.price)?.toLocaleString()}</strong>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Payment Information */}
              <div className="info-section">
                <h3> Payment Information</h3>
                <div className="payment-summary">
                  <div className="payment-row">
                    <span>Subtotal</span>
                    <span>UGX {order?.subtotal?.toLocaleString()}</span>
                  </div>
                  <div className="payment-row">
                    <span>Delivery Fee</span>
                    <span>UGX {order?.deliveryFee?.toLocaleString()}</span>
                  </div>
                  <div className="payment-row total">
                    <span>Total Amount</span>
                    <span>UGX {order?.totalAmount?.toLocaleString()}</span>
                  </div>
                  <div className="payment-status">
                    <span className={`payment-badge ${order?.paymentStatus}`}>
                      {order?.paymentStatus === 'paid' ? ' Paid' : ' Pending'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Seller Information */}
              <div className="info-section">
                <h3> Seller Information</h3>
                <div className="info-grid">
                  <div className="info-item">
                    <label>Business Name</label>
                    <p>{order?.sellerName}</p>
                  </div>
                  <div className="info-item">
                    <label>Phone</label>
                    <p>{order?.sellerPhone}</p>
                  </div>
                  <div className="info-item">
                    <label>Location</label>
                    <p>{order?.sellerLocation}</p>
                  </div>
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="order-actions">
              {order?.status === 'in-transit' && (
                <button
                  onClick={handleMarkDelivered}
                  disabled={delivering || paymentProcessing}
                  className="btn btn-success btn-large"
                >
                  {delivering ? (
                    <>
                      <span className="spinner"></span>
                      Marking as Delivered...
                    </>
                  ) : paymentProcessing ? (
                    <>
                      <span className="spinner"></span>
                      Processing Payment...
                    </>
                  ) : (
                    ' Mark as Delivered'
                  )}
                </button>
              )}

              {order?.status === 'delivered' && (
                <div className="delivered-status">
                  <div className="success-icon"></div>
                  <h3>Order Delivered Successfully!</h3>
                  <p>Payment has been processed to the seller</p>
                  {order?.deliveredAt && (
                    <p className="delivery-time">
                      Delivered at: {new Date(order.deliveredAt).toLocaleString()}
                    </p>
                  )}
                </div>
              )}

              <button
                onClick={() => navigate('/')}
                className="btn btn-secondary"
              >
                Back to Dashboard
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default OrderDetails;
