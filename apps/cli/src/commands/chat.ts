import * as fs from 'fs';
import chalk from 'chalk';
import inquirer from 'inquirer';
import { ValidationClient } from '../client/ValidationClient.js';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export async function chatCommand(filePath: string, options: { context: string }) {
  console.log(chalk.blue.bold('\n🤖 AI Validator Chat\n'));
  console.log(chalk.gray(`File: ${filePath}\n`));

  // Read file
  if (!fs.existsSync(filePath)) {
    console.log(chalk.red(`File not found: ${filePath}`));
    process.exit(1);
  }

  const content = fs.readFileSync(filePath, 'utf-8');
  const client = new ValidationClient();

  // First validate the file
  console.log(chalk.yellow('Analyzing code...'));
  const result = await client.validateFile(content, filePath);

  if (result.issues.length > 0) {
    console.log(chalk.yellow(`\nFound ${result.issues.length} issues:\n`));
    result.issues.slice(0, 5).forEach((issue, i) => {
      const color = issue.severity === 'error' ? chalk.red : issue.severity === 'warning' ? chalk.yellow : chalk.blue;
      console.log(`${i + 1}. ${color(`[${issue.severity}]`)} Line ${issue.line}: ${issue.message}`);
    });
    if (result.issues.length > 5) {
      console.log(chalk.gray(`... and ${result.issues.length - 5} more issues`));
    }
  } else {
    console.log(chalk.green('\nNo issues found!'));
  }

  console.log(chalk.gray('\nType your questions about the code. Commands: /help, /clear, /exit\n'));

  const history: ChatMessage[] = [];

  // Chat loop
  while (true) {
    const { message } = await inquirer.prompt([{
      type: 'input',
      name: 'message',
      message: chalk.blue('You:'),
      prefix: '',
    }]);

    const userInput = message.trim();

    // Handle commands
    if (userInput === '/exit' || userInput === '/quit') {
      console.log(chalk.gray('\nGoodbye! 👋\n'));
      break;
    }

    if (userInput === '/help') {
      console.log(chalk.gray(`
Commands:
  /help     Show this help message
  /clear    Clear conversation history
  /fix      Apply AI-suggested fixes
  /exit     Exit chat

Ask me anything about your code!
      `));
      continue;
    }

    if (userInput === '/clear') {
      history.length = 0;
      console.log(chalk.gray('Conversation history cleared.\n'));
      continue;
    }

    if (userInput === '/fix') {
      console.log(chalk.yellow('\n🛠️  Applying fixes...\n'));
      // TODO: Implement auto-fix
      console.log(chalk.gray('Auto-fix not yet implemented in CLI.\n'));
      continue;
    }

    if (!userInput) {
      continue;
    }

    // Send to AI
    try {
      const spinner = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
      let i = 0;
      const interval = setInterval(() => {
        process.stdout.write(`\r${chalk.gray(spinner[i % spinner.length])} AI is thinking...`);
        i++;
      }, 80);

      const response = await client.chatWithAI(content, filePath, userInput, history);

      clearInterval(interval);
      process.stdout.write('\r' + ' '.repeat(30) + '\r');

      // Add to history
      history.push({ role: 'user', content: userInput });
      history.push({ role: 'assistant', content: response });

      // Keep only last 10 exchanges
      if (history.length > 20) {
        history.splice(0, 2);
      }

      console.log(chalk.green('\n🤖 AI:'));
      console.log(response + '\n');
    } catch (error) {
      console.log(chalk.red(`\nError: ${error instanceof Error ? error.message : error}\n`));
    }
  }
}
