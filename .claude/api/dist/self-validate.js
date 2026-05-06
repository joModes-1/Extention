"use strict";
/**
 * Validate the orchestrator's own code using TrueAutonomousEngine
 * The validator validates itself - truly autonomous, not file-bound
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
const trueAutonomousEngine_1 = require("./orchestrator/trueAutonomousEngine");
const path = __importStar(require("path"));
async function validateOwnCode() {
    console.log('🤖 Validator Validating Its Own Code\n');
    console.log('🧠 Using TrueAutonomousEngine - AI decides what to validate\n');
    const engine = new trueAutonomousEngine_1.TrueAutonomousEngine({
        maxDepth: 3,
        confidenceThreshold: 0.8
    });
    // Listen to events
    engine.on('investigation:start', (data) => {
        console.log(`🎯 Investigation: ${data.intent}`);
        console.log(`📍 Entry: ${path.basename(data.entry)}\n`);
    });
    engine.on('node:strategy', (data) => {
        console.log(`   Strategy for ${path.basename(data.nodeId)}: ${data.strategy}`);
    });
    engine.on('node:findings', (data) => {
        console.log(`   ⚠️  Findings in ${path.basename(data.nodeId)}: ${data.findings.length}`);
    });
    // Validate the orchestrator code with an intent
    const orchestratorDir = path.resolve(__dirname, 'orchestrator');
    const result = await engine.investigate({
        intent: 'Find architectural issues, type errors, or logic bugs in the validation orchestrator',
        entryPoint: path.join(orchestratorDir, 'index.ts'),
        workspaceRoot: orchestratorDir
    });
    console.log('\n' + '═'.repeat(60));
    console.log('📊 SELF-VALIDATION RESULTS');
    console.log('═'.repeat(60));
    console.log(`\n🔍 Nodes Explored: ${result.nodesExplored}`);
    console.log(`📈 Confidence: ${(result.confidence * 100).toFixed(1)}%`);
    console.log(`🎲 Validation Strategy: ${result.validationStrategy}`);
    if (result.rootCause) {
        console.log(`\n🎯 Root Cause Identified:`);
        console.log(`   ${result.rootCause}`);
    }
    if (result.findings.length > 0) {
        console.log(`\n⚠️  Issues Found (${result.findings.length}):`);
        result.findings.forEach((finding, i) => {
            console.log(`\n   ${i + 1}. [${finding.severity.toUpperCase()}] ${finding.message}`);
            console.log(`      Confidence: ${(finding.confidence * 100).toFixed(0)}%`);
            if (finding.location) {
                console.log(`      Location: ${path.basename(finding.location.file)}:${finding.location.line}`);
            }
            if (finding.rootCause) {
                console.log(`      Root Cause Chain: ${finding.rootCause}`);
            }
        });
    }
    else {
        console.log('\n✨ No issues found in self-validation!');
    }
    console.log('\n📝 Reasoning Trace:');
    result.reasoningTrace.forEach(step => {
        console.log(`   ${step}`);
    });
    console.log('\n' + '═'.repeat(60));
    console.log(result.findings.length === 0 ? '✅ Self-validation passed!' : '⚠️  Issues found in validator code');
    console.log('═'.repeat(60));
}
validateOwnCode().catch(err => {
    console.error('❌ Self-validation failed:', err);
    process.exit(1);
});
//# sourceMappingURL=self-validate.js.map