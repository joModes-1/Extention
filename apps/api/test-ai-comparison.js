const fs = require('fs');
const path = require('path');

// Load environment variables
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

async function compareAIValidators() {
  console.log('\n' + '='.repeat(100));
  console.log('🔍 AI VALIDATOR ISSUE ANALYSIS - GROQ vs CLAUDE');
  console.log('='.repeat(100) + '\n');
  
  // Load test file
  const testFile = path.join(__dirname, '..', '..', 'test-comprehensive-errors.ts');
  const content = fs.readFileSync(testFile, 'utf-8');
  
  console.log('📄 Analyzing: test-comprehensive-errors.ts');
  console.log(`   Lines: ${content.split('\n').length}\n`);
  
  // Build context
  const { NormalizationService } = require('./dist/reasoner');
  const normalizationService = new NormalizationService();
  
  const programGraph = await normalizationService.buildProgramGraphFromContent(
    content,
    'test-comprehensive-errors.ts',
    'typescript'
  );
  
  const slices = normalizationService.buildLineRangeSlices(programGraph, 30);
  
  const context = {
    privacyMode: 'standard',
    programGraphSummary: normalizationService.buildProgramGraphSummary(programGraph),
    programGraph,
    programGraphSlices: slices,
    collaborativeMode: true
  };
  
  const input = {
    content,
    fileName: 'test-comprehensive-errors.ts',
    language: 'typescript'
  };
  
  const results = {
    claude: null,
    groq: null
  };
  
  // Run Claude
  if (process.env.ANTHROPIC_API_KEY) {
    console.log('🧠 Testing Anthropic Claude...\n');
    const AnthropicClaudeValidator = require('../../packages/validators/code/claude/index.js');
    const claude = new AnthropicClaudeValidator();
    results.claude = await claude.validate(input, context);
  }
  
  // Run Groq
  if (process.env.GROQ_API_KEY) {
    console.log('⚡ Testing Groq (Llama 3.3 70B)...\n');
    const OpenAIGPTValidator = require('../../packages/validators/code/openai/index.js');
    const groq = new OpenAIGPTValidator({
      apiKey: process.env.GROQ_API_KEY,
      model: 'llama-3.3-70b-versatile',
      baseURL: 'https://api.groq.com/openai/v1',
      maxTokens: 2000,
      temperature: 0.3
    });
    results.groq = await groq.validate(input, context);
  }
  
  // Analysis
  console.log('\n' + '='.repeat(100));
  console.log('📊 DETAILED ISSUE COMPARISON');
  console.log('='.repeat(100) + '\n');
  
  // Known real issues in the file:
  const knownIssues = [
    { line: 9, type: 'Type mismatch', severity: 'major', real: true },
    { line: 10, type: 'Type mismatch', severity: 'major', real: true },
    { line: 18, type: 'Wrong type in interface', severity: 'major', real: true },
    { line: 19, type: 'Missing property', severity: 'major', real: true },
    { line: 23, type: 'Var usage', severity: 'minor', real: true },
    { line: 24, type: 'Unused function', severity: 'minor', real: true },
    { line: 30, type: 'Division by zero risk', severity: 'critical', real: true },
    { line: 33, type: 'Division by zero', severity: 'critical', real: true },
    { line: 37, type: 'SQL injection', severity: 'critical', real: true },
    { line: 40, type: 'Deeply nested if-else', severity: 'minor', real: true },
    { line: 57, type: 'Memory leak', severity: 'critical', real: true },
    { line: 61, type: 'No error handling in async', severity: 'major', real: true },
    { line: 64, type: 'No null checks', severity: 'major', real: true },
    { line: 68, type: 'Import error', severity: 'major', real: true },
    { line: 72, type: 'Inefficient loop', severity: 'minor', real: true },
    { line: 82, type: 'Logic error (should be >=)', severity: 'minor', real: true },
    { line: 86, type: 'Unused import', severity: 'minor', real: true },
    { line: 87, type: 'Unused import', severity: 'minor', real: true },
    { line: 95, type: 'Hardcoded API key', severity: 'critical', real: true },
    { line: 96, type: 'Hardcoded password', severity: 'critical', real: true },
    { line: 102, type: 'Empty catch block', severity: 'minor', real: true },
    { line: 110, type: 'Missing dependency array', severity: 'major', real: true }
  ];
  
  console.log('✅ KNOWN REAL ISSUES IN FILE:');
  console.log(`   Total: ${knownIssues.length} issues\n`);
  
  // Claude Analysis
  if (results.claude) {
    console.log('\n🔵 CLAUDE ANALYSIS:');
    console.log(`   Found: ${results.claude.issues?.length || 0} issues`);
    console.log(`   Status: ${results.claude.status}`);
    console.log(`   Tokens: ${results.claude.metadata?.tokensUsed?.toLocaleString() || 'N/A'}`);
    console.log(`   Duration: ${results.claude.metadata?.executionTime}ms\n`);
    
    console.log('   Issues detected:');
    results.claude.issues?.forEach((issue, i) => {
      const isReal = knownIssues.some(k => 
        Math.abs(k.line - issue.range?.startLine) <= 3
      );
      const hallucination = !isReal ? '⚠️ POSSIBLE HALLUCINATION' : '✅ REAL';
      console.log(`   ${i + 1}. [${issue.severity?.toUpperCase()}] Line ${issue.range?.startLine}: ${issue.message?.substring(0, 60)}... ${hallucination}`);
    });
  }
  
  // Groq Analysis
  if (results.groq) {
    console.log('\n🟢 GROQ ANALYSIS:');
    console.log(`   Found: ${results.groq.issues?.length || 0} issues`);
    console.log(`   Status: ${results.groq.status}`);
    console.log(`   Tokens: ${results.groq.metadata?.tokensUsed?.toLocaleString() || 'N/A'}`);
    console.log(`   Duration: ${results.groq.metadata?.executionTime}ms\n`);
    
    console.log('   Issues detected:');
    results.groq.issues?.forEach((issue, i) => {
      const isReal = knownIssues.some(k => 
        Math.abs(k.line - issue.range?.startLine) <= 3
      );
      const hallucination = !isReal ? '⚠️ POSSIBLE HALLUCINATION' : '✅ REAL';
      console.log(`   ${i + 1}. [${issue.severity?.toUpperCase()}] Line ${issue.range?.startLine}: ${issue.message?.substring(0, 60)}... ${hallucination}`);
    });
  }
  
  // Cross-validation
  console.log('\n' + '='.repeat(100));
  console.log('🎯 CROSS-VALIDATION ANALYSIS');
  console.log('='.repeat(100) + '\n');
  
  if (results.claude && results.groq) {
    const claudeLines = new Set(results.claude.issues?.map(i => i.range?.startLine));
    const groqLines = new Set(results.groq.issues?.map(i => i.range?.startLine));
    
    // Issues both found (consensus = likely real)
    const consensus = [...claudeLines].filter(line => groqLines.has(line));
    
    // Issues only Claude found
    const claudeOnly = [...claudeLines].filter(line => !groqLines.has(line));
    
    // Issues only Groq found
    const groqOnly = [...groqLines].filter(line => !claudeLines.has(line));
    
    console.log(`✅ CONSENSUS (Both found): ${consensus.length} issues`);
    consensus.forEach(line => console.log(`   - Line ${line}`));
    
    console.log(`\n🔵 CLAUDE ONLY: ${claudeOnly.length} issues`);
    claudeOnly.forEach(line => console.log(`   - Line ${line}`));
    
    console.log(`\n🟢 GROQ ONLY: ${groqOnly.length} issues`);
    groqOnly.forEach(line => console.log(`   - Line ${line}`));
    
    // Hallucination analysis
    console.log('\n📊 HALLUCINATION ANALYSIS:');
    const claudeReal = results.claude.issues?.filter(i => 
      knownIssues.some(k => Math.abs(k.line - i.range?.startLine) <= 3)
    ).length || 0;
    const groqReal = results.groq.issues?.filter(i => 
      knownIssues.some(k => Math.abs(k.line - i.range?.startLine) <= 3)
    ).length || 0;
    
    console.log(`   Claude: ${claudeReal}/${results.claude.issues?.length || 0} real issues (${((claudeReal/(results.claude.issues?.length||1))*100).toFixed(1)}%)`);
    console.log(`   Groq:   ${groqReal}/${results.groq.issues?.length || 0} real issues (${((groqReal/(results.groq.issues?.length||1))*100).toFixed(1)}%)`);
    
    // Performance comparison
    console.log('\n⚡ PERFORMANCE COMPARISON:');
    console.log(`   Speed: Groq is ${(results.claude.metadata?.executionTime / results.groq.metadata?.executionTime).toFixed(1)}x faster`);
    console.log(`   Tokens: Claude uses ${results.claude.metadata?.tokensUsed} vs Groq ${results.groq.metadata?.tokensUsed}`);
    console.log(`   Cost: Claude $${((results.claude.metadata?.tokensUsed || 0) * 0.00001).toFixed(4)} vs Groq FREE`);
    
    // Overall winner
    console.log('\n🏆 OVERALL WINNER:');
    if (groqReal >= claudeReal && results.groq.metadata?.executionTime < results.claude.metadata?.executionTime) {
      console.log('   🟢 GROQ wins - Same/better accuracy, 5x+ faster, FREE');
    } else if (claudeReal > groqReal) {
      console.log('   🔵 CLAUDE wins - Better accuracy despite cost');
    } else {
      console.log('   🤝 TIE - Both have tradeoffs');
    }
  }
  
  console.log('\n' + '='.repeat(100) + '\n');
}

compareAIValidators().catch(err => {
  console.error('\n❌ Analysis failed:', err);
  process.exit(1);
});
