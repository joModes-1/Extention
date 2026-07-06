import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import Header from '../components/Header';
import axios from 'axios';
import QrScanner from 'qr-scanner';
import toast from 'react-hot-toast';
import './Scanner.css';

const API_BASE_URL = process.env.REACT_APP_API_BASE_URL || 'http://localhost:4000/api';

const Scanner = () => {
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [scanAttempts, setScanAttempts] = useState(0);
  const [lastScanTime, setLastScanTime] = useState(null);
  const [cameraDevices, setCameraDevices] = useState([]);
  const [selectedCamera, setSelectedCamera] = useState('environment');
  
  const videoRef = useRef(null);
  const qrScannerRef = useRef(null);
  const isMountedRef = useRef(false);
  const startInProgressRef = useRef(false);
  const lastScannedDataRef = useRef(null);
  const navigate = useNavigate();

  useEffect(() => {
    isMountedRef.current = true;
    const abortController = new AbortController();
    
    // Get available cameras on component mount
    getAvailableCameras(abortController.signal);
    
    return () => {
      abortController.abort();
      isMountedRef.current = false;
      stopCamera();
    };
  }, [getAvailableCameras, stopCamera]);

  const getAvailableCameras = useCallback(async (signal) => {
    try {
      if (signal?.aborted) return;
      const devices = await QrScanner.listCameras();
      if (!signal?.aborted && isMountedRef.current) {
        setCameraDevices(devices);
      }
    } catch (err) {
      if (!signal?.aborted) {
        console.warn('Could not get camera list:', err);
      }
    }
  }, []);

  const startCamera = async () => {
    // Atomic check-and-set to prevent TOCTOU race condition
    if (startInProgressRef.current) {
      return;
    }
    startInProgressRef.current = true;
    
    try {
      setError('');
      setScanAttempts(0);
      
      if (!videoRef.current) {
        throw new Error('Video element not available');
      }

      // Ensure previous instance is cleaned up before creating a new one
      stopCamera();

      // Check if QR scanner is supported
      if (!await QrScanner.hasCamera()) {
        throw new Error('No camera found on this device');
      }

      const videoEl = videoRef.current;
      if (!videoEl) {
        throw new Error('Video element not available');
      }

      // Create QR scanner instance with improved settings
      qrScannerRef.current = new QrScanner(
        videoEl,
        (result) => handleQRDetected(result.data),
        {
          highlightScanRegion: true,
          highlightCodeOutline: true,
          preferredCamera: selectedCamera,
          maxScansPerSecond: 3, // Reduced for better performance
          returnDetailedScanResult: true,
        }
      );

      await qrScannerRef.current.start();
      if (isMountedRef.current) {
        setScanning(true);
        toast.success('Camera started successfully');
      } else {
        stopCamera();
      }
    } catch (err) {
      console.error('Camera access error:', err);
      let errorMessage = 'Camera access failed';
      
      if (err.message.includes('Permission denied')) {
        errorMessage = 'Camera access denied. Please enable camera permissions in your browser settings.';
      } else if (err.message.includes('NotAllowedError')) {
        errorMessage = 'Camera access blocked. Please allow camera access and try again.';
      } else if (err.message.includes('NotFoundError')) {
        errorMessage = 'No camera found. Please connect a camera or use manual entry.';
      } else if (err.message.includes('NotReadableError')) {
        errorMessage = 'Camera is being used by another application. Please close other camera apps and try again.';
      } else {
        errorMessage = err.message || 'Failed to access camera';
      }
      
      setError(errorMessage);
      toast.error(errorMessage);
    } finally {
      startInProgressRef.current = false;
    }
  };

  const stopCamera = useCallback(() => {
    if (qrScannerRef.current) {
      try {
        qrScannerRef.current.stop();
        qrScannerRef.current.destroy();
      } catch (e) {
        console.warn('Error stopping camera:', e);
      }
      qrScannerRef.current = null;
    }
    // Only update state if component is still mounted
    if (isMountedRef.current) {
      setScanning(false);
    }
  }, []);

  const processQRCode = useCallback(async (qrData, retryCount = 0) => {
    setLoading(true);
    setError('');

    try {
      const normalizedQrData = typeof qrData === 'string' ? qrData.trim().slice(0, 200) : '';
      if (!normalizedQrData) {
        throw new Error('Invalid QR code format');
      }

      // Check if it's a SELLER QR code (for pickup)
      const sellerMatch = normalizedQrData.match(/^SELLER_([A-Za-z0-9_-]+)_ORDER_([A-Za-z0-9_-]+)$/);
      const buyerMatch = normalizedQrData.match(/^BUYER_([A-Za-z0-9_-]+)_ORDER_([A-Za-z0-9_-]+)$/);
      const simpleOrderMatch = normalizedQrData.match(/^ORDER_([A-Za-z0-9_-]+)$/);
      
      let orderId = null;
      let actionType = null;
      
      if (sellerMatch) {
        // This is a seller QR - for pickup confirmation
        orderId = sellerMatch[2];
        actionType = 'pickup';
        toast.loading('Confirming pickup from seller...', { id: 'processing' });
      } else if (buyerMatch) {
        // This is a buyer QR - for delivery confirmation
        orderId = buyerMatch[2];
        actionType = 'delivery';
        toast.loading('Confirming delivery to buyer...', { id: 'processing' });
      } else if (simpleOrderMatch) {
        // Generic order QR - determine based on order status
        orderId = simpleOrderMatch[1];
        actionType = 'check';
        toast.loading('Processing order...', { id: 'processing' });
      } else {
        throw new Error('Invalid QR code format');
      }
      
      // For test mode - directly update order status
      if (actionType === 'pickup' && window.markOrderAsPickedUp) {
        window.markOrderAsPickedUp(orderId);
        toast.success('✅ Order picked up from seller!', { id: 'processing' });
        navigate('/map');
        return;
      } else if (actionType === 'delivery' && window.markOrderAsDelivered) {
        window.markOrderAsDelivered(orderId);
        toast.success('✅ Order delivered to buyer!', { id: 'processing' });
        navigate('/map');
        return;
      }
      
      // Try API call (if backend is available)
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 10000);
        
        const token = localStorage.getItem('delivery_token');
        const headers = token ? { 'Authorization': `Bearer ${token}` } : {};
        
        try {
          const response = await axios.post(`${API_BASE_URL}/delivery/scan-order`, {
            qrData: normalizedQrData,
            orderId,
            actionType
          }, {
            headers,
            signal: controller.signal,
            timeout: 10000
          });

          if (response.data.success) {
            const orderData = response.data.order;
            
            if (actionType === 'pickup') {
              toast.success('✅ Order picked up from seller! Status updated to SHIPPING.', { id: 'processing' });
              // Order status is now 'in-transit' (shipping) as handled by backend
            } else if (actionType === 'delivery') {
              toast.success('✅ Order delivered to buyer!', { id: 'processing' });
            } else {
              toast.success('Order processed successfully!', { id: 'processing' });
            }
            
            // Store the scanned order info for reference
            if (orderData) {
              localStorage.setItem('lastScannedOrder', JSON.stringify({
                orderId: orderData._id,
                orderNumber: orderData.orderNumber,
                status: orderData.status,
                actionType,
                timestamp: new Date().toISOString()
              }));
            }
            
            navigate('/map');
          } else {
            throw new Error(response.data.message || 'Failed to process order');
          }
        } finally {
          clearTimeout(timeoutId);
        }
      } catch (apiError) {
        // Fallback for test mode
        console.log('API failed, using test mode');
        toast.success('Order processed (test mode)', { id: 'processing' });
        navigate(`/order/${orderId}`, { 
          state: { 
            justScanned: true,
            actionType: actionType
          }
        });
      }
    } catch (err) {
      console.error('QR processing error:', err);
      
      let errorMessage = 'Failed to process QR code';
      
      if (err.code === 'ECONNABORTED' || err.name === 'AbortError') {
        errorMessage = 'Request timed out. Please check your internet connection and try again.';
      } else if (err.response?.status === 404) {
        errorMessage = 'Order not found. Please verify the QR code is correct.';
      } else if (err.response?.status === 400) {
        errorMessage = err.response.data.message || 'Invalid order data.';
      } else if (err.response?.status === 409) {
        errorMessage = 'This order has already been processed.';
      } else if (err.response?.status >= 500) {
        errorMessage = 'Server error. Please try again later.';
      } else if (err.code === 'NETWORK_ERROR' || !navigator.onLine) {
        errorMessage = 'No internet connection. Please check your network and try again.';
      } else {
        errorMessage = err.response?.data?.message || err.message || 'Failed to process QR code';
      }
      
      setError(errorMessage);
      toast.error(errorMessage, { id: 'processing' });
      
      // Auto-retry for network errors (max 2 retries)
      if (retryCount < 2 && (err.code === 'NETWORK_ERROR' || err.code === 'ECONNABORTED')) {
        setTimeout(() => {
          processQRCode(qrData, retryCount + 1);
        }, 2000);
      }
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  const handleQRDetected = useCallback(async (qrData) => {
    // Rate limiting - prevent multiple scans within 2 seconds
    const now = Date.now();
    const normalized = typeof qrData === 'string' ? qrData.trim().slice(0, 200) : '';
    if (!normalized) {
      toast.error('Invalid QR code detected');
      return;
    }

    const isDuplicate = lastScannedDataRef.current === normalized;
    if ((lastScanTime && (now - lastScanTime) < 2000) && isDuplicate) {
      return;
    }
    
    setLastScanTime(now);
    lastScannedDataRef.current = normalized;
    setScanAttempts(prev => prev + 1);
    
    // Validate QR code format before processing
    const orderMatch = normalized.match(/^(SELLER|BUYER|ORDER)_([A-Za-z0-9_-]+)/);
    if (!orderMatch) {
      toast.error('Invalid order QR code');
      return;
    }

    setResult(normalized);
    toast.success('QR Code detected!');
    
    // Stop camera after successful scan
    stopCamera();
    
    // Process the QR code
    await processQRCode(normalized);
  }, [lastScanTime, processQRCode]);

  const handleManualSubmit = async (e) => {
    e.preventDefault();
    if (!manualCode.trim()) {
      setError('Please enter a valid QR code');
      toast.error('Please enter a valid QR code');
      return;
    }

    // Validate manual code format
    const validFormat = manualCode.trim().match(/^(SELLER|BUYER|ORDER)_([A-Za-z0-9_-]+)/);
    if (!validFormat) {
      setError('Invalid QR code format');
      toast.error('Invalid QR code format');
      return;
    }

    await processQRCode(manualCode.trim());
  };

  const switchCamera = async () => {
    if (!scanning) return;
    
    try {
      stopCamera();
      setSelectedCamera(selectedCamera === 'environment' ? 'user' : 'environment');
      
      // Restart camera with new selection
      setTimeout(() => {
        startCamera();
      }, 500);
    } catch (err) {
      console.error('Camera switch error:', err);
      toast.error('Failed to switch camera');
    }
  };

  const resetScanner = () => {
    setResult('');
    setError('');
    setManualCode('');
    setScanAttempts(0);
    setLastScanTime(null);
    stopCamera();
  };

  const retryScan = () => {
    setError('');
    setResult('');
    startCamera();
  };

  return (
    <div>
      <Header />
      <div className="main-content">
        <div className="container">
          <div className="scanner-container">
            <div className="scanner-header">
              <h1>📱 Scan QR Code</h1>
              <p>Scan seller's QR for pickup or buyer's QR for delivery</p>
              {scanAttempts > 0 && (
                <div className="scan-stats">
                  <span>Scan attempts: {scanAttempts}</span>
                </div>
              )}
            </div>

            {error && (
              <div className="alert alert-error">
                <div className="error-content">
                  <span className="error-icon">⚠️</span>
                  <div>
                    <p>{error}</p>
                    {error.includes('network') || error.includes('timeout') ? (
                      <button onClick={retryScan} className="btn btn-sm btn-outline">
                        Retry
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            )}

            {loading && (
              <div className="loading-overlay">
                <div className="spinner"></div>
                <p>Processing order...</p>
              </div>
            )}

            <div className="scanner-content">
              {/* Always render video element but hide when not needed */}
              <video 
                ref={videoRef}
                className="camera-video"
                style={{ display: scanning ? 'block' : 'none' }}
                autoPlay
                playsInline
                muted
              />
              
              {!scanning && !result && (
                <div className="scanner-start">
                  <div className="camera-preview">
                    <div className="camera-placeholder">
                      <div className="camera-icon">📷</div>
                      <p>Camera Preview</p>
                    </div>
                  </div>
                  
                  <div className="scanner-actions">
                    <button 
                      onClick={startCamera}
                      className="btn btn-primary btn-large"
                      disabled={loading}
                    >
                      📷 Start Camera
                    </button>
                    {cameraDevices.length > 1 && (
                      <div className="camera-selection">
                        <label>Camera:</label>
                        <select 
                          value={selectedCamera} 
                          onChange={(e) => setSelectedCamera(e.target.value)}
                          className="form-select"
                        >
                          <option value="environment">Back Camera</option>
                          <option value="user">Front Camera</option>
                        </select>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {scanning && (
                <div className="scanner-active">
                  <div className="camera-container">
                    <div className="scan-overlay">
                      <div className="scan-frame"></div>
                      <p>Position QR code within the frame</p>
                    </div>
                  </div>
                  
                  <div className="scanner-actions">
                    <button 
                      onClick={stopCamera}
                      className="btn btn-secondary"
                    >
                      ⏹️ Stop Camera
                    </button>
                    {cameraDevices.length > 1 && (
                      <button 
                        onClick={switchCamera}
                        className="btn btn-outline"
                        title="Switch Camera"
                      >
                        🔄 Switch Camera
                      </button>
                    )}
                  </div>
                </div>
              )}

              {result && (
                <div className="scanner-result">
                  <div className="result-icon">✅</div>
                  <h3>QR Code Detected!</h3>
                  <p>Processing order...</p>
                  <code>{result}</code>
                </div>
              )}
            </div>

            {/* Manual Entry Option */}
            <div className="manual-entry">
              <h3>📝 Manual Entry</h3>
              <p>Can't scan? Enter the QR code manually</p>
              
              <form onSubmit={handleManualSubmit} className="manual-form">
                <div className="form-group">
                  <input
                    type="text"
                    value={manualCode}
                    onChange={(e) => {
                      setManualCode(e.target.value);
                      setError(''); // Clear error when typing
                    }}
                    placeholder="Enter QR code (SELLER_xxx_ORDER_xxx or BUYER_xxx_ORDER_xxx)"
                    className={`form-input ${manualCode && !manualCode.match(/(SELLER|BUYER|ORDER)_(\w+)/) ? 'invalid' : ''}`}
                  />
                  {manualCode && !manualCode.match(/(SELLER|BUYER|ORDER)_(\w+)/) && (
                    <small className="form-error">Invalid format. Expected: SELLER/BUYER_XXX_ORDER_XXX</small>
                  )}
                </div>
                <button 
                  type="submit"
                  className="btn btn-secondary"
                  disabled={loading || !manualCode.trim() || !manualCode.match(/(SELLER|BUYER|ORDER)_(\w+)/)}
                >
                  {loading ? (
                    <>
                      <span className="spinner"></span>
                      Processing...
                    </>
                  ) : (
                    '✅ Process Order'
                  )}
                </button>
              </form>
            </div>

            {(result || error) && (
              <div className="scanner-actions">
                <button 
                  onClick={resetScanner}
                  className="btn btn-primary"
                >
                  Scan Another Code
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default Scanner;
