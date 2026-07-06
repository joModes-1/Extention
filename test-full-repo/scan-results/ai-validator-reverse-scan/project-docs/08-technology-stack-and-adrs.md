# Technology Stack and ADRs

## Stack
| Component | Technology |
|---|---|
| VS Code Extension | TypeScript, VS Code Extension API |
| Delivery App Frontend | React 18, Create React App |
| Mapping | Leaflet 1.9.4, react-leaflet 4.2.1, leaflet-routing-machine 3.2.12 |
| QR Scanning | qr-scanner 1.4.2 |
| HTTP | axios 1.6.2 |
| Routing | React Router DOM 6.20.1 |
| Diff Library | diff (npm) |
| Notifications | react-hot-toast 2.4.1 |
| Deployment | Netlify (SPA redirects, NODE_VERSION=18) |

## ADRs
### ADR-001 Frontend Framework
Decision: React 18 + CRA. Fits delivery app requirements well.

### ADR-002 Mapping
Decision: Leaflet + OSRM. Free, open-source, no API key required.

### ADR-003 QR Scanning
Decision: qr-scanner library. Works with Web Camera API, lightweight.

### ADR-004 Auth Strategy
Decision: JWT in localStorage + axios interceptor. Simple but exposes to XSS.