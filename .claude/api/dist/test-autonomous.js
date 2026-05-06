"use strict";
/**
 * Test autonomous validation functionality
 * Run with: npx ts-node test-autonomous.ts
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
exports.testAutonomousDiscovery = testAutonomousDiscovery;
const autonomousDiscovery_1 = require("../src/orchestrator/autonomousDiscovery");
const path = __importStar(require("path"));
async function testAutonomousDiscovery() {
    console.log('🧪 Testing Autonomous Validation System\n');
    const testCases = [
        {
            name: 'Security Issue Discovery',
            intent: 'Find authentication vulnerabilities in the login system',
            workspace: path.resolve(__dirname, '../..')
        },
        {
            name: 'API Route Validation',
            intent: 'Check for error handling issues in API routes',
            workspace: path.resolve(__dirname, '../..')
        },
        {
            name: 'Configuration Security',
            intent: 'Find exposed secrets or insecure configuration',
            workspace: path.resolve(__dirname, '../..')
        }
    ];
    const discovery = new autonomousDiscovery_1.IntentDrivenDiscovery({
        maxFiles: 5,
        confidenceThreshold: 0.7
    });
    // Listen to exploration events
    discovery.on('file:explored', (data) => {
        console.log(`  📄 Explored: ${data.path} (confidence: ${data.confidence.toFixed(2)})`);
    });
    discovery.on('exploration:complete', (data) => {
        console.log(`\n  ✅ Exploration complete: ${data.reason}`);
        console.log(`  📊 Files explored: ${data.exploredCount}, Issues found: ${data.issuesCount}`);
    });
    for (const testCase of testCases) {
        console.log(`\n🔍 Test: ${testCase.name}`);
        console.log(`   Intent: "${testCase.intent}"`);
        console.log('   Exploring...');
        try {
            const result = await discovery.exploreAndValidate({
                intent: testCase.intent,
                workspaceRoot: testCase.workspace
            });
            console.log(`\n   📁 Files Discovered (${result.exploredFiles.length}):`);
            result.exploredFiles.forEach((filePath) => {
                console.log(`      • ${filePath}`);
            });
            if (result.findings.length > 0) {
                console.log(`\n   🔥 Findings (${result.findings.length}):`);
                result.findings.forEach((issue) => {
                    console.log(`      [${issue.severity.toUpperCase()}] ${issue.message}`);
                    console.log(`      File: ${issue.metadata?.filePath || 'unknown'}`);
                });
            }
            console.log(`\n   📝 Reasoning Trace:`);
            result.reasoningTrace.forEach((step) => {
                console.log(`      ${step}`);
            });
            console.log(`\n   ✨ Final Confidence: ${result.confidence.toFixed(2)}`);
            console.log(`   🛑 Termination: ${result.terminatedReason}`);
        }
        catch (error) {
            console.error(`   ❌ Test failed:`, error);
        }
        console.log('\n' + '─'.repeat(60));
    }
    console.log('\n🎉 All tests completed!');
}
// Run tests if executed directly
if (require.main === module) {
    testAutonomousDiscovery().catch(console.error);
}
//# sourceMappingURL=test-autonomous.js.map