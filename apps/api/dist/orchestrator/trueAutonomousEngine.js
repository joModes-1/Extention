"use strict";
/**
 * True Autonomous Reasoning Engine
 * Not file-bound. AI decides what to validate, when, and how deep.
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TrueAutonomousEngine = void 0;
const events_1 = require("events");
const fs = __importStar(require("fs/promises"));
const path = __importStar(require("path"));
const logger_1 = require("../config/logger");
const sdk_1 = __importDefault(require("@anthropic-ai/sdk"));
class TrueAutonomousEngine extends events_1.EventEmitter {
    client = null;
    nodes = new Map();
    frontier = [];
    maxDepth = 5;
    confidenceThreshold = 0.85;
    reasoningTrace = [];
    constructor(config) {
        super();
        const apiKey = config?.apiKey || process.env.ANTHROPIC_API_KEY;
        if (apiKey) {
            this.client = new sdk_1.default({ apiKey });
        }
        this.maxDepth = config?.maxDepth || 5;
        this.confidenceThreshold = config?.confidenceThreshold || 0.85;
    }
    /**
     * Main entry: Start with an error location, AI explores freely
     * NOT bound to validate all files - AI decides what matters
     */
    async investigate(context) {
        this.emit('investigation:start', { intent: context.intent, entry: context.entryPoint });
        this.reasoningTrace.push(`🎯 Investigation started: "${context.intent}"`);
        this.reasoningTrace.push(`📍 Entry point: ${context.entryPoint}`);
        // Phase 1: Build initial hypothesis from entry point
        const entryNode = await this.createNodeFromPath(context.entryPoint, 0);
        this.nodes.set(entryNode.id, entryNode);
        this.frontier.push(entryNode.id);
        // Phase 2: Iterative reasoning - AI decides where to go and what to validate
        let iterations = 0;
        while (this.frontier.length > 0 && iterations < 20) {
            iterations++;
            // AI selects next node to investigate (not just "next file")
            const nextNodeId = await this.selectNextNode(context);
            if (!nextNodeId)
                break;
            const node = this.nodes.get(nextNodeId);
            this.frontier = this.frontier.filter(id => id !== nextNodeId);
            // Phase 3: AI decides VALIDATION STRATEGY for this node
            const strategy = await this.determineValidationStrategy(node, context);
            node.metadata.validationStrategy = strategy;
            this.emit('node:strategy', { nodeId: nextNodeId, strategy });
            this.reasoningTrace.push(`[${iterations}] ${node.type} "${path.basename(node.source)}": strategy = ${strategy}`);
            // Execute validation based on AI's decision
            if (strategy !== 'skip') {
                const findings = await this.validateNode(node, strategy, context);
                node.findings.push(...findings);
                if (findings.length > 0) {
                    this.emit('node:findings', { nodeId: nextNodeId, findings });
                }
            }
            // Phase 4: AI decides where to explore next based on findings
            const newNodes = await this.discoverConnections(node, context);
            for (const newNode of newNodes) {
                if (!this.nodes.has(newNode.id) && newNode.metadata.depth <= this.maxDepth) {
                    this.nodes.set(newNode.id, newNode);
                    this.frontier.push(newNode.id);
                    this.reasoningTrace.push(`[${iterations}] Discovered ${newNode.type}: ${path.basename(newNode.source)} (relevance: ${newNode.metadata.relevance.toFixed(2)})`);
                }
            }
            // Phase 5: Check if we have enough confidence to stop
            const confidence = await this.calculateConfidence(context);
            if (confidence >= this.confidenceThreshold) {
                this.reasoningTrace.push(`[${iterations}] ✅ Confidence threshold reached (${confidence.toFixed(2)})`);
                break;
            }
            // Check if we found root cause
            const rootCause = this.identifyRootCause();
            if (rootCause && this.hasSufficientEvidence(rootCause)) {
                this.reasoningTrace.push(`[${iterations}] 🎯 Root cause identified`);
                break;
            }
        }
        // Synthesize results
        const allFindings = Array.from(this.nodes.values()).flatMap(n => n.findings);
        const rootCause = this.identifyRootCause();
        const finalConfidence = await this.calculateConfidence(context);
        this.emit('investigation:complete', {
            nodesExplored: this.nodes.size,
            findingsCount: allFindings.length,
            confidence: finalConfidence
        });
        return {
            findings: allFindings,
            rootCause: rootCause?.message || null,
            confidence: finalConfidence,
            reasoningTrace: this.reasoningTrace,
            nodesExplored: this.nodes.size,
            validationStrategy: this.summarizeStrategy()
        };
    }
    /**
     * Create a reasoning node from a file path
     * AI can later decide to break this into function-level nodes
     */
    async createNodeFromPath(filePath, depth) {
        const resolvedPath = path.resolve(filePath);
        let content = '';
        try {
            content = await fs.readFile(resolvedPath, 'utf-8');
        }
        catch {
            content = '// Could not read file';
        }
        return {
            id: `file:${resolvedPath}`,
            type: 'file',
            source: resolvedPath,
            content: content.slice(0, 5000), // Truncate for initial analysis
            metadata: {
                confidence: 0.5,
                relevance: 1.0, // Entry point is always relevant
                validationStrategy: 'none',
                exploredAt: 0,
                depth
            },
            edges: [],
            findings: []
        };
    }
    /**
     * AI decides which node to investigate next
     * NOT sequential file scanning - intelligent prioritization
     */
    async selectNextNode(context) {
        if (this.frontier.length === 0)
            return null;
        if (this.frontier.length === 1)
            return this.frontier[0];
        if (!this.client) {
            // Without AI, use relevance-based selection
            const candidates = this.frontier.map(id => this.nodes.get(id));
            candidates.sort((a, b) => b.metadata.relevance - a.metadata.relevance);
            return candidates[0].id;
        }
        // AI prioritizes based on current hypothesis
        const candidates = this.frontier.map(id => {
            const node = this.nodes.get(id);
            return {
                id: node.id,
                type: node.type,
                source: path.basename(node.source),
                relevance: node.metadata.relevance,
                depth: node.metadata.depth,
                preview: node.content.slice(0, 200)
            };
        });
        const prompt = `You are investigating: "${context.intent}"

Current hypothesis: ${context.hypothesis || 'Still forming...'}

Candidate nodes to investigate next:
${candidates.map((c, i) => `${i}: ${c.type} "${c.source}" (relevance: ${c.relevance.toFixed(2)}, depth: ${c.depth})`).join('\n')}

Based on the investigation goal, which node should be explored next?
Consider:
- Which is most likely to contain the root cause?
- Which would provide the most diagnostic information?
- Should we go deep into one file or explore connections?

Return ONLY the index number (0-${candidates.length - 1}):`;
        try {
            const response = await this.client.messages.create({
                model: process.env.ANTHROPIC_MODEL || 'claude-3-5-sonnet-20241022',
                max_tokens: 100,
                system: 'Return only a single number.',
                messages: [{ role: 'user', content: prompt }]
            });
            const content = response.content[0]?.text || '0';
            const match = content.match(/\d+/);
            const index = match ? parseInt(match[0], 10) : 0;
            if (index >= 0 && index < candidates.length) {
                return candidates[index].id;
            }
        }
        catch (error) {
            logger_1.logger.error('AI node selection failed:', error);
        }
        return this.frontier[0];
    }
    /**
     * AI decides HOW to validate this node
     * 'skip' = Don't validate, just use for context
     * 'light' = Quick syntax/static check
     * 'deep' = Full AI analysis
     * 'none' = Not a code node (documentation, etc.)
     */
    async determineValidationStrategy(node, context) {
        if (!this.client) {
            // Without AI, use heuristics
            if (node.type === 'file' && node.content.length > 1000) {
                return 'deep';
            }
            return 'light';
        }
        const prompt = `Investigation: "${context.intent}"

Node: ${node.type} "${path.basename(node.source)}"
Content preview:
\`\`\`
${node.content.slice(0, 800)}
\`\`\`

Given the investigation goal, what validation strategy should we use for this node?

Options:
- skip: Not relevant to the investigation, skip validation
- light: Quick check only (syntax, imports)
- deep: Full AI analysis needed (likely contains the issue)
- none: Not a code node, no validation needed

Respond with ONLY one word: skip, light, deep, or none`;
        try {
            const response = await this.client.messages.create({
                model: process.env.ANTHROPIC_MODEL || 'claude-3-5-sonnet-20241022',
                max_tokens: 20,
                system: 'Return only one word: skip, light, deep, or none',
                messages: [{ role: 'user', content: prompt }]
            });
            const content = response.content[0]?.text?.toLowerCase().trim() || 'light';
            if (['skip', 'light', 'deep', 'none'].includes(content)) {
                return content;
            }
        }
        catch (error) {
            logger_1.logger.error('AI strategy determination failed:', error);
        }
        return 'light';
    }
    /**
     * Execute validation based on AI-chosen strategy
     */
    async validateNode(node, strategy, context) {
        if (strategy === 'skip' || strategy === 'none') {
            return []; // No validation needed
        }
        const findings = [];
        if (strategy === 'light') {
            // Light validation: parse imports, check basic patterns
            const imports = this.extractImports(node.content);
            if (imports.length === 0 && node.content.includes('import')) {
                findings.push({
                    message: 'Potential import resolution issue',
                    severity: 'minor',
                    confidence: 0.6
                });
            }
        }
        if (strategy === 'deep' && this.client) {
            // Deep validation: Full AI analysis
            const prompt = `You are investigating: "${context.intent}"

Analyzing ${node.type}: ${path.basename(node.source)}

\`\`\`
${node.content.slice(0, 4000)}
\`\`\`

Your task:
1. Is this the source of the issue? Or connected to it?
2. What specific problems do you see?
3. What's the root cause chain?
4. What other files/functions should be checked?

Respond in JSON:
{
  "isSource": true/false,
  "problems": [{"message": "...", "severity": "critical|major|minor", "line": 42}],
  "rootCause": "explanation",
  "nextSteps": ["file/path.ts", "other/file.js"],
  "confidence": 0.85
}`;
            try {
                const response = await this.client.messages.create({
                    model: process.env.ANTHROPIC_MODEL || 'claude-3-5-sonnet-20241022',
                    max_tokens: 2048,
                    system: 'You are a precise code analyzer. Return only valid JSON.',
                    messages: [{ role: 'user', content: prompt }]
                });
                const content = response.content[0]?.text || '';
                const match = content.match(/\{[\s\S]*\}/);
                if (match) {
                    const analysis = JSON.parse(match[0]);
                    if (analysis.problems) {
                        for (const p of analysis.problems) {
                            findings.push({
                                message: p.message,
                                severity: p.severity || 'minor',
                                confidence: analysis.confidence || 0.8,
                                location: { file: node.source, line: p.line || 1 },
                                rootCause: analysis.rootCause
                            });
                        }
                    }
                    // Update hypothesis
                    if (analysis.rootCause && !context.hypothesis) {
                        context.hypothesis = analysis.rootCause;
                    }
                }
            }
            catch (error) {
                logger_1.logger.error('Deep validation failed:', error);
            }
        }
        return findings;
    }
    /**
     * AI discovers what to explore next based on current findings
     * NOT just following imports - intelligent reasoning about connections
     */
    async discoverConnections(node, context) {
        const newNodes = [];
        // Parse imports as potential connections
        const imports = this.extractImports(node.content);
        const workspaceRoot = context.workspaceRoot;
        for (const imp of imports.slice(0, 5)) { // Limit to top 5
            if (imp.startsWith('.')) {
                // Local import - resolve path
                const resolved = path.resolve(path.dirname(node.source), imp);
                for (const ext of ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts']) {
                    const fullPath = resolved + ext;
                    try {
                        await fs.access(fullPath);
                        if (!Array.from(this.nodes.values()).some(n => n.source === fullPath)) {
                            const relevance = await this.assessRelevance(fullPath, context);
                            if (relevance > 0.3) { // Only add if relevant
                                newNodes.push({
                                    id: `file:${fullPath}`,
                                    type: 'file',
                                    source: fullPath,
                                    content: await fs.readFile(fullPath, 'utf-8').catch(() => ''),
                                    metadata: {
                                        confidence: 0.5,
                                        relevance,
                                        validationStrategy: 'none',
                                        exploredAt: 0,
                                        depth: node.metadata.depth + 1
                                    },
                                    edges: [node.id],
                                    findings: []
                                });
                            }
                        }
                        break;
                    }
                    catch {
                        // Continue to next extension
                    }
                }
            }
        }
        return newNodes;
    }
    /**
     * AI assesses how relevant a file is to the investigation
     */
    async assessRelevance(filePath, context) {
        if (!this.client) {
            // Without AI, use keyword matching
            const keywords = context.intent.toLowerCase().split(/\s+/);
            const fileName = path.basename(filePath).toLowerCase();
            const matches = keywords.filter(kw => fileName.includes(kw)).length;
            return Math.min(1, matches * 0.3);
        }
        const prompt = `Investigation: "${context.intent}"

Candidate file: ${path.basename(filePath)}

How relevant is this file likely to be to the investigation?
Respond with a number 0.0-1.0 where:
- 0.0 = completely irrelevant
- 0.5 = might be related
- 1.0 = very likely contains the issue

Return ONLY a number.`;
        try {
            const response = await this.client.messages.create({
                model: process.env.ANTHROPIC_MODEL || 'claude-3-5-sonnet-20241022',
                max_tokens: 10,
                system: 'Return only a number between 0.0 and 1.0',
                messages: [{ role: 'user', content: prompt }]
            });
            const content = response.content[0]?.text || '0.5';
            const match = content.match(/[\d.]+/);
            return match ? parseFloat(match[0]) : 0.5;
        }
        catch {
            return 0.5;
        }
    }
    extractImports(content) {
        const imports = [];
        const re = /import\s+(?:[^'"]+\s+from\s+)?['"]([^'"]+)['"]/g;
        let m;
        while ((m = re.exec(content)) !== null) {
            imports.push(m[1]);
        }
        return imports;
    }
    async calculateConfidence(context) {
        const nodes = Array.from(this.nodes.values());
        if (nodes.length === 0)
            return 0;
        const totalFindings = nodes.reduce((sum, n) => sum + n.findings.length, 0);
        const avgNodeConfidence = nodes.reduce((sum, n) => sum + n.metadata.confidence, 0) / nodes.length;
        // Higher confidence if:
        // 1. Found specific findings with high confidence
        // 2. Explored multiple related nodes
        // 3. Have a working hypothesis
        let confidence = avgNodeConfidence;
        if (totalFindings > 0)
            confidence += 0.1;
        if (context.hypothesis)
            confidence += 0.15;
        if (nodes.length >= 3)
            confidence += 0.1;
        return Math.min(1, confidence);
    }
    identifyRootCause() {
        const allFindings = Array.from(this.nodes.values()).flatMap(n => n.findings);
        // Find finding with highest confidence that has root cause info
        const candidates = allFindings
            .filter(f => f.rootCause)
            .sort((a, b) => b.confidence - a.confidence);
        return candidates[0] || null;
    }
    hasSufficientEvidence(finding) {
        return finding.confidence >= 0.8 && !!finding.rootCause;
    }
    summarizeStrategy() {
        const strategies = Array.from(this.nodes.values()).map(n => n.metadata.validationStrategy);
        const counts = {
            skip: strategies.filter(s => s === 'skip').length,
            light: strategies.filter(s => s === 'light').length,
            deep: strategies.filter(s => s === 'deep').length,
            none: strategies.filter(s => s === 'none').length
        };
        return `skip:${counts.skip} light:${counts.light} deep:${counts.deep} none:${counts.none}`;
    }
}
exports.TrueAutonomousEngine = TrueAutonomousEngine;
exports.default = TrueAutonomousEngine;
//# sourceMappingURL=trueAutonomousEngine.js.map