"use strict";
/**
 * Real File Slicer Test - Runs on orchestrator/index.ts
 * Shows EXACTLY what AI receives when processing large files
 * NO REAL AI CALLS - Only logs the context that would be sent
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const fs = __importStar(require("fs/promises"));
const path = __importStar(require("path"));
// Logger that matches the orchestrator's logger format
const logger = {
    info: (msg, meta) => {
        const timestamp = new Date().toISOString();
        console.log(`[${timestamp}] INFO: ${msg}`, meta ? JSON.stringify(meta, null, 2) : '');
    }
};
// ============================================================================
// FILE SLICER (from orchestrator/index.ts)
// ============================================================================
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
    const reqRe = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
    while ((m = reqRe.exec(code)) !== null) {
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
function shouldSliceFile(content) {
    return content.split('\n').length > SLICE_THRESHOLD_LINES;
}
// ============================================================================
// Mock AI Validator - Logs what AI would receive instead of calling real AI
// ============================================================================
async function mockRunValidators(sliceIndex, sliceInput, context) {
    const sliceSize = sliceInput.length;
    const lineCount = sliceInput.split('\n').length;
    console.log('\n' + '='.repeat(80));
    console.log(`🤖 MOCK AI VALIDATOR - SLICE ${sliceIndex + 1}`);
    console.log('='.repeat(80));
    console.log(`📊 Input stats: ${sliceSize} chars, ${lineCount} lines`);
    // Extract and show the VILLA_CONTEXT_PACK header
    const headerMatch = sliceInput.match(/(VILLA_CONTEXT_PACK:[\s\S]*?)=== SLICE_CONTENT/);
    if (headerMatch) {
        console.log('\n📦 VILLA_CONTEXT_PACK (what AI sees first):');
        console.log('-'.repeat(80));
        console.log(headerMatch[1].trim());
        console.log('-'.repeat(80));
    }
    // Show first 200 lines of actual code content
    const contentLines = sliceInput.split('\n');
    const contentStartIndex = contentLines.findIndex(l => l.startsWith('=== SLICE_CONTENT'));
    if (contentStartIndex >= 0) {
        const codeLines = contentLines.slice(contentStartIndex + 1, contentStartIndex + 21);
        console.log('\n📄 First 20 lines of code content:');
        console.log('-'.repeat(80));
        codeLines.forEach((line, i) => {
            const lineNum = contentStartIndex + i + 1;
            console.log(`${lineNum}: ${line.slice(0, 100)}${line.length > 100 ? '...' : ''}`);
        });
        console.log('-'.repeat(80));
    }
    console.log('\n✅ MOCK: Would send to AI here (NO REAL CALL MADE)');
    console.log('='.repeat(80) + '\n');
    // Return mock findings for context carryover simulation
    const mockIssues = [
        {
            severity: sliceIndex === 0 ? 'critical' : 'major',
            message: `Mock issue in slice ${sliceIndex + 1}: ${sliceIndex % 2 === 0 ? 'Security concern' : 'Performance bottleneck'}`,
            line: 10,
            source: 'mock-ai-validator'
        }
    ];
    return {
        issues: mockIssues,
        metadata: {
            validatorId: 'mock-ai',
            tokensUsed: Math.floor(sliceInput.length / 4),
            executionTime: 100
        }
    };
}
// ============================================================================
// Run Sliced Validation with Logging
// ============================================================================
async function runSlicedValidationWithLogging(validators, content, options, context, fileName) {
    const slices = sliceFileByLines(content, fileName);
    const totalLines = content.split('\n').length;
    logger.info(`File sliced into ${slices.length} slices`, {
        totalLines,
        sliceSize: SLICE_SIZE_LINES,
        threshold: SLICE_THRESHOLD_LINES,
        fileName
    });
    console.log('\n' + '='.repeat(80));
    console.log('📁 SLICING SUMMARY');
    console.log('='.repeat(80));
    console.log(`File: ${fileName}`);
    console.log(`Total lines: ${totalLines}`);
    console.log(`Threshold: ${SLICE_THRESHOLD_LINES} lines`);
    console.log(`Slices created: ${slices.length}`);
    console.log('Slice breakdown:');
    slices.forEach(s => {
        console.log(`  • Slice ${s.index + 1}: lines ${s.startLine}-${s.endLine} (${s.content.split('\n').length} lines)`);
    });
    console.log('='.repeat(80) + '\n');
    const allResults = [];
    let previousFindings = '';
    // Extract imports once for all slices
    const imports = parseImports(content).slice(0, 10).join(', ');
    console.log('📥 Extracted imports:', imports || '(none)');
    console.log('');
    for (let i = 0; i < slices.length; i++) {
        const slice = slices[i];
        logger.info(`Processing slice ${i + 1}/${slices.length}`, {
            lines: `${slice.startLine}-${slice.endLine}`
        });
        // Build context-rich input
        const sliceInput = buildSliceContext(slice, fileName || 'unknown', totalLines, imports, previousFindings);
        // Run mock validators (logs what AI receives)
        const sliceResults = await mockRunValidators(i, sliceInput, context);
        // Tag issues with slice info and adjust line numbers
        for (const issue of sliceResults.issues) {
            if (!issue.metadata)
                issue.metadata = {};
            issue.metadata.sliceIndex = i;
            issue.metadata.sliceRange = `${slice.startLine}-${slice.endLine}`;
            // Make line numbers absolute
            if (issue.range?.start?.line !== undefined) {
                issue.range.start.line += slice.startLine - 1;
            }
            if (issue.range?.end?.line !== undefined) {
                issue.range.end.line += slice.startLine - 1;
            }
        }
        allResults.push(...sliceResults.issues);
        // Update findings for next slice context
        previousFindings = extractSliceFindings([sliceResults]);
        logger.info(`Slice ${i + 1} complete`, {
            issuesFound: sliceResults.issues.length,
            previousFindings
        });
        console.log(`\n🔄 Context for next slice: "${previousFindings}"`);
        console.log('');
    }
    return allResults;
}
// ============================================================================
// MAIN - Run on orchestrator/index.ts
// ============================================================================
async function main() {
    const targetFile = 'apps/api/src/orchestrator/index.ts';
    const absolutePath = path.resolve(process.cwd(), targetFile);
    console.log('\n' + '='.repeat(80));
    console.log('🔬 REAL FILE SLICER TEST');
    console.log('Target: ' + targetFile);
    console.log('='.repeat(80) + '\n');
    try {
        // Read the actual orchestrator file
        const content = await fs.readFile(absolutePath, 'utf-8');
        const totalLines = content.split('\n').length;
        console.log(`📊 File stats:`);
        console.log(`  • Total lines: ${totalLines}`);
        console.log(`  • Total chars: ${content.length}`);
        console.log(`  • Will slice? ${shouldSliceFile(content) ? 'YES' : 'NO'} (threshold: ${SLICE_THRESHOLD_LINES})`);
        console.log('');
        if (!shouldSliceFile(content)) {
            console.log('ℹ️ File is below slicing threshold. Small file mode would be used.');
            console.log('   Villa AI would receive full file content.');
            return;
        }
        // Run the sliced validation with full logging
        const results = await runSlicedValidationWithLogging([], // No real validators
        content, { fileName: targetFile, language: 'typescript' }, { userPlan: 'pro' }, targetFile);
        // Final summary
        console.log('\n' + '='.repeat(80));
        console.log('📋 FINAL SUMMARY');
        console.log('='.repeat(80));
        console.log(`✅ Slicing complete`);
        console.log(`🎯 Total mock issues: ${results.length}`);
        console.log(`📝 Key observations:`);
        console.log(`   • Each slice gets VILLA_CONTEXT_PACK with file metadata`);
        console.log(`   • IMPORTS are extracted once and shared across slices`);
        console.log(`   • PREVIOUS_FINDINGS carry over between slices`);
        console.log(`   • Line numbers in issues are adjusted to absolute positions`);
        console.log(`   • NO REAL AI API CALLS WERE MADE - this was a simulation`);
        console.log('='.repeat(80) + '\n');
    }
    catch (error) {
        console.error('❌ Error:', error);
        process.exit(1);
    }
}
main();
