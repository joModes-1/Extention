/**
 * Mock AI Validator Test - Simulates AI context without real API calls
 * This shows exactly what the AI receives when processing sliced files
 */
// Mock the logger
const mockLogger = {
    info: (...args) => console.log('[INFO]', ...args),
    warn: (...args) => console.log('[WARN]', ...args),
    error: (...args) => console.log('[ERROR]', ...args)
};
// Copy slicer functions (from orchestrator)
const SLICE_THRESHOLD_LINES = 1100;
const SLICE_SIZE_LINES = 1050;
const SLICE_OVERLAP_LINES = 50;
function sliceFileByLines(content, fileName) {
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
    const slices = [];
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
function buildSliceContext(slice, fileName, totalLines, importsContext, previousFindings) {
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
function parseImports(code) {
    const imports = new Set();
    const re = /(?:import\s+(?:[^'";]+\s+from\s+)?|import\s*\(\s*)['"]([^'"]+)['"]/g;
    let m;
    while ((m = re.exec(code)) !== null) {
        const spec = String(m[1] ?? '').trim();
        if (spec)
            imports.add(spec);
    }
    return Array.from(imports);
}
function extractSliceFindings(results) {
    if (!results?.length)
        return '';
    const allIssues = results.flatMap(r => r.issues || []);
    const findings = [];
    const critical = allIssues.filter(i => i.severity === 'critical').length;
    const major = allIssues.filter(i => i.severity === 'major').length;
    if (critical > 0)
        findings.push(`${critical} critical`);
    if (major > 0)
        findings.push(`${major} major`);
    const symbols = new Set();
    for (const issue of allIssues.slice(0, 20)) {
        const match = issue.message?.match(/(?:function|class|method)\s+['"]?([A-Za-z0-9_]+)/i);
        if (match)
            symbols.add(match[1]);
    }
    if (symbols.size > 0) {
        findings.push(`symbols: ${Array.from(symbols).slice(0, 5).join(', ')}`);
    }
    return findings.join('; ') || 'No issues';
}
// ============================================
// Mock AI Validator - Logs instead of calling AI
// ============================================
async function mockRunValidators(sliceIndex, sliceInput, context) {
    // Log what the AI would receive
    mockLogger.info(`========================================`);
    mockLogger.info(`MOCK AI VALIDATOR - SLICE ${sliceIndex + 1}`);
    mockLogger.info(`========================================`);
    // Show the first 3000 characters of what AI receives
    const preview = sliceInput.slice(0, 3000);
    mockLogger.info('\n--- AI INPUT PREVIEW (first 3000 chars) ---\n');
    console.log(preview);
    if (sliceInput.length > 3000) {
        console.log(`\n... [truncated, total length: ${sliceInput.length} chars]`);
    }
    mockLogger.info('\n--- END AI INPUT ---\n');
    // Return mock results simulating what AI might find
    const mockIssues = [
        {
            severity: Math.random() > 0.7 ? 'critical' : 'major',
            message: `Function processBatch${sliceIndex * 10 + 1} has potential performance issue`,
            line: sliceIndex * 1000 + 10,
            source: 'mock-ai-validator'
        },
        {
            severity: 'minor',
            message: `Missing JSDoc in utility function at slice ${sliceIndex + 1}`,
            line: sliceIndex * 1000 + 50,
            source: 'mock-ai-validator'
        }
    ];
    return {
        issues: mockIssues,
        metadata: {
            validatorId: 'mock-ai',
            tokensUsed: Math.floor(sliceInput.length / 4), // Rough estimate
            executionTime: 100
        }
    };
}
// ============================================
// Mock Sliced Validation Runner
// ============================================
async function mockRunSlicedValidation(content, fileName) {
    const slices = sliceFileByLines(content, fileName);
    const totalLines = content.split('\n').length;
    mockLogger.info(`File sliced into ${slices.length} slices`, {
        totalLines,
        sliceSize: SLICE_SIZE_LINES,
        threshold: SLICE_THRESHOLD_LINES
    });
    const allResults = [];
    let previousFindings = '';
    const imports = parseImports(content).slice(0, 10).join(', ');
    for (let i = 0; i < slices.length; i++) {
        const slice = slices[i];
        mockLogger.info(`\nProcessing slice ${i + 1}/${slices.length}`, {
            lines: `${slice.startLine}-${slice.endLine}`
        });
        // Build the context that AI would see
        const sliceInput = buildSliceContext(slice, fileName, totalLines, imports, previousFindings);
        // Mock run validators (logs instead of real AI)
        const sliceResults = await mockRunValidators(i, sliceInput, {});
        // Tag issues with slice info and adjust line numbers
        for (const issue of sliceResults.issues) {
            issue.metadata = {
                sliceIndex: i,
                sliceRange: `${slice.startLine}-${slice.endLine}`,
                originalLine: issue.line
            };
            // Make line numbers absolute
            issue.line += slice.startLine - 1;
        }
        allResults.push(sliceResults);
        // Update findings for next slice
        previousFindings = extractSliceFindings([sliceResults]);
        mockLogger.info(`Slice ${i + 1} complete`, {
            issuesFound: sliceResults.issues.length,
            previousFindings
        });
    }
    return allResults;
}
// ============================================
// Generate Test Content
// ============================================
function generateLargeTestFile() {
    const lines = [];
    lines.push("import { useState, useEffect } from 'react';");
    lines.push("import { logger } from './utils/logger';");
    lines.push("import { validateInput } from './utils/validation';");
    lines.push("import { fetchData } from './api/client';");
    lines.push("import { processResults } from './processors/results';");
    lines.push("");
    lines.push("export class LargeDataProcessor {");
    lines.push("  private items: any[] = [];");
    lines.push("  private config: Record<string, any> = {};");
    lines.push("");
    for (let i = 1; i <= 100; i++) {
        lines.push(`  // Method ${i}: Process batch of items`);
        lines.push(`  async processBatch${i}(items: any[]): Promise<any[]> {`);
        lines.push(`    logger.info(\`Processing batch ${i} with \${items.length} items\`);`);
        lines.push(`    const results = [];`);
        lines.push(`    for (const item of items) {`);
        lines.push(`      if (!validateInput(item)) {`);
        lines.push(`        logger.warn('Invalid item skipped', { item });`);
        lines.push(`        continue;`);
        lines.push(`      }`);
        lines.push(`      const processed = await this.transformItem(item);`);
        lines.push(`      results.push(processed);`);
        lines.push(`    }`);
        lines.push(`    return results;`);
        lines.push(`  }`);
        lines.push("");
        lines.push(`  private transformItem(item: any): any {`);
        lines.push(`    return { ...item, processed: true, timestamp: Date.now() };`);
        lines.push(`  }`);
        lines.push("");
    }
    lines.push("}");
    lines.push("");
    for (let i = 1; i <= 50; i++) {
        lines.push(`export function utility${i}(data: any): any {`);
        lines.push(`  return fetchData(data).then(processResults);`);
        lines.push(`}`);
        lines.push("");
    }
    return lines.join('\n');
}
// ============================================
// Run Mock Test
// ============================================
async function main() {
    console.log("\n" + "=".repeat(70));
    console.log("MOCK AI FILE SLICER TEST - Shows what AI receives");
    console.log("=".repeat(70));
    const testContent = generateLargeTestFile();
    const totalLines = testContent.split('\n').length;
    console.log(`\nTest file generated: ${totalLines} lines (${totalLines > 1100 ? 'WILL SLICE' : 'NO SLICE NEEDED'})`);
    console.log(`Threshold: ${SLICE_THRESHOLD_LINES} lines`);
    console.log(`Slice size: ${SLICE_SIZE_LINES} lines`);
    console.log(`Overlap: ${SLICE_OVERLAP_LINES} lines\n`);
    // Run mock sliced validation (logs AI context, no real API calls)
    const results = await mockRunSlicedValidation(testContent, 'LargeDataProcessor.ts');
    // Summary
    console.log("\n" + "=".repeat(70));
    console.log("TEST SUMMARY");
    console.log("=".repeat(70));
    console.log(`\nTotal slices processed: ${results.length}`);
    console.log(`Total mock issues found: ${results.reduce((sum, r) => sum + r.issues.length, 0)}`);
    console.log(`\nKey features demonstrated:`);
    console.log(`  1. File sliced into ${results.length} parts`);
    console.log(`  2. Each slice gets VILLA_CONTEXT_PACK header`);
    console.log(`  3. IMPORTS extracted and included in context`);
    console.log(`  4. PREVIOUS_FINDINGS carry over between slices`);
    console.log(`  5. Line numbers adjusted to absolute positions`);
    console.log(`\nNO REAL AI API CALLS WERE MADE - This was a simulation`);
    console.log("=".repeat(70));
}
main().catch(console.error);
