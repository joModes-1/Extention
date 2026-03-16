/**
 * Test: File Slicer for Large Files
 * Generates a large TypeScript file (>1100 lines) to trigger slicing
 */

// Import the slicer functions (we'll copy them here for testing)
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
  return Array.from(imports);
}

function shouldSliceFile(content: string): boolean {
  return content.split('\n').length > SLICE_THRESHOLD_LINES;
}

// ============================================
// Generate a large test file (>1100 lines)
// ============================================
function generateLargeTestFile(): string {
  const lines: string[] = [];
  
  // Add imports at the top
  lines.push("import { useState, useEffect } from 'react';");
  lines.push("import { logger } from './utils/logger';");
  lines.push("import { validateInput } from './utils/validation';");
  lines.push("import { fetchData } from './api/client';");
  lines.push("import { processResults } from './processors/results';");
  lines.push("");
  
  // Add a class declaration
  lines.push("export class LargeDataProcessor {");
  lines.push("  private items: any[] = [];");
  lines.push("  private config: Record<string, any> = {};");
  lines.push("");
  
  // Generate many methods to reach >1100 lines
  for (let i = 1; i <= 100; i++) {
    lines.push(`  // Method ${i}: Process batch of items`);
    lines.push(`  async processBatch${i}(items: any[]): Promise<any[]> {`);
    lines.push(`    logger.info(\`Processing batch ${i} with \${items.length} items\`);`);
    lines.push(`    const results = [];`);
    lines.push(`    for (const item of items) {`);
    lines.push(`      // Validate the item`);
    lines.push(`      if (!validateInput(item)) {`);
    lines.push(`        logger.warn('Invalid item skipped', { item });`);
    lines.push(`        continue;`);
    lines.push(`      }`);
    lines.push(`      // Process the item`);
    lines.push(`      const processed = await this.transformItem(item);`);
    lines.push(`      results.push(processed);`);
    lines.push(`    }`);
    lines.push(`    return results;`);
    lines.push(`  }`);
    lines.push("");
    
    // Add helper method
    lines.push(`  private transformItem(item: any): any {`);
    lines.push(`    return {`);
    lines.push(`      ...item,`);
    lines.push(`      processed: true,`);
    lines.push(`      timestamp: Date.now(),`);
    lines.push(`    };`);
    lines.push(`  }`);
    lines.push("");
  }
  
  // Close class
  lines.push("}");
  lines.push("");
  
  // Add more utility functions
  for (let i = 1; i <= 50; i++) {
    lines.push(`// Utility function ${i}`);
    lines.push(`export function utility${i}(data: any): any {`);
    lines.push(`  return fetchData(data).then(processResults);`);
    lines.push(`}`);
    lines.push("");
  }
  
  return lines.join('\n');
}

// ============================================
// Test the slicer
// ============================================
console.log("=".repeat(60));
console.log("FILE SLICER TEST");
console.log("=".repeat(60));

const testContent = generateLargeTestFile();
const totalLines = testContent.split('\n').length;

console.log(`\nGenerated test file: ${totalLines} lines`);
console.log(`Should slice? ${shouldSliceFile(testContent)}`);
console.log(`Threshold: ${SLICE_THRESHOLD_LINES} lines`);

// Slice the file
const slices = sliceFileByLines(testContent, 'LargeDataProcessor.ts');

console.log(`\nTotal slices: ${slices.length}`);
console.log("Slice breakdown:");
slices.forEach(slice => {
  console.log(`  Slice ${slice.index + 1}: lines ${slice.startLine}-${slice.endLine} (${slice.content.split('\n').length} lines)`);
});

// Show context that AI would receive for first slice
console.log("\n" + "=".repeat(60));
console.log("AI CONTEXT - SLICE 1 (First slice, no previous findings)");
console.log("=".repeat(60));

const imports = parseImports(testContent).slice(0, 10).join(', ');
const firstSliceContext = buildSliceContext(
  slices[0],
  'LargeDataProcessor.ts',
  totalLines,
  imports,
  '' // No previous findings for first slice
);

// Show first 2000 chars of context
console.log(firstSliceContext.slice(0, 2000));
console.log("\n... [truncated for display]");

// Show context for middle slice with previous findings
if (slices.length > 1) {
  console.log("\n" + "=".repeat(60));
  console.log("AI CONTEXT - SLICE 2 (With previous findings carryover)");
  console.log("=".repeat(60));
  
  const mockPreviousFindings = "2 critical; 5 major; symbols: processBatch1, transformItem";
  const secondSliceContext = buildSliceContext(
    slices[1],
    'LargeDataProcessor.ts',
    totalLines,
    imports,
    mockPreviousFindings
  );
  
  // Show header portion
  const headerEnd = secondSliceContext.indexOf('=== SLICE_CONTENT');
  console.log(secondSliceContext.slice(0, Math.min(headerEnd + 100, 2000)));
  console.log("\n... [content truncated for display]");
}

// Show context for last slice
if (slices.length > 2) {
  console.log("\n" + "=".repeat(60));
  console.log(`AI CONTEXT - SLICE ${slices.length} (Final slice)`);
  console.log("=".repeat(60));
  
  const lastSlice = slices[slices.length - 1];
  const mockCumulativeFindings = "3 critical; 8 major; symbols: processBatch1, processBatch50, transformItem, utility25";
  const lastSliceContext = buildSliceContext(
    lastSlice,
    'LargeDataProcessor.ts',
    totalLines,
    imports,
    mockCumulativeFindings
  );
  
  const headerEnd = lastSliceContext.indexOf('=== SLICE_CONTENT');
  console.log(lastSliceContext.slice(0, Math.min(headerEnd + 100, 2000)));
  console.log("\n... [content truncated for display]");
}

console.log("\n" + "=".repeat(60));
console.log("TEST COMPLETE");
console.log("=".repeat(60));
console.log(`\nSummary:`);
console.log(`- File: LargeDataProcessor.ts`);
console.log(`- Total lines: ${totalLines}`);
console.log(`- Slices created: ${slices.length}`);
console.log(`- Lines per slice: ~${SLICE_SIZE_LINES}`);
console.log(`- Overlap: ${SLICE_OVERLAP_LINES} lines`);
console.log(`- Context carryover: Previous findings passed to next slice`);
