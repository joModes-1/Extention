# Ujii Delivery App

A mobile-first web application for delivery personnel to scan buyer QR codes, mark orders as delivered, and trigger payment release to wholesalers.

## Features

- **QR Code Scanning**: Scan buyer QR codes to verify and process deliveries
- **Order Management**: View order details, customer information, and delivery addresses
- **Status Updates**: Mark orders as delivered with automatic payment processing
- **Dashboard**: Track delivery statistics and earnings
- **Mobile-First Design**: Optimized for mobile devices and tablets

## Technology Stack

- **Frontend**: React 18, React Router, Axios
- **Styling**: CSS3 with mobile-first responsive design
- **QR Scanning**: Web Camera API with QR detection
- **Authentication**: JWT-based authentication
- **API Integration**: RESTful API communication

## Setup Instructions

### Prerequisites

- Node.js (v14 or higher)
- npm or yarn
- Camera-enabled device for QR scanning

### Installation

1. **Clone the repository**:
   ```bash
   cd delivery-app
   ```

2. **Install dependencies**:
   ```bash
   npm install
   ```

3. **Environment Configuration**:
   ```bash
   cp .env.example .env
   ```
   
   Update the `.env` file with your configuration:
   ```env
   REACT_APP_API_BASE_URL=http://localhost:5000/api
   REACT_APP_MAIN_APP_URL=http://localhost:3000
   REACT_APP_APP_NAME=Ujii Delivery
   REACT_APP_VERSION=1.0.0
   REACT_APP_ENABLE_CAMERA=true
   ```

4. **Start the development server**:
   ```bash
   npm start
   ```

5. **Access the application**:
   Open [http://localhost:3001](http://localhost:3001) in your browser

## Usage

### Login
- Delivery personnel login with email and password
- Only users with `role: 'delivery'` can access the app

### Dashboard
- View delivery statistics (today's deliveries, pending, total, earnings)
- Access recent orders
- Quick access to QR scanner

### QR Code Scanning
1. Click "Scan QR Code" from dashboard
2. Allow camera permissions
3. Point camera at buyer's QR code
4. System automatically processes the order
5. Navigate to order details for completion

### Order Processing
1. Scan QR code or manually enter order code
2. Review order details and customer information
3. Mark order as "Delivered" when completed
4. System automatically processes payment to seller

## QR Code Format

The app expects QR codes in the format:
```
ORDER_{orderNumber}_BUYER_{buyerId}
```

Example: `ORDER_12345_BUYER_67890`

## API Endpoints

### Authentication
- `POST /api/delivery/login` - Login delivery personnel
- `GET /api/delivery/profile` - Get delivery person profile

### Orders
- `GET /api/delivery/stats` - Get delivery statistics
- `GET /api/delivery/recent-orders` - Get recent orders
- `POST /api/delivery/scan-order` - Process scanned QR code
- `GET /api/delivery/order/:orderId` - Get order details
- `POST /api/delivery/mark-delivered` - Mark order as delivered
- `POST /api/delivery/process-payment` - Process payment to seller

## Features in Detail

### QR Code Scanning
- Uses device camera for real-time QR code detection
- Fallback manual entry option
- Validates QR code format and order status
- Automatic order status updates

### Payment Processing
- Automatic payment release when order is marked as delivered
- Integration with mobile money APIs (MTN MoMo, Airtel Money)
- Transaction tracking and reference generation
- Error handling and retry mechanisms

### Mobile Optimization
- Touch-friendly interface
- Responsive design for all screen sizes
- Optimized for one-handed operation
- Fast loading and minimal data usage

## Security

- JWT-based authentication
- Role-based access control
- Secure API communication
- Camera permission handling
- Data validation and sanitization

## Browser Compatibility

- Chrome 60+ (recommended for camera features)
- Firefox 55+
- Safari 11+
- Edge 79+

## Troubleshooting

### Camera Issues
- Ensure HTTPS connection (required for camera access)
- Check browser permissions for camera
- Try different browsers if camera doesn't work
- Use manual entry as fallback

### Login Issues
- Verify credentials with admin
- Check network connectivity
- Clear browser cache and cookies

### QR Code Issues
- Ensure good lighting when scanning
- Hold device steady
- Try manual entry if scanning fails
- Verify QR code format

## Development

### Project Structure
```
src/
├── components/          # Reusable components
├── context/            # React context providers
├── pages/              # Page components
├── App.js              # Main app component
├── App.css             # Global styles
└── index.js            # Entry point
```

### Adding New Features
1. Create components in appropriate directories
2. Update routing in `App.js`
3. Add API calls to context or components
4. Update styles for mobile responsiveness

### Testing
```bash
npm test
```

### Building for Production
```bash
npm run build
```

## Deployment

The app can be deployed to any static hosting service:
- Netlify
- Vercel
- AWS S3 + CloudFront
- Firebase Hosting

Ensure environment variables are configured for production.

## Support

For technical support or feature requests, contact the development team.

## License

Private - Ujii B2B Platform
