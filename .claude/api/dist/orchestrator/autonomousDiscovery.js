"use strict";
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
exports.IntentDrivenDiscovery = void 0;
const events_1 = require("events");
const fs = __importStar(require("fs/promises"));
const path = __importStar(require("path"));
const logger_1 = require("../config/logger");
const sdk_1 = __importDefault(require("@anthropic-ai/sdk"));
/**
 * Intent-Driven File Discovery
 * Uses AI reasoning to traverse codebase and find relevant files
 */
class IntentDrivenDiscovery extends events_1.EventEmitter {
    client;
    maxFiles;
    maxDepth;
    confidenceThreshold;
    constructor(config) {
        super();
        const apiKey = config?.apiKey || process.env.ANTHROPIC_API_KEY;
        if (apiKey) {
            this.client = new sdk_1.default({ apiKey });
        }
        this.maxFiles = config?.maxFiles || 25;
        this.maxDepth = config?.maxDepth || 5;
        this.confidenceThreshold = config?.confidenceThreshold || 0.85;
    }
    /**
     * Main entry: Given an intent, discover and validate relevant files autonomously
     */
    async exploreAndValidate(intentContext) {
        const { intent, workspaceRoot, entryHint } = intentContext;
        logger_1.logger.info('Starting autonomous exploration', { intent, workspaceRoot });
        this.emit('exploration:start', { intent });
        const state = {
            rootIntent: intent,
            exploredFiles: new Map(),
            frontier: [],
            findings: [],
            confidence: 0,
            shouldContinue: true,
            reasoningTrace: []
        };
        // Phase 1: Initial file discovery
        const seedFiles = await this.discoverSeedFiles(workspaceRoot, intent, entryHint);
        state.frontier.push(...seedFiles);
        state.reasoningTrace.push(`Discovered ${seedFiles.length} seed files based on intent`);
        this.emit('discovery:seeds', { count: seedFiles.length, files: seedFiles });
        // Phase 2: Iterative exploration with AI reasoning
        let iteration = 0;
        while (state.shouldContinue && state.frontier.length > 0 && state.exploredFiles.size < this.maxFiles) {
            iteration++;
            // Select next file from frontier (AI prioritizes)
            const nextFile = await this.selectNextFile(state);
            if (!nextFile)
                break;
            // Remove from frontier
            state.frontier = state.frontier.filter(f => f !== nextFile);
            // Explore the file
            await this.exploreFile(nextFile, state, workspaceRoot, iteration);
            // Check termination conditions
            const termination = this.checkTermination(state, iteration);
            if (termination.shouldStop) {
                state.shouldContinue = false;
                state.reasoningTrace.push(`Terminated: ${termination.reason}`);
                this.emit('exploration:terminate', { reason: termination.reason, iteration });
                break;
            }
            this.emit('exploration:iteration', { iteration, explored: state.exploredFiles.size, frontier: state.frontier.length });
        }
        // Phase 3: Final reasoning and synthesis
        const finalConfidence = await this.calculateFinalConfidence(state);
        this.emit('exploration:complete', {
            filesExplored: state.exploredFiles.size,
            findings: state.findings.length,
            confidence: finalConfidence
        });
        return {
            findings: state.findings,
            exploredFiles: Array.from(state.exploredFiles.keys()),
            confidence: finalConfidence,
            reasoningTrace: state.reasoningTrace,
            terminatedReason: this.determineTerminationReason(state, iteration)
        };
    }
    /**
     * Discover initial seed files based on intent
     */
    async discoverSeedFiles(workspaceRoot, intent, entryHint) {
        const seeds = [];
        // If entry hint provided, start there
        if (entryHint) {
            const entryPath = path.isAbsolute(entryHint)
                ? entryHint
                : path.resolve(workspaceRoot, entryHint);
            try {
                await fs.access(entryPath);
                seeds.push(entryPath);
            }
            catch {
                logger_1.logger.warn(`Entry hint not found: ${entryHint}`);
            }
        }
        // AI-driven initial file discovery
        const aiSeeds = await this.aiDiscoverSeeds(workspaceRoot, intent);
        seeds.push(...aiSeeds);
        // Fallback: scan for relevant file patterns
        if (seeds.length === 0) {
            const patternSeeds = await this.scanForPatterns(workspaceRoot, intent);
            seeds.push(...patternSeeds);
        }
        return [...new Set(seeds)]; // Deduplicate
    }
    /**
     * AI decides which files to start with based on intent
     */
    async aiDiscoverSeeds(workspaceRoot, intent) {
        if (!this.client)
            return [];
        // Get directory structure for context
        const structure = await this.getDirectorySummary(workspaceRoot);
        const prompt = `You are an expert code reviewer. Based on the user's intent, identify which files to start exploring.

User Intent: "${intent}"

Workspace Structure:
${structure}

Your task:
1. Analyze the intent and identify keywords/concepts to search for
2. Look at the workspace structure and identify relevant entry points
3. Return ONLY a JSON array of relative file paths that should be explored first

Rules:
- Return 3-8 files maximum
- Focus on files most likely related to the intent
- Prefer: main entry points, core logic files, configuration files
- Avoid: test files, node_modules, build artifacts

Response format (JSON only):
["src/auth/login.ts", "src/middleware/auth.ts", "src/config/security.ts"]`;
        try {
            const response = await this.client.messages.create({
                model: process.env.ANTHROPIC_MODEL || 'claude-3-5-sonnet-20241022',
                max_tokens: 1024,
                system: 'You are a precise file selection assistant. Return only valid JSON arrays of file paths.',
                messages: [{ role: 'user', content: prompt }]
            });
            const content = response.content[0]?.text || '';
            const match = content.match(/\[[\s\S]*\]/);
            if (match) {
                const files = JSON.parse(match[0]);
                // Resolve to absolute paths
                return files
                    .map(f => path.resolve(workspaceRoot, f))
                    .filter(async (f) => {
                    try {
                        await fs.access(f);
                        return true;
                    }
                    catch {
                        return false;
                    }
                });
            }
        }
        catch (error) {
            logger_1.logger.error('AI seed discovery failed:', error);
        }
        return [];
    }
    /**
     * Scan for file patterns based on intent keywords
     */
    async scanForPatterns(workspaceRoot, intent) {
        const files = [];
        const keywords = this.extractKeywords(intent);
        logger_1.logger.info('Scanning for patterns', { keywords });
        try {
            const entries = await fs.readdir(workspaceRoot, { recursive: true, withFileTypes: true });
            for (const entry of entries) {
                if (!entry.isFile())
                    continue;
                const fullPath = path.join(entry.parentPath || workspaceRoot, entry.name);
                const relativePath = path.relative(workspaceRoot, fullPath);
                // Skip node_modules and other excluded directories
                const excludedDirs = ['node_modules', '.git', 'dist', '.next', '.turbo', 'build', 'out', 'coverage', '.cache'];
                if (excludedDirs.some(dir => relativePath.includes(dir)))
                    continue;
                if (entry.name.endsWith('.d.ts'))
                    continue;
                if (!/\.(ts|tsx|js|jsx|py|java|go|rs)$/.test(entry.name))
                    continue;
                // Check if filename matches keywords (require at least 2 keywords or strong match)
                const matchingKeywords = keywords.filter(kw => relativePath.toLowerCase().includes(kw.toLowerCase()));
                // Require multiple keyword matches or a strong single match
                const strongMatch = matchingKeywords.length >= 2 ||
                    (matchingKeywords.length === 1 &&
                        entry.name.toLowerCase().includes(matchingKeywords[0].toLowerCase()));
                if (strongMatch) {
                    files.push(fullPath);
                }
            }
        }
        catch (error) {
            logger_1.logger.error('Pattern scan failed:', error);
        }
        return files.slice(0, 10);
    }
    /**
     * AI selects which file to explore next based on current state
     */
    async selectNextFile(state) {
        if (state.frontier.length === 0)
            return null;
        if (state.frontier.length === 1)
            return state.frontier[0];
        if (!this.client) {
            return state.frontier[0];
        }
        // Build context for AI decision
        const context = {
            intent: state.rootIntent,
            explored: Array.from(state.exploredFiles.values()).map(f => ({
                path: f.relativePath,
                reason: f.reasonForExploration,
                confidence: f.confidenceScore,
                issuesFound: f.issuesFound.length
            })),
            frontier: state.frontier.map(f => ({
                path: path.relative(process.cwd(), f),
                suggestedBy: state.exploredFiles.get(f)?.reasonForExploration || 'initial discovery'
            }))
        };
        const prompt = `You are prioritizing which file to explore next.

Intent: "${state.rootIntent}"

Explored (${context.explored.length} files):
${context.explored.map(e => `- ${e.path} (confidence: ${e.confidence.toFixed(2)}, issues: ${e.issuesFound})`).join('\n')}

Frontier (candidates):
${context.frontier.map((f, i) => `${i}: ${f.path}`).join('\n')}

Based on what you've learned so far, which file should be explored next?
Consider:
- Which unexplored file is most likely to contain the issue?
- Which has the highest potential to provide new insights?
- Dependencies that might be relevant

Return ONLY the index number (0-${context.frontier.length - 1}) of the file to explore next.`;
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
            if (index >= 0 && index < state.frontier.length) {
                return state.frontier[index];
            }
        }
        catch (error) {
            logger_1.logger.error('AI file selection failed:', error);
        }
        return state.frontier[0];
    }
    /**
     * Explore a single file: read, analyze, find related files
     */
    async exploreFile(filePath, state, workspaceRoot, iteration) {
        try {
            const content = await fs.readFile(filePath, 'utf-8');
            const relativePath = path.relative(workspaceRoot, filePath);
            // AI analyzes the file and decides if it's relevant
            const analysis = await this.analyzeFile(filePath, content, state.rootIntent);
            const node = {
                path: filePath,
                relativePath,
                content,
                reasonForExploration: analysis.reasonForExploration,
                confidenceScore: analysis.confidenceScore,
                explored: true,
                issuesFound: analysis.issuesFound,
                relatedFiles: analysis.relatedFiles,
                semanticContext: analysis.semanticContext
            };
            state.exploredFiles.set(filePath, node);
            state.findings.push(...analysis.issuesFound);
            // Add related files to frontier
            for (const related of analysis.relatedFiles) {
                const relatedPath = path.resolve(workspaceRoot, related);
                if (!state.exploredFiles.has(relatedPath) && !state.frontier.includes(relatedPath)) {
                    state.frontier.push(relatedPath);
                }
            }
            state.reasoningTrace.push(`[${iteration}] Explored ${relativePath}: ${analysis.reasonForExploration} (confidence: ${analysis.confidenceScore.toFixed(2)})`);
            this.emit('file:explored', {
                path: relativePath,
                confidence: analysis.confidenceScore,
                issues: analysis.issuesFound.length
            });
        }
        catch (error) {
            logger_1.logger.error(`Failed to explore file ${filePath}:`, error);
            state.reasoningTrace.push(`[${iteration}] Failed to explore ${filePath}: ${error.message}`);
        }
    }
    /**
     * AI analyzes a file: is it relevant? what issues? what related files?
     */
    async analyzeFile(filePath, content, intent) {
        if (!this.client) {
            return {
                reasonForExploration: 'No AI client available',
                confidenceScore: 0.5,
                issuesFound: [],
                relatedFiles: [],
                semanticContext: ''
            };
        }
        const maxContentLength = 8000;
        const truncatedContent = content.length > maxContentLength
            ? content.slice(0, maxContentLength) + '\n/* ... truncated ... */'
            : content;
        const prompt = `You are an expert code reviewer analyzing a file for: "${intent}"

File: ${filePath}

Code:
\`\`\`
${truncatedContent}
\`\`\`

Analyze this file and provide:
1. Is this file relevant to the intent? Why?
2. Confidence score (0.0-1.0) that this file contains the issue or related logic
3. Any issues found in this file related to the intent (with line numbers)
4. What other files should be explored next (imports, related modules)
5. Brief semantic context of what this file does

Response in JSON:
{
  "reasonForExploration": "why this file matters",
  "confidenceScore": 0.85,
  "issuesFound": [
    {
      "message": "description of issue",
      "severity": "critical|major|minor",
      "line": 42,
      "confidence": 0.9
    }
  ],
  "relatedFiles": ["path/to/related.ts", "another/file.js"],
  "semanticContext": "brief description of file purpose"
}`;
        try {
            const response = await this.client.messages.create({
                model: process.env.ANTHROPIC_MODEL || 'claude-3-5-sonnet-20241022',
                max_tokens: 2048,
                system: 'You are a precise code analyzer. Return only valid JSON.',
                messages: [{ role: 'user', content: prompt }]
            });
            const content_response = response.content[0]?.text || '';
            const match = content_response.match(/\{[\s\S]*\}/);
            if (match) {
                const result = JSON.parse(match[0]);
                return {
                    reasonForExploration: result.reasonForExploration || 'No specific reason',
                    confidenceScore: Math.max(0, Math.min(1, result.confidenceScore || 0.5)),
                    issuesFound: (result.issuesFound || []).map((i) => ({
                        id: `autonomous-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
                        message: i.message,
                        severity: i.severity || 'minor',
                        source: 'autonomous-discovery',
                        range: {
                            startLine: i.line || 1,
                            startCol: 1,
                            endLine: i.line || 1,
                            endCol: 1
                        },
                        confidence: i.confidence || 0.8,
                        metadata: {
                            filePath,
                            discoveredBy: 'intent-driven-analysis'
                        }
                    })),
                    relatedFiles: result.relatedFiles || [],
                    semanticContext: result.semanticContext || ''
                };
            }
        }
        catch (error) {
            logger_1.logger.error('AI file analysis failed:', error);
        }
        return {
            reasonForExploration: 'Fallback analysis',
            confidenceScore: 0.3,
            issuesFound: [],
            relatedFiles: [],
            semanticContext: ''
        };
    }
    /**
     * Check if exploration should terminate
     */
    checkTermination(state, iteration) {
        // Found critical issues
        const criticalIssues = state.findings.filter(i => i.severity === 'critical');
        if (criticalIssues.length > 0) {
            return { shouldStop: true, reason: 'found_issue' };
        }
        // High confidence threshold reached with no issues
        if (state.exploredFiles.size >= 3) {
            const avgConfidence = Array.from(state.exploredFiles.values())
                .reduce((sum, f) => sum + f.confidenceScore, 0) / state.exploredFiles.size;
            if (avgConfidence > this.confidenceThreshold && state.findings.length === 0) {
                return { shouldStop: true, reason: 'confidence_threshold' };
            }
        }
        // Max files reached
        if (state.exploredFiles.size >= this.maxFiles) {
            return { shouldStop: true, reason: 'max_files' };
        }
        // No more files to explore
        if (state.frontier.length === 0) {
            return { shouldStop: true, reason: 'no_relevant_files' };
        }
        return { shouldStop: false, reason: 'continue' };
    }
    /**
     * Calculate final confidence in findings
     */
    async calculateFinalConfidence(state) {
        if (state.findings.length > 0) {
            // Confidence based on finding issues
            const avgFindingConfidence = state.findings.reduce((sum, i) => sum + (i.confidence || 0.8), 0) / state.findings.length;
            return Math.min(1, avgFindingConfidence + 0.1); // Slight boost for finding something
        }
        // Confidence that there are NO issues
        const avgExploredConfidence = Array.from(state.exploredFiles.values())
            .reduce((sum, f) => sum + f.confidenceScore, 0) / (state.exploredFiles.size || 1);
        // Scale by exploration coverage
        const coverageFactor = Math.min(1, state.exploredFiles.size / 10);
        return avgExploredConfidence * coverageFactor;
    }
    determineTerminationReason(state, iteration) {
        if (state.findings.length > 0)
            return 'found_issue';
        if (state.exploredFiles.size >= this.maxFiles)
            return 'max_files';
        if (state.frontier.length === 0)
            return 'no_relevant_files';
        return 'confidence_threshold';
    }
    /**
     * Extract keywords from intent for pattern matching
     */
    extractKeywords(intent) {
        const stopWords = new Set(['the', 'a', 'an', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'and', 'or', 'find', 'check', 'look', 'search']);
        // Weak words that should not count as a match alone
        const weakWords = new Set(['system', 'file', 'code', 'app', 'application', 'component', 'module', 'utils', 'helper', 'lib', 'src']);
        return intent
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, ' ')
            .split(/\s+/)
            .filter(w => w.length > 2 && !stopWords.has(w))
            .filter(w => !weakWords.has(w)); // Filter out weak/generic words
    }
    /**
     * Get directory summary for AI context
     */
    async getDirectorySummary(workspaceRoot) {
        try {
            const entries = await fs.readdir(workspaceRoot, { withFileTypes: true });
            const dirs = entries.filter(e => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').map(e => e.name);
            const files = entries.filter(e => e.isFile() && !e.name.startsWith('.')).map(e => e.name);
            return [
                'Directories:',
                ...dirs.map(d => `  - ${d}/`),
                'Key Files:',
                ...files.filter(f => /\.(json|ts|js|md)$/.test(f)).map(f => `  - ${f}`)
            ].join('\n');
        }
        catch {
            return 'Unable to read directory structure';
        }
    }
}
exports.IntentDrivenDiscovery = IntentDrivenDiscovery;
exports.default = IntentDrivenDiscovery;
//# sourceMappingURL=autonomousDiscovery.js.map