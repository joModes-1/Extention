const { Validator } = require('@ai-validator/validator-sdk');
const path = require('path');

// dependency-cruiser is an ES Module, so we must import it asynchronously.
let cruise;

class DependencyCruiserValidator extends Validator {
  constructor() {
    super();
    this.manifest = require('./manifest.json');
    this.isCruiserLoaded = false;
  }

  async loadCruiser() {
    if (!this.isCruiserLoaded) {
      const cruiserModule = await import('dependency-cruiser');
      cruise = cruiserModule.cruise;
      this.isCruiserLoaded = true;
    }
  }

  async validate(input, context) {
    await this.loadCruiser();

    let cruiseOutput;
    try {
      const projectRoot = context.workspaceRoot || process.cwd();
      const filePath = input.fileName ? path.resolve(input.fileName) : undefined;

      // Limit scanning scope to the package folder that contains the file.
      // Scanning the entire monorepo can OOM on Windows.
      let scanRoots = [path.join(projectRoot, 'apps'), path.join(projectRoot, 'packages')];
      if (filePath) {
        const rel = path.relative(projectRoot, filePath);
        const parts = rel.split(path.sep);
        if ((parts[0] === 'apps' || parts[0] === 'packages') && parts[1]) {
          scanRoots = [path.join(projectRoot, parts[0], parts[1])];
        } else {
          // As a last resort, scan only the file itself.
          scanRoots = [filePath];
        }
      }

      const cruiseResult = await cruise(
        scanRoots,
        {
          // Avoid traversing huge folders.
          exclude: '(node_modules|dist|build|coverage|\\.turbo|\\.next|out)',

          // Default rules: disallow circular dependencies
          ruleSet: {
            forbidden: [
              {
                name: 'no-circular',
                severity: 'error',
                from: {},
                to: { circular: true }
              }
            ]
          }
        }
      );

      cruiseOutput = cruiseResult.output;
    } catch (error) {
      console.error('Error running Dependency Cruiser validator:', error);
      return {
        issues: [{
          id: 'dep-cruiser-execution-error',
          message: `Failed to run Dependency Cruiser: ${error.message}`,
          severity: 'critical',
          range: { startLine: 1, startCol: 1, endLine: 1, endCol: 1 },
          source: this.manifest.id,
          type: 'architecture'
        }],
        status: 'failed',
      };
    }

    const issues = [];
    if (cruiseOutput && cruiseOutput.modules) {
      cruiseOutput.modules.forEach(module => {
        // Find issues relevant to the current file being validated
        if (path.resolve(module.source) === path.resolve(input.fileName)) {
          module.dependencies.forEach(dep => {
            if (dep.valid === false) {
              dep.rule.violations.forEach(violation => {
                issues.push({
                  id: `dep-cruiser-${violation.rule.name}`,
                  message: `Architectural violation: ${violation.to} (${violation.rule.name})`,
                  severity: 'error',
                  range: { startLine: 1, startCol: 1, endLine: 1, endCol: 1 }, // Dependency issues are file-level
                  source: this.manifest.id,
                  type: 'architecture'
                });
              });
            }
          });
        }
      });
    }

    return {
      issues,
      status: 'succeeded',
    };
  }
}

module.exports = DependencyCruiserValidator;
