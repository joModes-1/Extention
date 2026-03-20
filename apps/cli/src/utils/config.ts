import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

export interface CliConfig {
  apiUrl: string;
  apiKey: string;
  userId: string;
  defaultFormat: 'json' | 'table' | 'plain';
  cacheEnabled: boolean;
  watchDebounceMs: number;
}

const CONFIG_DIR = path.join(os.homedir(), '.ai-validator');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

export const defaultConfig: CliConfig = {
  apiUrl: 'http://localhost:3000',
  apiKey: 'test-api-key',
  userId: 'cli-user',
  defaultFormat: 'table',
  cacheEnabled: true,
  watchDebounceMs: 500,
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
  return defaultConfig;
}

export function saveConfig(config: Partial<CliConfig>): void {
  try {
    if (!fs.existsSync(CONFIG_DIR)) {
      fs.mkdirSync(CONFIG_DIR, { recursive: true });
    }
    const currentConfig = loadConfig();
    const newConfig = { ...currentConfig, ...config };
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(newConfig, null, 2));
  } catch (error) {
    console.error('Failed to save config:', error);
    throw error;
  }
}

export function getConfigValue(key: keyof CliConfig): any {
  const config = loadConfig();
  return config[key];
}

export function setConfigValue(key: keyof CliConfig, value: any): void {
  saveConfig({ [key]: value } as Partial<CliConfig>);
}

export function listConfig(): CliConfig {
  return loadConfig();
}
