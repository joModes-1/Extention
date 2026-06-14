# AI Validator - Privacy-Focused Code Validation Extension

A comprehensive IDE extension that provides AI-powered validation for code, text, and design with a focus on privacy, trust, and reliability.

## 🎯 Core Features

- **Privacy-First**: Local-only mode, PII redaction, opt-in for third-party models
- **Multi-Validator Support**: Combines local static analyzers with LLM validators
- **Ensemble Validation**: Reduces false positives through consensus
- **Real-time Feedback**: WebSocket-based live updates with progress tracking
- **Smart Caching**: Content-hash based caching for instant repeated validations
- **Cross-IDE Support**: VS Code (primary), Windsurf, and Cursor extensions
- **Enterprise Ready**: Self-hosting options, SSO support, audit logs

## 📁 Project Structure

```
ai-validator/
├── apps/
│   ├── api/              # Express.js API server
│   ├── worker/           # Agenda.js background workers (MongoDB-backed queue)
│   └── dashboard/        # Next.js admin dashboard
├── extensions/
│   ├── vscode/          # VS Code extension
│   ├── windsurf/        # Windsurf extension (planned)
│   └── cursor/          # Cursor extension (planned)
├── packages/
│   ├── shared/          # Shared types and utilities
│   ├── validator-sdk/   # Validator SDK and interfaces
│   └── validators/      # Modular validators
│       ├── code/        # Code validators (ESLint, OpenAI, etc.)
│       ├── text/        # Text validators
│       └── design/      # Design validators
└── infra/              # Infrastructure and deployment configs
```

## 🚀 Quick Start

### Prerequisites

- Node.js 18+
- MongoDB (used for both the database and the Agenda.js job queue)
- pnpm (package manager)

### Installation

1. Clone the repository:
```bash
git clone https://github.com/your-org/ai-validator.git
cd ai-validator
```

2. Install dependencies:
```bash
npm install
```

3. Set up environment variables:
```bash
cp apps/api/.env.example apps/api/.env
# Edit .env with your configuration
```

4. Start services:
```bash
# Start MongoDB (Redis is not required — queue uses Agenda/MongoDB)
docker-compose up -d mongodb

# Start the API server
npm run dev:api

# Start the worker
npm run dev:worker

# Start the dashboard
npm run dev:dashboard
```

5. Install the VS Code extension:
```bash
cd extensions/vscode
npm run package
# Install the generated .vsix file in VS Code
```

## 🔧 Configuration

### VS Code Extension Settings

```json
{
  "aiValidator.apiUrl": "http://localhost:3000",
  "aiValidator.apiKey": "your-api-key",
  "aiValidator.privacyMode": "local-only",
  "aiValidator.autoValidate": false,
  "aiValidator.maxIssues": 100
}
```

### Privacy Modes

- **local-only**: Only uses local validators, no external API calls
- **third-party-allowed**: Allows third-party AI models (with opt-in)
- **enterprise**: Full features with enterprise privacy controls

## 🏗️ Architecture

### Backend Services

- **API Gateway**: Express.js server handling authentication and routing
- **Validator Orchestrator**: Manages validator execution and result aggregation
- **DiskCache**: Filesystem-based validation result cache (shared across API + worker processes via a mounted volume)
- **MongoDB**: Persists user data, logs, analytics, and serves as the Agenda.js job queue
- **Agenda.js Workers**: Handles async validation jobs (no Redis required)

### Validation Flow

1. Extension captures code/text/design content
2. Content is hashed and checked against cache
3. If cache miss, orchestrator runs validators:
   - Local validators first (fast, no network)
   - AI validators if enabled (slower, network required)
4. Results are merged, scored, and cached
5. Extension displays inline diagnostics and suggestions

## 🛡️ Security & Privacy

- **Data Minimization**: Only necessary content is sent for validation
- **PII Redaction**: Automatic removal of sensitive data
- **Encryption**: TLS for all network communication
- **Short-lived Tokens**: JWT with configurable expiry
- **Self-hosting Option**: Full control over data and infrastructure

## 📊 Monitoring & Analytics

Access the dashboard at `http://localhost:3001` to monitor:

- Validation statistics and trends
- System health and performance
- User activity and quota usage
- Error rates and debugging information

## 🧪 Testing

```bash
# Run all tests
npm test

# Run specific package tests
npm test --workspace=@ai-validator/api

# E2E tests
npm run test:e2e
```

## 🚢 Deployment

### Docker Deployment

```bash
# Build all images
docker-compose build

# Start all services
docker-compose up -d
```

### Kubernetes Deployment

```bash
# Apply Kubernetes manifests
kubectl apply -f infra/k8s/

# Check deployment status
kubectl get pods -n ai-validator
```

### Environment Variables

Key environment variables for production:

```env
NODE_ENV=production
API_BASE_URL=https://api.your-domain.com
MONGODB_URI=mongodb://...
JWT_SECRET=your-secret-key
OPENAI_API_KEY=sk-...
```

## 🤝 Contributing

We welcome contributions! Please see [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

## 📄 License

This project is licensed under the MIT License - see [LICENSE](LICENSE) file for details.

## 🆘 Support

- Documentation: [docs.ai-validator.com](https://docs.ai-validator.com)
- Issues: [GitHub Issues](https://github.com/your-org/ai-validator/issues)
- Discord: [Join our community](https://discord.gg/ai-validator)

## 🗺️ Roadmap

### MVP (Current)
- ✅ VS Code extension with basic validation
- ✅ ESLint + OpenAI validators
- ✅ Redis caching
- ✅ JWT authentication
- ✅ Basic dashboard

### v1.0 (Q2 2024)
- 🔄 Incremental validation (diff-based)
- 🔄 Multi-LLM ensemble
- 🔄 Worker queue optimization
- 🔄 Billing & quotas

### v2.0 (Q3 2024)
- 📋 Repository-wide scanning
- 📋 Custom validator plugins
- 📋 Team collaboration features
- 📋 Enterprise SSO & audit logs

### Future
- 🔮 Windsurf & Cursor extensions
- 🔮 Local LLM support (Ollama)
- 🔮 AI-powered auto-fix suggestions
- 🔮 Integration with CI/CD pipelines
