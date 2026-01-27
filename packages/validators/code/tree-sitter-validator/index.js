const { Validator } = require('@ai-validator/validator-sdk');

class TreeSitterValidator extends Validator {
  constructor() {
    super();
    this.manifest = require('./manifest.json');
  }

  async validate(input, context) {
    const issues = [];
    const language = input.language === 'javascript' ? 'javascript' : 'mygrammar';

    try {
      const { parse } = require('../../../../apps/api/src/parser/treeSitter.js');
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

    } catch (error) {
      console.error('Error parsing with tree-sitter:', error);
      issues.push({
        id: 'parser-error',
        message: `Failed to parse with tree-sitter: ${error.message}`,
        severity: 'critical',
        range: { startLine: 1, startCol: 1, endLine: 1, endCol: 1 },
        source: this.manifest.id,
        type: 'static'
      });
    }

    return {
      issues,
      status: 'succeeded',
    };
  }
}

module.exports = TreeSitterValidator;
