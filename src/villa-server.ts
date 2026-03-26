#!/usr/bin/env node
/**
 * Villa Code Review Server Entry Point
 * 
 * Standalone server that brings Cline's AI capabilities
 * to web-based code review for GitHub repos and zip uploads.
 */

import { Controller } from './core/controller';
import { StateManager } from './core/storage/StateManager';
import { VillaWebServer } from './services/webServer/VillaWebServer';
import { Logger } from './shared/services/Logger';

async function main() {
  const port = parseInt(process.env.VILLA_PORT || '3000', 10);
  const host = process.env.VILLA_HOST || '0.0.0.0';
  const apiKey = process.env.VILLA_API_KEY || '';

  Logger.info('╔════════════════════════════════════════════════════════╗');
  Logger.info('║     Villa Code Review Server (Cline V2 Backend)        ║');
  Logger.info('╚════════════════════════════════════════════════════════╝');

  try {
    // Initialize Cline's state manager (required by controller)
    const stateManager = await StateManager.initialize({
      // Minimal config for standalone mode
      globalStorageUri: { fsPath: './.villa-storage' },
      workspaceStorageUri: { fsPath: './.villa-workspace' },
    } as any);

    // Initialize Cline's controller
    Logger.info('Initializing Cline controller...');
    const controller = new Controller({
      stateManager,
      // Standalone mode - no VS Code extension context
    } as any);

    // Create and start web server
    Logger.info(`Starting web server on ${host}:${port}...`);
    const server = new VillaWebServer(controller, {
      port,
      host,
      apiKey,
      corsOrigins: ['*'], // Allow all for development
    });

    await server.start();

    Logger.info('');
    Logger.info('✓ Server ready!');
    Logger.info(`  API Endpoint: http://${host}:${port}/api`);
    Logger.info(`  Health Check: http://${host}:${port}/health`);
    Logger.info('');
    Logger.info('Available endpoints:');
    Logger.info('  POST /api/repos/github/clone     - Clone GitHub repo');
    Logger.info('  POST /api/repos/zip/upload       - Upload zip file');
    Logger.info('  GET  /api/repos                  - List repositories');
    Logger.info('  POST /api/repos/:id/scan         - Scan repository');
    Logger.info('  POST /api/repos/:id/review       - Review file');
    Logger.info('  POST /api/review/direct          - Direct code review');
    Logger.info('');

    // Handle graceful shutdown
    process.on('SIGINT', async () => {
      Logger.info('\nShutting down...');
      await server.stop();
      process.exit(0);
    });

    process.on('SIGTERM', async () => {
      Logger.info('\nShutting down...');
      await server.stop();
      process.exit(0);
    });

  } catch (error) {
    Logger.error('Failed to start server:', error);
    process.exit(1);
  }
}

main();
