"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const logger_1 = require("../logger");
function isAiAssessment(issue) {
    return issue.ruleId === 'ai-assessment' || (issue.source ?? '').includes('llama') || (issue.source ?? '').includes('openai') || (issue.source ?? '').includes('gemini') || (issue.source ?? '').includes('claude');
}
function postProcessAndFilter(issues, options) {
    const localIssues = [];
    const aiAssessments = [];
    for (const issue of issues) {
        if (isAiAssessment(issue)) {
            aiAssessments.push(issue);
        }
        else {
            localIssues.push(issue);
        }
    }
    const finalIssues = [];
    const consumedAiAssessments = new Set();
    // First, add all local issues and enrich them with AI assessments
    for (const localIssue of localIssues) {
        const enrichedIssue = { ...localIssue, metadata: { ...(localIssue.metadata ?? {}) } };
        const matchingAssessments = [];
        for (const ai of aiAssessments) {
            if (consumedAiAssessments.has(ai))
                continue;
            const sameRange = ai.range.startLine === localIssue.range.startLine &&
                ai.range.endLine === localIssue.range.endLine;
            const messageMatch = localIssue.message &&
                typeof ai.message === 'string' &&
                ai.message.toLowerCase().includes(localIssue.message.toLowerCase());
            if (sameRange && messageMatch) {
                matchingAssessments.push({
                    source: ai.source,
                    assessment: ai.metadata?.assessment ?? {},
                    confidence: ai.confidence
                });
                consumedAiAssessments.add(ai);
            }
        }
        if (matchingAssessments.length > 0) {
            enrichedIssue.metadata.aiAssessments = matchingAssessments;
        }
        finalIssues.push(enrichedIssue);
    }
    // Add any AI assessments that were NOT merged into a local issue
    for (const ai of aiAssessments) {
        if (!consumedAiAssessments.has(ai)) {
            finalIssues.push(ai);
        }
    }
    // Sort issues by severity and line number
    finalIssues.sort((a, b) => {
        const severityOrder = { critical: 0, major: 1, minor: 2, info: 3 };
        if (severityOrder[a.severity] !== severityOrder[b.severity]) {
            return severityOrder[a.severity] - severityOrder[b.severity];
        }
        return a.range.startLine - b.range.startLine;
    });
    const maxIssues = options?.maxIssues ?? 100;
    if (finalIssues.length > maxIssues) {
        logger_1.logger.info(`Truncating ${finalIssues.length} issues to ${maxIssues}`);
        return finalIssues.slice(0, maxIssues);
    }
    return finalIssues;
}
module.exports = { postProcessAndFilter };
//# sourceMappingURL=postProcess.js.map