# Villa Web UI

AI-powered code review web interface built with VibeSDK components and Cline backend integration.

## Features

- **Modern React UI** - Built with VibeSDK's polished components
- **Repository Management** - Clone GitHub repos or upload ZIP files
- **AI Code Review** - Scan repositories and get intelligent suggestions
- **Auto-Fix Application** - Apply AI-suggested fixes directly
- **Dark/Light Mode** - Full theme support
- **Authentication** - OAuth (GitHub/Google) and email/password

## Tech Stack

- React 19 + TypeScript
- Tailwind CSS
- shadcn/ui components
- React Router v7
- Vite

## Development

```bash
# Install dependencies
npm install

# Start dev server
npm run dev

# Build for production
npm run build
```

## Project Structure

```
src/
├── components/     # UI components (from VibeSDK)
├── contexts/       # Auth & theme providers
├── hooks/          # Custom React hooks
├── lib/            # API client
├── routes/         # Page components
├── utils/          # Helper functions
├── App.tsx         # Root component
├── main.tsx        # Entry point
└── routes.ts       # Route definitions
```

## API Integration

The web UI connects to the Cline backend through:

- `/api/repos/*` - Repository management
- `/api/review/*` - Code review operations
- `/api/auth/*` - Authentication
- `/api/health` - Health checks

## Integration with Cline

This UI is designed to work with the existing `cline-main - CopyV2` backend:

1. Auth uses Cline's AuthService (token-based)
2. API calls go to the existing REST endpoints
3. Repository management uses the existing RepositoryManager
4. Code review uses VillaCodeReviewService

## Notes

- Cloudflare-specific features (Workers, Durable Objects) have been removed
- Auth adapted from cookie-based to token-based for Cline compatibility
- API client adapted to use existing Cline REST endpoints
