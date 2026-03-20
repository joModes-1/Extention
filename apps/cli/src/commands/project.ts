import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import ora from 'ora';
import { ValidationClient } from '../client/ValidationClient.js';
import { formatTable } from '../formatters/table.js';
import { formatJson } from '../formatters/json.js';
import { formatPlain } from '../formatters/plain.js';
import { saveToHistory } from '../cache/CacheManager.js';
import { MemoryManager } from '../memory/MemoryManager.js';

interface ProjectOptions {
  format: string;
  output?: string;
  cache: boolean;
  pattern?: string;
  exclude?: string;
}

const DEFAULT_INCLUDE = ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx', '**/*.py', '**/*.java', '**/*.cs'];
const DEFAULT_EXCLUDE = ['**/node_modules/**', '**/dist/**', '**/build/**', '**/.git/**', '**/coverage/**'];

function findFiles(dir: string, patterns: string[], exclude: string[]): string[] {
  const files: string[] = [];
  
  function walk(currentDir: string) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      
      // Check exclude patterns
      if (exclude.some(p => fullPath.replace(/\\/g, '/').includes(p.replace('**/', '').replace('/**', '')))) {
        continue;
      }
      
      if (entry.isDirectory()) {
        // Skip common non-source directories by name
        if (['node_modules', 'dist', 'build', '.git', 'coverage', '.next', 'out'].includes(entry.name)) {
          continue;
        }
        walk(fullPath);
      } else if (entry.isFile()) {
        // Check include patterns
        const ext = path.extname(entry.name).toLowerCase();
        const shouldInclude = patterns.some(p => {
          if (p.includes('*.') && ext) {
            return p.replace('*.', '') === ext.replace('.', '');
          }
          return fullPath.endsWith(p.replace('**/', ''));
        });
        
        if (shouldInclude) {
          files.push(fullPath);
        }
      }
    }
  }
  
  try {
    walk(dir);
  } catch (e) {
    // Directory might not exist or be accessible
  }
  
  return files;
}

export async function projectCommand(projectPath: string, options: ProjectOptions) {
  const spinner = ora('Scanning project...').start();
  
  try {
    // Resolve project path
    const resolvedPath = path.resolve(projectPath);
    
    if (!fs.existsSync(resolvedPath)) {
      spinner.fail(chalk.red(`Project path not found: ${resolvedPath}`));
      process.exit(1);
    }
    
    if (!fs.statSync(resolvedPath).isDirectory()) {
      spinner.fail(chalk.red(`Path is not a directory: ${resolvedPath}`));
      process.exit(1);
    }
    
    // Parse patterns
    const includePatterns = options.pattern 
      ? options.pattern.split(',').map(p => p.trim())
      : DEFAULT_INCLUDE;
    
    const excludePatterns = options.exclude
      ? options.exclude.split(',').map(p => p.trim())
      : DEFAULT_EXCLUDE;
    
    // Find all matching files
    const files = findFiles(resolvedPath, includePatterns, excludePatterns);
    
    if (files.length === 0) {
      spinner.fail(chalk.yellow('No matching source files found in project'));
      process.exit(1);
    }
    
    spinner.succeed(chalk.green(`Found ${files.length} files to validate`));
    
    // Initialize
    const memory = new MemoryManager();
    const client = new ValidationClient();
    
    const results: Array<{file: string; result: any; error?: string}> = [];
    let processed = 0;
    let errors = 0;
    let warnings = 0;
    let infos = 0;
    let cacheHits = 0;
    
    // Validate each file
    for (const file of files) {
      const fileSpinner = ora(`[${processed + 1}/${files.length}] ${path.basename(file)}...`).start();
      
      try {
        const content = fs.readFileSync(file, 'utf-8');
        
        // Check cache first
        const cacheHit = !memory.hasChanged(file, content);
        
        const result = await client.validateFile(content, file, {
          skipCache: !options.cache,
          autoFix: false,
        });
        
        // Record in memory
        memory.recordValidation(file, content, result);
        
        // Track stats
        const fileErrors = result.issues.filter((i: any) => i.severity === 'error').length;
        const fileWarnings = result.issues.filter((i: any) => i.severity === 'warning').length;
        const fileInfos = result.issues.filter((i: any) => i.severity === 'info' || i.severity === 'hint').length;
        
        errors += fileErrors;
        warnings += fileWarnings;
        infos += fileInfos;
        
        if (result.metadata?.cacheHit || cacheHit) {
          cacheHits++;
        }
        
        results.push({ file, result });
        
        fileSpinner.succeed(`[${processed + 1}/${files.length}] ${path.basename(file)} - ${result.issues.length} issues`);
        
      } catch (err) {
        results.push({ file, result: null, error: (err as Error).message });
        fileSpinner.fail(`[${processed + 1}/${files.length}] ${path.basename(file)} - Error`);
      }
      
      processed++;
    }
    
    // Aggregate all issues
    const allIssues = results.flatMap(r => 
      r.result?.issues?.map((i: any) => ({...i, fileName: r.file})) || []
    );
    
    const aggregatedResult = {
      issues: allIssues,
      metadata: {
        validatorVersion: 'project',
        executionTime: 0,
        validatorsUsed: ['project'],
        fileName: `Project (${resolvedPath})`
      }
    };
    
    // Save to history
    saveToHistory(aggregatedResult);
    
    // Format output
    let output: string;
    switch (options.format) {
      case 'json':
        output = formatJson(aggregatedResult);
        break;
      case 'plain':
        output = formatPlain(aggregatedResult);
        break;
      case 'table':
      default:
        output = formatTable(aggregatedResult);
        break;
    }
    
    // Output
    if (options.output) {
      fs.writeFileSync(options.output, output);
      console.log(chalk.green(`\nResults saved to ${options.output}`));
    } else {
      console.log('\n' + output);
    }
    
    // Summary
    console.log(chalk.bold('\n📊 Project Validation Summary'));
    console.log(`   Files validated: ${processed}`);
    console.log(`   Cache hits: ${cacheHits}`);
    console.log(`   Total issues: ${chalk.red(errors + ' errors')}, ${chalk.yellow(warnings + ' warnings')}, ${chalk.blue(infos + ' info')}`);
    
    if (results.some(r => r.error)) {
      console.log(chalk.red(`   Failed files: ${results.filter(r => r.error).length}`));
    }
    
    console.log(chalk.gray(`\n💾 Memory: ${memory.getStats().validations} validations recorded`));
    console.log(chalk.gray(`   View timeline: ai-validator memory timeline`));
    
    // Exit code based on errors
    if (errors > 0) {
      process.exit(1);
    } else if (warnings > 0) {
      process.exit(0); // Success but with warnings
    }
    
  } catch (error) {
    spinner.fail(chalk.red(`Project validation failed: ${(error as Error).message}`));
    process.exit(1);
  }
}
