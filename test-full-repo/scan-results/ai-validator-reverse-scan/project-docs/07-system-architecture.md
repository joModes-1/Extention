# System Architecture

## Architecture Style
Two independent applications sharing this repository:
1. **VS Code Extension** — Event-driven, provider-based architecture
2. **React SPA** — Component-based frontend consuming external REST API

```text
VS Code Extension:
  ConfigurationManager → DiagnosticsManager → CodeAction/Hover Providers
    ↓                          ↓
  DiffAnalyzer ←→ IncrementalValidator
    ↓
  InlineDiffProvider → InlineCodeLensProvider

Delivery React App:
  AuthContext → ProtectedRoute → Pages (Login/Dashboard/Scanner/Map/OrderDetails)
    ↓
  DeliveryMap → MapWithRouting → RoutingControl → OSRM API
  Scanner → qr-scanner (Web Camera API)
```

## VS Code Extension Architecture
- **Configuration**: Workspace settings under `aiValidator.*` namespace
- **Diagnostics**: `DiagnosticCollection` managed by `DiagnosticsManager`
- **Providers**: `CodeActionProvider`, `FixCodeActionProvider`, `FixCodeLensProvider`, `HoverProvider`, `InlineCodeLensProvider`
- **Incremental Diff**: `DiffAnalyzer` → `IncrementalValidator` with caching
- **UI**: `ValidationPanel` (WebviewPanel) for result display
- **Inline Diff**: `InlineDiffProvider` with Windsurf/Cursor-style decorations

## Delivery App Architecture
- **Auth**: JWT tokens in localStorage, axios interceptor for Bearer headers
- **Routing**: React Router v6 with ProtectedRoute wrapper
- **State**: React Context (AuthContext) + component-local state
- **Map**: Leaflet + react-leaflet with OSRM routing
- **QR**: qr-scanner library with Web Camera API