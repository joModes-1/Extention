/**
 * Windsurf AI Validator Integration
 * Direct API integration for applying fixes without VS Code extension
 */

const axios = require('axios');
const fs = require('fs');
const path = require('path');

class WindsurfAIValidator {
  constructor(apiUrl = 'http://localhost:3000') {
    this.apiUrl = apiUrl;
  }

  /**
   * Validate code and get fixes
   */
  async validateCode(filePath, content) {
    try {
      const response = await axios.post(`${this.apiUrl}/api/v1/validate/sync`, {
        fileName: path.basename(filePath),
        fileType: 'code',
        language: this.detectLanguage(filePath),
        content: content || fs.readFileSync(filePath, 'utf8'),
        preferences: {
          privacyMode: 'third-party-allowed',
          maxIssues: 20
        }
      });

      return response.data;
    } catch (error) {
      console.error('Validation failed:', error.message);
      return null;
    }
  }

  /**
   * Apply a specific fix to a file
   */
  async applyFix(filePath, issue) {
    try {
      const content = fs.readFileSync(filePath, 'utf8');
      const lines = content.split('\n');
      
      if (issue.suggestedFix && issue.range) {
        const { startLine, startCol, endLine, endCol } = issue.range;
        const { replacement } = issue.suggestedFix;
        
        // Apply the fix
        const beforeLine = lines[startLine - 1].substring(0, startCol);
        const afterLine = lines[endLine - 1].substring(endCol);
        
        // Replace the problematic code
        lines[startLine - 1] = beforeLine + replacement + afterLine;
        
        // Remove any additional lines if the fix spans multiple lines
        if (endLine > startLine) {
          lines.splice(startLine, endLine - startLine);
        }
        
        // Write back to file
        fs.writeFileSync(filePath, lines.join('\n'));
        console.log(`✅ Applied fix for: ${issue.message}`);
        return true;
      }
      
      return false;
    } catch (error) {
      console.error('Failed to apply fix:', error.message);
      return false;
    }
  }

  /**
   * Apply all fixes to a file
   */
  async applyAllFixes(filePath, validationResult) {
    if (!validationResult || !validationResult.issues) {
      console.log('No issues to fix');
      return;
    }

    console.log(`\n🔧 Applying ${validationResult.issues.length} fixes to ${filePath}...`);
    
    let appliedCount = 0;
    
    // Sort issues by line number (descending) to avoid offset issues
    const sortedIssues = validationResult.issues
      .filter(issue => issue.suggestedFix && issue.range)
      .sort((a, b) => b.range.startLine - a.range.startLine);
    
    for (const issue of sortedIssues) {
      if (await this.applyFix(filePath, issue)) {
        appliedCount++;
      }
    }
    
    console.log(`✅ Applied ${appliedCount} fixes successfully!`);
  }

  /**
   * Detect programming language from file extension
   */
  detectLanguage(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    const languageMap = {
      '.js': 'javascript',
      '.jsx': 'javascript',
      '.ts': 'typescript',
      '.tsx': 'typescript',
      '.py': 'python',
      '.java': 'java',
      '.go': 'go',
      '.rs': 'rust',
      '.cpp': 'cpp',
      '.c': 'c',
      '.cs': 'csharp'
    };
    
    return languageMap[ext] || 'javascript';
  }

  /**
   * Interactive CLI for fixing files
   */
  async interactiveFix(filePath) {
    console.log(`\n🎯 AI Validator - Analyzing ${filePath}...`);
    
    const result = await this.validateCode(filePath);
    
    if (!result || !result.issues || result.issues.length === 0) {
      console.log('✅ No issues found!');
      return;
    }
    
    console.log(`\n📊 Found ${result.issues.length} issues:`);
    result.issues.forEach((issue, index) => {
      console.log(`${index + 1}. [${issue.severity}] ${issue.message} (Line ${issue.range?.startLine || '?'})`);
    });
    
    // For Windsurf integration, auto-apply all fixes
    await this.applyAllFixes(filePath, result);
  }
}

module.exports = WindsurfAIValidator;

// CLI usage
if (require.main === module) {
  const filePath = process.argv[2];
  
  if (!filePath) {
    console.log('Usage: node windsurf-integration.js <file-path>');
    console.log('Example: node windsurf-integration.js ./src/example.js');
    process.exit(1);
  }
  
  if (!fs.existsSync(filePath)) {
    console.error(`File not found: ${filePath}`);
    process.exit(1);
  }
  
  const validator = new WindsurfAIValidator();
  validator.interactiveFix(filePath).catch(console.error);
}
