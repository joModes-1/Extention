import { Router } from 'express';
import { z } from 'zod';
import { UserPlan, ValidatorType } from '@ai-validator/shared/types';
import { orchestrateValidation } from '../orchestrator';
import { validateRequest } from '../middleware/validation';
import { logger } from '../config/logger';

const router = Router();

const windsufValidateSchema = z.object({
  filePath: z.string(),
  content: z.string(),
  language: z.string().optional(),
  autoApplyFixes: z.boolean().optional().default(false),
  userId: z.string().optional(),
  userPlan: z.nativeEnum(UserPlan).optional(),
  mode: z.enum(['sync', 'async', 'auto-fix']).optional(),
  preferences: z.record(z.any()).optional()
});

router.post(
  '/windsurf/validate-and-fix',
  validateRequest(windsufValidateSchema),
  async (req, res, next) => {
    try {
      const {
        filePath,
        content,
        language,
        autoApplyFixes,
        userId,
        userPlan,
        mode,
        preferences
      } = req.body as z.infer<typeof windsufValidateSchema>;

      const derivedUserId = userId ?? 'windsurf-guest';
      const derivedPlan = userPlan ?? UserPlan.PRO;
      const derivedMode = mode ?? 'sync';

      logger.info('Windsurf validation request', {
        filePath,
        autoApplyFixes,
        userId: derivedUserId,
        userPlan: derivedPlan,
        mode: derivedMode
      });

      const result = await orchestrateValidation({
        content,
        fileName: extractFileName(filePath),
        fileType: 'code',
        language: language ?? detectLanguageFromPath(filePath),
        validatorType: ValidatorType.CODE,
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
      let appliedFixes: any[] = [];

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
    } catch (error) {
      next(error);
    }
  }
);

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

function applyFixesToContent(content: string, issues: any[]): {
  content: string;
  appliedFixes: Array<{
    issue: string;
    line: number;
    fix: string;
    severity?: string;
  }>;
} {
  const lines = content.split('\n');
  const appliedFixes: Array<{
    issue: string;
    line: number;
    fix: string;
    severity?: string;
  }> = [];

  const fixableIssues = issues
    .filter((issue) => issue?.suggestedFix?.replacement && issue?.range)
    .sort((a: any, b: any) => b.range.startLine - a.range.startLine);

  for (const issue of fixableIssues) {
    try {
      const { startLine, startCol, endLine, endCol } = issue.range;
      const replacement: string = issue.suggestedFix.replacement;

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
    } catch (err) {
      logger.warn('Failed to apply fix', {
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

function detectLanguageFromPath(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase();
  const languageMap: Record<string, string> = {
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

function extractFileName(filePath: string): string {
  const segments = filePath.split(/[\\/]/);
  return segments.pop() || 'unknown';
}

export default router;
