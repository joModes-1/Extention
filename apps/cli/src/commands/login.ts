import chalk from 'chalk';
import ora from 'ora';
import inquirer from 'inquirer';
import axios from 'axios';
import { authManager } from '../auth/AuthManager.js';
import { loadConfig } from '../utils/config.js';

export async function loginCommand(options: { email?: string; password?: string } = {}) {
  const { apiUrl } = loadConfig();
  console.log(chalk.gray(`Logging in to ${apiUrl}\n`));

  const answers = await inquirer.prompt([
    {
      type: 'input',
      name: 'email',
      message: 'Email:',
      when: !options.email,
      validate: (v: string) => (v.includes('@') ? true : 'Enter a valid email'),
    },
    {
      type: 'password',
      name: 'password',
      message: 'Password:',
      mask: '*',
      when: !options.password,
    },
  ]);

  const email = options.email || answers.email;
  const password = options.password || answers.password;

  const spinner = ora('Authenticating…').start();
  try {
    const user = await authManager.login(email, password);
    spinner.succeed(chalk.green(`Logged in as ${user.email} (${user.plan})`));
    console.log(chalk.gray('\nYou can now run `ai-validator` to start the assistant.'));
  } catch (error: any) {
    spinner.fail(chalk.red(`Login failed: ${error.message || error}`));
    process.exitCode = 1;
  }
}

export function logoutCommand() {
  authManager.logout();
  console.log(chalk.green('Logged out. Tokens and keys cleared.'));
}

export async function whoamiCommand() {
  const cfg = loadConfig();
  if (!authManager.hasCredential()) {
    console.log(chalk.yellow('Not logged in. Run `ai-validator login`.'));
    return;
  }

  // Try the live profile if we have a JWT.
  const token = await authManager.ensureValidToken();
  if (token) {
    const spinner = ora('Fetching profile…').start();
    try {
      const res = await axios.get(`${cfg.apiUrl}/api/v1/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 10000,
      });
      const u = res.data?.data ?? res.data;
      spinner.stop();
      console.log(`${chalk.bold('User:')}  ${u.email}`);
      console.log(`${chalk.bold('Plan:')}  ${u.plan ?? cfg.userPlan ?? 'unknown'}`);
    } catch {
      spinner.stop();
      console.log(`${chalk.bold('User:')}  ${cfg.email ?? 'unknown'}`);
      console.log(`${chalk.bold('Plan:')}  ${cfg.userPlan ?? 'unknown'}`);
    }
  } else if (cfg.apiKey) {
    console.log(`${chalk.bold('Auth:')}  API key (${cfg.email ?? 'unknown user'})`);
  }

  if (cfg.byokApiKey && cfg.provider) {
    console.log(`${chalk.bold('BYOK:')}  ${cfg.provider}${cfg.model ? ` · ${cfg.model}` : ''}`);
  }
  console.log(`${chalk.bold('API:')}   ${cfg.apiUrl}`);
}
