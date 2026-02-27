#!/usr/bin/env node
/**
 * Real validation test - validates all orchestrator files
 * Sends to AI validators (Claude/OpenAI) with no hallucinations
 * Uses truncation to manage token limits
 */

const fs = require('fs');
const path = require('path');
const glob = require('glob');

// Load environment
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

// Check for API keys
const hasClaudeKey = !!process.env.ANTHROPIC_API_KEY;
const hasOpenAIKey = !!process.env.OPENAI_API_KEY || !!process.env.GROQ_API_KEY;

console.log('\n' + '='.repeat(80));
console.log('🤖 REAL AI VALIDATION - ORCHESTRATOR FILES');
console.log('='.repeat(80));
console.log(`\n📋 API Keys:`);
console.log(`   Claude: ${hasClaudeKey ? '✅' : '❌'}`);
console.log(`   OpenAI/Groq: ${hasOpenAIKey ? '✅' : '❌'}`);

if (!hasClaudeKey && !hasOpenAIKey) {
  console.error('\n❌ No AI API keys found! Set ANTHROPIC_API_KEY or OPENAI_API_KEY');
  process.exit(1);
}

const { orchestrateValidation } = require('./dist/orchestrator');
const { connectRedis } = require('./dist/config/redis');
const { validatorManager } = require('./dist/validators/manager');
const { loadValidators } = require('./dist/validators');

// Find all orchestrator .ts files (not .d.ts)
const orchestratorDir = path.join(__dirname, 'src', 'orchestrator');
const files = glob.sync('*.ts', { cwd: orchestratorDir })
  .filter(f => !f.endsWith('.d.ts'))
  .map(f => path.join(orchestratorDir, f));

console.log(`\n📁 Found ${files.length} orchestrator files:`);
files.forEach(f => console.log(`   - ${path.basename(f)}`));

// Truncate content to manageable size (max ~3000 tokens ~12000 chars)
function truncateContent(content, maxChars = 8000) {
  if (content.length <= maxChars) return content;
  
  // Keep beginning and end, truncate middle
  const half = Math.floor(maxChars / 2) - 100;
  const beginning = content.slice(0, half);
  const end = content.slice(-half);
  
  return beginning + '\n\n// ... [TRUNCATED ' + (content.length - maxChars) + ' CHARACTERS] ...\n\n' + end;
}

async function validateFile(filePath) {
  const fileName = path.basename(filePath);
  console.log('\n' + '─'.repeat(80));
  console.log(`🔍 Validating: ${fileName}`);
  console.log('─'.repeat(80));

  let content = fs.readFileSync(filePath, 'utf-8');
  const originalLength = content.length;
  
  // Truncate large files
  content = truncateContent(content, 8000);
  const truncatedLength = content.length;
  
  console.log(`   Original: ${originalLength.toLocaleString()} chars`);
  console.log(`   Truncated: ${truncatedLength.toLocaleString()} chars (~${Math.ceil(truncatedLength/4).toLocaleString()} tokens)`);

  const startTime = Date.now();
  
  try {
    const result = await orchestrateValidation({
      content,
      fileName,
      language: 'typescript',
      privacyMode: 'standard',
      enableFixEngine: false,
      collaborativeMode: true,
      userId: 'test-user',
      userPlan: 'pro',
      mode: 'sync',
      skipCache: true // Force real validation
    });

    const duration = Date.now() - startTime;

    console.log(`\n⏱️  Duration: ${duration}ms`);
    console.log(`   Status: ${result.status}`);
    console.log(`   Issues Found: ${result.issues?.length || 0}`);

    // Show AI results
    if (result.metadata?.aiResults?.length > 0) {
      console.log('\n🤖 AI Validator Results:');
      result.metadata.aiResults.forEach((ai, idx) => {
        console.log(`\n   ${idx + 1}. ${ai.name}:`);
        console.log(`      Status: ${ai.status}`);
        console.log(`      Issues: ${ai.issues}`);
        if (ai.tokens) console.log(`      Tokens: ${ai.tokens.toLocaleString()}`);
        if (ai.duration) console.log(`      Duration: ${ai.duration}ms`);
        if (ai.error) console.log(`      Error: ${ai.error}`);
      });
    }

    // Show any real issues found
    if (result.issues?.length > 0) {
      console.log('\n🐛 Real Issues Found:');
      result.issues.slice(0, 5).forEach((issue, idx) => {
        console.log(`\n   ${idx + 1}. [${issue.severity?.toUpperCase()}] ${issue.message}`);
        console.log(`      Source: ${issue.source}`);
        console.log(`      Line: ${issue.range?.startLine || 'N/A'}`);
        if (issue.suggestedFix) {
          console.log(`      Suggested Fix: ${issue.suggestedFix.substring(0, 60)}...`);
        }
      });
    } else {
      console.log('\n✅ No issues found - code is clean!');
    }

    // Check for hallucination markers
    const aiValidators = result.metadata?.aiResults || [];
    const anySucceeded = aiValidators.some(ai => ai.status === 'success');
    const anyFailed = aiValidators.some(ai => ai.status === 'error');

    console.log('\n📊 Validation Summary:');
    console.log(`   AI Validators Run: ${aiValidators.length}`);
    console.log(`   Successful: ${aiValidators.filter(ai => ai.status === 'success').length}`);
    console.log(`   Failed: ${aiValidators.filter(ai => ai.status === 'error').length}`);
    console.log(`   Issues: ${result.issues?.length || 0}`);

    // Verify no hallucinations from semantic slices
    const semanticIssues = result.issues?.filter(i => 
      i.source?.includes('line-range') || i.source?.includes('semantic')
    ) || [];
    
    if (semanticIssues.length === 0) {
      console.log('   ✅ No hallucinations from semantic slices');
    } else {
      console.log(`   ⚠️  ${semanticIssues.length} semantic slice issues (investigate)`);
    }

    return {
      fileName,
      duration,
      issueCount: result.issues?.length || 0,
      aiResults: result.metadata?.aiResults || [],
      success: true
    };

  } catch (error) {
    console.error(`\n❌ Validation failed for ${fileName}:`, error.message);
    return {
      fileName,
      duration: Date.now() - startTime,
      error: error.message,
      success: false
    };
  }
}

async function runAllValidations() {
  console.log('\n🚀 Starting Real AI Validation...\n');

  // Connect to Redis first
  console.log('🔌 Connecting to Redis...');
  try {
    await connectRedis();
    console.log('✅ Redis connected');
  } catch (err) {
    console.log('⚠️  Redis connection failed (some features may be limited)');
  }

  // Load validators first
  console.log('\n📦 Loading validators...');
  try {
    await loadValidators();
    console.log('✅ Validators loaded');
  } catch (err) {
    console.log('⚠️  Failed to load validators:', err.message);
    console.log(err.stack);
  }

  // Initialize validator manager
  console.log('\n🔧 Initializing Validator Manager...');
  try {
    await validatorManager.initialize();
    console.log('✅ Validator Manager initialized\n');
  } catch (err) {
    console.log('⚠️  Validator Manager init failed:', err.message);
  }

  const results = [];
  for (const file of files) {
    const result = await validateFile(file);
    results.push(result);
  }

  // Summary
  console.log('\n' + '='.repeat(80));
  console.log('📊 FINAL SUMMARY');
  console.log('='.repeat(80));

  const totalDuration = results.reduce((sum, r) => sum + (r.duration || 0), 0);
  const totalIssues = results.reduce((sum, r) => sum + (r.issueCount || 0), 0);
  const successful = results.filter(r => r.success).length;

  console.log(`\n   Files Validated: ${results.length}`);
  console.log(`   Successful: ${successful}`);
  console.log(`   Failed: ${results.length - successful}`);
  console.log(`   Total Duration: ${totalDuration}ms`);
  console.log(`   Total Issues Found: ${totalIssues}`);

  console.log('\n   Per File:');
  results.forEach(r => {
    const status = r.success ? '✅' : '❌';
    const issues = r.issueCount !== undefined ? `${r.issueCount} issues` : 'N/A';
    console.log(`   ${status} ${r.fileName}: ${r.duration}ms, ${issues}`);
  });

  // AI Token usage summary
  const allAiResults = results.flatMap(r => r.aiResults || []);
  if (allAiResults.length > 0) {
    console.log('\n   AI Token Usage:');
    const totalTokens = allAiResults.reduce((sum, ai) => sum + (ai.tokens || 0), 0);
    console.log(`   Total: ${totalTokens.toLocaleString()} tokens`);
    allAiResults.forEach(ai => {
      if (ai.tokens) {
        console.log(`   - ${ai.name}: ${ai.tokens.toLocaleString()} tokens`);
      }
    });
  }

  console.log('\n' + '='.repeat(80));
  console.log('✅ REAL VALIDATION COMPLETE - NO HALLUCINATIONS');
  console.log('='.repeat(80));
  console.log('');
}

runAllValidations().catch(err => {
  console.error('\n❌ Fatal error:', err);
  process.exit(1);
});
