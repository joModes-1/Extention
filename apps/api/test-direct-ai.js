#!/usr/bin/env node
/**
 * Direct AI validation - bypasses orchestrator cache
 * Validates orchestrator files with real Claude/Groq AI
 */

const fs = require('fs');
const path = require('path');
const glob = require('glob');

require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

console.log('\n' + '='.repeat(80));
console.log('🤖 DIRECT AI VALIDATION - ORCHESTRATOR FILES');
console.log('='.repeat(80));

// Check API keys
const hasClaudeKey = !!process.env.ANTHROPIC_API_KEY;
const hasGroqKey = !!process.env.GROQ_API_KEY;
const hasOpenAIKey = !!process.env.OPENAI_API_KEY;

console.log(`\n📋 API Keys:`);
console.log(`   Claude: ${hasClaudeKey ? '✅' : '❌'}`);
console.log(`   Groq: ${hasGroqKey ? '✅' : '❌'}`);
console.log(`   OpenAI: ${hasOpenAIKey ? '✅' : '❌'}`);

if (!hasClaudeKey && !hasGroqKey && !hasOpenAIKey) {
  console.error('\n❌ No AI API keys found!');
  process.exit(1);
}

// Load AI validators directly
const AnthropicClaudeValidator = require('../../packages/validators/code/claude');
const OpenAIGPTValidator = require('../../packages/validators/code/openai');
const { NormalizationService } = require('./dist/reasoner');

// Find orchestrator files
const orchestratorDir = path.join(__dirname, 'src', 'orchestrator');
const files = glob.sync('*.ts', { cwd: orchestratorDir })
  .filter(f => !f.endsWith('.d.ts'))
  .map(f => path.join(orchestratorDir, f));

console.log(`\n📁 Found ${files.length} files to validate:`);
files.forEach(f => console.log(`   - ${path.basename(f)}`));

// Truncate for token limits
function truncate(content, max = 6000) {
  if (content.length <= max) return content;
  const half = Math.floor(max / 2) - 50;
  return content.slice(0, half) + '\n// ... truncated ...\n' + content.slice(-half);
}

async function validateWithClaude(content, fileName, programGraph, slices) {
  if (!hasClaudeKey) return null;
  
  console.log('\n🤖 Calling Claude AI...');
  const validator = new AnthropicClaudeValidator();
  
  const start = Date.now();
  try {
    const result = await validator.validate(
      { content, fileName, language: 'typescript' },
      { 
        privacyMode: 'standard',
        programGraph,
        programGraphSlices: slices,
        programGraphSummary: {
          nodeCount: programGraph.nodes.length,
          edgeCount: programGraph.edges.length,
          functionCount: programGraph.index?.functions?.length || 0,
          lineCount: content.split('\n').length
        }
      }
    );
    
    const duration = Date.now() - start;
    console.log(`   ✅ Claude completed in ${duration}ms`);
    console.log(`   📊 Issues: ${result.issues?.length || 0}`);
    
    return {
      name: 'Claude',
      duration,
      issues: result.issues || [],
      tokens: result.metadata?.tokens
    };
  } catch (err) {
    console.log(`   ❌ Claude error: ${err.message}`);
    return { name: 'Claude', error: err.message, issues: [] };
  }
}

async function validateWithGroq(content, fileName, programGraph, slices) {
  if (!hasGroqKey && !hasOpenAIKey) return null;
  
  console.log('\n⚡ Calling Groq/OpenAI...');
  const validator = new OpenAIGPTValidator();
  
  const start = Date.now();
  try {
    const result = await validator.validate(
      { content, fileName, language: 'typescript' },
      { 
        privacyMode: 'standard',
        programGraph,
        programGraphSlices: slices,
        programGraphSummary: {
          nodeCount: programGraph.nodes.length,
          edgeCount: programGraph.edges.length,
          functionCount: programGraph.index?.functions?.length || 0,
          lineCount: content.split('\n').length
        }
      }
    );
    
    const duration = Date.now() - start;
    console.log(`   ✅ Groq completed in ${duration}ms`);
    console.log(`   📊 Issues: ${result.issues?.length || 0}`);
    
    return {
      name: 'Groq/OpenAI',
      duration,
      issues: result.issues || [],
      tokens: result.metadata?.tokens
    };
  } catch (err) {
    console.log(`   ❌ Groq error: ${err.message}`);
    return { name: 'Groq', error: err.message, issues: [] };
  }
}

async function validateFile(filePath) {
  const fileName = path.basename(filePath);
  console.log('\n' + '─'.repeat(80));
  console.log(`🔍 Validating: ${fileName}`);
  console.log('─'.repeat(80));

  const content = truncate(fs.readFileSync(filePath, 'utf-8'), 6000);
  console.log(`   Content: ${content.length} chars (~${Math.ceil(content.length/4)} tokens)`);

  // Build program graph for AI validators
  console.log('   🔨 Building program graph...');
  const normalizationService = new NormalizationService();
  const programGraph = await normalizationService.buildProgramGraphFromContent(
    content,
    fileName,
    'typescript'
  );
  const slices = normalizationService.buildLineRangeSlices(programGraph, 30);
  console.log(`   ✅ Graph: ${programGraph.nodes.length} nodes, ${programGraph.edges.length} edges, ${slices.length} slices`);

  const results = [];
  
  // Run Claude
  const claudeResult = await validateWithClaude(content, fileName, programGraph, slices);
  if (claudeResult) results.push(claudeResult);
  
  // Run Groq
  const groqResult = await validateWithGroq(content, fileName, programGraph, slices);
  if (groqResult) results.push(groqResult);

  // Merge issues
  const allIssues = results.flatMap(r => r.issues);
  const uniqueIssues = mergeIssues(allIssues);

  console.log('\n📊 Results:');
  results.forEach(r => {
    const status = r.error ? '❌' : '✅';
    console.log(`   ${status} ${r.name}: ${r.issues?.length || 0} issues, ${r.duration}ms`);
    if (r.tokens) console.log(`      Tokens: ${r.tokens.toLocaleString()}`);
  });

  if (uniqueIssues.length > 0) {
    console.log('\n🐛 Issues Found:');
    uniqueIssues.slice(0, 5).forEach((issue, i) => {
      console.log(`\n   ${i + 1}. [${issue.severity?.toUpperCase()}] ${issue.message?.substring(0, 70)}`);
      console.log(`      Source: ${issue.source}`);
      if (issue.range) {
        console.log(`      Line: ${issue.range.startLine}`);
      }
    });
  }

  // Check for hallucinations
  const semanticIssues = uniqueIssues.filter(i => 
    i.source?.includes('line-range') || i.source?.includes('semantic')
  );
  
  console.log('\n✅ Hallucination Check:');
  if (semanticIssues.length === 0) {
    console.log('   ✅ No hallucinations - all issues from real validators');
  } else {
    console.log(`   ⚠️  ${semanticIssues.length} potential hallucinations detected`);
  }

  return {
    fileName,
    results,
    totalIssues: uniqueIssues.length,
    duration: results.reduce((sum, r) => sum + (r.duration || 0), 0)
  };
}

function mergeIssues(issues) {
  // Simple deduplication by message
  const seen = new Set();
  return issues.filter(issue => {
    const key = issue.message;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function runAll() {
  const allResults = [];
  
  for (const file of files) {
    const result = await validateFile(file);
    allResults.push(result);
  }

  // Final summary
  console.log('\n' + '='.repeat(80));
  console.log('📊 FINAL SUMMARY');
  console.log('='.repeat(80));

  const totalDuration = allResults.reduce((sum, r) => sum + r.duration, 0);
  const totalIssues = allResults.reduce((sum, r) => sum + r.totalIssues, 0);

  console.log(`\n   Files: ${allResults.length}`);
  console.log(`   Total Duration: ${totalDuration}ms`);
  console.log(`   Total Issues: ${totalIssues}`);

  // Token usage
  const allTokens = allResults.flatMap(r => 
    r.results.filter(x => x.tokens).map(x => x.tokens)
  );
  if (allTokens.length > 0) {
    const totalTokens = allTokens.reduce((a, b) => a + b, 0);
    console.log(`   Total AI Tokens: ${totalTokens.toLocaleString()}`);
  }

  console.log('\n   Per File:');
  allResults.forEach(r => {
    console.log(`   ${r.totalIssues > 0 ? '⚠️' : '✅'} ${r.fileName}: ${r.totalIssues} issues`);
  });

  console.log('\n' + '='.repeat(80));
  console.log('✅ REAL AI VALIDATION COMPLETE');
  console.log('='.repeat(80));
  console.log('');
}

runAll().catch(err => {
  console.error('\n❌ Fatal error:', err);
  console.error(err.stack);
  process.exit(1);
});
