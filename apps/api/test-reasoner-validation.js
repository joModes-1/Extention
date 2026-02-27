const fs = require('fs');
const path = require('path');

// Load environment variables
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

// Load validators
const { AnthropicClaudeValidator, GroqMixtralValidator } = require('../../packages/validators/code/claude/index.js');
const GroqLlamaValidator = require('../../packages/validators/code/groq/index.js');
const GeminiValidator = require('../../packages/validators/code/gemini/index.js');

const REASONER_DIR = path.join(__dirname, 'src', 'reasoner');

async function runMultiFileValidation() {
  console.log('\n' + '='.repeat(100));
  console.log('🚀 MULTI-FILE REASONER FOLDER VALIDATION');
  console.log('='.repeat(100) + '\n');

  // Load all 3 reasoner files
  const files = [
    { name: 'index.ts', path: path.join(REASONER_DIR, 'index.ts') },
    { name: 'aiReasoningService.ts', path: path.join(REASONER_DIR, 'aiReasoningService.ts') },
    { name: 'normalizationService.ts', path: path.join(REASONER_DIR, 'normalizationService.ts') }
  ];

  console.log('📁 Files to validate:');
  const fileContents = {};
  let totalLines = 0;

  for (const file of files) {
    const content = fs.readFileSync(file.path, 'utf-8');
    const lines = content.split('\n').length;
    totalLines += lines;
    fileContents[file.name] = content;
    console.log(`   • ${file.name}: ${(content.length / 1024).toFixed(1)}KB, ${lines} lines`);
  }
  console.log(`   TOTAL: ${files.length} files, ${totalLines} lines\n`);

  // Combine files into slices (50 lines per slice across all files)
  const allSlices = [];
  const linesPerSlice = 50;

  for (const file of files) {
    const content = fileContents[file.name];
    const lines = content.split('\n');
    const numSlices = Math.ceil(lines.length / linesPerSlice);

    for (let i = 0; i < numSlices; i++) {
      const startLine = i * linesPerSlice + 1;
      const endLine = Math.min((i + 1) * linesPerSlice, lines.length);
      const sliceCode = lines.slice(startLine - 1, endLine).join('\n');

      // Extract nodes (functions, classes, etc.)
      const nodes = [];
      const edges = [];

      // Simple extraction
      const lines_in_slice = sliceCode.split('\n');
      lines_in_slice.forEach((line, lineIdx) => {
        // Functions
        const funcMatch = line.match(/(?:function|async\s+function)\s+(\w+)/);
        if (funcMatch) {
          nodes.push({
            id: `${file.name}_L${startLine + lineIdx}`,
            name: funcMatch[1],
            kind: 'function',
            range: { startLine: startLine + lineIdx, endLine: startLine + lineIdx }
          });
        }

        // Methods
        const methodMatch = line.match(/(?:public|private|async)?\s*(\w+)\s*\([^)]*\)\s*{/);
        if (methodMatch && !line.includes('if') && !line.includes('while') && !line.includes('for')) {
          nodes.push({
            id: `${file.name}_L${startLine + lineIdx}_method`,
            name: methodMatch[1],
            kind: 'method',
            range: { startLine: startLine + lineIdx, endLine: startLine + lineIdx }
          });
        }

        // Classes
        const classMatch = line.match(/class\s+(\w+)/);
        if (classMatch) {
          nodes.push({
            id: `${file.name}_L${startLine + lineIdx}_class`,
            name: classMatch[1],
            kind: 'class',
            range: { startLine: startLine + lineIdx, endLine: startLine + lineIdx }
          });
        }

        // Imports (cross-file connections)
        const importMatch = line.match(/import.*from\s+['"]([^'"]+)['"]/);
        if (importMatch) {
          edges.push({
            id: `${file.name}_L${startLine + lineIdx}_import`,
            from: `${file.name}_slice${i}`,
            to: importMatch[1],
            kind: 'import',
            range: { startLine: startLine + lineIdx, endLine: startLine + lineIdx }
          });
        }
      });

      allSlices.push({
        sliceId: `${file.name}_slice_${i}`,
        fileName: file.name,
        authoritativeRange: { startLine, endLine, startCol: 1, endCol: 1 },
        graph: { nodes, edges },
        code: sliceCode
      });
    }
  }

  console.log(`🍰 Created ${allSlices.length} slices total\n`);

  // Show cross-file connectivity
  console.log('🔗 CROSS-FILE CONNECTIVITY:');
  const importEdges = allSlices.flatMap(s => s.graph.edges.filter(e => e.kind === 'import'));
  if (importEdges.length > 0) {
    importEdges.forEach(edge => {
      console.log(`   ${edge.from} → ${edge.to}`);
    });
  } else {
    console.log('   (No cross-file imports detected in slices)');
  }
  console.log();

  // Group slices by file for display
  files.forEach(file => {
    const fileSlices = allSlices.filter(s => s.fileName === file.name);
    console.log(`   ${file.name}: ${fileSlices.length} slices`);
    fileSlices.forEach((slice, i) => {
      console.log(`      Slice ${i + 1}: lines ${slice.authoritativeRange.startLine}-${slice.authoritativeRange.endLine} (${slice.graph.nodes.length} nodes)`);
    });
  });
  console.log('');

  // Setup context for validation
  const context = {
    privacyMode: 'standard',
    programGraphSummary: {
      fileCount: files.length,
      totalSlices: allSlices.length,
      totalNodes: allSlices.reduce((sum, s) => sum + s.graph.nodes.length, 0),
      totalEdges: allSlices.reduce((sum, s) => sum + s.graph.edges.length, 0),
      lineCount: totalLines,
      isMultiFile: true
    },
    programGraphSlices: allSlices,
    collaborativeMode: true
  };

  const input = {
    content: '// Multi-file validation of reasoner folder',
    fileName: 'reasoner-folder',
    language: 'typescript'
  };

  // Run validators
  const validators = [
    { name: '🔵 REAL ANTHROPIC CLAUDE', validator: new AnthropicClaudeValidator(), envVar: 'ANTHROPIC_API_KEY' },
    { name: '🟢 GROQ LLAMA 70B-ALT', validator: new GroqMixtralValidator({ model: 'llama-3.3-70b-versatile' }), envVar: 'GROQ_API_KEY' },
    { name: '🟢 GROQ LLAMA 70B', validator: new GroqLlamaValidator({ model: 'llama-3.3-70b-versatile' }), envVar: 'GROQ_API_KEY' },
    { name: '🟢 GROQ LLAMA (TERTIARY)', validator: new GroqLlamaValidator({ model: 'compound-beta' }), envVar: 'GROQ_API_KEY' },
    { name: '🟡 GEMINI VALIDATOR', validator: new GeminiValidator(), envVar: 'GEMINI_API_KEY' }
  ];

  const results = [];

  for (const { name, validator, envVar } of validators) {
    console.log('\n' + '─'.repeat(80));
    console.log(`${name}`);
    console.log('─'.repeat(80));

    // Check if API key is set
    if (!process.env[envVar] || process.env[envVar].includes('your_')) {
      console.log(`   ⚠️  ${envVar} not set - skipping`);
      continue;
    }

    try {
      const startTime = Date.now();
      const result = await validator.validate(input, context);
      const duration = Date.now() - startTime;

      console.log(`   Status: ${result.status || 'succeeded'}`);
      console.log(`   Issues: ${result.issues?.length || 0}`);
      console.log(`   Tokens: ${result.metadata?.tokensUsed || 0}`);
      console.log(`   Batches: ${result.metadata?.batchCount || 1}`);
      console.log(`   Duration: ${duration}ms`);

      if (result.issues && result.issues.length > 0) {
        console.log(`\n   📋 Top issues:`);
        result.issues.slice(0, 5).forEach((issue, i) => {
          const msg = issue.message?.substring(0, 60) || 'No message';
          console.log(`      ${i + 1}. [${issue.severity?.toUpperCase()}] ${msg}...`);
        });
      }

      results.push({ name, result, duration });

    } catch (error) {
      console.error(`   ❌ Error: ${error.message}`);
    }
  }

  // Summary table
  console.log('\n' + '='.repeat(100));
  console.log('📊 MULTI-FILE VALIDATION SUMMARY');
  console.log('='.repeat(100));
  console.log();
  console.log('Files analyzed:');
  files.forEach(f => {
    const slices = allSlices.filter(s => s.fileName === f.name).length;
    console.log(`   • ${f.name}: ${slices} slices`);
  });
  console.log();
  console.log('Validator results:');
  console.log('┌─────────────────────────────────┬────────┬─────────┬─────────┬────────────┐');
  console.log('│ Validator                       │ Issues │ Tokens  │ Batches │ Duration   │');
  console.log('├─────────────────────────────────┼────────┼─────────┼─────────┼────────────┤');

  let totalIssues = 0;
  let totalTokens = 0;

  for (const { name, result, duration } of results) {
    const shortName = name.replace(/[🔵🟢🟡]/g, '').trim().substring(0, 31).padEnd(31);
    const issues = result.issues?.length || 0;
    const tokens = result.metadata?.tokensUsed || 0;
    const batches = result.metadata?.batchCount || 1;
    totalIssues += issues;
    totalTokens += tokens;
    console.log(`│ ${shortName} │ ${String(issues).padStart(6)} │ ${String(tokens).padStart(7)} │ ${String(batches).padStart(7)} │ ${String(duration).padStart(7)}ms │`);
  }

  console.log('├─────────────────────────────────┼────────┼─────────┼─────────┼────────────┤');
  console.log(`│ TOTAL                           │ ${String(totalIssues).padStart(6)} │ ${String(totalTokens).padStart(7)} │         │            │`);
  console.log('└─────────────────────────────────┴────────┴─────────┴─────────┴────────────┘');
  console.log();
  console.log('✅ Multi-file validation complete!');
  console.log();
}

runMultiFileValidation().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
