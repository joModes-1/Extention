import { loadConfig } from '../utils/config.js';
import { authManager } from '../auth/AuthManager.js';
import { LocalAIClient } from './LocalAIClient.js';

/**
 * Single source of truth for how the CLI talks to AI.
 *
 *  - Logged-in (platform) user  → use the backend pipeline. The platform/account
 *    decides the model; the CLI never defines one.
 *  - Not logged in, BYOK set     → use the user's own provider + the model THEY
 *    chose. No hardcoded default — if they haven't picked a model, the call
 *    fails with a clear "run /models" message.
 */
export function isPlatformUser(): boolean {
  return Boolean(authManager.getAccessToken());
}

/** Returns a BYOK client only when in BYOK mode (not logged in + provider+key). */
export function byokClient(): LocalAIClient | null {
  if (isPlatformUser()) return null;
  const cfg = loadConfig();
  if (cfg.byokApiKey && cfg.byokApiKey.length > 10 && cfg.provider) {
    return new LocalAIClient(cfg.provider, cfg.byokApiKey, cfg.model || '');
  }
  return null;
}
