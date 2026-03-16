"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_WEIGHTS = void 0;
exports.calculateConfidence = calculateConfidence;
exports.adjustSeverity = adjustSeverity;
exports.sortIssues = sortIssues;
exports.filterIssuesByPriority = filterIssuesByPriority;
const validation_1 = require("../types/validation");
exports.DEFAULT_WEIGHTS = {
    staticTrust: 0.35,
    agreement: 0.25,
    entropyPenalty: 0.15,
    historyWeight: 0.15,
    signalStrength: 0.10
};
function calculateConfidence(issues, weights = exports.DEFAULT_WEIGHTS) {
    if (issues.length === 0)
        return 1.0;
    // Group issues by range
    const issuesByRange = new Map();
    issues.forEach(issue => {
        const key = `${issue.range.startLine}-${issue.range.endLine}`;
        if (!issuesByRange.has(key)) {
            issuesByRange.set(key, []);
        }
        issuesByRange.get(key).push(issue);
    });
    // Calculate agreement score
    const agreementScore = calculateAgreement(issuesByRange);
    // Calculate static trust score
    const staticTrustScore = calculateStaticTrust(issues);
    // Calculate entropy (uncertainty)
    const entropyScore = 1 - calculateEntropy(issues);
    // Combine scores
    const confidence = weights.staticTrust * staticTrustScore +
        weights.agreement * agreementScore +
        weights.entropyPenalty * entropyScore +
        weights.historyWeight * 0.5 + // Placeholder for historical data
        weights.signalStrength * 0.7; // Placeholder for signal strength
    return Math.max(0, Math.min(1, confidence));
}
function calculateAgreement(issuesByRange) {
    let totalAgreement = 0;
    let rangeCount = 0;
    issuesByRange.forEach(rangeIssues => {
        if (rangeIssues.length > 1) {
            // Check if validators agree on severity
            const severities = rangeIssues.map(i => i.severity);
            const uniqueSeverities = new Set(severities);
            const agreement = 1 - (uniqueSeverities.size - 1) / severities.length;
            totalAgreement += agreement;
            rangeCount++;
        }
        else {
            // Single validator, neutral agreement
            totalAgreement += 0.5;
            rangeCount++;
        }
    });
    return rangeCount > 0 ? totalAgreement / rangeCount : 0.5;
}
function calculateStaticTrust(issues) {
    const trustScores = {
        [validation_1.ValidatorSource.ESLINT]: 0.9,
        [validation_1.ValidatorSource.ESLINT_READY]: 0.85,
        [validation_1.ValidatorSource.FLAKE8]: 0.9,
        [validation_1.ValidatorSource.SEMGREP]: 0.95,
        [validation_1.ValidatorSource.AXE_CORE]: 0.9,
        [validation_1.ValidatorSource.CONTRAST]: 0.85,
        [validation_1.ValidatorSource.LOCAL_GRAMMAR]: 0.8,
        [validation_1.ValidatorSource.GPT4]: 0.75,
        [validation_1.ValidatorSource.CLAUDE]: 0.75,
        [validation_1.ValidatorSource.GEMINI]: 0.7,
        [validation_1.ValidatorSource.GROQ_LLAMA]: 0.72,
        [validation_1.ValidatorSource.GROQ_LLAMA_70B]: 0.78,
        [validation_1.ValidatorSource.GROQ_LLAMA_70B_ALT]: 0.76,
        [validation_1.ValidatorSource.CROSS_VALIDATOR]: 0.6
    };
    const scores = issues.map(i => trustScores[i.source] || 0.5);
    return scores.reduce((a, b) => a + b, 0) / scores.length;
}
function calculateEntropy(issues) {
    // Calculate Shannon entropy based on confidence distribution
    const confidences = issues.map(i => i.confidence);
    const bins = 10;
    const histogram = new Array(bins).fill(0);
    confidences.forEach(conf => {
        const bin = Math.floor(conf * bins);
        histogram[Math.min(bin, bins - 1)]++;
    });
    const total = confidences.length;
    let entropy = 0;
    histogram.forEach(count => {
        if (count > 0) {
            const probability = count / total;
            entropy -= probability * Math.log2(probability);
        }
    });
    return entropy / Math.log2(bins); // Normalize to [0, 1]
}
function adjustSeverity(severity, source, confidence) {
    // Security validators can escalate severity
    const securityValidators = [validation_1.ValidatorSource.SEMGREP];
    if (securityValidators.includes(source) && confidence > 0.8) {
        switch (severity) {
            case validation_1.Severity.MINOR:
                return validation_1.Severity.MAJOR;
            case validation_1.Severity.INFO:
                return validation_1.Severity.MINOR;
            default:
                return severity;
        }
    }
    // Low confidence can downgrade severity
    if (confidence < 0.3) {
        switch (severity) {
            case validation_1.Severity.CRITICAL:
                return validation_1.Severity.MAJOR;
            case validation_1.Severity.MAJOR:
                return validation_1.Severity.MINOR;
            case validation_1.Severity.MINOR:
                return validation_1.Severity.INFO;
            default:
                return severity;
        }
    }
    return severity;
}
function sortIssues(issues) {
    return issues.sort((a, b) => {
        // First by severity (critical first)
        const severityOrder = {
            [validation_1.Severity.CRITICAL]: 0,
            [validation_1.Severity.MAJOR]: 1,
            [validation_1.Severity.MINOR]: 2,
            [validation_1.Severity.INFO]: 3
        };
        const severityDiff = severityOrder[a.severity] - severityOrder[b.severity];
        if (severityDiff !== 0)
            return severityDiff;
        // Then by confidence (high confidence first)
        const confDiff = b.confidence - a.confidence;
        if (Math.abs(confDiff) > 0.1)
            return confDiff;
        // Finally by line number
        return a.range.startLine - b.range.startLine;
    });
}
function filterIssuesByPriority(issues, maxIssues, prioritizeSecurity = true) {
    let filtered = [...issues];
    if (prioritizeSecurity) {
        const securityIssues = filtered.filter(i => i.tags?.includes('security') ||
            i.source === validation_1.ValidatorSource.SEMGREP);
        const otherIssues = filtered.filter(i => !i.tags?.includes('security') &&
            i.source !== validation_1.ValidatorSource.SEMGREP);
        filtered = [...securityIssues, ...otherIssues];
    }
    filtered = sortIssues(filtered);
    return filtered.slice(0, maxIssues);
}
//# sourceMappingURL=scoring.js.map