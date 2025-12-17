#!/usr/bin/env node

/**
 * Quick Fix Script for Windsurf
 * Usage: node fix-current-file.js <file-path>
 * 
 * This script validates and applies fixes to the current file you're editing in Windsurf
 */

const axios = require('axios');
const fs = require('fs');
const path = require('path');

const API_URL = 'http://localhost:3000/api/v1';

async function fixCurrentFile(filePath) {
  try {
    console.log(`🎯 AI Validator - Fixing ${filePath}...`);
    
    // Check if file exists
    if (!fs.existsSync(filePath)) {
      console.error(`❌ File not found: ${filePath}`);
      return;
    }
    
    // Read file content
    const content = fs.readFileSync(filePath, 'utf8');
    const language = detectLanguage(filePath);
    
    console.log(`📝 Language: ${language}, Size: ${content.length} chars`);
    
    // Call the Windsurf validation endpoint
    const response = await axios.post(`${API_URL}/windsurf/validate-and-fix`, {
      filePath,
      content,
      language,
      autoApplyFixes: true
    });
    
    const result = response.data;
    
    if (!result.success) {
      console.error('❌ Validation failed');
      return;
    }
    
    console.log(`\n📊 Validation Results:`);
    console.log(`   Original issues: ${result.originalIssues}`);
    console.log(`   Fixed issues: ${result.fixedIssues}`);
    console.log(`   Remaining issues: ${result.remainingIssues}`);
    
    if (result.fixedIssues > 0 && result.fixedContent) {
      // Create backup
      const backupPath = `${filePath}.backup.${Date.now()}`;
      fs.writeFileSync(backupPath, content);
      console.log(`💾 Backup created: ${backupPath}`);
      
      // Apply fixes
      fs.writeFileSync(filePath, result.fixedContent);
      console.log(`✅ Applied ${result.fixedIssues} fixes to ${filePath}`);
      
      // Show applied fixes
      if (result.appliedFixes.length > 0) {
        console.log(`\n🔧 Applied Fixes:`);
        result.appliedFixes.forEach((fix, index) => {
          console.log(`   ${index + 1}. [${fix.severity}] ${fix.issue} (Line ${fix.line})`);
        });
      }
    } else {
      console.log('✅ No fixes needed or no fixable issues found');
    }
    
    // Show remaining issues
    if (result.remainingIssues > 0) {
      console.log(`\n⚠️  Remaining Issues (require manual attention):`);
      const unfixedIssues = result.issues.filter(issue => 
        !result.appliedFixes.some(fix => fix.issue === issue.message)
      );
      
      unfixedIssues.slice(0, 5).forEach((issue, index) => {
        console.log(`   ${index + 1}. [${issue.severity}] ${issue.message} (Line ${issue.range?.startLine || '?'})`);
      });
      
      if (unfixedIssues.length > 5) {
        console.log(`   ... and ${unfixedIssues.length - 5} more issues`);
      }
    }
    
  } catch (error) {
    if (error.response) {
      console.error(`❌ API Error: ${error.response.status} - ${error.response.data?.message || error.message}`);
    } else if (error.code === 'ECONNREFUSED') {
      console.error('❌ Cannot connect to AI Validator API. Make sure the server is running on http://localhost:3000');
      console.error('   Run: pnpm run dev:api');
    } else {
      console.error(`❌ Error: ${error.message}`);
    }
  }
}

function detectLanguage(filePath) {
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
    '.php': 'php',
    '.rb': 'ruby'
  };
  
  return languageMap[ext] || 'javascript';
}

// CLI usage
const filePath = process.argv[2];

if (!filePath) {
  console.log('🎯 AI Validator - Quick Fix Tool');
  console.log('');
  console.log('Usage: node fix-current-file.js <file-path>');
  console.log('');
  console.log('Examples:');
  console.log('  node fix-current-file.js ./src/example.js');
  console.log('  node fix-current-file.js "C:\\path\\to\\file.ts"');
  console.log('');
  console.log('This tool will:');
  console.log('  1. Validate your code using AI');
  console.log('  2. Automatically apply fixable issues');
  console.log('  3. Create a backup of the original file');
  console.log('  4. Show remaining issues that need manual attention');
  process.exit(1);
}

fixCurrentFile(filePath);
