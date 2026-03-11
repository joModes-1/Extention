const { Validator } = require('@ai-validator/validator-sdk');
const { Project, ts } = require('ts-morph');
const path = require('path');
const fs = require('fs');

class TypeScriptValidator extends Validator {
  constructor() {
    super();
    this.manifest = require('./manifest.json');
  }

  findNearestTsconfig(startDir, monorepoRoot) {
    let dir = startDir;
    const root = monorepoRoot || path.parse(startDir).root;
    const visited = new Set();

    while (dir && !visited.has(dir)) {
      visited.add(dir);

      // Prefer apps/<name>/tsconfig.json when present
      const normalized = dir.split(path.sep).join('/');
      const appsIdx = normalized.lastIndexOf('/apps/');
      if (appsIdx !== -1) {
        const afterApps = normalized.slice(appsIdx + '/apps/'.length);
        const appName = afterApps.split('/')[0];
        if (appName) {
          const preferred = path.join(normalized.slice(0, appsIdx), 'apps', appName, 'tsconfig.json');
          const preferredFs = preferred.split('/').join(path.sep);
          if (fs.existsSync(preferredFs)) return preferredFs;
        }
      }

      const candidate = path.join(dir, 'tsconfig.json');
      if (fs.existsSync(candidate)) return candidate;

      if (dir === root) break;
      if (monorepoRoot && path.resolve(dir) === path.resolve(monorepoRoot)) break;
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }

    return null;
  }

  async validate(input, context) {
    const providedFileName = input.fileName || '';
    const content = input.content || '';
    // Check for TypeScript syntax patterns (type annotations, interfaces, etc.)
    const hasTypeScriptSyntax = content.includes(': ') && (
      content.includes(': string') ||
      content.includes(': number') ||
      content.includes(': any') ||
      content.includes(': boolean') ||
      content.includes('interface ') ||
      content.includes('type ') ||
      content.includes('as ') ||
      content.includes('<') && content.includes('>')
    );
    const isTypeScriptFile = providedFileName.endsWith('.ts') || providedFileName.endsWith('.tsx') || hasTypeScriptSyntax;
    if (!isTypeScriptFile) {
      return {
        issues: [],
        status: 'succeeded',
        metadata: {
          skipped: true,
          reason: 'TypeScript validator only runs on TypeScript files'
        }
      };
    }
    const issues = [];
    const workspaceRoot = context?.workspaceRoot ? path.resolve(context.workspaceRoot) : null;
    const fileNameForParse = providedFileName || 'temp.ts';

    const isVirtualFile = context?.virtualFile === true || (providedFileName && !path.isAbsolute(providedFileName));
    if (isVirtualFile) {
      return {
        issues: [
          {
            id: 'typescript-validator-virtual-file',
            message: 'Virtual or non-absolute file path; TypeScript semantic analysis skipped',
            severity: 'info',
            range: { startLine: 1, startCol: 1, endLine: 1, endCol: 1 },
            source: this.manifest.id,
            type: 'tooling-context',
            tags: ['tooling-context'],
            confidence: 0.2
          }
        ],
        status: 'succeeded',
        metadata: {
          skipped: true,
          reason: 'Virtual or non-absolute file path'
        }
      };
    }

    // Determine starting directory for tsconfig search
    const startDir = (() => {
      if (providedFileName && path.isAbsolute(providedFileName)) return path.dirname(providedFileName);
      if (workspaceRoot) return workspaceRoot;
      return process.cwd();
    })();

    const tsconfigPath = this.findNearestTsconfig(startDir, workspaceRoot);
    if (!tsconfigPath) {
      return {
        issues: [
          {
            id: 'typescript-validator-no-tsconfig',
            message: 'No tsconfig found; TypeScript analysis skipped',
            severity: 'info',
            range: { startLine: 1, startCol: 1, endLine: 1, endCol: 1 },
            source: this.manifest.id,
            type: 'tooling-context',
            tags: ['tooling-context'],
            confidence: 0.2
          }
        ],
        status: 'succeeded',
        metadata: {
          skipped: true,
          reason: 'No tsconfig found'
        }
      };
    }

    const project = new Project({
      tsConfigFilePath: tsconfigPath,
      skipAddingFilesFromTsConfig: true
    });

    // Create or overwrite the source file in the project with correct extension
    const virtualFilePath = path.isAbsolute(fileNameForParse)
      ? fileNameForParse
      : path.join(path.dirname(tsconfigPath), fileNameForParse);
    const sourceFile = project.createSourceFile(virtualFilePath, content, { overwrite: true });

    try {
      // Get all semantic, syntactic, and declaration diagnostics
      const diagnostics = project.getPreEmitDiagnostics();

      diagnostics.forEach(diagnostic => {
        const flattened = ts.flattenDiagnosticMessageText(diagnostic.getMessageText(), '\n');
        const message = (flattened !== undefined && flattened !== null && String(flattened).trim() !== '' && String(flattened).trim().toLowerCase() !== 'undefined')
          ? String(flattened)
          : `TypeScript diagnostic TS${diagnostic.getCode()}`;
        const sourceFile = diagnostic.getSourceFile();
        let range = { startLine: 1, startCol: 1, endLine: 1, endCol: 1 };

        if (sourceFile) {
          const start = diagnostic.getStart();
          const length = diagnostic.getLength();
          if (start !== undefined && length !== undefined) {
            const { line: startLine, column: startCol } = sourceFile.getLineAndColumnAtPos(start);
            const { line: endLine, column: endCol } = sourceFile.getLineAndColumnAtPos(start + length);
            range = { startLine, startCol, endLine, endCol };
          }
        }

        issues.push({
          id: `ts-${diagnostic.getCode()}`,
          message: message,
          severity: this.mapSeverity(diagnostic.getCategory()),
          range,
          source: this.manifest.id,
          type: 'semantic'
        });
      });
    } catch (error) {
      console.error('Error running TypeScript validator:', error);
      return {
        issues: [],
        status: 'succeeded',
        metadata: {
          error: `Failed to run TypeScript analysis: ${error && error.message ? error.message : String(error)}`
        }
      };
    }

    return {
      issues,
      status: 'succeeded',
    };
  }

  mapSeverity(category) {
    switch (category) {
      case ts.DiagnosticCategory.Error:
        return 'error';
      case ts.DiagnosticCategory.Warning:
        return 'warning';
      case ts.DiagnosticCategory.Suggestion:
        return 'suggestion';
      case ts.DiagnosticCategory.Message:
      default:
        return 'info';
    }
  }
}

module.exports = TypeScriptValidator;
