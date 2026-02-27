#!/usr/bin/env node
/**
 * Validate a single file
 */

const fs = require('fs');
const path = require('path');

// Load environment
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const { orchestrateValidation } = require('./dist/orchestrator');
const { connectRedis } = require('./dist/config/redis');
const { validatorManager } = require('./dist/validators/manager');
const { loadValidators } = require('./dist/validators');

// Get file path from command line
const filePath = process.argv[2] || path.join(__dirname, 'src', 'orchestrator', 'runner.ts');

if (!fs.existsSync(filePath)) {
  console.error(`❌ File not found: ${filePath}`);
  process.exit(1);
}

console.log('\n' + '='.repeat(80));
console.log('🤖 SINGLE FILE VALIDATION');
console.log('='.repeat(80));
console.log(`\n📁 File: ${filePath}`);

// Truncate content
function truncateContent(content, maxChars = 8000) {
  if (content.length <= maxChars) return content;
  const half = Math.floor(maxChars / 2) - 100;
  return content.slice(0, half) + '\n\n// ... [TRUNCATED] ...\n\n' + content.slice(-half);
}

async function validateFile() {
  // Initialize
  console.log('\n🔧 Initializing...');
  try {
    await connectRedis();
    await loadValidators();
    await validatorManager.initialize();
    console.log('✅ Validators ready\n');
  } catch (err) {
    console.log('⚠️ Init warning:', err.message);
  }

  const fileName = path.basename(filePath);
  console.log('─'.repeat(80));
  console.log(`🔍 Validating: ${fileName}`);
  console.log('─'.repeat(80));

  let content = fs.readFileSync(filePath, 'utf-8');
  console.log(`   Size: ${content.length.toLocaleString()} chars`);
  content = truncateContent(content, 8000);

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
      skipCache: true,
      chunkedMode: false,  // DISABLE chunked mode - run all validators in parallel
      layeredMode: false   // DISABLE layered mode
    });

    const duration = Date.now() - startTime;
    const issueCount = result.issues?.length || 0;

    console.log(`\n⏱️  Duration: ${duration}ms`);
    console.log(`   Issues: ${issueCount}`);

    if (result.issues?.length > 0) {
      console.log('\n   🐛 Issues:');
      result.issues.forEach((issue, idx) => {
        const consensus = issue.metadata?.consensus;
        const consensusCount = issue.metadata?.consensusCount;
        const totalValidators = issue.metadata?.totalValidators;
        const warning = issue.metadata?.warning;
        
        let consensusStr = '';
        if (consensus === true) {
          consensusStr = ` [✅ Consensus: ${consensusCount}/${totalValidators}]`;
        } else if (consensus === false) {
          consensusStr = ` [⚠️ No consensus: ${consensusCount}/${totalValidators}]`;
        }
        
        console.log(`      ${idx + 1}. [${issue.severity?.toUpperCase()}] ${issue.message?.substring(0, 100)}${issue.message?.length > 100 ? '...' : ''}${consensusStr}`);
        console.log(`         Source: ${issue.source}, Line: ${issue.range?.startLine}, Confidence: ${issue.confidence}`);
        if (warning) console.log(`         ⚠️ ${warning}`);
      });
    } else {
      console.log('\n   ✅ No issues found');
    }

    // Show raw (unmerged) issues for hallucination triage
    if (Array.isArray(result.rawIssues) && result.rawIssues.length > 0) {
      console.log('\n' + '─'.repeat(80));
      console.log('🔎 RAW ISSUES (unmerged) - for verification');
      console.log('─'.repeat(80));

      const bySource = new Map();
      for (const issue of result.rawIssues) {
        const source = (issue && issue.source) ? String(issue.source) : 'unknown';
        if (!bySource.has(source)) bySource.set(source, []);
        bySource.get(source).push(issue);
      }

      for (const [source, issues] of bySource.entries()) {
        console.log(`\n   📌 Source: ${source} (${issues.length})`);
        issues.slice(0, 25).forEach((issue, idx) => {
          const msg = String(issue?.message ?? '').replace(/\s+/g, ' ').trim();
          const range = issue?.range;
          const line = range?.startLine;
          const endLine = range?.endLine;
          const sev = issue?.severity ? String(issue.severity).toUpperCase() : 'N/A';
          const ruleId = issue?.ruleId ? String(issue.ruleId) : '';
          const ruleStr = ruleId ? ` (${ruleId})` : '';
          console.log(`      ${idx + 1}. [${sev}] L${line}${endLine && endLine !== line ? `-L${endLine}` : ''}${ruleStr} ${msg.substring(0, 140)}${msg.length > 140 ? '...' : ''}`);
        });

        if (issues.length > 25) {
          console.log(`      ... (${issues.length - 25} more)`);
        }
      }
    }

    // Show token usage
    if (result.stats) {
      console.log('\n📊 Stats:');
      console.log(`   Validators Run: ${result.stats.validatorsRun?.join(', ')}`);
      console.log(`   AI Calls: ${result.stats.aiCalls}`);
      console.log(`   Tokens Used: ${result.stats.totalTokensUsed}`);
      console.log(`   Cost Estimate: $${result.stats.costEstimate?.toFixed(4)}`);
    }

    console.log('\n✅ VALIDATION COMPLETE\n');

  } catch (error) {
    console.error(`\n❌ Error: ${error.message}`);
    console.error(error.stack);
  }
}

validateFile().catch(console.error);
