import chalk from 'chalk';
import { loadConfig, saveConfig, getConfigValue, setConfigValue, listConfig, CliConfig } from '../utils/config.js';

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
    const value = getConfigValue(options.get as keyof CliConfig);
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
  console.log(chalk.gray('  ai-validator config --set apiUrl=http://localhost:3000'));
  console.log(chalk.gray('  ai-validator config --set cacheEnabled=false\n'));
}
