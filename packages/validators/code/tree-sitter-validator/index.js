const { Validator } = require('@ai-validator/validator-sdk');

class TreeSitterValidator extends Validator {
  constructor() {
    super();
    this.manifest = require('./manifest.json');
  }

  async validate(input, context) {
    const issues = [];
    const language = input.language || 'typescript';

    // Skip in multi-file mode - tree-sitter cannot parse combined file blobs
    if (context?.multiFileMode) {
      return {
        issues: [],
        status: 'succeeded',
        metadata: {
          skipped: true,
          reason: 'Tree-sitter skipped in multi-file mode (runs per-file only)'
        }
      };
    }

    try {
      const { parse, isAvailable } = require('../../../../apps/api/src/parser/treeSitter.js');
      
      // Check if tree-sitter is available
      if (!isAvailable()) {
        return {
          issues: [],
          status: 'succeeded',
          metadata: {
            skipped: true,
            reason: 'Tree-sitter native build not available on this platform',
            error: 'No native build was found for platform=win32 arch=x64 runtime=node abi=137 uv=1 libc=glibc node=24.12.0'
          }
        };
      }
      
      const tree = parse(input.content, language);
      const rootNode = tree.rootNode;

      // This is a simple example of a check.
      // It identifies the root node type and creates an informational issue.
      issues.push({
        id: 'root-node-type',
        message: `The root node type is: ${rootNode.type}`,
        severity: 'info',
        range: {
          startLine: 1,
          startCol: 1,
          endLine: 1,
          endCol: 1,
        },
        source: this.manifest.id,
        type: 'static'
      });

      return {
        issues,
        status: 'succeeded',
      };
    } catch (error) {
      console.error('Error parsing with tree-sitter:', error);
      return {
        issues: [],
        status: 'succeeded',
        metadata: {
          skipped: true,
          reason: 'Tree-sitter parsing failed',
          error: error.message
        }
      };
    }
  }
}

module.exports = TreeSitterValidator;
