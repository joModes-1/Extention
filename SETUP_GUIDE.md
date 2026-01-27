# AI Validator Setup Guide

## 🚀 Quick Start

### Prerequisites
- Node.js 18+ and npm 9+
- Redis (for caching)
- MongoDB (for data storage)

### Installation

#### Windows
```bash
# Run the installation script
install-deps.bat
```

#### macOS/Linux
```bash
# Make the script executable
chmod +x install-deps.sh

# Run the installation script
./install-deps.sh
```

#### Manual Installation
```bash
# 1. Install root dependencies
npm install

# 2. Install all workspace dependencies
npm install -ws

# 3. Build shared packages
npm run build --workspace=packages/shared
npm run build --workspace=packages/validator-sdk

# 4. Install missing test dependencies for worker
cd apps/worker
npm install --save-dev @types/jest jest ts-jest
npm install bullmq ioredis
cd ../..

# 5. Install API dependencies
cd apps/api
npm install winston
cd ../..
```

## 📦 Project Structure

```
ai-validator/
├── apps/
│   ├── api/              # Express backend API
│   ├── worker/            # BullMQ job workers
│   └── dashboard/         # Next.js admin dashboard
├── extensions/
│   └── vscode/            # VS Code extension
├── packages/
│   ├── shared/            # Shared types and utilities
│   ├── validator-sdk/     # Plugin SDK for validators
│   └── validators/        # Validator implementations
│       ├── code/          # Code validators
│       └── multi-llm-ensemble/ # AI ensemble validator
├── k8s/                   # Kubernetes configurations
├── monitoring/            # Prometheus & Grafana configs
└── docker-compose.yml     # Local development setup
```

## 🛠️ Development

### Start All Services
```bash
# Start Redis and MongoDB using Docker
docker-compose up -d redis mongodb

# Start development servers
npm run dev
```

### Individual Services

#### API Server (Port 3000)
```bash
cd apps/api
npm run dev
```

#### Worker Service
```bash
cd apps/worker
npm run dev
```

#### Dashboard (Port 3001)
```bash
cd apps/dashboard
npm run dev
```

#### VS Code Extension
```bash
cd extensions/vscode
npm run watch
# Press F5 in VS Code to launch extension host
```

## 🔧 Environment Variables

Create `.env` files in each app directory:

### apps/api/.env
```env
NODE_ENV=development
PORT=3000
MONGODB_URI=mongodb://localhost:27017/aivalidator
REDIS_HOST=localhost
REDIS_PORT=6379
JWT_SECRET=your-jwt-secret
```

### apps/worker/.env
```env
NODE_ENV=development
REDIS_HOST=localhost
REDIS_PORT=6379
MONGODB_URI=mongodb://localhost:27017/aivalidator
```

### apps/dashboard/.env
```env
NEXT_PUBLIC_API_URL=http://localhost:3000
```

## ✅ Features Implemented

1. **Incremental Validation** - Diff-based validation for performance
2. **Multi-LLM Ensemble** - Parallel AI model consensus
3. **Worker Queue Optimization** - Priority-based job processing
4. **Billing & Quotas** - Usage tracking and limits
5. **Quick-Fix Suggestions** - Inline code fixes
6. **Project-Level Caching** - Redis-based caching
7. **Advanced Analytics** - Usage trends and insights
8. **Enhanced Privacy Controls** - PII redaction, local-only mode
9. **Plugin System** - Dynamic validator loading
10. **Performance Monitoring** - Prometheus metrics
11. **Retry & Fallback Logic** - Resilient API calls
12. **CI/CD Pipeline** - GitHub Actions workflow
13. **Production Deployment** - K8s manifests and Docker

## 🐛 Troubleshooting

### Common Issues

#### Port Already in Use
```bash
# Find process using port
netstat -ano | findstr :3000

# Kill process (Windows)
taskkill /PID <process-id> /F

# Kill process (macOS/Linux)
kill -9 <process-id>
```

#### Redis Connection Error
```bash
# Start Redis with Docker
docker run -d -p 6379:6379 redis:alpine
```

#### MongoDB Connection Error
```bash
# Start MongoDB with Docker
docker run -d -p 27017:27017 mongo
```

#### TypeScript Errors
```bash
# Rebuild all packages
npm run build

# Clear all build artifacts
npm run clean
npm run build
```

## 📝 Testing

```bash
# Run all tests
npm test

# Run tests with coverage
npm run test:coverage

# Run specific workspace tests
npm test --workspace=apps/worker
```

## 📚 Documentation

- [API Documentation](./docs/api.md)
- [Plugin Development Guide](./docs/plugin-development.md)
- [Architecture Overview](./docs/architecture.md)
- [Production Deployment](./PRODUCTION_DEPLOYMENT.md)

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Run tests
5. Submit a pull request

## 📄 License

MIT License - See LICENSE file for details
