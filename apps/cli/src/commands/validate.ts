import * as fs from 'fs';
import chalk from 'chalk';
import ora from 'ora';
import { ValidationClient } from '../client/ValidationClient.js';
import { formatTable } from '../formatters/table.js';
import { formatJson } from '../formatters/json.js';
import { formatPlain } from '../formatters/plain.js';
import { saveToHistory } from '../cache/CacheManager.js';
import { MemoryManager } from '../memory/MemoryManager.js';

export async function validateCommand(filePath: string, options: {
  format: string;
  output?: string;
  fix?: boolean;
  cache: boolean;
}) {
  const spinner = ora('Reading file...').start();

  try {
    // Read file
    if (!fs.existsSync(filePath)) {
      spinner.fail(chalk.red(`File not found: ${filePath}`));
      process.exit(1);
    }

    const content = fs.readFileSync(filePath, 'utf-8');
    spinner.text = 'Validating with AI...';

    // Initialize memory manager
    const memory = new MemoryManager();

    // Check if file has changed since last validation
    if (!memory.hasChanged(filePath, content)) {
      spinner.info(chalk.gray('File unchanged since last validation, using cached results'));
    }

    // Validate
    const client = new ValidationClient();
    const result = await client.validateFile(content, filePath, {
      skipCache: !options.cache,
      autoFix: options.fix,
    });

    spinner.stop();

    // Create snapshot if --fix is enabled (before applying fixes)
    let snapshot = null;
    if (options.fix && result.issues.length > 0) {
      console.log(chalk.blue('\n📸 Creating pre-fix snapshot...'));
      snapshot = memory.createSnapshot(filePath, content, result.issues.length);
      console.log(chalk.gray(`   Snapshot ID: ${snapshot.timestamp}`));
    }

    // Record validation in memory timeline
    const entry = memory.recordValidation(filePath, content, result, snapshot || undefined);

    // Save to history (legacy)
    saveToHistory(result);

    // Format output
    let output: string;
    switch (options.format) {
      case 'json':
        output = formatJson(result);
        break;
      case 'plain':
        output = formatPlain(result);
        break;
      case 'table':
      default:
        output = formatTable(result);
        break;
    }

    // Output result
    if (options.output) {
      fs.writeFileSync(options.output, output);
      console.log(chalk.green(`Results saved to ${options.output}`));
    } else {
      console.log(output);
    }

    // Summary
    const errors = result.issues.filter(i => i.severity === 'error').length;
    const warnings = result.issues.filter(i => i.severity === 'warning').length;
    const infos = result.issues.filter(i => i.severity === 'info' || i.severity === 'hint').length;

    // Show cache status
    if (result.metadata?.cacheHit) {
      console.log(chalk.cyan('\n📦 Cache hit - using cached results'));
    }

    if (errors > 0) {
      console.log(chalk.red(`\n✖ ${errors} errors, ${warnings} warnings, ${infos} info`));
      process.exit(1);
    } else if (warnings > 0) {
      console.log(chalk.yellow(`\n⚠ ${warnings} warnings, ${infos} info`));
    } else if (infos > 0) {
      console.log(chalk.blue(`\nℹ ${infos} info`));
    } else {
      console.log(chalk.green('\n✓ No issues found!'));
    }

    // Workspace graph info if available
    if (result.metadata?.workspaceGraphStats) {
      console.log(chalk.gray(`\nWorkspace Graph: ${result.metadata.totalFiles} files, ${result.metadata.totalNodes} nodes, ${result.metadata.totalEdges} edges`));
    }

    // Memory info
    if (snapshot) {
      console.log(chalk.blue(`\n💾 Memory: Pre-fix snapshot saved (ID: ${snapshot.timestamp})`));
      console.log(chalk.gray(`   View diff: ai-validator memory diff ${snapshot.timestamp}`));
      console.log(chalk.gray(`   Restore:   ai-validator memory restore ${snapshot.timestamp}`));
    }
    console.log(chalk.gray(`\n📋 Validation recorded (ID: ${entry.id.slice(-8)})`));

  } catch (error) {
    spinner.fail(chalk.red(`Validation failed: ${error instanceof Error ? error.message : error}`));
    process.exit(1);
  }
}
