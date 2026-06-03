import chalk from 'chalk';
import { loadConfig, saveConfig, getConfigValue, setConfigValue, listConfig, maskSecret, SECRET_KEYS, CliConfig } from '../utils/config.js';

export async function configCommand(options: {
  get?: string;
  set?: string;
  list?: boolean;
}) {
  if (options.list) {
    const config = listConfig();
    console.log(chalk.blue.bold('\n📋 Current Configuration\n'));
    for (const [key, value] of Object.entries(config)) {
      console.log(`${chalk.gray(key.padEnd(20))} ${value}`);
    }
    console.log();
    return;
  }

  if (options.get) {
    const key = options.get as keyof CliConfig;
    let value: any = getConfigValue(key);
    if (SECRET_KEYS.includes(key) && typeof value === 'string' && value.length > 0) {
      value = maskSecret(value);
    }
    console.log(chalk.blue(`\n${options.get}:`) + ` ${value}\n`);
    return;
  }

  if (options.set) {
    const [key, value] = options.set.split('=');
    if (!key || value === undefined) {
      console.log(chalk.red('\nError: Use format: --set key=value\n'));
      process.exit(1);
    }

    // Type conversion
    let typedValue: any = value;
    if (value === 'true') typedValue = true;
    else if (value === 'false') typedValue = false;
    else if (!isNaN(Number(value))) typedValue = Number(value);

    setConfigValue(key as keyof CliConfig, typedValue);
    console.log(chalk.green(`\n✓ Set ${key} = ${typedValue}\n`));
    return;
  }

  // Show help if no options
  console.log(chalk.blue.bold('\n⚙️  Configuration Commands\n'));
  console.log('Examples:');
  console.log(chalk.gray('  ai-validator config --list'));
  console.log(chalk.gray('  ai-validator config --get apiUrl'));
  console.log(chalk.gray('  ai-validator config --set apiUrl=https://your-api.up.railway.app'));
  console.log(chalk.gray('  ai-validator config --set provider=openrouter'));
  console.log(chalk.gray('  ai-validator config --set model=anthropic/claude-3.5-sonnet'));
  console.log(chalk.gray('  ai-validator config --set byokApiKey=sk-or-...   # your own key (BYOK)'));
  console.log(chalk.gray('  ai-validator config --set privacyMode=local-only'));
  console.log(chalk.gray('  ai-validator config --set maxIssues=50\n'));
  console.log(chalk.gray('  (or just run `ai-validator` and use /login, /provider, /key)\n'));
}
