const { Validator } = require('@ai-validator/validator-sdk');
const { spawn } = require('child_process');
const path = require('path');
const { ESLint } = require('eslint');

class ESLintValidator extends Validator {
  constructor(options = {}) {
    super();
    this.manifest = require('./manifest.json');
    this.cwd = options.workspaceRoot;
  }

  async validate(input, context) {
    const issues = [];
    const workspaceRoot = context?.workspaceRoot || this.cwd || process.cwd();
    const filePath = input.fileName || 'temp.js';
    const envTimeoutRaw = process.env.ESLINT_TIMEOUT_MS;
    const envTimeoutMs = envTimeoutRaw != null && envTimeoutRaw !== '' ? Number(envTimeoutRaw) : undefined;
    const effectiveTimeoutMs = envTimeoutMs != null && !Number.isNaN(envTimeoutMs) ? envTimeoutMs : 10000;
    
    try {
      const messages = await this.runESLint(input.content, filePath, workspaceRoot, effectiveTimeoutMs);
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
      if (error.code === 'ESLINT_TIMEOUT') {
        issues.push({
          id: 'eslint-timeout',
          message: `ESLint timed out after ${effectiveTimeoutMs}ms`,
          severity: 'warning',
          range: { startLine: 1, startCol: 1, endLine: 1, endCol: 1 },
          source: this.manifest.id,
          type: 'static'
        });
      } else {
        issues.push({
          id: 'eslint-execution-error',
          message: `Failed to run ESLint: ${error.message}`,
          severity: 'critical',
          range: { startLine: 1, startCol: 1, endLine: 1, endCol: 1 },
          source: this.manifest.id,
          type: 'static'
        });
      }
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
          eslint = new ESLint({ cwd: workspaceRoot });
          ESLintValidator._eslintByRoot.set(workspaceRoot, eslint);
        }
        const apiStart = Date.now();
        const results = await eslint.lintText(content, { filePath });
        console.log(`[ESLintValidator] ESLint Node API completed for ${filePath} in ${Date.now() - apiStart}ms (total ${Date.now() - start}ms)`);
        const first = Array.isArray(results) ? results[0] : undefined;
        return (first && Array.isArray(first.messages)) ? first.messages : [];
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
