/**
 * Multi-file validation script
 * Analyzes related files together to catch architectural and flow issues
 */

const path = require('path');
const fs = require('fs');
const { orchestrateValidation } = require('./dist/orchestrator');

// Load environment
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const { connectRedis } = require('./dist/config/redis');
const { validatorManager } = require('./dist/validators/manager');
const { loadValidators } = require('./dist/validators');

// Files to analyze together (related components)
const fileSets = {
  'graph-system': [
    'packages/shared/src/resilience/retryManager.ts',
    'packages/shared/src/monitoring/performanceMonitor.ts'
  ],
  'orchestrator-core': [
    'apps/api/src/orchestrator/index.ts',
    'apps/api/src/orchestrator/runner.ts',
    'apps/api/src/orchestrator/merger.ts'
  ],
  'reasoner-system': [
    'apps/api/src/reasoner/normalizationService.ts',
    'apps/api/src/reasoner/aiReasoningService.ts'
  ]
};

async function validateMultipleFiles(filePaths) {
  console.log(`\n🔍 Multi-File Validation: ${filePaths.length} files`);
  console.log('─'.repeat(70));
  
  const startTime = Date.now();

  // Initialize (match validate-file.js)
  console.log('\n🔧 Initializing...');
  try {
    await connectRedis();
    await loadValidators();
    await validatorManager.initialize();
    console.log('✅ Validators ready\n');
  } catch (err) {
    console.log('⚠️ Init warning:', err.message);
  }
  
  // Read all files - handle paths from workspace root
  const files = [];
  for (const filePath of filePaths) {
    // Try resolving from workspace root first, then from current dir
    let fullPath = path.resolve('..', '..', filePath); // From apps/api to workspace root
    if (!fs.existsSync(fullPath)) {
      fullPath = path.resolve(filePath);
    }
    
    if (!fs.existsSync(fullPath)) {
      console.log(`⚠️  File not found: ${filePath}`);
      continue;
    }
    
    const content = fs.readFileSync(fullPath, 'utf-8');
    const ext = path.extname(filePath).slice(1).toLowerCase();
    const language = ext === 'ts' || ext === 'tsx'
      ? 'typescript'
      : (ext === 'js' || ext === 'jsx' || ext === 'mjs' || ext === 'cjs')
        ? 'javascript'
        : ext;
    files.push({
      path: filePath,
      fullPath,
      content,
      language,
      fileName: path.basename(filePath)
    });
  }
  
  if (files.length === 0) {
    console.log('❌ No valid files to validate');
    return;
  }
  
  // Build multi-file context
  const combinedContent = files.map(f => 
    `// === FILE: ${f.fileName} ===\n${f.content}`
  ).join('\n\n');
  
  const totalSize = combinedContent.length;
  console.log(`📁 Files: ${files.map(f => f.fileName).join(', ')}`);
  console.log(`📊 Combined size: ${totalSize} chars (${Math.round(totalSize/4)} tokens est.)`);
  
  try {
    const result = await orchestrateValidation({
      language: files[0].language || 'typescript',
      fileName: `multi-file-${files.length}-files.ts`,
      content: combinedContent,
      mode: 'sync',
      skipCache: true,
      chunkedMode: false,
      layeredMode: false,
      privacyMode: 'third-party-allowed', // Allow AI validators to run
      enableFixEngine: false,
      collaborativeMode: true,
      userId: 'test-user',
      userPlan: 'pro',
      multiFileMode: true, // Enable cross-file analysis
      fileList: files.map(f => ({ path: f.path, name: f.fileName, content: f.content })) // Pass contents for per-file validation
    });
    
    const duration = Date.now() - startTime;
    const issueCount = result.issues?.length || 0;
    
    console.log(`\n⏱️  Duration: ${duration}ms`);
    console.log(`   Issues: ${issueCount}`);
    
    if (result.issues?.length > 0) {
      console.log('\n   🐛 Issues (with cross-file context):');
      result.issues.forEach((issue, idx) => {
        const consensus = issue.metadata?.consensus;
        const consensusCount = issue.metadata?.consensusCount;
        const totalValidators = issue.metadata?.totalValidators;
        
        let consensusStr = '';
        if (consensus === true) {
          consensusStr = ` [✅ Consensus: ${consensusCount}/${totalValidators}]`;
        } else if (consensus === false) {
          consensusStr = ` [⚠️ No consensus: ${consensusCount}/${totalValidators}]`;
        }
        
        console.log(`      ${idx + 1}. [${issue.severity?.toUpperCase()}] ${issue.message?.substring(0, 100)}${issue.message?.length > 100 ? '...' : ''}${consensusStr}`);
        console.log(`         Source: ${issue.source}, Line: ${issue.range?.startLine}, Confidence: ${issue.confidence}`);
        
        // Show which file the issue is in
        if (issue.metadata?.fileName) {
          console.log(`         📄 File: ${issue.metadata.fileName}`);
        }
      });
    } else {
      console.log('\n   ✅ No issues found');
    }
    
    // Show token usage
    if (result.stats) {
      console.log('\n📊 Stats:');
      console.log(`   Validators Run: ${result.stats.validatorsRun?.join(', ')}`);
      console.log(`   AI Calls: ${result.stats.aiCalls}`);
      console.log(`   Tokens Used: ${result.stats.totalTokensUsed}`);
      console.log(`   Cost Estimate: $${result.stats.costEstimate?.toFixed(4)}`);
    }
    
    console.log('\n✅ MULTI-FILE VALIDATION COMPLETE\n');
    
  } catch (error) {
    console.error(`\n❌ Error: ${error.message}`);
    console.error(error.stack);
  }
}

// Get command line arguments
const args = process.argv.slice(2);

if (args.length === 0) {
  console.log('Usage: node validate-multi-files.js <file1> <file2> ... [fileN]');
  console.log('   or: node validate-multi-files.js --set <set-name>');
  console.log('\nAvailable sets:');
  Object.keys(fileSets).forEach(key => {
    console.log(`  ${key}: ${fileSets[key].join(', ')}`);
  });
  process.exit(1);
}

// Handle --set flag
if (args[0] === '--set') {
  const setName = args[1];
  if (!fileSets[setName]) {
    console.error(`❌ Unknown set: ${setName}`);
    console.log('Available sets:', Object.keys(fileSets).join(', '));
    process.exit(1);
  }
  validateMultipleFiles(fileSets[setName]).catch(console.error);
} else {
  // Validate provided files
  validateMultipleFiles(args).catch(console.error);
}
