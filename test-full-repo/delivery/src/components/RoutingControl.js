import { useEffect, useRef } from 'react';
import L from 'leaflet';

const RoutingControl = ({ map, waypoints, onRouteFound, onAddWaypoint }) => {
  const routeLayerRef = useRef(null);
  const markersRef = useRef([]);
  const altRouteLayersRef = useRef([]);
  const hasAutoZoomedRef = useRef(false);
  const previousWaypointsRef = useRef(null);
  const requestIdRef = useRef(0);
  const zoomTimeoutRef = useRef(null);

  useEffect(() => {
    if (!map || !waypoints || waypoints.length < 2) return;

    // Check if waypoints actually changed
    const currentWaypointsStr = JSON.stringify(waypoints);
    const waypointsChanged = previousWaypointsRef.current !== currentWaypointsStr;
    
    if (!waypointsChanged) {
      return;
    }
    
    previousWaypointsRef.current = currentWaypointsStr;

    // Clear previous route and markers only if we're updating
    if (routeLayerRef.current && map.hasLayer(routeLayerRef.current)) {
      map.removeLayer(routeLayerRef.current);
      routeLayerRef.current = null;
    }
    markersRef.current.forEach(marker => {
      if (map.hasLayer(marker)) {
        map.removeLayer(marker);
      }
    });
    markersRef.current = [];

    altRouteLayersRef.current.forEach(layer => {
      if (map.hasLayer(layer)) {
        map.removeLayer(layer);
      }
    });
    altRouteLayersRef.current = [];

    if (zoomTimeoutRef.current) {
      clearTimeout(zoomTimeoutRef.current);
      zoomTimeoutRef.current = null;
    }

    // Create simple straight line route (fallback)
    const createStraightLineRoute = () => {
      const latlngs = waypoints.map(point => [point.lat, point.lng]);
      
      // Create route line with higher visibility
      const routeLine = L.polyline(latlngs, {
        color: '#FF6B6B',  // Red color for fallback route
        weight: 6,
        opacity: 0.9,
        dashArray: '10, 10',
        lineJoin: 'round',
        className: 'route-line-fallback'
      });
      
      routeLayerRef.current = routeLine;
      routeLine.addTo(map);
      routeLine.bringToFront(); // Ensure route is on top
      
      
      // Calculate straight-line distance with error handling
      let distance = 0;
      try {
        const start = waypoints[0];
        const end = waypoints[waypoints.length - 1];
        if (start?.lat != null && start?.lng != null && end?.lat != null && end?.lng != null) {
          distance = map.distance([start.lat, start.lng], [end.lat, end.lng]) / 1000;
        }
      } catch (e) {
        console.warn('Failed to calculate distance:', e);
        distance = 0;
      }
      const estimatedTime = Math.max(1, Math.round(distance * 2)); // Rough estimate: 2 mins per km, min 1 min
      
      if (onRouteFound) {
        onRouteFound({
          distance: `${distance.toFixed(1)} km`,
          duration: `${estimatedTime} mins`,
          route: { coordinates: latlngs }
        });
      }
      
      // Only auto-zoom once per route session
      if (!hasAutoZoomedRef.current) {
        zoomTimeoutRef.current = setTimeout(() => {
          if (routeLayerRef.current && map.hasLayer(routeLayerRef.current)) {
            try {
              const bounds = routeLine.getBounds();
              map.fitBounds(bounds, { 
                padding: [50, 50], 
                maxZoom: 14,
                animate: false // Disable animation to prevent conflicts
              });
              hasAutoZoomedRef.current = true;
            } catch (e) {
              return;
            }
          }
        }, 500); // Delay to ensure map is ready
      }
    };

    // Try to get actual route from OSRM API with alternatives
    const getOSRMRoute = async () => {
      const requestId = ++requestIdRef.current;
      try {
        const validWaypoints = waypoints.filter(p => (
          p &&
          typeof p.lat === 'number' &&
          typeof p.lng === 'number' &&
          Number.isFinite(p.lat) &&
          Number.isFinite(p.lng) &&
          p.lat >= -90 && p.lat <= 90 &&
          p.lng >= -180 && p.lng <= 180
        ));

        if (validWaypoints.length < 2) {
          throw new Error('Invalid waypoints');
        }

        const coords = validWaypoints.map(p => `${p.lng},${p.lat}`).join(';');
        // Request alternatives and use fastest route
        const url = `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson&alternatives=3&steps=true`;

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 8000);
        let response;
        try {
          response = await fetch(url, { signal: controller.signal });
        } finally {
          clearTimeout(timeoutId);
        }
        if (!response.ok) {
          throw new Error('OSRM API failed');
        }
        
        const data = await response.json();
        
        if (requestId !== requestIdRef.current) {
          return;
        }

        if (data.routes && data.routes.length > 0) {
          // Find the shortest/fastest route
          const bestRoute = data.routes.reduce((best, current) => {
            // Prefer shortest duration, then shortest distance
            if (current.duration < best.duration) return current;
            if (current.duration === best.duration && current.distance < best.distance) return current;
            return best;
          }, data.routes[0]);
          
          if (!bestRoute.geometry || !Array.isArray(bestRoute.geometry.coordinates)) {
            throw new Error('Route geometry missing');
          }

          const coordinates = bestRoute.geometry.coordinates
            .filter(coord => Array.isArray(coord) && coord.length >= 2)
            .map(coord => [coord[1], coord[0]]);

          if (coordinates.length < 2) {
            throw new Error('Route coordinates invalid');
          }
          
          // Clean up any existing route line event listeners before creating new one
          if (routeLayerRef.current) {
            routeLayerRef.current.off('click');
          }
          
          // Create draggable route line
          const routeLine = L.polyline(coordinates, {
            color: '#4285F4',
            weight: 6,
            opacity: 0.9,
            lineJoin: 'round',
            className: 'route-line'
          });
          
          // Make route interactive for manual adjustments
          const handleRouteClick = (e) => {
            // Prevent event from bubbling to map
            L.DomEvent.stopPropagation(e);
          };
          routeLine.on('click', handleRouteClick);
          // Store handler for cleanup
          routeLine._clickHandler = handleRouteClick;
          
          routeLayerRef.current = routeLine;
          routeLine.addTo(map);
          routeLine.bringToFront();
          
          // Show alternative routes in lighter color
          data.routes.forEach((route, index) => {
            if (route !== bestRoute && index < 2) { // Show max 2 alternatives
              if (!route.geometry || !Array.isArray(route.geometry.coordinates)) {
                return;
              }

              const altCoords = route.geometry.coordinates
                .filter(coord => Array.isArray(coord) && coord.length >= 2)
                .map(coord => [coord[1], coord[0]]);

              if (altCoords.length < 2) {
                return;
              }

              const altLine = L.polyline(altCoords, {
                color: '#9CA3AF',
                weight: 4,
                opacity: 0.5,
                dashArray: '5, 10',
                className: 'route-line-alternative'
              });
              
              // Make alternative clickable to switch routes
              altLine.on('click', function(e) {
                L.DomEvent.stopPropagation(e);
                // Remove current route
                if (routeLayerRef.current && map.hasLayer(routeLayerRef.current)) {
                  map.removeLayer(routeLayerRef.current);
                }
                // Make this the active route
                altLine.setStyle({
                  color: '#4285F4',
                  weight: 6,
                  opacity: 0.9,
                  dashArray: null
                });
                routeLayerRef.current = altLine;
                
                // Update route info
                const distance = (route.distance / 1000).toFixed(1);
                const duration = Math.round(route.duration / 60);
                if (onRouteFound) {
                  onRouteFound({
                    distance: `${distance} km`,
                    duration: `${duration} mins`,
                    route: route
                  });
                }
              });
              
              altLine.addTo(map);
              altRouteLayersRef.current.push(altLine); // Track for cleanup
            }
          });
          
          // Calculate route info for best route
          const distance = (bestRoute.distance / 1000).toFixed(1);
          const duration = Math.round(bestRoute.duration / 60);
          
          if (onRouteFound) {
            onRouteFound({
              distance: `${distance} km`,
              duration: `${duration} mins`,
              route: bestRoute,
              alternativeRoutes: data.routes.filter(r => r !== bestRoute).slice(0, 2)
            });
          }
          
          // Only auto-zoom once per route session
          if (!hasAutoZoomedRef.current) {
            zoomTimeoutRef.current = setTimeout(() => {
              if (routeLayerRef.current && map.hasLayer(routeLayerRef.current)) {
                try {
                  const bounds = routeLine.getBounds();
                  map.fitBounds(bounds, { 
                    padding: [50, 50], 
                    maxZoom: 14,
                    animate: false // Disable animation to prevent conflicts
                  });
                  hasAutoZoomedRef.current = true;
                } catch (e) {
                  return;
                }
              }
            }, 500); // Delay to ensure map is ready
          }
        } else {
          throw new Error('No routes found');
        }
      } catch (error) {
        if (requestId !== requestIdRef.current) {
          return;
        }
        console.error('OSRM routing failed:', error);
        createStraightLineRoute();
      }
    };

    // Use OSRM for routing
    getOSRMRoute();

    // Cleanup function - clean up route layers and event listeners
    return () => {
      // Remove event listeners from route layer before removing layer
      if (routeLayerRef.current) {
        if (routeLayerRef.current._clickHandler) {
          routeLayerRef.current.off('click', routeLayerRef.current._clickHandler);
        }
        if (map.hasLayer(routeLayerRef.current)) {
          map.removeLayer(routeLayerRef.current);
        }
        routeLayerRef.current = null;
      }
      
      // Clean up alternative route layers and their event listeners
      altRouteLayersRef.current.forEach(layer => {
        if (layer && layer._clickHandler) {
          layer.off('click', layer._clickHandler);
        }
        if (layer && map.hasLayer(layer)) {
          map.removeLayer(layer);
        }
      });
      altRouteLayersRef.current = [];
      
      // Clean up markers
      markersRef.current.forEach(marker => {
        if (map.hasLayer(marker)) {
          map.removeLayer(marker);
        }
      });
      markersRef.current = [];

      if (zoomTimeoutRef.current) {
        clearTimeout(zoomTimeoutRef.current);
        zoomTimeoutRef.current = null;
      }
    };
  }, [map, waypoints, onRouteFound]); // Include waypoints to handle proper updates
  
  // Handle waypoints changes separately
  useEffect(() => {
    if (!waypoints || waypoints.length < 2) return;
    
    const waypointsStr = JSON.stringify(waypoints);
    if (previousWaypointsRef.current !== waypointsStr) {
      hasAutoZoomedRef.current = false;
      previousWaypointsRef.current = waypointsStr;
    }
  }, [waypoints]);

  return null;
};

export default RoutingControl;