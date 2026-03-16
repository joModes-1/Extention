"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const zod_1 = require("zod");
const types_1 = require("@ai-validator/shared/types");
const orchestrator_1 = require("../orchestrator");
const validation_1 = require("../middleware/validation");
const logger_1 = require("../config/logger");
const router = (0, express_1.Router)();
const windsufValidateSchema = zod_1.z.object({
    filePath: zod_1.z.string(),
    content: zod_1.z.string(),
    language: zod_1.z.string().optional(),
    autoApplyFixes: zod_1.z.boolean().optional().default(false),
    userId: zod_1.z.string().optional(),
    userPlan: zod_1.z.nativeEnum(types_1.UserPlan).optional(),
    mode: zod_1.z.enum(['sync', 'async', 'auto-fix']).optional(),
    preferences: zod_1.z.record(zod_1.z.any()).optional()
});
router.post('/windsurf/validate-and-fix', (0, validation_1.validateRequest)(windsufValidateSchema), async (req, res, next) => {
    try {
        const { filePath, content, language, autoApplyFixes, userId, userPlan, mode, preferences } = req.body;
        const derivedUserId = userId ?? 'windsurf-guest';
        const derivedPlan = userPlan ?? types_1.UserPlan.PRO;
        const derivedMode = mode ?? 'sync';
        logger_1.logger.info('Windsurf validation request', {
            filePath,
            autoApplyFixes,
            userId: derivedUserId,
            userPlan: derivedPlan,
            mode: derivedMode
        });
        const result = await (0, orchestrator_1.orchestrateValidation)({
            content,
            fileName: extractFileName(filePath),
            fileType: 'code',
            language: language ?? detectLanguageFromPath(filePath),
            validatorType: types_1.ValidatorType.CODE,
            aiTool: 'windsurf',
            autoFix: !!autoApplyFixes,
            selectionRanges: [],
            preferences,
            userId: derivedUserId,
            userPlan: derivedPlan,
            mode: derivedMode,
            source: 'ai-generated'
        });
        let fixedContent = content;
        let appliedFixes = [];
        if (autoApplyFixes && Array.isArray(result.issues) && result.issues.length > 0) {
            const fixResult = applyFixesToContent(content, result.issues);
            fixedContent = fixResult.content;
            appliedFixes = fixResult.appliedFixes;
        }
        res.json({
            success: true,
            data: {
                issues: result.issues ?? [],
                stats: result.stats,
                summary: result.summary,
                appliedFixes,
                fixedIssues: appliedFixes.length,
                originalIssueCount: Array.isArray(result.issues) ? result.issues.length : 0,
                remainingIssues: Array.isArray(result.issues)
                    ? Math.max(result.issues.length - appliedFixes.length, 0)
                    : 0,
                fixedContent: autoApplyFixes ? fixedContent : undefined
            }
        });
    }
    catch (error) {
        next(error);
    }
});
router.get('/windsurf/health', (_req, res) => {
    res.json({
        status: 'healthy',
        service: 'AI Validator - Windsurf Integration',
        timestamp: new Date().toISOString(),
        endpoints: {
            validateAndFix: 'POST /api/v1/windsurf/validate-and-fix'
        }
    });
});
function applyFixesToContent(content, issues) {
    const lines = content.split('\n');
    const appliedFixes = [];
    const fixableIssues = issues
        .filter((issue) => issue?.suggestedFix?.replacement && issue?.range)
        .sort((a, b) => b.range.startLine - a.range.startLine);
    for (const issue of fixableIssues) {
        try {
            const { startLine, startCol, endLine, endCol } = issue.range;
            const replacement = issue.suggestedFix.replacement;
            if (startLine <= 0 || startLine > lines.length || endLine <= 0 || endLine > lines.length) {
                continue;
            }
            const before = lines[startLine - 1].slice(0, startCol);
            const after = lines[endLine - 1].slice(endCol);
            lines[startLine - 1] = `${before}${replacement}${after}`;
            if (endLine > startLine) {
                lines.splice(startLine, endLine - startLine);
            }
            appliedFixes.push({
                issue: issue.message ?? 'Unknown issue',
                line: startLine,
                fix: replacement,
                severity: issue.severity
            });
        }
        catch (err) {
            logger_1.logger.warn('Failed to apply fix', {
                error: err instanceof Error ? err.message : 'Unknown error',
                issue: issue?.message
            });
        }
    }
    return {
        content: lines.join('\n'),
        appliedFixes
    };
}
function detectLanguageFromPath(filePath) {
    const ext = filePath.split('.').pop()?.toLowerCase();
    const languageMap = {
        js: 'javascript',
        jsx: 'javascript',
        ts: 'typescript',
        tsx: 'typescript',
        py: 'python',
        java: 'java',
        go: 'go',
        rs: 'rust',
        cpp: 'cpp',
        c: 'c',
        cs: 'csharp',
        php: 'php',
        rb: 'ruby'
    };
    return languageMap[ext ?? ''] ?? 'javascript';
}
function extractFileName(filePath) {
    const segments = filePath.split(/[\\/]/);
    return segments.pop() || 'unknown';
}
exports.default = router;
//# sourceMappingURL=windsurf.js.map