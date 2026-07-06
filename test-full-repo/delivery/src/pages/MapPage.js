import React, { Component } from 'react';
import Header from '../components/Header';
import DeliveryMap from '../components/DeliveryMap';

// Error Boundary component for graceful error handling
class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('MapPage Error Boundary caught error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: '20px', textAlign: 'center' }}>
          <h2>Something went wrong loading the map.</h2>
          <button 
            onClick={() => window.location.reload()}
            style={{ 
              padding: '10px 20px', 
              fontSize: '16px',
              cursor: 'pointer',
              marginTop: '10px'
            }}
          >
            Reload Page
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const MapPage = () => {
  return (
    <ErrorBoundary>
      <div>
        <Header />
        <div className="main-content">
          <DeliveryMap />
        </div>
      </div>
    </ErrorBoundary>
  );
};

export default MapPage;
