# Repository Structure

```
test-full-repo/
├── config/              # Configuration management
│   └── ConfigurationManager.ts
├── delivery/            # React delivery app
│   ├── src/
│   │   ├── components/  # Header, ProtectedRoute, DeliveryMap, MapWithRouting, RoutingControl
│   │   ├── context/     # AuthContext
│   │   ├── pages/       # Login, Dashboard, MapPage, OrderDetails, Scanner
│   │   ├── App.js       # Main app with routing
│   │   └── index.js     # Entry point
│   ├── public/          # Static assets
│   ├── package.json
│   └── .env.example
├── diagnostics/         # Diagnostic management
│   ├── DiagnosticsManager.ts
│   ├── new.ts           # (empty/dead)
│   └── newtestfil.js    # System monitor
├── incremental/         # Diff analysis + incremental validation
│   ├── diffAnalyzer.ts
│   ├── incrementalValidator.ts
│   └── __tests__/
│       └── diffAnalyzer.test.ts
├── panel/               # Webview panel + test files
│   ├── ValidationPanel.ts
│   ├── test.php         # Intentional bugs
│   └── test.ts/test2.ts/test3.ts  # Duplicate of ConfigurationManager
├── providers/           # VS Code extension providers
│   ├── CodeActionProvider.ts
│   ├── FixCodeActionProvider.ts
│   ├── FixCodeLensProvider.ts
│   ├── HoverProvider.ts
│   ├── InlineCodeLensProvider.ts
│   └── InlineDiffProvider.ts
├── testnew.js           # Intentional-bug validator test
└── .villa-task.md       # Task file (will be deleted)
```