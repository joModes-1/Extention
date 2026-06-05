/**
 * Autofix entry point — exposes HostProvider, StateManager, Controller, Logger
 * as a single CommonJS bundle (dist-autofix/autofix-entry.cjs).
 *
 * Consumed by apps/api/src/integrations/autofix/cline-engine.ts via require().
 */

export { HostProvider } from '@/hosts/host-provider-standalone'
export { StateManager } from '@/core/storage/StateManager'
export { Controller } from '@/core/controller'
export { Logger } from '@/shared/services/Logger'
export { createStorageContext } from '@/shared/storage/storage-context'
export { ClineEndpoint } from '@/config'
