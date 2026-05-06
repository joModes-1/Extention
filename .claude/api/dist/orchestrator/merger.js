"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.mergeResults = mergeResults;
const types_1 = require("@ai-validator/shared/types");
const utils_1 = require("@ai-validator/shared/utils");
const logger_1 = require("../config/logger");
function normalizeSeverity(severity) {
    const s = String(severity ?? '').toLowerCase();
    if (s === types_1.Severity.CRITICAL)
        return types_1.Severity.CRITICAL;
    if (s === types_1.Severity.MAJOR)
        return types_1.Severity.MAJOR;
    if (s === types_1.Severity.MINOR)
        return types_1.Severity.MINOR;
    if (s === types_1.Severity.INFO)
        return types_1.Severity.INFO;
    if (s === 'error' || s === 'high' || s === 'fatal' || s === 'blocker')
        return types_1.Severity.MAJOR;
    if (s === 'warning' || s === 'warn' || s === 'medium')
        return types_1.Severity.MINOR;
    if (s === 'suggestion' || s === 'low')
        return types_1.Severity.INFO;
    const n = typeof severity === 'number' ? severity : Number.NaN;
    if (!Number.isNaN(n)) {
        if (n >= 2)
            return types_1.Severity.MAJOR;
        if (n === 1)
            return types_1.Severity.MINOR;
        return types_1.Severity.INFO;
    }
    return types_1.Severity.INFO;
}
function normalizeRange(issue) {
    const range = issue?.range ?? {};
    const startLine = Number(range.startLine ?? 1);
    const endLine = Number(range.endLine ?? startLine);
    const startCol = Number(range.startCol ?? range.startColumn ?? 1);
    const endCol = Number(range.endCol ?? range.endColumn ?? startCol);
    return {
        startLine: Number.isFinite(startLine) && startLine > 0 ? startLine : 1,
        startCol: Number.isFinite(startCol) && startCol > 0 ? startCol : 1,
        endLine: Number.isFinite(endLine) && endLine > 0 ? endLine : 1,
        endCol: Number.isFinite(endCol) && endCol > 0 ? endCol : 1
    };
}
function mergeResults(results) {
    const mergedIssues = [];
    const seen = new Map();
    const isAiValidatorResult = (result) => {
        const rr = result;
        const md = rr?.metadata ?? {};
        if (md?.isAiValidator)
            return true;
        const id = String(md?.validatorId ?? '').toLowerCase();
        const name = String(md?.validatorName ?? '').toLowerCase();
        return id.includes('openai') || id.includes('claude') || id.includes('anthropic') || id.includes('gemini') ||
            name.includes('openai') || name.includes('claude') || name.includes('anthropic') || name.includes('gemini');
    };
    // Count AI validators that actually made a real AI call (not skipped/errored/no-token)
    const aiResults = results.filter((r) => {
        const rr = r;
        const md = rr?.metadata ?? {};
        if (rr?.status !== 'succeeded')
            return false;
        if (!isAiValidatorResult(r))
            return false;
        if (md?.skipped)
            return false;
        return (md?.tokensUsed || 0) > 0;
    });
    const totalAiValidators = aiResults.length;
    const consensusPossible = totalAiValidators >= 2;
    // STRICT: Require at least 2 validators to agree (or 50%+ if more than 3 validators)
    const consensusThreshold = consensusPossible
        ? Math.max(2, Math.ceil(totalAiValidators * 0.5))
        : 1;
    logger_1.logger.info(`Merging results from ${totalAiValidators} AI validators, consensus threshold: ${consensusThreshold}+ validators must agree`, { consensusPossible });
    // Group issues by location and message similarity
    const issueGroups = new Map();
    const normalizeText = (text) => {
        return String(text ?? '')
            .toLowerCase()
            .replace(/[`'"\[\]{}()]/g, ' ')
            .replace(/[^a-z0-9_\s:-]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    };
    const getSemanticSignature = (issue) => {
        const ruleId = String(issue?.ruleId ?? '').toLowerCase();
        const type = String(issue?.type ?? '').toLowerCase();
        const msg = normalizeText(String(issue.message ?? ''));
        // If a validator provides a stable ruleId/type, prefer that.
        if (ruleId && !ruleId.includes('ai-')) {
            return `rule:${ruleId}`;
        }
        if (type && type !== 'unknown') {
            return `type:${type}`;
        }
        // Heuristics for AI messages so different phrasings still cluster.
        if (msg.includes('sql injection') || (msg.includes('sql') && msg.includes('inject')))
            return 'ai:sqli';
        if (msg.includes('out-of-bounds') || (msg.includes('out of bounds')) || (msg.includes('index') && msg.includes('undefined')))
            return 'ai:oob';
        if ((msg.includes('toupperc') || msg.includes('tolowerc')) && (msg.includes('number') || msg.includes('string')))
            return 'ai:type-method-mismatch';
        if (msg.includes('weak password') || (msg.includes('password') && msg.includes('length')))
            return 'ai:weak-password';
        if (msg.includes('json.parse') || (msg.includes('json') && msg.includes('parse') && msg.includes('try')))
            return 'ai:json-parse';
        if (msg.includes('race condition') || (msg.includes('concurrent') && msg.includes('race')))
            return 'ai:race';
        if (msg.includes('null') && msg.includes('undefined'))
            return 'ai:null-undefined';
        // Fallback: first ~12 tokens
        return `ai:text:${msg.split(' ').slice(0, 12).join(' ')}`;
    };
    const getValidatorIdentity = (result) => {
        const rr = result;
        const md = rr?.metadata ?? {};
        return String(md?.validatorId ?? md?.validatorName ?? md?.validator ?? 'unknown-validator');
    };
    for (const result of results) {
        // Skip results with no issues array
        if (!result.issues || !Array.isArray(result.issues)) {
            continue;
        }
        // If this is an AI validator result but it didn't actually call the model, exclude it from consensus.
        // This prevents validators that short-circuit (misconfigured API key, rate limit, etc.) from forcing 2+ agreement.
        const md = result?.metadata ?? {};
        if (isAiValidatorResult(result) && (md?.tokensUsed || 0) <= 0) {
            continue;
        }
        for (const issue of result.issues) {
            const normalizedRange = normalizeRange(issue);
            const normalizedSeverity = normalizeSeverity(issue.severity);
            const validatorIdentity = getValidatorIdentity(result);
            const message = String(issue?.message ?? issue?.title ?? 'Unknown issue');
            const source = String(issue?.source ?? 'unknown');
            const ruleId = issue?.ruleId != null ? String(issue.ruleId) : '';
            const type = issue?.type != null ? String(issue.type) : undefined;
            // Create a location-first group key (within 3 lines is "same location").
            // Do NOT include message text here; models often describe the same bug differently.
            const fileKey = String(issue?.metadata?.fileName ?? issue?.fileName ?? '');
            const locationKey = `${fileKey}:${Math.floor(normalizedRange.startLine / 5)}`;
            const signature = getSemanticSignature({ ...issue, message });
            const groupKey = `${locationKey}:${signature}`;
            const normalizedIssue = {
                ...issue,
                message,
                source,
                ruleId,
                type,
                range: normalizedRange,
                severity: normalizedSeverity,
                confidence: issue.confidence ?? 0.8,
                metadata: {
                    ...(issue.metadata ?? {}),
                    mergedCount: 1,
                    sources: [source],
                    validatorIdentity,
                    semanticSignature: signature
                }
            };
            // Group by location+signature (more likely to represent the same underlying issue)
            if (!issueGroups.has(groupKey)) {
                issueGroups.set(groupKey, []);
            }
            issueGroups.get(groupKey).push(normalizedIssue);
        }
    }
    // Apply consensus filtering
    let consensusKept = 0;
    let consensusRejected = 0;
    for (const [_groupKey, issues] of issueGroups) {
        const issuesForConsensus = issues;
        // Count unique validators for this location
        const uniqueValidators = new Set(issuesForConsensus.map(i => String(i.metadata?.validatorIdentity ?? i.source)));
        const consensusCount = uniqueValidators.size;
        // Get the best issue from this group (highest confidence)
        const bestIssue = issuesForConsensus.reduce((best, current) => (current.confidence || 0) > (best.confidence || 0) ? current : best);
        // Apply consensus threshold
        const consensusMet = consensusCount >= consensusThreshold;
        if (consensusMet) {
            // Consensus met - boost confidence
            const consensusBoost = Math.min(0.2 * (consensusCount - 1), 0.4);
            bestIssue.confidence = Math.min(1, (bestIssue.confidence || 0.8) + consensusBoost);
        }
        bestIssue.metadata = {
            ...bestIssue.metadata,
            mergedCount: issuesForConsensus.length,
            sources: Array.from(uniqueValidators),
            consensus: consensusMet,
            consensusCount,
            totalValidators: totalAiValidators,
            ...(consensusPossible
                ? (!consensusMet ? { warning: 'Low consensus - verify manually' } : {})
                : {})
        };
        mergedIssues.push(bestIssue);
        consensusKept++;
    }
    logger_1.logger.info(`Consensus labeling: ${consensusKept} issues kept (${consensusRejected} rejected due to low consensus)`);
    return mergedIssues;
}
function mergeOverlappingIssues(issues) {
    // If issues are identical, just return one with boosted confidence
    const uniqueMessages = new Set(issues.map(i => i.message));
    if (uniqueMessages.size === 1) {
        const first = issues[0];
        return {
            ...first,
            confidence: Math.min(1, first.confidence + (issues.length - 1) * 0.1),
            metadata: {
                ...first.metadata,
                mergedCount: issues.length,
                sources: issues.map(i => i.source)
            }
        };
    }
    // Different messages - need to decide which to keep
    // Sort by severity and confidence
    issues.sort((a, b) => {
        const severityOrder = {
            'critical': 0,
            'major': 1,
            'minor': 2,
            'info': 3
        };
        const sevDiff = severityOrder[a.severity] - severityOrder[b.severity];
        if (sevDiff !== 0)
            return sevDiff;
        return b.confidence - a.confidence;
    });
    const primary = issues[0];
    const otherMessages = issues.slice(1).map(i => i.message);
    // Calculate consensus
    const severities = issues.map(i => i.severity);
    const sameSeverity = severities.every(s => s === primary.severity);
    const consensusBoost = sameSeverity ? 0.2 : 0;
    return {
        ...primary,
        confidence: Math.min(1, primary.confidence + consensusBoost),
        severity: (0, utils_1.adjustSeverity)(primary.severity, primary.source, primary.confidence + consensusBoost),
        metadata: {
            ...primary.metadata,
            mergedCount: issues.length,
            sources: issues.map(i => i.source),
            alternativeMessages: otherMessages,
            consensus: sameSeverity
        }
    };
}
function mergeNearbyIssues(issues) {
    const merged = [];
    const used = new Set();
    for (let i = 0; i < issues.length; i++) {
        if (used.has(i))
            continue;
        const current = issues[i];
        const nearby = [];
        // Find nearby issues (within 2 lines)
        for (let j = i + 1; j < issues.length; j++) {
            if (used.has(j))
                continue;
            const other = issues[j];
            if (isNearby(current.range, other.range, 2)) {
                // Check if they might be related
                if (areRelated(current, other)) {
                    nearby.push(other);
                    used.add(j);
                }
            }
        }
        if (nearby.length > 0) {
            // Merge nearby related issues
            const allIssues = [current, ...nearby];
            const mergedIssue = createCompositeIssue(allIssues);
            merged.push(mergedIssue);
        }
        else {
            merged.push(current);
        }
        used.add(i);
    }
    return merged;
}
function isNearby(range1, range2, maxDistance) {
    const lineDiff = Math.abs(range1.startLine - range2.startLine);
    return lineDiff <= maxDistance;
}
function areRelated(issue1, issue2) {
    // Same type and similar severity
    if (issue1.type === issue2.type) {
        const severityOrder = {
            'critical': 0,
            'major': 1,
            'minor': 2,
            'info': 3
        };
        const sevDiff = Math.abs(severityOrder[issue1.severity] - severityOrder[issue2.severity]);
        if (sevDiff <= 1)
            return true;
    }
    // Same rule or tag
    if (issue1.ruleId && issue1.ruleId === issue2.ruleId)
        return true;
    const tags1 = new Set(issue1.tags || []);
    const tags2 = new Set(issue2.tags || []);
    const commonTags = [...tags1].filter(t => tags2.has(t));
    return commonTags.length > 0;
}
function createCompositeIssue(issues) {
    // Use highest severity issue as primary
    issues.sort((a, b) => {
        const severityOrder = {
            'critical': 0,
            'major': 1,
            'minor': 2,
            'info': 3
        };
        return severityOrder[a.severity] - severityOrder[b.severity];
    });
    const primary = issues[0];
    // Expand range to cover all issues
    const minLine = Math.min(...issues.map(i => i.range.startLine));
    const maxLine = Math.max(...issues.map(i => i.range.endLine));
    const minCol = Math.min(...issues.map(i => i.range.startCol));
    const maxCol = Math.max(...issues.map(i => i.range.endCol));
    // Combine messages
    const allMessages = issues.map(i => `• ${i.message}`).join('\n');
    return {
        ...primary,
        message: `Multiple related issues:\n${allMessages}`,
        range: {
            startLine: minLine,
            startCol: minCol,
            endLine: maxLine,
            endCol: maxCol
        },
        metadata: {
            ...primary.metadata,
            composite: true,
            issueCount: issues.length,
            allSeverities: issues.map(i => i.severity),
            allSources: issues.map(i => i.source)
        }
    };
}
//# sourceMappingURL=merger.js.map