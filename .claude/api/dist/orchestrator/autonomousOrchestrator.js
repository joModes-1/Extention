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
Object.defineProperty(exports, "__esModule", { value: true });
exports.autonomousOrchestrator = exports.AutonomousOrchestrator = void 0;
const events_1 = require("events");
const fs = __importStar(require("fs"));
const utils_1 = require("@ai-validator/shared/utils");
const redis_1 = require("../config/redis");
const config_1 = require("../config");
const logger_1 = require("../config/logger");
const merger_1 = require("./merger");
const runner_1 = require("./runner");
const manager_1 = require("../validators/manager");
const reasoner_1 = require("../reasoner");
const autonomousDiscovery_1 = require("./autonomousDiscovery");
const path = __importStar(require("path"));
/**
 * Autonomous Validation Orchestrator
 * AI-driven validation that discovers files based on intent
 * No explicit fileList required - AI decides what to scan
 */
class AutonomousOrchestrator extends events_1.EventEmitter {
    discovery;
    normalizationService;
    aiReasoningService;
    constructor() {
        super();
        this.discovery = new autonomousDiscovery_1.IntentDrivenDiscovery({
            apiKey: process.env.ANTHROPIC_API_KEY,
            maxFiles: 25,
            maxDepth: 5,
            confidenceThreshold: 0.85
        });
        this.normalizationService = new reasoner_1.NormalizationService();
        this.aiReasoningService = new reasoner_1.AIReasoningService();
        // Forward discovery events
        this.discovery.on('exploration:start', (data) => this.emit('autonomous:start', data));
        this.discovery.on('discovery:seeds', (data) => this.emit('autonomous:seeds', data));
        this.discovery.on('file:explored', (data) => this.emit('autonomous:file', data));
        this.discovery.on('exploration:terminate', (data) => this.emit('autonomous:terminate', data));
        this.discovery.on('exploration:complete', (data) => this.emit('autonomous:complete', data));
    }
    /**
     * Run autonomous validation based on intent
     * The AI will discover files, reason about them, and decide when to stop
     */
    async validate(options) {
        const startTime = Date.now();
        const redis = await (0, redis_1.getRedisClient)();
        logger_1.logger.info('Starting autonomous validation', {
            intent: options.intent,
            workspaceRoot: options.workspaceRoot,
            userPlan: options.userPlan
        });
        this.emit('validation:start', { intent: options.intent });
        try {
            // Phase 1: AI-driven file discovery and initial analysis
            const discoveryResult = await this.discovery.exploreAndValidate({
                intent: options.intent,
                workspaceRoot: options.workspaceRoot,
                entryHint: options.entryHint,
                maxFiles: options.preferences?.maxFiles || 25,
                maxDepth: options.preferences?.maxDepth || 5,
                confidenceThreshold: options.preferences?.confidenceThreshold || 0.85,
                userPlan: options.userPlan
            });
            logger_1.logger.info('Discovery complete', {
                exploredFiles: discoveryResult.exploredFiles.length,
                findings: discoveryResult.findings.length,
                confidence: discoveryResult.confidence,
                terminatedReason: discoveryResult.terminatedReason
            });
            // Phase 2: If we found issues during discovery, run full validators on those files
            let validatorResults = [];
            if (discoveryResult.exploredFiles.length > 0) {
                const filesWithContent = await this.loadFiles(discoveryResult.exploredFiles);
                // Run validators on discovered files
                validatorResults = await this.runValidationOnFiles(filesWithContent, options, discoveryResult.reasoningTrace);
            }
            // Phase 3: Merge and synthesize results
            const rawIssues = validatorResults.flatMap(r => r.issues);
            const allIssues = [...discoveryResult.findings, ...rawIssues];
            // Deduplicate issues
            const deduplicatedIssues = this.deduplicateIssues(allIssues);
            // Merge with consensus logic
            const mergedIssues = validatorResults.length > 0
                ? (0, merger_1.mergeResults)(validatorResults)
                : deduplicatedIssues;
            // Add autonomous discovery metadata to issues
            const enrichedIssues = mergedIssues.map(issue => ({
                ...issue,
                metadata: {
                    ...issue.metadata,
                    discoveredAutonomously: true,
                    reasoningTrace: discoveryResult.reasoningTrace.slice(0, 5), // Top 5 reasoning steps
                    explorationConfidence: discoveryResult.confidence
                }
            }));
            const sortedIssues = (0, utils_1.sortIssues)(enrichedIssues);
            const filteredIssues = this.filterIssuesByPriority(sortedIssues, options.preferences?.maxIssues || 50);
            // Phase 4: Generate summary
            const summary = this.generateSummary(filteredIssues, discoveryResult.confidence);
            // Phase 5: Calculate stats
            const stats = {
                cacheHit: false,
                latencyMs: Date.now() - startTime,
                validatorsRun: ['autonomous-discovery', ...this.getValidatorNames()],
                aiCalls: discoveryResult.exploredFiles.length + 1, // Initial + per file
                costEstimate: this.calculateCostEstimate(discoveryResult.exploredFiles.length),
                totalTokensUsed: this.estimateTokensUsed(discoveryResult.exploredFiles.length)
            };
            const result = {
                issues: filteredIssues,
                rawIssues: allIssues,
                summary,
                stats,
                meta: {
                    validatorVersion: '2.0.0-autonomous',
                    rulesHash: 'intent-driven',
                    autonomous: true,
                    explorationData: {
                        filesExplored: discoveryResult.exploredFiles.length,
                        confidence: discoveryResult.confidence,
                        terminatedReason: discoveryResult.terminatedReason,
                        reasoningTrace: discoveryResult.reasoningTrace
                    }
                },
                validationComplete: true,
                layersCompleted: 'autonomous-discovery,full-validation'
            };
            // Cache result
            if (redis && !options.skipCache) {
                const cacheKey = (0, utils_1.generateCacheKey)((0, utils_1.hashContent)(options.intent, 'autonomous', '2.0.0'));
                await redis.setEx(cacheKey, config_1.config.cache.ttl.ai, JSON.stringify(result));
            }
            this.emit('validation:complete', {
                filesExplored: discoveryResult.exploredFiles.length,
                issuesFound: filteredIssues.length,
                confidence: discoveryResult.confidence
            });
            return result;
        }
        catch (error) {
            logger_1.logger.error('Autonomous validation error:', error);
            this.emit('validation:error', { error });
            return {
                issues: [],
                rawIssues: [],
                summary: {
                    countsBySeverity: { critical: 0, major: 0, minor: 0, info: 0 },
                    topSources: [],
                    confidenceAvg: 0,
                    securityCount: 0,
                    accessibilityCount: 0,
                    performanceCount: 0
                },
                stats: {
                    cacheHit: false,
                    latencyMs: Date.now() - startTime,
                    validatorsRun: [],
                    aiCalls: 0,
                    costEstimate: 0,
                    totalTokensUsed: 0
                },
                meta: {
                    validatorVersion: '2.0.0-autonomous',
                    rulesHash: 'intent-driven',
                    autonomous: true,
                    error: error.message
                },
                validationComplete: false,
                layersCompleted: 'none'
            };
        }
    }
    /**
     * Load file contents for discovered files
     */
    async loadFiles(filePaths) {
        const files = [];
        for (const filePath of filePaths) {
            try {
                const content = await fs.promises.readFile(filePath, 'utf-8');
                files.push({ path: filePath, content });
            }
            catch (error) {
                logger_1.logger.warn(`Failed to load file ${filePath}:`, error);
            }
        }
        return files;
    }
    /**
     * Run traditional validators on discovered files
     */
    async runValidationOnFiles(files, options, reasoningTrace) {
        const allInstances = manager_1.validatorManager.getValidators();
        const results = [];
        // Filter by privacy mode
        const instancesToRun = options.preferences?.privacyMode === 'local-only'
            ? allInstances.filter(v => !v.manifest.capabilities?.requiresNetwork)
            : allInstances;
        for (const file of files) {
            const language = this.detectLanguage(file.path);
            // Redact sensitive data
            const { content: redactedContent } = (0, utils_1.redactSensitiveData)(file.content, {
                redactEmails: false,
                redactPhones: true
            });
            const runnerInput = {
                content: redactedContent,
                fileName: path.basename(file.path),
                language,
                options: { maxIssues: options.preferences?.maxIssues || 50 }
            };
            const runnerContext = {
                userId: options.userId,
                privacyMode: options.preferences?.privacyMode || 'third-party-allowed',
                preferences: options.preferences,
                workspaceRoot: options.workspaceRoot,
                autonomousMode: true,
                reasoningTrace
            };
            const fileResults = await (0, runner_1.runValidators)(instancesToRun, runnerInput, runnerContext, {
                priorityMode: true,
                layeredMode: true,
                userPlan: options.userPlan
            });
            // Tag results with file path
            for (const result of fileResults) {
                for (const issue of result.issues) {
                    if (!issue.metadata)
                        issue.metadata = {};
                    issue.metadata.filePath = file.path;
                    issue.metadata.autonomousDiscovery = true;
                }
            }
            results.push(...fileResults);
        }
        return results;
    }
    /**
     * Deduplicate issues based on message and location
     */
    deduplicateIssues(issues) {
        const seen = new Map();
        for (const issue of issues) {
            const key = `${issue.message}:${issue.range?.startLine}:${issue.metadata?.filePath}`;
            const existing = seen.get(key);
            if (!existing || (issue.confidence || 0) > (existing.confidence || 0)) {
                seen.set(key, issue);
            }
        }
        return Array.from(seen.values());
    }
    /**
     * Filter issues by priority
     */
    filterIssuesByPriority(issues, maxIssues) {
        const severityOrder = { critical: 0, major: 1, minor: 2, info: 3 };
        const sorted = [...issues].sort((a, b) => {
            const sevDiff = severityOrder[a.severity] - severityOrder[b.severity];
            if (sevDiff !== 0)
                return sevDiff;
            return (b.confidence || 0) - (a.confidence || 0);
        });
        return sorted.slice(0, maxIssues);
    }
    /**
     * Generate validation summary
     */
    generateSummary(issues, confidence) {
        const countsBySeverity = {
            critical: 0,
            major: 0,
            minor: 0,
            info: 0
        };
        const sources = new Set();
        let securityCount = 0;
        let accessibilityCount = 0;
        let performanceCount = 0;
        for (const issue of issues) {
            countsBySeverity[issue.severity]++;
            sources.add(issue.source);
            if (issue.tags?.includes('security'))
                securityCount++;
            if (issue.tags?.includes('accessibility'))
                accessibilityCount++;
            if (issue.tags?.includes('performance'))
                performanceCount++;
        }
        return {
            countsBySeverity,
            topSources: Array.from(sources).slice(0, 3),
            confidenceAvg: confidence,
            securityCount,
            accessibilityCount,
            performanceCount
        };
    }
    /**
     * Detect language from file path
     */
    detectLanguage(filePath) {
        const ext = path.extname(filePath).toLowerCase();
        const langMap = {
            '.js': 'javascript',
            '.jsx': 'javascript',
            '.ts': 'typescript',
            '.tsx': 'typescript',
            '.py': 'python',
            '.java': 'java',
            '.go': 'go',
            '.rs': 'rust',
            '.cpp': 'cpp',
            '.c': 'c'
        };
        return langMap[ext] || 'javascript';
    }
    /**
     * Get validator names for stats
     */
    getValidatorNames() {
        return manager_1.validatorManager.getValidators().map(v => v.manifest.name || 'unknown');
    }
    /**
     * Estimate cost based on files explored
     */
    calculateCostEstimate(filesExplored) {
        // Rough estimate: $0.01 per file for AI analysis
        return filesExplored * 0.01;
    }
    /**
     * Estimate tokens used
     */
    estimateTokensUsed(filesExplored) {
        // Rough estimate: 2000 tokens per file
        return filesExplored * 2000;
    }
}
exports.AutonomousOrchestrator = AutonomousOrchestrator;
// Export singleton instance
exports.autonomousOrchestrator = new AutonomousOrchestrator();
exports.default = AutonomousOrchestrator;
//# sourceMappingURL=autonomousOrchestrator.js.map