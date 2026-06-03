import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

/**
 * CLI configuration + credential store.
 *
 * Mirrors the VS Code extension's settings (apiUrl, provider, model,
 * privacyMode, maxIssues) and auth (access/refresh tokens, backend API key,
 * BYOK key). The extension keeps secrets in the OS keychain via SecretStorage;
 * the CLI has no keychain, so everything lives in ~/.ai-validator/config.json
 * which we lock down to 0600 (owner read/write only) — the same approach gh,
 * npm and aws-cli take.
 */
export interface CliConfig {
  // ── Connection ──
  apiUrl: string;

  // ── Auth (secret) ──
  apiKey?: string;          // backend API key → sent as X-API-Key
  accessToken?: string;     // JWT access token → sent as Authorization: Bearer
  refreshToken?: string;    // used to rotate the access token
  email?: string;
  userPlan?: string;

  // ── BYOK / AI provider (mirrors extension `provider` / `model` / byokApiKey) ──
  provider?: string;        // 'openrouter' | 'openai' | 'anthropic'
  model?: string;           // e.g. 'anthropic/claude-3.5-sonnet'
  byokApiKey?: string;      // user's own provider key → direct calls, no credits

  // ── Settings (mirror aiValidator.* contributes.configuration) ──
  privacyMode?: 'local-only' | 'third-party-allowed' | 'enterprise';
  maxIssues?: number;       // -1 = unlimited

  // ── CLI UX ──
  defaultFormat: 'json' | 'table' | 'plain';
  cacheEnabled: boolean;
  watchDebounceMs: number;
}

const CONFIG_DIR = path.join(os.homedir(), '.ai-validator');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

// Keys that hold secrets — never printed in `config --list`.
export const SECRET_KEYS: (keyof CliConfig)[] = [
  'apiKey',
  'accessToken',
  'refreshToken',
  'byokApiKey',
];

export const defaultConfig: CliConfig = {
  // Defaults to the same backend the shipping extension points at; override
  // with `ai-validator config --set apiUrl=<url>` (e.g. your Railway URL).
  apiUrl: 'https://extention-4ky7.onrender.com',
  defaultFormat: 'table',
  cacheEnabled: true,
  watchDebounceMs: 500,
  privacyMode: 'third-party-allowed',
  maxIssues: 100,
};

export function loadConfig(): CliConfig {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const content = fs.readFileSync(CONFIG_FILE, 'utf-8');
      const userConfig = JSON.parse(content);
      return { ...defaultConfig, ...userConfig };
    }
  } catch (error) {
    console.warn('Failed to load config, using defaults:', error);
  }
  return { ...defaultConfig };
}

export function saveConfig(partial: Partial<CliConfig>): void {
  try {
    if (!fs.existsSync(CONFIG_DIR)) {
      fs.mkdirSync(CONFIG_DIR, { recursive: true });
    }
    const currentConfig = loadConfig();
    const newConfig = { ...currentConfig, ...partial };
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(newConfig, null, 2));
    // Lock down — file holds tokens + provider keys.
    try {
      fs.chmodSync(CONFIG_FILE, 0o600);
    } catch {
      // chmod is a no-op / may throw on Windows — ignore.
    }
  } catch (error) {
    console.error('Failed to save config:', error);
    throw error;
  }
}

export function getConfigValue<K extends keyof CliConfig>(key: K): CliConfig[K] {
  return loadConfig()[key];
}

export function setConfigValue<K extends keyof CliConfig>(key: K, value: CliConfig[K]): void {
  saveConfig({ [key]: value } as Partial<CliConfig>);
}

/** Remove keys entirely (used by logout to wipe credentials). */
export function unsetConfigKeys(keys: (keyof CliConfig)[]): void {
  if (!fs.existsSync(CONFIG_FILE)) return;
  const current = loadConfig() as unknown as Record<string, unknown>;
  for (const k of keys) delete current[k as string];
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(current, null, 2));
  try {
    fs.chmodSync(CONFIG_FILE, 0o600);
  } catch {
    /* ignore on Windows */
  }
}

/** Config with secret values masked — safe to print. */
export function listConfig(): Record<string, unknown> {
  const cfg = loadConfig() as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(cfg)) {
    if (SECRET_KEYS.includes(k as keyof CliConfig) && typeof v === 'string' && v.length > 0) {
      out[k] = maskSecret(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function maskSecret(s: string): string {
  if (s.length <= 8) return '••••';
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

export function configFilePath(): string {
  return CONFIG_FILE;
}
