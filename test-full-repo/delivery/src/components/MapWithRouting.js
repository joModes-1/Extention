import { useMap } from 'react-leaflet';
import RoutingControl from './RoutingControl';

// Validate that a waypoint has valid lat/lng coordinates
const isValidWaypoint = (point) => {
  if (!point || typeof point !== 'object') return false;
  const lat = point.lat ?? point.latitude;
  const lng = point.lng ?? point.longitude;
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
};

const MapWithRouting = ({ activeRoute, onRouteFound }) => {
  const map = useMap();

  // Combined validation: map must exist, activeRoute must be array with at least 2 valid waypoints
  const hasValidMap = !!map;
  const hasValidRoute = 
    Array.isArray(activeRoute) &&
    activeRoute.length >= 2 &&
    activeRoute.every(isValidWaypoint);

  if (!hasValidMap || !hasValidRoute) {
    return null;
  }

  return (
    <RoutingControl 
      map={map} 
      waypoints={activeRoute} 
      onRouteFound={onRouteFound}
    />
  );
};

export default MapWithRouting;
