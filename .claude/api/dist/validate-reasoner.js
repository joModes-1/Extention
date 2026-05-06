"use strict";
/**
 * Validate the reasoner folder autonomously
 * AI has access to ALL files in the folder and reasons across them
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
const orchestrator_1 = require("./orchestrator");
const types_1 = require("@ai-validator/shared/types");
const path = __importStar(require("path"));
const fs = __importStar(require("fs/promises"));
async function validateReasonerFolder() {
    console.log('🧠 Validating Reasoner Folder (Multi-File Mode)\n');
    console.log('💡 AI has access to ALL files and can reason across them\n');
    const reasonerPath = path.resolve(__dirname, 'reasoner');
    // Get all TypeScript files in reasoner folder
    const entries = await fs.readdir(reasonerPath, { withFileTypes: true });
    const tsFiles = entries
        .filter(e => e.isFile() && e.name.endsWith('.ts') && !e.name.endsWith('.d.ts'))
        .map(e => e.name);
    console.log(`📁 Found ${tsFiles.length} files to validate together:`);
    // Read all files
    const fileList = await Promise.all(tsFiles.map(async (fileName) => {
        const filePath = path.join(reasonerPath, fileName);
        const content = await fs.readFile(filePath, 'utf-8');
        console.log(`   • ${fileName} (${content.length} chars)`);
        return {
            path: filePath,
            name: fileName,
            content
        };
    }));
    console.log('\n🔍 Intent: "Validate AI reasoning service architecture and logic"');
    console.log('🤖 AI will analyze ALL files together (not isolated)\n');
    try {
        // Run validation with ALL files - multiFileMode gives AI full context
        const result = await (0, orchestrator_1.orchestrateValidation)({
            content: fileList[0].content, // Primary file
            fileName: fileList[0].name,
            fileType: 'typescript',
            language: 'typescript',
            userId: 'test-user',
            userPlan: types_1.UserPlan.PRO,
            mode: 'sync',
            multiFileMode: true, // KEY: AI sees all files together
            fileList: fileList, // ALL reasoner files
            skipCache: true
        });
        console.log('═'.repeat(60));
        console.log('📊 VALIDATION RESULTS');
        console.log('═'.repeat(60));
        // Summary
        const summary = result.summary;
        if (summary) {
            console.log(`\n📈 Summary:`);
            console.log(`   Total Issues: ${summary.totalIssues}`);
            console.log(`   Critical: ${summary.severityBreakdown?.critical || 0}`);
            console.log(`   Major: ${summary.severityBreakdown?.major || 0}`);
            console.log(`   Minor: ${summary.severityBreakdown?.minor || 0}`);
        }
        // Issues found
        if (result.issues && result.issues.length > 0) {
            console.log(`\n⚠️  Issues Found (${result.issues.length}):`);
            // Group by file
            const byFile = {};
            result.issues.forEach((issue) => {
                const file = issue.file || issue.metadata?.filePath || 'unknown';
                if (!byFile[file])
                    byFile[file] = [];
                byFile[file].push(issue);
            });
            Object.entries(byFile).forEach(([file, issues]) => {
                console.log(`\n   📄 ${path.basename(file)}:`);
                issues.forEach((issue, i) => {
                    const severity = issue.severity?.toUpperCase() || 'UNKNOWN';
                    const line = issue.range?.startLine || issue.line || '?';
                    console.log(`      ${i + 1}. [${severity}] Line ${line}: ${issue.message}`);
                });
            });
        }
        else {
            console.log('\n✨ No issues found!');
        }
        // Show which validators ran
        console.log(`\n🔧 Validators Used:`);
        const validatorsUsed = result.meta?.validatorsUsed;
        if (validatorsUsed) {
            validatorsUsed.forEach((v) => console.log(`   • ${v}`));
        }
        // Cross-file analysis from metadata
        const explorationData = result.meta?.explorationData;
        if (explorationData) {
            console.log(`\n🔗 Cross-File Analysis:`);
            console.log(`   Files Explored: ${explorationData.exploredCount}`);
            console.log(`   Confidence: ${(explorationData.confidence * 100).toFixed(1)}%`);
            if (explorationData.reasoningTrace) {
                console.log(`\n   AI Reasoning:`);
                explorationData.reasoningTrace.forEach((step) => {
                    console.log(`      → ${step}`);
                });
            }
        }
        console.log('\n' + '═'.repeat(60));
        console.log(`✅ Validation Complete`);
        console.log('═'.repeat(60));
    }
    catch (error) {
        console.error('❌ Validation failed:', error);
        process.exit(1);
    }
}
validateReasonerFolder();
//# sourceMappingURL=validate-reasoner.js.map