const fs = require('fs');
const path = require('path');

// Load environment variables
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

// Load validators
const AnthropicClaudeValidator = require('../../packages/validators/code/claude/index.js');
// const GroqLlamaValidator = require('../../packages/validators/code/groq/index.js');
const OpenAIValidator = require('../../packages/validators/code/openai/index.js');
const GeminiValidator = require('../../packages/validators/code/gemini/index.js');
const { NormalizationService } = require('./dist/reasoner');

const testFile = path.join(__dirname, '..', '..', 'test-cross-file-main.ts');

async function runAllValidators() {
  console.log('\n' + '='.repeat(100));
  console.log('🚀 COMPREHENSIVE VALIDATOR TOKEN USAGE TEST');
  console.log('='.repeat(100) + '\n');
  
  // Load test file
  const content = fs.readFileSync(testFile, 'utf-8');
  console.log('📄 Test File: test-cross-file-main.ts');
  console.log(`   Lines: ${content.split('\n').length} | Characters: ${content.length}\n`);
  
  // Build graph
  const normalizationService = new NormalizationService();
  console.log('🔨 Building program graph...');
  const programGraph = await normalizationService.buildProgramGraphFromContent(
    content,
    'test-cross-file-main.ts',
    'typescript'
  );
  
  console.log(`   Nodes: ${programGraph.nodes.length}`);
  console.log(`   Edges: ${programGraph.edges.length}`);
  console.log(`   Functions: ${programGraph.index.functions.length}\n`);

  console.log('🍰 Building LINE-RANGE slices (covering all lines)...');
  const comprehensiveSlices = normalizationService.buildLineRangeSlices(programGraph, 30);
  console.log(`   Total slices created: ${comprehensiveSlices.length}`);
  
  // Log each slice
  comprehensiveSlices.forEach((slice, i) => {
    const range = slice.authoritativeRange;
    const graph = slice.graph || {};
    console.log(`   Slice ${i + 1}: lines ${range.startLine}-${range.endLine} - ${(graph.nodes || []).length} nodes, ${(graph.edges || []).length} edges`);
  });
  console.log('');

  const context = {
    privacyMode: 'standard',
    programGraphSummary: normalizationService.buildProgramGraphSummary(programGraph),
    programGraph,
    programGraphSlices: comprehensiveSlices,
    collaborativeMode: true
  };
  
  const input = {
    content,
    fileName: 'test-cross-file-main.ts',
    language: 'typescript'
  };
  
  // Results collection
  const results = [];
  
  // 1. Test Anthropic-Claude validator (Groq-backed)
  console.log('┌' + '─'.repeat(98) + '┐');
  console.log('│ 🔵 ANTHROPIC-CLAUDE (GROQ-BACKED)                                     │');
  console.log('└' + '─'.repeat(98) + '┘');

  const claude = new AnthropicClaudeValidator();
  const start = Date.now();
  const result = await claude.validate(input, context);
  const duration = Date.now() - start;
  
  results.push({
    validator: 'anthropic-claude (groq)',
    model: result.metadata?.model || 'N/A',
    tokensUsed: result.metadata?.tokensUsed || 0,
    inputTokens: result.metadata?.inputTokens || 0,
    outputTokens: result.metadata?.outputTokens || 0,
    costEstimate: result.metadata?.costEstimate || 0,
    issuesFound: result.issues?.length || 0,
    duration: duration,
    status: result.status,
    isRealClaude: false
  });
  
  console.log(`   Status: ${result.status}`);
  console.log(`   Tokens: ${result.metadata?.tokensUsed?.toLocaleString() || 'N/A'}`);
  console.log(`   Input: ${result.metadata?.inputTokens?.toLocaleString() || 'N/A'}`);
  console.log(`   Output: ${result.metadata?.outputTokens?.toLocaleString() || 'N/A'}`);
  console.log(`   Cost: $${result.metadata?.costEstimate?.toFixed(4) || 'N/A'}`);
  console.log(`   Issues: ${result.issues?.length || 0}`);
  console.log(`   Duration: ${duration}ms\n`);

  // 2. Test openai validator (Groq-routed via OPENAI_BASE_URL)
  console.log('┌' + '─'.repeat(98) + '┐');
  console.log('│ 🟣 OPENAI (GROQ-ROUTED)                                                │');
  console.log('└' + '─'.repeat(98) + '┘');

  const openai = new OpenAIValidator();
  const startOpenAi = Date.now();
  const resultOpenAi = await openai.validate(input, context);
  const durationOpenAi = Date.now() - startOpenAi;

  results.push({
    validator: 'openai (groq)',
    model: resultOpenAi.metadata?.model || 'N/A',
    tokensUsed: resultOpenAi.metadata?.tokensUsed || 0,
    inputTokens: resultOpenAi.metadata?.inputTokens || resultOpenAi.metadata?.tokensUsed || 0,
    outputTokens: resultOpenAi.metadata?.outputTokens || 0,
    costEstimate: resultOpenAi.metadata?.costEstimate || 0,
    issuesFound: resultOpenAi.issues?.length || 0,
    duration: durationOpenAi,
    status: resultOpenAi.status,
    isRealClaude: false
  });

  console.log(`   Status: ${resultOpenAi.status}`);
  console.log(`   Tokens: ${resultOpenAi.metadata?.tokensUsed?.toLocaleString() || 'N/A'}`);
  console.log(`   Issues: ${resultOpenAi.issues?.length || 0}`);
  console.log(`   Duration: ${durationOpenAi}ms\n`);
  
  /*
  // 3. Test groq-llama-70b-alt (GROQ_MODEL_CLAUDE)
  console.log('┌' + '─'.repeat(98) + '┐');
  console.log('│ 🟢 GROQ LLAMA 70B-ALT (via GROQ_MODEL_CLAUDE)                          │');
  console.log('└' + '─'.repeat(98) + '┘');
  
  const groqAlt = new GroqLlamaValidator();
  const start1 = Date.now();
  const result1 = await groqAlt.validate(input, context);
  const duration1 = Date.now() - start1;
  
  results.push({
    validator: 'groq-llama-70b-alt',
    model: result1.metadata?.model || 'N/A',
    tokensUsed: result1.metadata?.tokensUsed || 0,
    inputTokens: result1.metadata?.tokensUsed || 0,
    outputTokens: 0,
    costEstimate: 0,
    issuesFound: result1.issues?.length || 0,
    duration: duration1,
    status: result1.status,
    isRealClaude: false
  });
  
  console.log(`   Status: ${result1.status}`);
  console.log(`   Tokens: ${result1.metadata?.tokensUsed?.toLocaleString() || 'N/A'}`);
  console.log(`   Cost: FREE (Groq)`);
  console.log(`   Issues: ${result1.issues?.length || 0}`);
  console.log(`   Duration: ${duration1}ms\n`);
  
  // 3. Test groq-llama-70b (primary)
  console.log('┌' + '─'.repeat(98) + '┐');
  console.log('│ 🟢 GROQ LLAMA 70B                                                      │');
  console.log('└' + '─'.repeat(98) + '┘');
  
  const groq70b = new GroqLlamaValidator();
  // Temporarily override model for this validator
  groq70b.model = process.env.GROQ_MODEL_PRIMARY || 'llama-3.3-70b-versatile';
  const start2 = Date.now();
  const result2 = await groq70b.validate(input, context);
  const duration2 = Date.now() - start2;
  
  results.push({
    validator: 'groq-llama-70b',
    model: groq70b.model,
    tokensUsed: result2.metadata?.tokensUsed || 0,
    inputTokens: result2.metadata?.tokensUsed || 0,
    outputTokens: 0,
    costEstimate: 0,
    issuesFound: result2.issues?.length || 0,
    duration: duration2,
    status: result2.status,
    isRealClaude: false
  });
  
  console.log(`   Status: ${result2.status}`);
  console.log(`   Tokens: ${result2.metadata?.tokensUsed?.toLocaleString() || 'N/A'}`);
  console.log(`   Cost: FREE (Groq)`);
  console.log(`   Issues: ${result2.issues?.length || 0}`);
  console.log(`   Duration: ${duration2}ms\n`);
  */
  
  // 4. Test gemini-validator (Groq-backed)
  console.log('┌' + '─'.repeat(98) + '┐');
  console.log('│ 🟡 GEMINI VALIDATOR                                                    │');
  console.log('└' + '─'.repeat(98) + '┘');

  const gemini = new GeminiValidator();
  const start3 = Date.now();
  const result3 = await gemini.validate(input, context);
  const duration3 = Date.now() - start3;
  
  results.push({
    validator: 'gemini-validator (groq)',
    model: result3.metadata?.model || 'N/A',
    tokensUsed: result3.metadata?.tokensUsed || 0,
    inputTokens: result3.metadata?.inputTokens || result3.metadata?.tokensUsed || 0,
    outputTokens: result3.metadata?.outputTokens || 0,
    costEstimate: result3.metadata?.costEstimate || 0,
    issuesFound: result3.issues?.length || 0,
    duration: duration3,
    status: result3.status,
    isRealClaude: false
  });
  
  console.log(`   Status: ${result3.status}`);
  console.log(`   Tokens: ${result3.metadata?.tokensUsed?.toLocaleString() || 'N/A'}`);
  console.log(`   Issues: ${result3.issues?.length || 0}`);
  console.log(`   Duration: ${duration3}ms\n`);
  
  /*
  // 5. Test groq-llama (tertiary/compound-beta)
  console.log('┌' + '─'.repeat(98) + '┐');
  console.log('│ 🟢 GROQ LLAMA (TERTIARY / COMPOUND-BETA)                               │');
  console.log('└' + '─'.repeat(98) + '┘');
  
  const groqTertiary = new GroqLlamaValidator();
  groqTertiary.model = process.env.GROQ_MODEL_TERTIARY || 'compound-beta';
  const start4 = Date.now();
  const result4 = await groqTertiary.validate(input, context);
  const duration4 = Date.now() - start4;
  
  results.push({
    validator: 'groq-llama (tertiary)',
    model: groqTertiary.model,
    tokensUsed: result4.metadata?.tokensUsed || 0,
    inputTokens: result4.metadata?.tokensUsed || 0,
    outputTokens: 0,
    costEstimate: 0,
    issuesFound: result4.issues?.length || 0,
    duration: duration4,
    status: result4.status,
    isRealClaude: false
  });
  
  console.log(`   Status: ${result4.status}`);
  console.log(`   Tokens: ${result4.metadata?.tokensUsed?.toLocaleString() || 'N/A'}`);
  console.log(`   Cost: FREE (Groq)`);
  console.log(`   Issues: ${result4.issues?.length || 0}`);
  console.log(`   Duration: ${duration4}ms\n`);
  */
  
  // Final Summary Table
  console.log('\n' + '='.repeat(100));
  console.log('📊 TOKEN USAGE COMPARISON TABLE');
  console.log('='.repeat(100));
  console.log('');
  
  // Print header
  console.log('┌' + '─'.repeat(98) + '┐');
  console.log('│ Validator                    │ Model                           │ Total     │ Input     │ Output    │ Cost      │ Status │');
  console.log('├' + '─'.repeat(98) + '┤');
  
  // Print rows
  let totalTokens = 0;
  let totalInput = 0;
  let totalOutput = 0;
  let totalCost = 0;
  
  for (const r of results) {
    const name = r.validator.padEnd(28).substring(0, 28);
    const model = r.model.padEnd(31).substring(0, 31);
    const tokens = r.tokensUsed.toLocaleString().padStart(9);
    const input = (r.inputTokens || 0).toLocaleString().padStart(9);
    const output = (r.outputTokens || 0).toLocaleString().padStart(9);
    const cost = `$${r.costEstimate.toFixed(4)}`.padStart(9);
    const status = r.status.padEnd(6);
    
    totalTokens += r.tokensUsed;
    totalInput += r.inputTokens || 0;
    totalOutput += r.outputTokens || 0;
    totalCost += r.costEstimate;
    
    console.log(`│ ${name} │ ${model} │ ${tokens} │ ${input} │ ${output} │ ${cost} │ ${status} │`);
  }
  
  // Print total row
  console.log('├' + '─'.repeat(98) + '┤');
  const totalTokensStr = totalTokens.toLocaleString().padStart(9);
  const totalInputStr = totalInput.toLocaleString().padStart(9);
  const totalOutputStr = totalOutput.toLocaleString().padStart(9);
  const totalCostStr = `$${totalCost.toFixed(4)}`.padStart(9);
  console.log(`│ TOTAL                        │                                 │ ${totalTokensStr} │ ${totalInputStr} │ ${totalOutputStr} │ ${totalCostStr} │        │`);
  console.log('└' + '─'.repeat(98) + '┘');
  
  console.log('\n' + '='.repeat(100));
  console.log('🔍 KEY INSIGHTS');
  console.log('='.repeat(100));
  console.log('');
  
  // Find real Claude result
  const realClaude = results.find(r => r.isRealClaude);
  if (realClaude) {
    console.log(`✅ Real Anthropic Claude used ${realClaude.tokensUsed.toLocaleString()} tokens`);
    console.log(`   - Input: ${realClaude.inputTokens.toLocaleString()} (${((realClaude.inputTokens/realClaude.tokensUsed)*100).toFixed(1)}%)`);
    console.log(`   - Output: ${realClaude.outputTokens.toLocaleString()} (${((realClaude.outputTokens/realClaude.tokensUsed)*100).toFixed(1)}%)`);
    console.log(`   - Cost: $${realClaude.costEstimate.toFixed(4)}`);
    console.log(`   - Issues found: ${realClaude.issuesFound}`);
    console.log('');
  }
  
  console.log('💰 Cost Comparison:');
  console.log(`   - Real Claude: $${(results.find(r => r.isRealClaude)?.costEstimate || 0).toFixed(4)}`);
  console.log(`   - Groq (all models): FREE`);
  console.log(`   - Gemini (if used): FREE (paid tier)`);
  console.log('');
  
  console.log('📈 Token Usage Breakdown:');
  const groqTokens = results.filter(r => !r.isRealClaude && !r.validator.includes('gemini')).reduce((a, r) => a + r.tokensUsed, 0);
  const claudeTokens = results.find(r => r.isRealClaude)?.tokensUsed || 0;
  const geminiTokens = results.find(r => r.validator.includes('gemini'))?.tokensUsed || 0;
  console.log(`   - Groq Validators: ${groqTokens.toLocaleString()} tokens (FREE)`);
  console.log(`   - Real Claude: ${claudeTokens.toLocaleString()} tokens (PAID)`);
  console.log(`   - Gemini: ${geminiTokens.toLocaleString()} tokens (FREE if using tier)`);
  console.log('');
  
  console.log('='.repeat(100));
  console.log('✅ TEST COMPLETE');
  console.log('='.repeat(100) + '\n');
}

runAllValidators().catch(err => {
  console.error('\n❌ Test failed:', err);
  process.exit(1);
});
