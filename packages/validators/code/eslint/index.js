const { Validator } = require('@ai-validator/validator-sdk');
const { spawn } = require('child_process');
const path = require('path');
const { ESLint } = require('eslint');
const fs = require('fs');

// Helper to detect fatal parse errors in ESLint messages, including cases
// where ESLint doesn't set `fatal` but uses a "Parsing error: ..." message
// with no ruleId.
function isFatalParseError(msg) {
  if (!msg) return false;
  if (msg.fatal) return true;
  const message = (msg.message || '').toString().toLowerCase();
  if (!msg.ruleId && message.startsWith('parsing error')) {
    return true;
  }
  return false;
}

class ESLintValidator extends Validator {
  constructor(options = {}) {
    super();
    this.manifest = require('./manifest.json');
    this.cwd = options.workspaceRoot;
  }

  findNearestPackageRoot(startDir, monorepoRoot) {
    let dir = startDir;
    const root = monorepoRoot || path.parse(startDir).root;
    const visited = new Set();

    while (dir && !visited.has(dir)) {
      visited.add(dir);
      const candidate = path.join(dir, 'package.json');
      if (fs.existsSync(candidate)) return dir;

      if (dir === root) break;
      if (monorepoRoot && path.resolve(dir) === path.resolve(monorepoRoot)) break;
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }

    return null;
  }

  async validate(input, context) {
    if (context && context.multiFileMode) {
      return {
        issues: [],
        status: 'succeeded',
        metadata: {
          skipped: true,
          reason: 'ESLint skipped in multiFileMode (combined content is not a real file)'
        }
      };
    }
    const issues = [];
    const workspaceRoot = context?.workspaceRoot || this.cwd || process.cwd();
    const filePath = input.fileName || 'temp.js';
    const absoluteFilePath = path.isAbsolute(filePath) ? filePath : path.resolve(workspaceRoot, filePath);
    const packageRoot = this.findNearestPackageRoot(path.dirname(absoluteFilePath), workspaceRoot) || workspaceRoot;
    const envTimeoutRaw = process.env.ESLINT_TIMEOUT_MS;
    const envTimeoutMs = envTimeoutRaw != null && envTimeoutRaw !== '' ? Number(envTimeoutRaw) : undefined;
    const effectiveTimeoutMs = envTimeoutMs != null && !Number.isNaN(envTimeoutMs) ? envTimeoutMs : 0;
    
    try {
      const messages = await this.runESLint(input.content, filePath, packageRoot, effectiveTimeoutMs);
      if (messages && messages.length > 0) {
        messages.forEach(msg => {
          issues.push({
            id: msg.ruleId,
            message: msg.message,
            severity: msg.severity === 2 ? 'error' : 'warning',
            range: {
              startLine: msg.line,
              startCol: msg.column,
              endLine: msg.endLine || msg.line,
              endCol: msg.endColumn || msg.column,
            },
            source: this.manifest.id,
            type: 'static'
          });
        });
      }
    } catch (error) {
      console.error('Error running ESLint validator:', error);
      const isTimeout = error && error.code === 'ESLINT_TIMEOUT';
      return {
        issues: [],
        status: 'succeeded',
        metadata: {
          error: isTimeout
            ? `ESLint timed out after ${effectiveTimeoutMs}ms`
            : `Failed to run ESLint: ${error && error.message ? error.message : String(error)}`
        }
      };
    }

    return {
      issues,
      status: 'succeeded',
    };
  }

  async runESLint(content, filePath, workspaceRoot, timeoutMs) {
    const start = Date.now();
    const timeoutsEnabled = timeoutMs > 0;
    if (!timeoutsEnabled) {
      console.log(`[ESLintValidator] Timeout disabled (ESLINT_TIMEOUT_MS=0) for ${filePath}`);
    }

    let timer;
    const timeout = timeoutsEnabled ? new Promise((_, reject) => {
      timer = setTimeout(() => {
        const err = new Error(`ESLint timed out after ${timeoutMs}ms`);
        err.code = 'ESLINT_TIMEOUT';
        reject(err);
      }, timeoutMs);
    }) : undefined;

    const run = (async () => {
      try {
        if (!ESLintValidator._eslintByRoot) ESLintValidator._eslintByRoot = new Map();
        let eslint = ESLintValidator._eslintByRoot.get(workspaceRoot);
        if (!eslint) {
          // Check if file is TypeScript
          const isTypeScript = filePath.endsWith('.ts') || filePath.endsWith('.tsx') || content.includes(': string') || content.includes(': any') || content.includes(': number');
          
          // Build flat config for ESLint 9
          const flatConfig = [];
          
          if (isTypeScript) {
            // TypeScript support using flat config format
            const { parser } = require('@typescript-eslint/parser');
            const typescriptPlugin = require('@typescript-eslint/eslint-plugin');
            
            flatConfig.push({
              files: ['**/*.{ts,tsx,js}'],
              languageOptions: {
                parser: parser || require('@typescript-eslint/parser'),
                parserOptions: {
                  ecmaVersion: 2020,
                  sourceType: 'module'
                }
              },
              plugins: {
                '@typescript-eslint': typescriptPlugin || require('@typescript-eslint/eslint-plugin')
              },
              rules: {
                'no-unused-vars': 'off',
                '@typescript-eslint/no-unused-vars': 'warn',
                '@typescript-eslint/no-explicit-any': 'off' // Disabled - too noisy on internal files
              }
            });
          }
          
          const overrideConfigFile = path.resolve(workspaceRoot, 'eslint.config.js');
          const hasOverrideConfigFile = fs.existsSync(overrideConfigFile);
          const eslintConfig = {
            cwd: workspaceRoot,
            ...(hasOverrideConfigFile ? { overrideConfigFile } : {}),
            overrideConfig: {
              languageOptions: {
                ecmaVersion: 'latest',
                sourceType: 'script',
                globals: {
                  console: 'readonly',
                  require: 'readonly',
                  module: 'readonly',
                  exports: 'readonly',
                  __dirname: 'readonly',
                  process: 'readonly',
                  Buffer: 'readonly',
                  setTimeout: 'readonly',
                  clearTimeout: 'readonly',
                  setInterval: 'readonly',
                  clearInterval: 'readonly'
                },
              },
              linterOptions: {
                reportUnusedDisableDirectives: 'warn'
              },
              // Intentionally keep a rich but safe set of rules so
              // local validation surfaces "most" obvious issues without
              // requiring a full project ESLint config.
              rules: {
                // General correctness / bad patterns
                'no-eval': 'error',
                'no-with': 'error',
                'no-delete-var': 'error',
                'no-undef': 'error',
                'no-proto': 'error',
                'no-throw-literal': 'error',
                'no-sparse-arrays': 'error',
                'use-isnan': 'error',
                'no-invalid-this': 'error',
                'no-redeclare': 'error',
                'no-const-assign': 'error',
                'no-dupe-keys': 'error',
                'no-debugger': 'error',
                'no-octal': 'error',

                // Warnings for style / maintainability issues
                'no-console': 'warn',
                'no-var': 'warn',
                'no-unused-vars': 'warn',
                'no-implicit-globals': 'warn',
                'no-labels': 'warn',
                'no-empty': 'warn',
                'no-useless-concat': 'warn',
                'no-bitwise': 'warn',
                'no-regex-spaces': 'warn',
                'no-param-reassign': 'warn',
                'no-nested-ternary': 'warn',
                'no-unneeded-ternary': 'warn',
                'no-plusplus': 'warn',
                'no-multi-assign': 'warn',
                'no-extra-boolean-cast': 'warn',
                'no-self-assign': 'warn',
                'no-shadow': 'warn',
                'no-mixed-spaces-and-tabs': 'warn',
                'eqeqeq': 'warn',
                'consistent-return': 'warn',
                'guard-for-in': 'warn',
                'prefer-rest-params': 'warn',
                'curly': ['warn', 'multi-line'],
                'semi': ['warn', 'always'],
                'comma-dangle': ['warn', 'never'],
                'quotes': ['warn', 'single', { avoidEscape: true }],
                'no-restricted-syntax': ['warn', 'WithStatement']
              }
            }
          };
          
          eslint = new ESLint(eslintConfig);
          ESLintValidator._eslintByRoot.set(workspaceRoot, eslint);
        }
        const apiStart = Date.now();

        const effectiveFilePath = path.isAbsolute(filePath)
          ? filePath
          : path.resolve(workspaceRoot, filePath);
        
        // Run 1: Try with original code to catch fatal errors
        let allMessages = [];
        try {
          const results = await eslint.lintText(content, { filePath: effectiveFilePath });
          const first = Array.isArray(results) ? results[0] : undefined;
          if (first && Array.isArray(first.messages)) {
            allMessages = first.messages;
          }
        } catch (e) {
          console.log(`[ESLintValidator] First pass failed: ${e.message}`);
        }
        
        // Run 2: Remove "use strict" and run lenient to catch more errors.
        // This handles fatal parse errors that stop ESLint from checking other rules.
        const lenientContent = content.replace(/["']use strict["'][;]?/g, '');
        if (lenientContent !== content) {
          try {
            // Create lenient ESLint instance without strict mode issues
            const lenientOverrideConfigFile = path.resolve(workspaceRoot, 'eslint.config.js');
            const lenientHasOverride = fs.existsSync(lenientOverrideConfigFile);
            const lenientEslint = new ESLint({
              cwd: workspaceRoot,
              ...(lenientHasOverride ? { overrideConfigFile: lenientOverrideConfigFile } : {}),
              overrideConfig: {
                languageOptions: {
                  ecmaVersion: 5,
                  sourceType: 'script',
                  globals: {
                    console: 'readonly', require: 'readonly', module: 'readonly',
                    exports: 'readonly', __dirname: 'readonly', process: 'readonly',
                    Buffer: 'readonly', setTimeout: 'readonly', clearTimeout: 'readonly',
                    setInterval: 'readonly', clearInterval: 'readonly'
                  }
                },
                rules: {
                  // Mirror the main rule-set so behaviour is consistent,
                  // just with a more forgiving parser.
                  'no-eval': 'error',
                  'no-with': 'error',
                  'no-delete-var': 'error',
                  'no-undef': 'error',
                  'no-proto': 'error',
                  'no-throw-literal': 'error',
                  'no-sparse-arrays': 'error',
                  'use-isnan': 'error',
                  'no-invalid-this': 'error',
                  'no-redeclare': 'error',
                  'no-const-assign': 'error',
                  'no-dupe-keys': 'error',
                  'no-debugger': 'error',
                  'no-octal': 'error',

                  'no-console': 'warn',
                  'no-var': 'warn',
                  'no-unused-vars': 'warn',
                  'no-implicit-globals': 'warn',
                  'no-labels': 'warn',
                  'no-empty': 'warn',
                  'no-useless-concat': 'warn',
                  'no-bitwise': 'warn',
                  'no-regex-spaces': 'warn',
                  'no-param-reassign': 'warn',
                  'no-nested-ternary': 'warn',
                  'no-unneeded-ternary': 'warn',
                  'no-plusplus': 'warn',
                  'no-multi-assign': 'warn',
                  'no-extra-boolean-cast': 'warn',
                  'no-self-assign': 'warn',
                  'no-shadow': 'warn',
                  'no-mixed-spaces-and-tabs': 'warn',
                  'eqeqeq': 'warn',
                  'consistent-return': 'warn',
                  'guard-for-in': 'warn',
                  'prefer-rest-params': 'warn',
                  'curly': ['warn', 'multi-line'],
                  'semi': ['warn', 'always'],
                  'comma-dangle': ['warn', 'never'],
                  'quotes': ['warn', 'single', { avoidEscape: true }],
                  'no-restricted-syntax': ['warn', 'WithStatement']
                }
              }
            });
            const lenientResults = await lenientEslint.lintText(lenientContent, { filePath: effectiveFilePath });
            const lenientFirst = Array.isArray(lenientResults) ? lenientResults[0] : undefined;
            if (lenientFirst && Array.isArray(lenientFirst.messages)) {
              // Filter out non-fatal errors from lenient pass (don't duplicate fatal errors)
              const lenientNonFatal = lenientFirst.messages.filter(m => !isFatalParseError(m));
              // Merge: prefer original pass messages, add lenient-only messages
              const existingLines = new Set(allMessages.map(m => `${m.line}:${m.column}:${m.message}`));
              for (const msg of lenientNonFatal) {
                const key = `${msg.line}:${msg.column}:${msg.message}`;
                if (!existingLines.has(key)) {
                  allMessages.push(msg);
                }
              }
            }
          } catch (e) {
            console.log(`[ESLintValidator] Lenient pass failed: ${e.message}`);
          }
        }

        // Run 3: If we still only have a fatal parse error, try a
        // "recovery" pass where we comment-out the offending lines so
        // we can surface the rest of the issues in the file.
        const hasFatal = allMessages.some(m => isFatalParseError(m));
        if (hasFatal) {
          try {
            const baseContent = lenientContent !== content ? lenientContent : content;
            const lines = baseContent.split(/\r?\n/);
            const fatalLines = new Set(
              allMessages
                .filter(m => isFatalParseError(m) && typeof m.line === 'number' && m.line > 0)
                .map(m => m.line - 1)
            );

            fatalLines.forEach(idx => {
              if (idx >= 0 && idx < lines.length) {
                lines[idx] = `// eslint-parse-skip: ${lines[idx]}`;
              }
            });

            const recoveredContent = lines.join('\n');
            const recoveryResults = await eslint.lintText(recoveredContent, { filePath: effectiveFilePath });
            const recoveryFirst = Array.isArray(recoveryResults) ? recoveryResults[0] : undefined;
            if (recoveryFirst && Array.isArray(recoveryFirst.messages)) {
              const recoveryNonFatal = recoveryFirst.messages.filter(m => !isFatalParseError(m));
              const existingKeys = new Set(allMessages.map(m => `${m.line}:${m.column}:${m.message}`));
              for (const msg of recoveryNonFatal) {
                const key = `${msg.line}:${msg.column}:${msg.message}`;
                if (!existingKeys.has(key)) {
                  allMessages.push(msg);
                }
              }
            }
          } catch (e) {
            console.log(`[ESLintValidator] Recovery pass failed: ${e.message}`);
          }
        }
        
        console.log(`[ESLintValidator] ESLint Node API completed for ${filePath} in ${Date.now() - apiStart}ms (total ${Date.now() - start}ms), found ${allMessages.length} issues`);
        return allMessages;
      } catch (e) {
        console.log(`[ESLintValidator] ESLint Node API failed for ${filePath}; falling back to subprocess: ${e && e.message ? e.message : String(e)}`);
        return await this.runESLintSubprocess(content, filePath, workspaceRoot, timeoutMs);
      }
    })();

    try {
      const res = await (timeoutsEnabled ? Promise.race([run, timeout]) : run);
      console.log(`[ESLintValidator] Completed for ${filePath} in ${Date.now() - start}ms`);
      return res;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  runESLintSubprocess(content, filePath, workspaceRoot, timeoutMs) {
    return new Promise((resolve, reject) => {
      const start = Date.now();
      const timeoutsEnabled = timeoutMs > 0;
      const baseEslintPath = path.resolve(workspaceRoot, 'node_modules', '.bin', 'eslint');
      const eslintPath = process.platform === 'win32' ? `${baseEslintPath}.cmd` : baseEslintPath;
      const args = [
        '--format', 'json',
        '--stdin', '--stdin-filename', filePath
      ];
      const spawnOptions = {
        cwd: workspaceRoot,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        shell: process.platform === 'win32'
      };
      let child;
      try {
        child = spawn(eslintPath, args, spawnOptions);
      } catch (e) {
        const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
        child = spawn(npx, ['eslint', ...args], spawnOptions);
      }

      let stdout = '';
      let stderr = '';
      let firstStdoutMs;
      let firstStderrMs;

      child.stdout.on('data', (data) => {
        if (firstStdoutMs == null) firstStdoutMs = Date.now() - start;
        stdout += data.toString();
      });

      child.stderr.on('data', (data) => {
        if (firstStderrMs == null) firstStderrMs = Date.now() - start;
        stderr += data.toString();
      });

      console.log(`[ESLintValidator] Subprocess started for ${filePath} (timeoutMs=${timeoutMs}, enabled=${timeoutsEnabled})`);

      const timer = timeoutsEnabled ? setTimeout(() => {
        child.kill('SIGKILL');
        const err = new Error(`ESLint subprocess timed out after ${timeoutMs}ms`);
        err.code = 'ESLINT_TIMEOUT';
        reject(err);
      }, timeoutMs) : undefined;

      child.on('close', (code) => {
        if (timer) clearTimeout(timer);
        const totalMs = Date.now() - start;
        console.log(`[ESLintValidator] Subprocess closed for ${filePath} code=${code} total=${totalMs}ms firstStdout=${firstStdoutMs ?? -1}ms firstStderr=${firstStderrMs ?? -1}ms`);
        if (code === 0 || code === 1) {
          try {
            const parsed = JSON.parse(stdout);
            const first = Array.isArray(parsed) ? parsed[0] : undefined;
            resolve((first && Array.isArray(first.messages)) ? first.messages : []);
          } catch (e) {
            reject(new Error(`Failed to parse ESLint JSON output: ${e.message}\nstdout: ${stdout}\nstderr: ${stderr}`));
          }
        } else {
          reject(new Error(`ESLint exited with code ${code}\nstderr: ${stderr}`));
        }
      });

      child.on('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`Failed to start ESLint subprocess: ${err.message}`));
      });

      child.stdin.write(content);
      child.stdin.end();
    });
  }
}

module.exports = ESLintValidator;
