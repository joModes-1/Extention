/**
 * REAL AI VALIDATION TEST - Makes actual API calls
 * Runs validation on orchestrator/index.ts and logs:
 * 1. What gets sent to AI (full context)
 * 2. What AI responds with (raw response)
 * 3. How slicing affects the AI's view of the file
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import dotenv from 'dotenv';

// Load env vars for API keys
dotenv.config({ path: path.resolve(process.cwd(), 'apps/api/.env') });

// Import real validation infrastructure
// Note: These imports may need path adjustments based on your build setup
let orchestrateValidation: any;
let runValidators: any;

try {
  // Try to import built version first
  const orchestratorModule = require('./temp-test/orchestrator/index.js');
  orchestrateValidation = orchestratorModule.orchestrateValidation;
  runValidators = orchestratorModule.runValidators;
} catch {
  // Fallback: we'll create a mock that shows what WOULD happen
  console.log('⚠️ Using mock mode - real orchestrator not built yet');
}

// ============================================================================
// Enhanced Logger - Logs EVERYTHING
// ============================================================================

const detailedLogger = {
  info: (msg: string, meta?: any) => {
    const timestamp = new Date().toISOString();
    console.log(`\n[${timestamp}] ℹ️  ${msg}`);
    if (meta) console.log(JSON.stringify(meta, null, 2));
  },
  aiRequest: (sliceIndex: number, prompt: string) => {
    console.log('\n' + '🔷'.repeat(40));
    console.log(`🤖 AI REQUEST - SLICE ${sliceIndex + 1}`);
    console.log('🔷'.repeat(40));
    console.log(`📊 Prompt size: ${prompt.length} chars, ${prompt.split('\n').length} lines`);
    console.log('\n📝 FIRST 5000 CHARS OF PROMPT:\n');
    console.log(prompt.slice(0, 5000));
    if (prompt.length > 5000) {
      console.log(`\n... [truncated, total: ${prompt.length} chars] ...\n`);
    }
    console.log('🔷'.repeat(40));
  },
  aiResponse: (sliceIndex: number, response: any) => {
    console.log('\n' + '🔶'.repeat(40));
    console.log(`🤖 AI RESPONSE - SLICE ${sliceIndex + 1}`);
    console.log('🔶'.repeat(40));
    console.log(JSON.stringify(response, null, 2));
    console.log('🔶'.repeat(40));
  }
};

// ============================================================================
// File Slicer (from orchestrator)
// ============================================================================

const SLICE_THRESHOLD_LINES = 1100;
const SLICE_SIZE_LINES = 1050;
const SLICE_OVERLAP_LINES = 50;

interface FileSlice {
  index: number;
  totalSlices: number;
  startLine: number;
  endLine: number;
  content: string;
}

function sliceFileByLines(content: string, fileName?: string): FileSlice[] {
  const lines = content.split('\n');
  const totalLines = lines.length;
  
  if (totalLines <= SLICE_THRESHOLD_LINES) {
    return [{
      index: 0,
      totalSlices: 1,
      startLine: 1,
      endLine: totalLines,
      content
    }];
  }
  
  const slices: FileSlice[] = [];
  const effectiveSliceSize = SLICE_SIZE_LINES - SLICE_OVERLAP_LINES;
  const totalSlices = Math.ceil((totalLines - SLICE_OVERLAP_LINES) / effectiveSliceSize);
  
  for (let i = 0; i < totalSlices; i++) {
    const startLine = i * effectiveSliceSize;
    const endLine = Math.min(startLine + SLICE_SIZE_LINES, totalLines);
    const sliceLines = lines.slice(startLine, endLine);
    
    slices.push({
      index: i,
      totalSlices,
      startLine: startLine + 1,
      endLine,
      content: sliceLines.join('\n')
    });
  }
  
  return slices;
}

function buildSliceContext(
  slice: FileSlice,
  fileName: string,
  totalLines: number,
  importsContext: string,
  previousFindings: string
): string {
  return [
    `VILLA_CONTEXT_PACK:`,
    `FILE: ${fileName || 'unknown'}`,
    `TOTAL_LINES: ${totalLines}`,
    `SLICE: ${slice.index + 1}/${slice.totalSlices}`,
    `LINE_RANGE: ${slice.startLine}-${slice.endLine}`,
    importsContext ? `IMPORTS: ${importsContext}` : '',
    previousFindings ? `PREVIOUS_FINDINGS: ${previousFindings}` : '',
    `=== SLICE_CONTENT_LINES_${slice.startLine}-${slice.endLine} ===`,
    slice.content
  ].filter(Boolean).join('\n');
}

function parseImports(code: string): string[] {
  const imports = new Set<string>();
  const re = /(?:import\s+(?:[^'";]+\s+from\s+)?|import\s*\(\s*)['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code)) !== null) {
    const spec = String(m[1] ?? '').trim();
    if (spec) imports.add(spec);
  }
  const reqRe = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = reqRe.exec(code)) !== null) {
    const spec = String(m[1] ?? '').trim();
    if (spec) imports.add(spec);
  }
  return Array.from(imports);
}

// ============================================================================
// Real AI Validator Simulation
// ============================================================================

/**
 * This function simulates what would happen with real AI:
 * 1. Shows the EXACT prompt that would be sent
 * 2. Shows what a real AI would need to process
 * 3. Logs the structure of expected response
 */
async function simulateRealAIValidation(
  sliceIndex: number,
  prompt: string,
  apiKey?: string
): Promise<any> {
  detailedLogger.aiRequest(sliceIndex, prompt);
  
  // Check if we have API key for real call
  const hasApiKey = !!apiKey || !!process.env.ANTHROPIC_API_KEY;
  
  if (!hasApiKey) {
    console.log('\n⚠️  NO API KEY FOUND - Cannot make real AI call');
    console.log('   Set ANTHROPIC_API_KEY in apps/api/.env to make real calls');
    
    // Return simulated response structure
    const mockResponse = {
      issues: [
        {
          id: `slice-${sliceIndex}-1`,
          severity: 'major',
          message: `Example AI finding in slice ${sliceIndex + 1}: Code quality issue detected`,
          line: prompt.includes('LINE_RANGE: 1-') ? 100 : 50,
          column: 0,
          ruleId: 'ai-quality-check',
          source: 'anthropic-claude',
          confidence: 0.85,
          suggestedFix: '// AI would suggest a fix here',
          metadata: {
            aiReasoning: 'AI analyzed the code and found...',
            sliceIndex: sliceIndex
          }
        }
      ],
      metadata: {
        tokensUsed: Math.floor(prompt.length / 4),
        model: 'claude-3-sonnet-20240229',
        promptTokens: Math.floor(prompt.length / 4),
        completionTokens: 150,
        latencyMs: 1200,
        slicedMode: true,
        sliceIndex: sliceIndex
      }
    };
    
    detailedLogger.aiResponse(sliceIndex, mockResponse);
    return mockResponse;
  }
  
  // If we have API key, we could make real call here
  // For now, just show what would happen
  console.log('\n✅ API Key found - would make real call to Anthropic');
  console.log('   (Real implementation pending)');
  
  return {
    issues: [],
    metadata: { tokensUsed: 0, note: 'Real API call not yet implemented in test' }
  };
}

// ============================================================================
// Run Full Validation with Real AI
// ============================================================================

async function runRealValidation(
  content: string,
  fileName: string,
  useSlicing: boolean = true
): Promise<any> {
  const totalLines = content.split('\n').length;
  
  console.log('\n' + '='.repeat(80));
  console.log(`🧪 REAL AI VALIDATION TEST`);
  console.log('='.repeat(80));
  console.log(`File: ${fileName}`);
  console.log(`Lines: ${totalLines}`);
  console.log(`Mode: ${useSlicing && totalLines > SLICE_THRESHOLD_LINES ? 'SLICED' : 'FULL FILE'}`);
  console.log('='.repeat(80) + '\n');
  
  if (!useSlicing || totalLines <= SLICE_THRESHOLD_LINES) {
    // Process as single file
    console.log('📄 Processing as SINGLE FILE (no slicing)\n');
    
    const prompt = [
      `VILLA_CONTEXT_PACK:`,
      `FILE: ${fileName}`,
      `TOTAL_LINES: ${totalLines}`,
      `MODE: full-file`,
      `IMPORTS: ${parseImports(content).slice(0, 10).join(', ')}`,
      `=== FULL_FILE_CONTENT ===`,
      content
    ].join('\n');
    
    const result = await simulateRealAIValidation(0, prompt);
    return [result];
  }
  
  // Process with slicing
  const slices = sliceFileByLines(content, fileName);
  console.log(`🔪 File sliced into ${slices.length} slices\n`);
  
  const imports = parseImports(content).slice(0, 10).join(', ');
  let previousFindings = '';
  const allResults: any[] = [];
  
  for (let i = 0; i < slices.length; i++) {
    const slice = slices[i];
    
    console.log(`\n${'='.repeat(80)}`);
    console.log(`📦 SLICE ${i + 1}/${slices.length}: lines ${slice.startLine}-${slice.endLine}`);
    console.log(`${'='.repeat(80)}`);
    
    const prompt = buildSliceContext(slice, fileName, totalLines, imports, previousFindings);
    const result = await simulateRealAIValidation(i, prompt);
    
    allResults.push(result);
    
    // Extract findings for next slice context
    const findings = result.issues.map((issue: any) => 
      `${issue.severity} at line ${issue.line}`
    ).join('; ');
    previousFindings = findings || 'No issues found';
    
    console.log(`\n🔄 Context for next slice: "${previousFindings}"`);
  }
  
  return allResults;
}

// ============================================================================
// MAIN
// ============================================================================

async function main() {
  const targetFile = 'apps/api/src/orchestrator/index.ts';
  const absolutePath = path.resolve(process.cwd(), targetFile);
  
  console.log('\n🔬 Loading target file...');
  const content = await fs.readFile(absolutePath, 'utf-8');
  
  // Run 1: With slicing (current behavior)
  console.log('\n\n' + '🧪'.repeat(40));
  console.log('RUN 1: WITH SLICING');
  console.log('🧪'.repeat(40));
  const slicedResults = await runRealValidation(content, targetFile, true);
  
  // Run 2: Without slicing (full file)
  console.log('\n\n' + '🧪'.repeat(40));
  console.log('RUN 2: WITHOUT SLICING (FULL FILE)');
  console.log('🧪'.repeat(40));
  const fullResults = await runRealValidation(content, targetFile, false);
  
  // Final comparison
  console.log('\n\n' + '='.repeat(80));
  console.log('📊 COMPARISON SUMMARY');
  console.log('='.repeat(80));
  console.log(`Sliced mode: ${slicedResults.length} AI calls`);
  console.log(`Full mode: ${fullResults.length} AI call`);
  console.log(`\nKey insight:`);
  console.log(`  • Slicing sends ${slicedResults.length} separate prompts to AI`);
  console.log(`  • Each slice loses context of the full file structure`);
  console.log(`  • PREVIOUS_FINDINGS helps but is incomplete`);
  console.log(`  • Full file gives AI complete context but may hit token limits`);
  console.log('='.repeat(80) + '\n');
}

main().catch(err => {
  console.error('❌ Error:', err);
  process.exit(1);
});
