#!/usr/bin/env node
/**
 * Validate all files in packages/shared/src
 */

const fs = require('fs');
const path = require('path');

const { orchestrateValidation } = require('../../apps/api/dist/orchestrator');
const { validatorManager } = require('../../apps/api/dist/validators/manager');
const { loadValidators } = require('../../apps/api/dist/validators');

// Target directory
const targetDir = path.join(__dirname, 'src');

// Get all .ts files recursively
function getAllTsFiles(dir) {
  const files = [];
  const items = fs.readdirSync(dir);
  
  for (const item of items) {
    const fullPath = path.join(dir, item);
    const stat = fs.statSync(fullPath);
    
    if (stat.isDirectory()) {
      files.push(...getAllTsFiles(fullPath));
    } else if (item.endsWith('.ts') && !item.endsWith('.d.ts')) {
      files.push(fullPath);
    }
  }
  
  return files;
}

const files = getAllTsFiles(targetDir);

console.log('\n' + '='.repeat(80));
console.log('🤖 VALIDATING packages/shared/src');
console.log('='.repeat(80));
console.log(`\n📁 Found ${files.length} files:`);
files.forEach(f => console.log(`   - ${path.relative(targetDir, f)}`));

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
    await loadValidators();
    await validatorManager.initialize();
    console.log('✅ Validators ready\n');
  } catch (err) {
    console.log('⚠️ Init warning:', err.message);
  }

  const results = [];

  for (const filePath of files) {
    const fileName = path.basename(filePath);
    const relPath = path.relative(targetDir, filePath);
    
    console.log('\n' + '─'.repeat(80));
    console.log(`🔍 Validating: ${relPath}`);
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
        privacyMode: 'local-only', // Skip Redis cache
        enableFixEngine: false,
        collaborativeMode: false,
        userId: 'test-user',
        userPlan: 'pro',
        mode: 'sync',
        skipCache: true,
        chunkedMode: false
      });

      const duration = Date.now() - startTime;
      const issueCount = result.issues?.length || 0;

      console.log(`\n⏱️  Duration: ${duration}ms`);
      console.log(`   Issues: ${issueCount}`);

      if (result.issues?.length > 0) {
        console.log('\n   🐛 Issues:');
        result.issues.forEach((issue, idx) => {
          console.log(`      ${idx + 1}. [${issue.severity?.toUpperCase()}] ${issue.message.substring(0, 100)}${issue.message.length > 100 ? '...' : ''}`);
          console.log(`         Source: ${issue.source}, Line: ${issue.range?.startLine}`);
        });
      } else {
        console.log('   ✅ No issues');
      }

      results.push({ file: relPath, duration, issues: issueCount });

    } catch (error) {
      console.error(`\n❌ Error: ${error.message}`);
      results.push({ file: relPath, error: error.message });
    }
  }

  // Final summary
  console.log('\n' + '='.repeat(80));
  console.log('📊 FINAL SUMMARY');
  console.log('='.repeat(80));
  console.log(`\n   Files Validated: ${results.length}`);
  console.log(`   Total Issues: ${results.reduce((sum, r) => sum + (r.issues || 0), 0)}`);
  console.log(`   Files with No Issues: ${results.filter(r => !r.error && r.issues === 0).length}`);
  
  results.forEach(r => {
    if (r.error) {
      console.log(`   ❌ ${r.file}: ERROR - ${r.error}`);
    } else if (r.issues === 0) {
      console.log(`   ✅ ${r.file}: No issues (${r.duration}ms)`);
    } else {
      console.log(`   ⚠️  ${r.file}: ${r.issues} issues (${r.duration}ms)`);
    }
  });

  console.log('\n✅ VALIDATION COMPLETE\n');
}

validateAllFiles().catch(console.error);
