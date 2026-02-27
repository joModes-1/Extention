#!/usr/bin/env node
/**
 * Full validation of all API services files
 */

const fs = require('fs');
const path = require('path');

// Load environment
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const { orchestrateValidation } = require('./dist/orchestrator');
const { connectRedis } = require('./dist/config/redis');
const { validatorManager } = require('./dist/validators/manager');
const { loadValidators } = require('./dist/validators');

// Directory selection
const targetArg = process.argv[2];
const allowedTargets = new Set(['services', 'websocket', 'orchestrator']);
const target = allowedTargets.has(String(targetArg || '').toLowerCase())
  ? String(targetArg).toLowerCase()
  : 'services';

const targetDir = path.join(__dirname, 'src', target);
const files = fs.readdirSync(targetDir)
  .filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'))
  .map(f => path.join(targetDir, f));

console.log('\n' + '='.repeat(80));
console.log('🤖 FULL VALIDATION - API SERVICES FILES');
console.log('='.repeat(80));
console.log(`\n📁 Found ${files.length} ${target} files:`);
files.forEach(f => console.log(`   - ${path.basename(f)}`));

// Truncate content
function truncateContent(content, maxChars = 8000) {
  if (content.length <= maxChars) return content;
  const half = Math.floor(maxChars / 2) - 100;
  return content.slice(0, half) + '\n\n// ... [TRUNCATED] ...\n\n' + content.slice(-half);
}

async function validateAllFiles() {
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

  const results = [];
  
  for (const filePath of files) {
    const fileName = path.basename(filePath);
    console.log('\n' + '─'.repeat(80));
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
        chunkedMode: true
      });

      const duration = Date.now() - startTime;
      const issueCount = result.issues?.length || 0;
      
      console.log(`\n⏱️  Duration: ${duration}ms`);
      console.log(`   Issues: ${issueCount}`);
      
      if (result.issues?.length > 0) {
        console.log('\n   🐛 Issues:');
        result.issues.forEach((issue, idx) => {
          console.log(`      ${idx + 1}. [${issue.severity?.toUpperCase()}] ${issue.message}`);
          console.log(`         Source: ${issue.source}, Line: ${issue.range?.startLine}`);
        });
      }
      
      results.push({ file: fileName, duration, issues: issueCount });
      
    } catch (error) {
      console.error(`\n❌ Error: ${error.message}`);
      results.push({ file: fileName, error: error.message });
    }
  }

  // Final summary
  console.log('\n' + '='.repeat(80));
  console.log('📊 FINAL SUMMARY');
  console.log('='.repeat(80));
  console.log(`\n   Files Validated: ${results.length}`);
  console.log(`   Total Issues: ${results.reduce((sum, r) => sum + (r.issues || 0), 0)}`);
  
  results.forEach(r => {
    if (r.error) {
      console.log(`   ❌ ${r.file}: ERROR - ${r.error}`);
    } else {
      console.log(`   ✅ ${r.file}: ${r.duration}ms, ${r.issues} issues`);
    }
  });
  
  console.log('\n✅ VALIDATION COMPLETE\n');
}

validateAllFiles().catch(console.error);
