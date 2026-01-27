const { Validator } = require('@ai-validator/validator-sdk');
const { Project, ts } = require('ts-morph');

class TypeScriptValidator extends Validator {
  constructor() {
    super();
    this.manifest = require('./manifest.json');
  }

  async validate(input, context) {
    const issues = [];
    const project = new Project({
      useInMemoryFileSystem: true,
      compilerOptions: {
        // Add any relevant compiler options here
        // For example, strict mode is good for finding errors
        strict: true,
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.ESNext,
      },
    });

    const sourceFile = project.createSourceFile(input.fileName || 'temp.ts', input.content);

    try {
      // Get all semantic, syntactic, and declaration diagnostics
      const diagnostics = project.getPreEmitDiagnostics();

      diagnostics.forEach(diagnostic => {
        const message = ts.flattenDiagnosticMessageText(diagnostic.getMessageText(), '\n');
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
      issues.push({
        id: 'ts-execution-error',
        message: `Failed to run TypeScript analysis: ${error.message}`,
        severity: 'critical',
        range: { startLine: 1, startCol: 1, endLine: 1, endCol: 1 },
        source: this.manifest.id,
        type: 'semantic'
      });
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
