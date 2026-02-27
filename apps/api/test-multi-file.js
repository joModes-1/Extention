#!/usr/bin/env node
/**
 * Multi-file validation test - analyzes related files together
 * Detects cross-file integration issues, architectural problems, vaporware code
 */

const fs = require('fs');
const path = require('path');

// Load environment
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const { orchestrateValidation } = require('./dist/orchestrator');
const { connectRedis } = require('./dist/config/redis');
const { validatorManager } = require('./dist/validators/manager');
const { loadValidators } = require('./dist/validators');

// Related file sets to analyze together
const fileSets = {
  'reasoner-system': [
    'apps/api/src/reasoner/normalizationService.ts',
    'apps/api/src/reasoner/aiReasoningService.ts'
  ],
  'orchestrator-core': [
    'apps/api/src/orchestrator/index.ts',
    'apps/api/src/orchestrator/runner.ts',
    'apps/api/src/orchestrator/merger.ts'
  ],
  'privacy-security': [
    'packages/shared/src/privacy/privacyManager.ts',
    'packages/shared/src/resilience/retryManager.ts'
  ]
};

// Truncate content to manageable size
function truncateContent(content, maxChars = 8000) {
  if (content.length <= maxChars) return content;
  const half = Math.floor(maxChars / 2) - 100;
  return content.slice(0, half) + '\n\n// ... [TRUNCATED] ...\n\n' + content.slice(-half);
}

async function validateMultiFile(setName, filePaths) {
  console.log('\n' + '='.repeat(80));
  console.log(`🔍 MULTI-FILE VALIDATION: ${setName}`);
  console.log('='.repeat(80));
  
  // Read and combine files
  const files = [];
  for (const filePath of filePaths) {
    const fullPath = path.join('..', '..', filePath);
    if (!fs.existsSync(fullPath)) {
      console.log(`⚠️  Not found: ${filePath}`);
      continue;
    }
    
    let content = fs.readFileSync(fullPath, 'utf-8');
    const truncated = content.length > 8000;
    content = truncateContent(content, 8000);
    
    files.push({
      path: filePath,
      name: path.basename(filePath),
      content,
      truncated
    });
  }
  
  if (files.length === 0) {
    console.log('❌ No files to validate');
    return;
  }
  
  console.log(`\n📁 Files (${files.length}):`);
  files.forEach(f => console.log(`   - ${f.name} ${f.truncated ? '(truncated)' : ''}`));
  
  // Combine with file markers
  const combinedContent = files.map(f => 
    `// === FILE: ${f.name} ===\n${f.content}`
  ).join('\n\n');
  
  console.log(`\n📊 Combined: ${combinedContent.length.toLocaleString()} chars (~${Math.ceil(combinedContent.length/4).toLocaleString()} tokens)`);
  
  const startTime = Date.now();
  
  try {
    const result = await orchestrateValidation({
      content: combinedContent,
      fileName: `multi-file-${setName}.ts`,
      language: 'typescript',
      userId: 'manual-test',
      userPlan: 'pro',
      mode: 'sync',
      preferences: {
        privacyMode: 'standard'
      },
      skipCache: true,
      multiFileMode: true,
      fileList: files.map(f => ({ path: f.path, name: f.name }))
    });
    
    const duration = Date.now() - startTime;
    
    console.log(`\n⏱️  Duration: ${duration}ms`);
    console.log(`   Issues: ${result.issues?.length || 0}`);
    
    // Show cross-file issues
    if (result.issues?.length > 0) {
      console.log('\n🐛 Cross-File Issues Found:');
      
      // Filter for multi-file issues
      const multiFileIssues = result.issues.filter(i => 
        i.metadata?.multiFileMode || 
        i.message?.toLowerCase().includes('cross') ||
        i.message?.toLowerCase().includes('integration')
      );
      
      const otherIssues = result.issues.filter(i => !multiFileIssues.includes(i));
      
      if (multiFileIssues.length > 0) {
        console.log('\n   📎 Architectural/Cross-File Issues:');
        multiFileIssues.forEach((issue, idx) => {
          const fileName = issue.metadata?.fileName || 'unknown';
          console.log(`\n   ${idx + 1}. [${issue.severity?.toUpperCase()}] ${issue.message?.substring(0, 80)}...`);
          console.log(`      📄 File: ${fileName}`);
          console.log(`      🔍 Source: ${issue.source}, Line: ${issue.range?.startLine}`);
        });
      }
      
      if (otherIssues.length > 0) {
        console.log('\n   🔧 Individual File Issues:');
        otherIssues.slice(0, 3).forEach((issue, idx) => {
          console.log(`\n   ${idx + 1}. [${issue.severity?.toUpperCase()}] ${issue.message?.substring(0, 80)}...`);
          console.log(`      Source: ${issue.source}, Line: ${issue.range?.startLine}`);
        });
      }
    } else {
      console.log('\n✅ No cross-file issues found');
    }
    
    // Show AI validator info
    if (result.metadata?.aiResults?.length > 0) {
      console.log('\n🤖 AI Validators:');
      result.metadata.aiResults.forEach(ai => {
        console.log(`   ${ai.name}: ${ai.status}, ${ai.issues} issues${ai.tokens ? `, ${ai.tokens} tokens` : ''}`);
      });
    }
    
    return {
      setName,
      duration,
      issueCount: result.issues?.length || 0,
      success: true
    };
    
  } catch (error) {
    console.error(`\n❌ Error:`, error.message);
    return {
      setName,
      duration: Date.now() - startTime,
      error: error.message,
      success: false
    };
  }
}

async function run() {
  console.log('\n' + '='.repeat(80));
  console.log('🤖 MULTI-FILE AI VALIDATION - CROSS-FILE ANALYSIS');
  console.log('='.repeat(80));
  
  // Check API keys
  const hasClaude = !!process.env.ANTHROPIC_API_KEY;
  const hasGroq = !!process.env.GROQ_API_KEY;
  console.log(`\n📋 API Keys: Claude=${hasClaude ? '✅' : '❌'} Groq=${hasGroq ? '✅' : '❌'}`);
  
  if (!hasClaude && !hasGroq) {
    console.error('❌ No AI API keys found!');
    process.exit(1);
  }
  
  // Connect Redis
  console.log('\n🔌 Connecting to Redis...');
  try {
    await connectRedis();
    console.log('✅ Redis connected');
  } catch (err) {
    console.log('⚠️  Redis failed:', err.message);
  }
  
  // Load validators
  console.log('\n📦 Loading validators...');
  try {
    await loadValidators();
    await validatorManager.initialize();
    console.log('✅ Validators ready');
  } catch (err) {
    console.log('⚠️  Validator init failed:', err.message);
  }
  
  // Validate each file set
  const results = [];
  for (const [setName, files] of Object.entries(fileSets)) {
    const result = await validateMultiFile(setName, files);
    results.push(result);
  }
  
  // Summary
  console.log('\n' + '='.repeat(80));
  console.log('📊 FINAL SUMMARY');
  console.log('='.repeat(80));
  
  results.forEach(r => {
    const status = r.success ? '✅' : '❌';
    const issues = r.issueCount !== undefined ? `${r.issueCount} issues` : 'error';
    console.log(`   ${status} ${r.setName}: ${r.duration}ms, ${issues}`);
  });
  
  const totalIssues = results.reduce((sum, r) => sum + (r.issueCount || 0), 0);
  console.log(`\n   Total Issues Found: ${totalIssues}`);
  console.log('\n' + '='.repeat(80));
  console.log('✅ MULTI-FILE VALIDATION COMPLETE');
  console.log('='.repeat(80) + '\n');
}

run().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
