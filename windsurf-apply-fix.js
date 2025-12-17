#!/usr/bin/env node

/**
 * Windsurf IDE Integration for AI Validator
 * This script applies fixes directly to the current file in Windsurf
 */

const axios = require('axios');
const fs = require('fs').promises;
const path = require('path');

const API_URL = process.env.AI_VALIDATOR_API || 'http://localhost:3000';
const API_VERSION = 'v1';

class WindsurfApplyFix {
  constructor() {
    this.apiUrl = `${API_URL}/api/${API_VERSION}`;
  }

  /**
   * Get the active file from Windsurf command line arguments or environment
   */
  async getActiveFile() {
    // Check command line arguments
    if (process.argv[2]) {
      return process.argv[2];
    }
    
    // Check environment variable that Windsurf might set
    if (process.env.WINDSURF_ACTIVE_FILE) {
      return process.env.WINDSURF_ACTIVE_FILE;
    }
    
    // Check if there's a file path in the current working directory
    const cwd = process.cwd();
    const files = await fs.readdir(cwd);
    const codeFiles = files.filter(f => 
      ['.js', '.jsx', '.ts', '.tsx', '.py', '.java', '.go'].some(ext => f.endsWith(ext))
    );
    
    if (codeFiles.length === 1) {
      return path.join(cwd, codeFiles[0]);
    }
    
    return null;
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
      '.cs': 'csharp',
      '.rb': 'ruby',
      '.php': 'php',
      '.swift': 'swift',
      '.kt': 'kotlin',
      '.scala': 'scala'
    };
    
    return languageMap[ext] || 'javascript';
  }

  /**
   * Validate code and get issues with fixes
   */
  async validateCode(filePath) {
    try {
      const content = await fs.readFile(filePath, 'utf8');
      const language = this.detectLanguage(filePath);
      
      console.log('🔍 Validating file:', filePath);
      console.log('   Language:', language);
      
      const response = await axios.post(`${this.apiUrl}/validate/sync`, {
        content: content,
        fileName: path.basename(filePath),
        language: language,
        fileType: 'code',
        sequential: true,
        preferences: {
          privacyMode: 'third-party-allowed',
          maxIssues: 50
        }
      }, {
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': process.env.AI_VALIDATOR_KEY || 'windsurf-integration'
        }
      });

      if (!response.data.success) {
        throw new Error(response.data.error || 'Validation failed');
      }

      return response.data.data;
    } catch (error) {
      if (error.response) {
        console.error('❌ API Error:', error.response.data?.error || error.response.statusText);
      } else if (error.request) {
        console.error('❌ Network Error: Could not connect to AI Validator API at', this.apiUrl);
        console.error('   Make sure the API server is running: npm run api:start');
      } else {
        console.error('❌ Error:', error.message);
      }
      return null;
    }
  }

  /**
   * Apply fixes to the file using the API
   */
  async applyFixes(filePath, issues) {
    try {
      const fixableIssues = issues.filter(issue => issue.suggestedFix);
      
      if (fixableIssues.length === 0) {
        console.log('ℹ️  No fixable issues found');
        return false;
      }

      console.log(`\n🔧 Applying ${fixableIssues.length} fixes to ${filePath}...`);
      
      const response = await axios.post(`${this.apiUrl}/apply-fix`, {
        filePath: filePath,
        issues: fixableIssues,
        mode: 'sequential',
        source: 'windsurf'
      }, {
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': process.env.AI_VALIDATOR_KEY || 'windsurf-integration'
        }
      });

      if (!response.data.success) {
        throw new Error(response.data.error || 'Fix application failed');
      }

      console.log(`✅ Successfully applied ${response.data.data.fixesApplied} fixes!`);
      return true;
    } catch (error) {
      if (error.response) {
        console.error('❌ API Error:', error.response.data?.error || error.response.statusText);
      } else {
        console.error('❌ Error applying fixes:', error.message);
      }
      return false;
    }
  }

  /**
   * Main function to validate and fix the active file
   */
  async run() {
    console.log('\n🎯 Windsurf AI Validator - Auto Fix\n');
    
    // Get the active file
    const filePath = await this.getActiveFile();
    
    if (!filePath) {
      console.error('❌ No active file detected');
      console.log('\nUsage:');
      console.log('  node windsurf-apply-fix.js <file-path>');
      console.log('  OR set WINDSURF_ACTIVE_FILE environment variable');
      console.log('\nExample:');
      console.log('  node windsurf-apply-fix.js ./src/components/App.jsx');
      process.exit(1);
    }

    // Check if file exists
    try {
      await fs.access(filePath);
    } catch (error) {
      console.error(`❌ File not found: ${filePath}`);
      process.exit(1);
    }

    // Validate the code
    const validationResult = await this.validateCode(filePath);
    
    if (!validationResult) {
      console.error('❌ Validation failed');
      process.exit(1);
    }

    // Display validation results
    const { issues, stats } = validationResult;
    
    if (!issues || issues.length === 0) {
      console.log('✅ No issues found! Your code is clean.');
      process.exit(0);
    }

    console.log(`\n📊 Found ${issues.length} issues:`);
    
    // Group issues by severity
    const bySeverity = {
      critical: issues.filter(i => i.severity === 'critical'),
      major: issues.filter(i => i.severity === 'major'),
      minor: issues.filter(i => i.severity === 'minor'),
      info: issues.filter(i => i.severity === 'info')
    };
    
    if (bySeverity.critical.length > 0) {
      console.log(`   🔴 Critical: ${bySeverity.critical.length}`);
    }
    if (bySeverity.major.length > 0) {
      console.log(`   🟠 Major: ${bySeverity.major.length}`);
    }
    if (bySeverity.minor.length > 0) {
      console.log(`   🟡 Minor: ${bySeverity.minor.length}`);
    }
    if (bySeverity.info.length > 0) {
      console.log(`   🔵 Info: ${bySeverity.info.length}`);
    }

    // Show fixable issues count
    const fixableCount = issues.filter(i => i.suggestedFix).length;
    console.log(`   🔧 Fixable: ${fixableCount} out of ${issues.length}`);

    // If auto-fix environment variable is set, apply fixes automatically
    if (process.env.WINDSURF_AUTO_FIX === 'true' || process.argv.includes('--auto-fix')) {
      if (fixableCount > 0) {
        const success = await this.applyFixes(filePath, issues);
        process.exit(success ? 0 : 1);
      } else {
        console.log('\nℹ️  No auto-fixable issues found');
        console.log('   Some issues require manual intervention');
        process.exit(0);
      }
    } else {
      // Interactive mode - ask user
      console.log('\n❓ Would you like to apply the fixes automatically?');
      console.log('   Run with --auto-fix flag to apply fixes directly');
      console.log('   Example: node windsurf-apply-fix.js ' + filePath + ' --auto-fix');
      
      // List the first few issues
      console.log('\n📋 Sample issues:');
      issues.slice(0, 5).forEach((issue, idx) => {
        console.log(`   ${idx + 1}. [${issue.severity}] ${issue.message}`);
        if (issue.range) {
          console.log(`      Line ${issue.range.startLine}, Column ${issue.range.startCol}`);
        }
        if (issue.suggestedFix) {
          console.log(`      ✅ Fix available: ${issue.suggestedFix.description}`);
        }
      });
      
      if (issues.length > 5) {
        console.log(`   ... and ${issues.length - 5} more issues`);
      }
    }
  }
}

// Run if called directly
if (require.main === module) {
  const fixer = new WindsurfApplyFix();
  fixer.run().catch(error => {
    console.error('❌ Unexpected error:', error);
    process.exit(1);
  });
}

module.exports = WindsurfApplyFix;
