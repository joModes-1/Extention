import * as vscode from 'vscode';

/**
 * Single source of truth for API keys.
 *
 * Stores both the backend API key and the BYOK (Bring Your Own Key) provider key
 * in VS Code's encrypted SecretStorage (OS keychain / Windows Credential Manager /
 * libsecret). They are NOT declared in package.json contributes.configuration,
 * so they don't appear in the Settings UI as plain-text editable fields.
 *
 * In-memory cache lets readers be synchronous (existing code paths don't have to
 * become async). Writes go through async setters that update both the cache and
 * the persisted secret.
 *
 * One-time migration: any value previously stored in workspace/global settings
 * is copied into SecretStorage on first init, then erased from settings.
 */

const SECRET_API_KEY = 'aiValidator.apiKey';
const SECRET_BYOK_KEY = 'aiValidator.byokApiKey';
const SETTINGS_NAMESPACE = 'aiValidator';
const SETTING_API_KEY = 'apiKey';
const SETTING_BYOK_KEY = 'byokApiKey';

let initialized = false;
let ctx: vscode.ExtensionContext | undefined;
let cachedApiKey = '';
let cachedByokKey = '';

const changeEmitter = new vscode.EventEmitter<{ key: 'apiKey' | 'byokApiKey'; value: string }>();
export const onDidChangeSecret = changeEmitter.event;

export async function initialize(context: vscode.ExtensionContext): Promise<void> {
  ctx = context;
  cachedApiKey = (await context.secrets.get(SECRET_API_KEY)) ?? '';
  cachedByokKey = (await context.secrets.get(SECRET_BYOK_KEY)) ?? '';

  // Migrate any existing values out of the visible Settings UI into SecretStorage.
  // Inspect rather than get(...) so we read the literal stored value (no default
  // fallthrough that might hide an empty string).
  const cfg = vscode.workspace.getConfiguration(SETTINGS_NAMESPACE);
  const legacyApiKey = readLegacySetting(cfg, SETTING_API_KEY);
  const legacyByokKey = readLegacySetting(cfg, SETTING_BYOK_KEY);

  if (legacyApiKey && !cachedApiKey) {
    cachedApiKey = legacyApiKey;
    await context.secrets.store(SECRET_API_KEY, legacyApiKey);
  }
  if (legacyByokKey && !cachedByokKey) {
    cachedByokKey = legacyByokKey;
    await context.secrets.store(SECRET_BYOK_KEY, legacyByokKey);
  }

  // Clear from settings unconditionally — even if migration didn't pick the value
  // (e.g. secret already had a different one), leaving a key in the visible
  // settings is the bug we're fixing.
  await clearLegacySetting(cfg, SETTING_API_KEY);
  await clearLegacySetting(cfg, SETTING_BYOK_KEY);

  initialized = true;
}

function readLegacySetting(cfg: vscode.WorkspaceConfiguration, key: string): string {
  const inspected = cfg.inspect<string>(key);
  return ((inspected?.workspaceValue ?? inspected?.globalValue ?? '') as string).trim();
}

async function clearLegacySetting(cfg: vscode.WorkspaceConfiguration, key: string): Promise<void> {
  try {
    const inspected = cfg.inspect<string>(key);
    if (inspected?.workspaceValue !== undefined) {
      await cfg.update(key, undefined, vscode.ConfigurationTarget.Workspace);
    }
    if (inspected?.globalValue !== undefined) {
      await cfg.update(key, undefined, vscode.ConfigurationTarget.Global);
    }
  } catch {
    // Setting may already be undeclared after we drop it from package.json — that's fine.
  }
}

export function getApiKey(): string {
  return cachedApiKey;
}

export function getByokApiKey(): string {
  return cachedByokKey;
}

export async function setApiKey(value: string): Promise<void> {
  if (!ctx) throw new Error('SecretsManager not initialized');
  const trimmed = (value ?? '').trim();
  cachedApiKey = trimmed;
  if (trimmed) {
    await ctx.secrets.store(SECRET_API_KEY, trimmed);
  } else {
    await ctx.secrets.delete(SECRET_API_KEY);
  }
  changeEmitter.fire({ key: 'apiKey', value: trimmed });
}

export async function setByokApiKey(value: string): Promise<void> {
  if (!ctx) throw new Error('SecretsManager not initialized');
  const trimmed = (value ?? '').trim();
  cachedByokKey = trimmed;
  if (trimmed) {
    await ctx.secrets.store(SECRET_BYOK_KEY, trimmed);
  } else {
    await ctx.secrets.delete(SECRET_BYOK_KEY);
  }
  changeEmitter.fire({ key: 'byokApiKey', value: trimmed });
}

export async function clearByokApiKey(): Promise<void> {
  await setByokApiKey('');
}

export function isInitialized(): boolean {
  return initialized;
}
