import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import ora from 'ora';
import { ValidationClient, ValidationResult } from '../client/ValidationClient.js';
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
  workspaceRoot?: string;
}

function isWithinWorkspace(targetPath: string, workspaceRoot: string): boolean {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedWorkspace = path.resolve(workspaceRoot);
  return resolvedTarget.startsWith(resolvedWorkspace);
}

function sanitizeOutputPath(outputPath: string, workspaceRoot: string): string {
  const resolvedOutput = path.resolve(outputPath);
  const resolvedWorkspace = path.resolve(workspaceRoot);
  
  // Only allow writing within workspace or temp directory
  if (!resolvedOutput.startsWith(resolvedWorkspace) && 
      !resolvedOutput.startsWith(path.resolve(process.env.TEMP || './'))) {
    throw new Error(`Output path must be within workspace: ${outputPath}`);
  }
  
  return resolvedOutput;
}

class ProjectValidationError extends Error {
  constructor(message: string, public readonly exitCode: number = 1) {
    super(message);
    this.name = 'ProjectValidationError';
  }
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
  } catch (err) {
    // Directory might not exist or be accessible
    const error = err as Error;
    throw new ProjectValidationError(
      `Failed to scan directory ${dir}: ${error.message}`,
      1
    );
  }
  
  return files;
}

export async function projectCommand(projectPath: string, options: ProjectOptions) {
  const spinner = ora('Scanning project...').start();
  
  try {
    // Resolve project path with workspace boundary check
    const resolvedPath = path.resolve(projectPath);
    const workspaceRoot = options.workspaceRoot ? path.resolve(options.workspaceRoot) : resolvedPath;
    
    if (!isWithinWorkspace(resolvedPath, workspaceRoot)) {
      spinner.fail(chalk.red(`Project path must be within workspace: ${workspaceRoot}`));
      throw new ProjectValidationError('Path outside workspace', 1);
    }
    
    if (!fs.existsSync(resolvedPath)) {
      spinner.fail(chalk.red(`Project path not found: ${resolvedPath}`));
      throw new ProjectValidationError('Project path not found', 1);
    }
    
    if (!fs.statSync(resolvedPath).isDirectory()) {
      spinner.fail(chalk.red(`Path is not a directory: ${resolvedPath}`));
      throw new ProjectValidationError('Path is not a directory', 1);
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
      throw new ProjectValidationError('No source files found', 1);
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
        
        // Check cache first - skip network call if cache hit and caching enabled
        const cacheHit = !memory.hasChanged(file, content);
        
        if (cacheHit && options.cache) {
          // Use cached result from memory - get the most recent validation
          const timeline = memory.getTimeline(file);
          const cachedResult = timeline.length > 0 ? timeline[0].validationResult : null;
          if (cachedResult) {
            const fileErrors = cachedResult.issues?.filter((i: {severity: string}) => i.severity === 'error').length || 0;
            const fileWarnings = cachedResult.issues?.filter((i: {severity: string}) => i.severity === 'warning').length || 0;
            const fileInfos = cachedResult.issues?.filter((i: {severity: string}) => i.severity === 'info' || i.severity === 'hint').length || 0;
            
            errors += fileErrors;
            warnings += fileWarnings;
            infos += fileInfos;
            cacheHits++;
            
            results.push({ file, result: cachedResult });
            
            fileSpinner.succeed(`[${processed + 1}/${files.length}] ${path.basename(file)} - ${cachedResult.issues?.length || 0} issues (cached)`);
            processed++;
            continue;
          }
        }
        
        const result = await client.validateFile(content, file, {
          skipCache: !options.cache,
          autoFix: false,
        });
        
        // Record in memory
        memory.recordValidation(file, content, result);
        
        // Track stats with null safety
        const fileErrors = result.issues?.filter((i: {severity: string}) => i.severity === 'error').length || 0;
        const fileWarnings = result.issues?.filter((i: {severity: string}) => i.severity === 'warning').length || 0;
        const fileInfos = result.issues?.filter((i: {severity: string}) => i.severity === 'info' || i.severity === 'hint').length || 0;
        
        errors += fileErrors;
        warnings += fileWarnings;
        infos += fileInfos;
        
        if (result.metadata?.cacheHit) {
          cacheHits++;
        }
        
        results.push({ file, result });
        
        fileSpinner.succeed(`[${processed + 1}/${files.length}] ${path.basename(file)} - ${result.issues?.length || 0} issues`);
        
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
    
    const aggregatedResult: ValidationResult = {
      issues: allIssues,
      fileName: `Project (${resolvedPath})`,
      timestamp: new Date().toISOString(),
      duration: 0,
      metadata: {
        totalFiles: files.length,
        cached: cacheHits > 0,
        cacheHit: cacheHits > 0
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
    
    // Output with sanitization
    if (options.output) {
      const safeOutputPath = sanitizeOutputPath(options.output, workspaceRoot);
      fs.writeFileSync(safeOutputPath, output);
      console.log(chalk.green(`\nResults saved to ${safeOutputPath}`));
    } else {
      console.log('\n' + output);
    }
    
    // Summary
    console.log(chalk.bold('\n📊 Project Validation Summary'));
    console.log(`   Files processed: ${processed}`);
    const successCount = results.filter(r => !r.error && r.result).length;
    const errorCount = results.filter(r => r.error).length;
    console.log(`   Validated successfully: ${successCount}`);
    if (errorCount > 0) {
      console.log(`   Failed: ${errorCount}`);
    }
    console.log(`   Cache hits: ${cacheHits}`);
    console.log(`   Total issues: ${chalk.red(errors + ' errors')}, ${chalk.yellow(warnings + ' warnings')}, ${chalk.blue(infos + ' info')}`);
    
    if (results.some(r => r.error)) {
      console.log(chalk.red(`   Failed files: ${results.filter(r => r.error).length}`));
    }
    
    const stats = memory.getStats();
    console.log(chalk.gray(`\n💾 Memory: ${stats.validations || 0} validations recorded`));
    console.log(chalk.gray(`   View timeline: ai-validator memory timeline`));
    
    // Exit code based on errors
    process.exitCode = errors > 0 ? 1 : 0;
    
  } catch (error) {
    spinner.fail(chalk.red(`Project validation failed: ${(error as Error).message}`));
    process.exit(1);
  }
}
