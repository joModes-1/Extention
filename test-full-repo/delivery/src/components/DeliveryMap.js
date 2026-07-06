import React, { Fragment, useState, useEffect, useCallback } from 'react';
import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import axios from 'axios';
import toast from 'react-hot-toast';
import MapWithRouting from './MapWithRouting';
import './DeliveryMap.css';

// Fix for default markers in Leaflet
import icon from 'leaflet/dist/images/marker-icon.png';
import iconShadow from 'leaflet/dist/images/marker-shadow.png';

let DefaultIcon = L.icon({
  iconUrl: icon,
  shadowUrl: iconShadow,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41]
});

L.Marker.prototype.options.icon = DefaultIcon;

// Custom icons for different marker types
const driverIcon = L.icon({
  iconUrl: 'data:image/svg+xml;base64,' + btoa(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#28a745">
      <circle cx="12" cy="12" r="10" fill="#28a745"/>
      <circle cx="12" cy="12" r="6" fill="white"/>
      <text x="12" y="16" text-anchor="middle" fill="#28a745" font-size="10" font-weight="bold">D</text>
    </svg>
  `),
  iconSize: [30, 30],
  iconAnchor: [15, 15],
  popupAnchor: [0, -15]
});

// Pickup location icon (seller)
const pickupIcon = L.icon({
  iconUrl: 'data:image/svg+xml;base64,' + btoa(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#ff9800">
      <circle cx="12" cy="12" r="10" fill="#ff9800"/>
      <rect x="8" y="8" width="8" height="8" fill="white" rx="1"/>
      <text x="12" y="16" text-anchor="middle" fill="#ff9800" font-size="8" font-weight="bold">PU</text>
    </svg>
  `),
  iconSize: [30, 30],
  iconAnchor: [15, 15],
  popupAnchor: [0, -15]
});

// Delivery location icon (buyer)
const deliveryIcon = L.icon({
  iconUrl: 'data:image/svg+xml;base64,' + btoa(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#007bff">
      <circle cx="12" cy="12" r="10" fill="#007bff"/>
      <rect x="8" y="8" width="8" height="8" fill="white" rx="1"/>
      <text x="12" y="16" text-anchor="middle" fill="#007bff" font-size="8" font-weight="bold">DL</text>
    </svg>
  `),
  iconSize: [30, 30],
  iconAnchor: [15, 15],
  popupAnchor: [0, -15]
});

const API_BASE_URL = process.env.REACT_APP_API_BASE_URL || 'http://localhost:4000/api';

const DeliveryMap = () => {
  const [availableOrders, setAvailableOrders] = useState([]);
  const [acceptedOrders, setAcceptedOrders] = useState([]);
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  // Load saved location from localStorage or use Kampala as default
  const [userLocation, setUserLocation] = useState(() => {
    try {
      const saved = localStorage.getItem('deliveryUserLocation');
      return saved ? JSON.parse(saved) : null;
    } catch (e) {
      console.warn('Failed to restore saved location');
      return null;
    }
  });
  const [mapCenter, setMapCenter] = useState(() => {
    try {
      const saved = localStorage.getItem('deliveryUserLocation');
      if (saved) {
        const loc = JSON.parse(saved);
        if (loc && typeof loc.lat === 'number' && typeof loc.lng === 'number') {
          return [loc.lat, loc.lng];
        }
      }
    } catch (e) {
      console.warn('Failed to restore saved map center');
    }
    return [0.3476, 32.5825]; // Kampala coordinates
  });
  const [showAcceptedOnly, setShowAcceptedOnly] = useState(false);
  const [routeMode, setRouteMode] = useState(false);
  const [locationError, setLocationError] = useState(null);
  const [activeRoute, setActiveRoute] = useState(null);
  const [routeInfo, setRouteInfo] = useState(null);
  const [selectedOrderForRoute, setSelectedOrderForRoute] = useState(null);

  // Calculate distance between two coordinates using Haversine formula
  const calculateDistance = useCallback((point1, point2) => {
    if (!point1 || !point2) return 'Unknown';
    
    const toRad = (value) => (value * Math.PI) / 180;
    const R = 6371; // Earth's radius in km
    
    const lat1 = point1.lat ?? point1.latitude;
    const lng1 = point1.lng ?? point1.longitude;
    const lat2 = point2.lat ?? point2.latitude;
    const lng2 = point2.lng ?? point2.longitude;
    
    if (typeof lat1 !== 'number' || typeof lng1 !== 'number' || 
        typeof lat2 !== 'number' || typeof lng2 !== 'number') {
      return 'Unknown';
    }
    
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
              Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
              Math.sin(dLng / 2) * Math.sin(dLng / 2);
    
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    const distance = R * c;
    
    return `${distance.toFixed(1)} km`;
  }, []);

  // Update distance calculations for accepted orders
  const updateAcceptedOrdersDistance = useCallback((driverLocation) => {
    setAcceptedOrders(prevOrders => 
      prevOrders.map(order => ({
        ...order,
        distance: calculateDistance(driverLocation, order.deliveryCoordinates)
      }))
    );
  }, [calculateDistance]);

  // Watch user location for continuous updates
  const watchUserLocation = useCallback(() => {
    if ('geolocation' in navigator) {
      const watchId = navigator.geolocation.watchPosition(
        (position) => {
          const location = {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            accuracy: position.coords.accuracy
          };
          setUserLocation(location);
          // Update accepted orders with new driver location
          updateAcceptedOrdersDistance(location);
        },
        (error) => console.error('Watch position error:', error),
        {
          enableHighAccuracy: true,
          timeout: 5000,
          maximumAge: 0
        }
      );
      
      return () => navigator.geolocation.clearWatch(watchId);
    }
  }, [updateAcceptedOrdersDistance]);


  const getUserLocation = useCallback(() => {
    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const location = {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            accuracy: position.coords.accuracy
          };
          setUserLocation(location);
          setMapCenter([location.lat, location.lng]);
          // Save location to localStorage for persistence
          try {
            localStorage.setItem('deliveryUserLocation', JSON.stringify(location));
          } catch (e) {
            console.warn('Failed to persist location');
          }
          // Update accepted orders with new driver location
          updateAcceptedOrdersDistance(location);
          setLocationError(null);
          toast.success('Location updated successfully');
        },
        (error) => {
          console.error('Location error:', error);
          let errorMessage = 'Unable to get location';
          
          switch(error.code) {
            case error.PERMISSION_DENIED:
              errorMessage = 'Location permission denied. Please enable location access.';
              break;
            case error.POSITION_UNAVAILABLE:
              errorMessage = 'Location information unavailable.';
              break;
            case error.TIMEOUT:
              errorMessage = 'Location request timed out.';
              break;
            default:
              errorMessage = 'Unknown location error.';
              break;
          }
          
          setLocationError(errorMessage);
          // Use default Kampala location
          const defaultLocation = { lat: 0.3476, lng: 32.5825, accuracy: 1000 };
          setUserLocation(defaultLocation);
          setMapCenter([defaultLocation.lat, defaultLocation.lng]);
          toast.error(errorMessage);
        },
        {
          enableHighAccuracy: true,
          timeout: 10000,
          maximumAge: 30000
        }
      );
    } else {
      const errorMessage = 'Geolocation not supported by your browser';
      setLocationError(errorMessage);
      const defaultLocation = { lat: 0.3476, lng: 32.5825, accuracy: 1000 };
      setUserLocation(defaultLocation);
      setMapCenter([defaultLocation.lat, defaultLocation.lng]);
      toast.error(errorMessage);
    }
  }, [updateAcceptedOrdersDistance]);

  // Initialize map and fetch data
  useEffect(() => {
    fetchAvailableOrders();
    getUserLocation();
    const cleanup = watchUserLocation();
    return cleanup;
  }, [getUserLocation, watchUserLocation]);

  const fetchAvailableOrders = async () => {
    try {
      setLoading(true);
      // Fetch orders that are ready for delivery (processed by seller)
      const response = await axios.get(`${API_BASE_URL}/driver/available-orders`);
      
      // Enhanced order data with pickup and delivery information
      const ordersWithDetails = (response.data.orders || []).map(order => ({
        ...order,
        pickupLocation: order.sellerLocation || {
          name: order.sellerName,
          address: order.sellerAddress,
          coordinates: order.sellerCoordinates || order.pickupCoordinates || {
            lat: 0.3476,  // Default Kampala coordinates without random changes
            lng: 32.5825
          }
        },
        deliveryLocation: {
          name: order.buyerName,
          address: order.deliveryAddress,
          coordinates: order.coordinates || order.deliveryCoordinates || {
            lat: 0.3476,  // Default Kampala coordinates without random changes
            lng: 32.5825
          }
        },
        orderStatus: 'ready_for_pickup',
        estimatedPickupTime: '10-15 mins',
        estimatedDeliveryTime: '25-35 mins'
      }));
      
      setAvailableOrders(ordersWithDetails);
    } catch (error) {
      console.error('Error fetching available orders:', error);
      // For testing, use mock data with enhanced details
      const mockOrders = [
        {
          _id: '1',
          orderNumber: 'ORD-001',
          buyerName: 'John Doe',
          sellerName: 'Electronics Store',
          totalAmount: 45000,
          deliveryAddress: 'Plot 12, Kampala Road',
          sellerAddress: 'Shop 5, City Mall',
          pickupLocation: {
            name: 'Electronics Store',
            address: 'Shop 5, City Mall',
            coordinates: { lat: 0.3426, lng: 32.5795 }
          },
          deliveryLocation: {
            name: 'John Doe',
            address: 'Plot 12, Kampala Road',
            coordinates: { lat: 0.3476, lng: 32.5825 }
          },
          orderStatus: 'ready_for_pickup',
          estimatedPickupTime: '10 mins',
          estimatedDeliveryTime: '25 mins',
          items: ['Phone Case', 'Charger']
        },
        {
          _id: '2',
          orderNumber: 'ORD-002',
          buyerName: 'Jane Smith',
          sellerName: 'Fashion Boutique',
          totalAmount: 67000,
          deliveryAddress: 'Ntinda Shopping Complex',
          sellerAddress: 'Garden City Mall',
          pickupLocation: {
            name: 'Fashion Boutique',
            address: 'Garden City Mall',
            coordinates: { lat: 0.3556, lng: 32.6055 }
          },
          deliveryLocation: {
            name: 'Jane Smith',
            address: 'Ntinda Shopping Complex',
            coordinates: { lat: 0.3676, lng: 32.6125 }
          },
          orderStatus: 'ready_for_pickup',
          estimatedPickupTime: '15 mins',
          estimatedDeliveryTime: '30 mins',
          items: ['Dress', 'Shoes']
        },
        {
          _id: '3',
          orderNumber: 'ORD-003',
          buyerName: 'Mike Johnson',
          sellerName: 'Book Store',
          totalAmount: 32000,
          deliveryAddress: 'Makerere University',
          sellerAddress: 'Wandegeya Market',
          pickupLocation: {
            name: 'Book Store',
            address: 'Wandegeya Market',
            coordinates: { lat: 0.3356, lng: 32.5705 }
          },
          deliveryLocation: {
            name: 'Mike Johnson',
            address: 'Makerere University',
            coordinates: { lat: 0.3376, lng: 32.5725 }
          },
          orderStatus: 'ready_for_pickup',
          estimatedPickupTime: '5 mins',
          estimatedDeliveryTime: '15 mins',
          items: ['Textbooks', 'Notebooks']
        }
      ];
      setAvailableOrders(mockOrders);
    } finally {
      setLoading(false);
    }
  };

  const acceptDelivery = async (orderId) => {
    try {
      // Find the order details
      const orderToAccept = availableOrders.find(order => order._id === orderId);
      if (!orderToAccept) {
        toast.error('Order not found');
        return;
      }

      // Try API call with better error handling
      try {
        const response = await axios.post(`${API_BASE_URL}/driver/accept-delivery`, {
          driverId: 'test', // Using test driver ID
          orderId: orderId
        });
        
        if (!response.data.success) {
          throw new Error('API returned unsuccessful');
        }
      } catch (apiError) {
        // Continue in local/test mode even if API fails
      }

      // Add to accepted orders with enhanced tracking
      const acceptedOrder = {
        ...orderToAccept,
        acceptedAt: new Date().toISOString(),
        orderStatus: 'accepted',
        deliverySequence: acceptedOrders.length + 1,
        estimatedArrival: calculateEstimatedArrival(orderToAccept),
        distance: userLocation ? calculateDistance(userLocation, orderToAccept.pickupLocation.coordinates) : 'Unknown'
      };
      
      setAcceptedOrders(prev => [...prev, acceptedOrder]);
      setAvailableOrders(prev => prev.filter(order => order._id !== orderId));
      setSelectedOrder(null);
      
      toast.success(`Order ${orderToAccept.orderNumber} accepted! Delivery #${acceptedOrder.deliverySequence}`);
      // Auto-show route to pickup location
      setTimeout(() => {
        showRouteTo(acceptedOrder, 'pickup');
      }, 1000);
    } catch (error) {
      console.error('Error accepting delivery:', error);
      toast.error('Failed to accept delivery. Please try again.');
    }
  };

  // Calculate estimated arrival time
  const calculateEstimatedArrival = (order) => {
    const now = new Date();
    const pickupTime = parseInt(order.estimatedPickupTime) || 15;
    const deliveryTime = parseInt(order.estimatedDeliveryTime) || 30;
    const totalTime = pickupTime + deliveryTime;
    now.setMinutes(now.getMinutes() + totalTime);
    return now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  };

  // Mark order as picked up (called from QR scanner)
  const markAsPickedUp = (orderId) => {
    setAcceptedOrders(prev => 
      prev.map(order => 
        order._id === orderId 
          ? { ...order, orderStatus: 'picked_up', pickedUpAt: new Date().toISOString() }
          : order
      )
    );
    toast.success('Order picked up! Proceed to delivery location.');
  };

  // Mark order as delivered (called from QR scanner)
  const markAsDelivered = (orderId) => {
    setAcceptedOrders(prev => {
      const updatedOrders = prev.filter(order => order._id !== orderId);
      // If no more accepted orders, automatically show available orders
      if (updatedOrders.length === 0) {
        setShowAcceptedOnly(false);
      }
      return updatedOrders;
    });
    toast.success('Order delivered successfully!');
  };

  // Store functions in window for QR scanner access
  useEffect(() => {
    window.markOrderAsPickedUp = markAsPickedUp;
    window.markOrderAsDelivered = markAsDelivered;
    return () => {
      delete window.markOrderAsPickedUp;
      delete window.markOrderAsDelivered;
    };
  }, []);

  // Show route to pickup or delivery location
  const showRouteTo = (order, destination = 'pickup') => {
    
    if (!userLocation) {
      toast.error('Location not available. Please enable location access.');
      getUserLocation(); // Try to get location again
      return;
    }

    const targetLocation = destination === 'pickup' 
      ? order.pickupLocation?.coordinates 
      : order.deliveryLocation?.coordinates;
    
    if (!targetLocation || !targetLocation.lat || !targetLocation.lng) {
      toast.error(`No ${destination} location found for this order`);
      return;
    }

    const waypoints = [
      { lat: userLocation.lat, lng: userLocation.lng },
      { lat: targetLocation.lat, lng: targetLocation.lng }
    ];

    setActiveRoute(waypoints);
    setSelectedOrderForRoute({ ...order, routeDestination: destination });
    setRouteMode(true);
    
    const destinationType = destination === 'pickup' ? 'pickup location' : 'delivery location';
    toast.success(`Showing route to ${destinationType}`);
  };

  // Clear active route
  const clearRoute = () => {
    setActiveRoute(null);
    setRouteInfo(null);
    setSelectedOrderForRoute(null);
    setRouteMode(false);
  };

  // Handle route calculation results - memoized to prevent re-renders
  const handleRouteFound = useCallback((routeData) => {
    setRouteInfo(routeData);
  }, []);

  // Show optimal route for multiple accepted orders
  const showOptimalRoute = () => {
    if (!userLocation || acceptedOrders.length === 0) {
      toast.error('No accepted orders or location unavailable');
      return;
    }

    // Create waypoints: current location → pickup locations → delivery locations
    const waypoints = [{ lat: userLocation.lat, lng: userLocation.lng }];
    
    // Add pickup locations for orders not yet picked up
    acceptedOrders
      .filter(order => order.orderStatus === 'accepted')
      .forEach(order => {
        waypoints.push(order.pickupLocation.coordinates);
      });
    
    // Add delivery locations for picked up orders
    acceptedOrders
      .filter(order => order.orderStatus === 'picked_up')
      .forEach(order => {
        waypoints.push(order.deliveryLocation.coordinates);
      });

    if (waypoints.length > 1) {
      setActiveRoute(waypoints);
      setRouteMode(true);
      toast.success('Showing optimal route for all deliveries');
    }
  };

  if (loading) {
    return (
      <div className="map-loading">
        <div className="spinner"></div>
        <p>Loading available deliveries...</p>
      </div>
    );
  }

  return (
    <div className="delivery-map-container">
      <div className="map-header">
        <h2>📍 Delivery Management</h2>
        <div className="map-stats">
          <span className="stat-badge available">{availableOrders.length} Available</span>
          <span className="stat-badge accepted">{acceptedOrders.length} Accepted</span>
          {locationError && <span className="location-error">{locationError}</span>}
        </div>
        <div className="map-controls">
          <div className="view-controls">
            <button 
              className={`toggle-btn ${!showAcceptedOnly ? 'active' : ''}`}
              onClick={() => setShowAcceptedOnly(false)}
            >
              Show Available ({availableOrders.length})
            </button>
            <button 
              className={`toggle-btn ${showAcceptedOnly ? 'active' : ''}`}
              onClick={() => setShowAcceptedOnly(true)}
              disabled={acceptedOrders.length === 0}
            >
              My Deliveries ({acceptedOrders.length})
            </button>
          </div>
          
          <div className="route-controls">
            {acceptedOrders.length > 0 && (
              <button onClick={showOptimalRoute} className="route-btn">
                🗺️ Show Route
              </button>
            )}
            {routeMode && (
              <button onClick={clearRoute} className="clear-route-btn">
                ❌ Clear Route
              </button>
            )}
            {/* Test route button */}
            <button 
              onClick={() => {
                // Test with hardcoded Kampala coordinates
                const testWaypoints = [
                  { lat: 0.3163, lng: 32.5822 }, // Kampala city center
                  { lat: 0.3476, lng: 32.5825 }  // Another point in Kampala
                ];
                setActiveRoute(testWaypoints);
                setRouteMode(true);
                toast.success('Test route activated');
              }}
              className="route-btn"
              style={{ background: '#FFA500' }}
            >
              🧪 Test Route
            </button>
          </div>
          
          <div className="utility-controls">
            <button onClick={getUserLocation} className="location-btn">
              📍 Update Location
            </button>
            <button onClick={fetchAvailableOrders} className="refresh-btn">
              🔄 Refresh
            </button>
          </div>
        </div>
        
        {/* Route Information Panel */}
        {routeMode && routeInfo && (
          <div className="route-info-panel">
            <div className="route-summary">
              <h4>
                🗺️ Route Information
                <span className="route-type-badge fastest">Fastest Route</span>
              </h4>
              <div className="route-details">
                <span className="route-distance">📏 {routeInfo.distance}</span>
                <span className="route-duration">⏱️ {routeInfo.duration}</span>
                {selectedOrderForRoute && (
                  <span className="route-destination">
                    📍 To {selectedOrderForRoute.routeDestination === 'pickup' ? 'pickup' : 'delivery'}: {selectedOrderForRoute.orderNumber}
                  </span>
                )}
              </div>
              {routeInfo.alternativeRoutes && routeInfo.alternativeRoutes.length > 0 && (
                <div className="route-alternatives-hint">
                  🔄 {routeInfo.alternativeRoutes.length} alternative route{routeInfo.alternativeRoutes.length > 1 ? 's' : ''} available - click gray routes on map to switch
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="map-content">
        {/* Leaflet Map */}
        <div className="map-area">
          <MapContainer
            center={mapCenter}
            zoom={12}
            style={{ height: '600px', width: '100%' }}
            className="leaflet-map"
          >
            <TileLayer
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            />
            
            {/* Driver location marker */}
            {userLocation && (
              <Marker 
                position={[userLocation.lat, userLocation.lng]} 
                icon={driverIcon}
              >
                <Popup>
                  <div>
                    <strong>Your Location</strong><br />
                    You are here
                  </div>
                </Popup>
              </Marker>
            )}
            
            {/* Show available orders markers */}
            {!showAcceptedOnly && availableOrders.map((order) => (
              <Fragment key={order._id}>
                {/* Pickup location marker */}
                <Marker
                  position={[order.pickupLocation.coordinates.lat, order.pickupLocation.coordinates.lng]}
                  icon={pickupIcon}
                >
                  <Popup>
                    <div className="order-popup">
                      <h4>🏪 Pickup Location - {order.orderNumber}</h4>
                      <div className="popup-section">
                        <p><strong>Seller:</strong> {order.pickupLocation.name}</p>
                        <p><strong>Address:</strong> {order.pickupLocation.address}</p>
                        <p><strong>Items:</strong> {order.items?.join(', ') || 'Various items'}</p>
                        <p><strong>Ready in:</strong> {order.estimatedPickupTime}</p>
                      </div>
                      <div className="popup-divider"></div>
                      <div className="popup-section">
                        <p><strong>Deliver to:</strong> {order.deliveryLocation.name}</p>
                        <p><strong>Delivery Address:</strong> {order.deliveryLocation.address}</p>
                        <p><strong>Total Amount:</strong> UGX {order.totalAmount?.toLocaleString()}</p>
                      </div>
                      <button 
                        onClick={() => acceptDelivery(order._id)}
                        className="popup-accept-btn"
                      >
                        Accept This Order
                      </button>
                    </div>
                  </Popup>
                </Marker>
                
                {/* Delivery location marker */}
                <Marker
                  position={[order.deliveryLocation.coordinates.lat, order.deliveryLocation.coordinates.lng]}
                  icon={deliveryIcon}
                >
                  <Popup>
                    <div className="order-popup">
                      <h4>📦 Delivery Location - {order.orderNumber}</h4>
                      <div className="popup-section">
                        <p><strong>Customer:</strong> {order.deliveryLocation.name}</p>
                        <p><strong>Address:</strong> {order.deliveryLocation.address}</p>
                        <p><strong>Amount:</strong> UGX {order.totalAmount?.toLocaleString()}</p>
                        <p><strong>ETA:</strong> {order.estimatedDeliveryTime}</p>
                      </div>
                      <div className="popup-divider"></div>
                      <div className="popup-section">
                        <p><strong>Pickup from:</strong> {order.pickupLocation.name}</p>
                        <p><strong>Pickup Address:</strong> {order.pickupLocation.address}</p>
                        <p><strong>Items:</strong> {order.items?.join(', ') || 'Various items'}</p>
                      </div>
                      <button 
                        onClick={() => acceptDelivery(order._id)}
                        className="popup-accept-btn"
                      >
                        Accept This Order
                      </button>
                    </div>
                  </Popup>
                </Marker>
              </Fragment>
            ))}
            
            {/* Show accepted orders markers */}
            {showAcceptedOnly && acceptedOrders.map((order) => (
              <Fragment key={order._id}>
                {/* Pickup location (if not picked up yet) */}
                {order.orderStatus !== 'picked_up' && order.orderStatus !== 'delivered' && (
                  <Marker
                    position={[order.pickupLocation.coordinates.lat, order.pickupLocation.coordinates.lng]}
                    icon={pickupIcon}
                  >
                    <Popup>
                      <div className="order-popup">
                        <h4>🏪 Pickup #{order.deliverySequence}</h4>
                        <p><strong>Order:</strong> {order.orderNumber}</p>
                        <p><strong>Seller:</strong> {order.pickupLocation.name}</p>
                        <p><strong>Address:</strong> {order.pickupLocation.address}</p>
                        <div className="scan-instruction">
                        📡 Scan seller's QR code to confirm pickup
                      </div>
                      </div>
                    </Popup>
                  </Marker>
                )}
                
                {/* Delivery location */}
                <Marker
                  position={[order.deliveryLocation.coordinates.lat, order.deliveryLocation.coordinates.lng]}
                  icon={deliveryIcon}
                >
                  <Popup>
                    <div className="order-popup">
                      <h4>📦 Delivery #{order.deliverySequence}</h4>
                      <p><strong>Order:</strong> {order.orderNumber}</p>
                      <p><strong>Customer:</strong> {order.deliveryLocation.name}</p>
                      <p><strong>Address:</strong> {order.deliveryLocation.address}</p>
                      <p><strong>Status:</strong> {order.orderStatus}</p>
                      <p><strong>ETA:</strong> {order.estimatedArrival}</p>
                      {order.orderStatus === 'picked_up' ? (
                        <div className="scan-instruction">
                          📡 Scan buyer's QR code to complete delivery
                        </div>
                      ) : (
                        <div className="status-info">
                          Status: Waiting for pickup
                        </div>
                      )}
                    </div>
                  </Popup>
                </Marker>
              </Fragment>
            ))}
            
            {/* Add routing functionality */}
            {activeRoute && activeRoute.length >= 2 && (
              <MapWithRouting 
                activeRoute={activeRoute} 
                onRouteFound={handleRouteFound}
              />
            )}
          </MapContainer>
        </div>

        {/* Orders Sidebar */}
        <div className="orders-sidebar">
          <h3>{showAcceptedOnly ? 'Accepted Deliveries' : 'Available Orders'}</h3>
          
          {/* Accepted Orders List */}
          {showAcceptedOnly && acceptedOrders.length > 0 && (
            <div className="accepted-orders-info">
              <p className="info-text">You have {acceptedOrders.length} active deliveries</p>
              <div className="orders-list">
                {acceptedOrders.map((order) => (
                  <div key={order._id} className="order-item accepted">
                    <div className="order-sequence">#{order.deliverySequence}</div>
                    <div className="order-header">
                      <h4>{order.orderNumber}</h4>
                      <span className={`status-badge ${order.orderStatus}`}>
                        {order.orderStatus.replace('_', ' ')}
                      </span>
                    </div>
                    <div className="order-flow">
                      <div className="location-block pickup">
                        <strong>🏪 Pickup:</strong>
                        <p>{order.pickupLocation.name}</p>
                        <p className="address">{order.pickupLocation.address}</p>
                      </div>
                      <div className="arrow">➜</div>
                      <div className="location-block delivery">
                        <strong>📦 Delivery:</strong>
                        <p>{order.deliveryLocation.name}</p>
                        <p className="address">{order.deliveryLocation.address}</p>
                      </div>
                    </div>
                    <div className="order-info">
                      <p><strong>Amount:</strong> UGX {order.totalAmount?.toLocaleString()}</p>
                      <p><strong>Distance:</strong> {order.distance}</p>
                      <p><strong>ETA:</strong> {order.estimatedArrival}</p>
                    </div>
                    <div className="order-actions">
                      {order.orderStatus === 'accepted' && (
                        <>
                          <div className="scan-prompt pickup">
                            <span className="scan-icon">📡</span>
                            <span>Scan seller's QR code to confirm pickup</span>
                          </div>
                          <button 
                            onClick={() => showRouteTo(order, 'pickup')}
                            className="route-btn-small"
                          >
                            🗺️ Show Route to Pickup
                          </button>
                        </>
                      )}
                      {order.orderStatus === 'picked_up' && (
                        <>
                          <div className="scan-prompt delivery">
                            <span className="scan-icon">📡</span>
                            <span>Scan buyer's QR code to complete delivery</span>
                          </div>
                          <button 
                            onClick={() => showRouteTo(order, 'delivery')}
                            className="route-btn-small"
                          >
                            🗺️ Show Route to Delivery
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          
          {/* Available Orders List */}
          {!showAcceptedOnly && (
            <div className="orders-list">
              {availableOrders.map((order) => (
              <div 
                key={order._id}
                className={`order-item ${selectedOrder?._id === order._id ? 'selected' : ''}`}
                onClick={() => setSelectedOrder(order)}
              >
                <div className="order-header">
                  <h4>{order.orderNumber}</h4>
                  <span className="amount">UGX {order.totalAmount?.toLocaleString()}</span>
                </div>
                <div className="order-details">
                  <div className="order-flow">
                    <div className="location-block pickup">
                      <strong>🏪 Pickup:</strong>
                      <p>{order.pickupLocation.name}</p>
                      <p className="address">{order.pickupLocation.address}</p>
                      <p className="timing">Ready in: {order.estimatedPickupTime}</p>
                    </div>
                    <div className="arrow">➜</div>
                    <div className="location-block delivery">
                      <strong>📦 Deliver to:</strong>
                      <p>{order.deliveryLocation.name}</p>
                      <p className="address">{order.deliveryLocation.address}</p>
                      <p className="timing">ETA: {order.estimatedDeliveryTime}</p>
                    </div>
                  </div>
                  <div className="order-meta">
                    <p><strong>Items:</strong> {order.items?.join(', ') || 'Various items'}</p>
                    <p><strong>Pickup Distance:</strong> {userLocation ? calculateDistance(userLocation, order.pickupLocation.coordinates) : 'Calculating...'}</p>
                    <p><strong>Total Route:</strong> {userLocation && order.pickupLocation && order.deliveryLocation ? 
                      `${calculateDistance(userLocation, order.pickupLocation.coordinates)} + ${calculateDistance(order.pickupLocation.coordinates, order.deliveryLocation.coordinates)}` : 
                      'Calculating...'}</p>
                  </div>
                </div>
                <button 
                  className="accept-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    acceptDelivery(order._id);
                  }}
                >
                  Accept Delivery
                </button>
              </div>
            ))}
            </div>
          )}

          {!showAcceptedOnly && availableOrders.length === 0 && (
            <div className="empty-state">
              <p>🎉 No orders available right now</p>
              <p>Check back later for new deliveries!</p>
            </div>
          )}
        </div>
      </div>

      {/* Selected Order Details Modal */}
      {selectedOrder && (
        <div className="order-modal-overlay" onClick={() => setSelectedOrder(null)}>
          <div className="order-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Order Details</h3>
              <button onClick={() => setSelectedOrder(null)}>✕</button>
            </div>
            <div className="modal-content">
              <div className="order-info">
                <h4>{selectedOrder.orderNumber}</h4>
                <div className="order-flow">
                  <div className="location-block pickup">
                    <strong>🏪 Pickup Location:</strong>
                    <p>{selectedOrder.pickupLocation?.name}</p>
                    <p className="address">{selectedOrder.pickupLocation?.address}</p>
                  </div>
                  <div className="arrow">➜</div>
                  <div className="location-block delivery">
                    <strong>📦 Delivery Location:</strong>
                    <p>{selectedOrder.deliveryLocation?.name}</p>
                    <p className="address">{selectedOrder.deliveryLocation?.address}</p>
                  </div>
                </div>
                <p><strong>Amount:</strong> UGX {selectedOrder.totalAmount?.toLocaleString()}</p>
                <p><strong>Items:</strong> {selectedOrder.items?.join(', ') || 'Various items'}</p>
                <p><strong>Distance:</strong> {userLocation && selectedOrder.pickupLocation ? calculateDistance(userLocation, selectedOrder.pickupLocation.coordinates) : 'Unknown'}</p>
                <p><strong>Est. Times:</strong> Pickup {selectedOrder.estimatedPickupTime}, Delivery {selectedOrder.estimatedDeliveryTime}</p>
              </div>
              <div className="modal-actions">
                <button 
                  className="btn btn-primary"
                  onClick={() => acceptDelivery(selectedOrder._id)}
                >
                  Accept This Delivery
                </button>
                <button 
                  className="btn btn-secondary"
                  onClick={() => setSelectedOrder(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DeliveryMap;
