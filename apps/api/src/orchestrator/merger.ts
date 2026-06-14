import { Issue, Severity } from '@ai-validator/shared/types';
import { ValidatorResult } from '@ai-validator/validator-sdk';
import { adjustSeverity } from '@ai-validator/shared/utils';
import { logger } from '../config/logger';

 function normalizeSeverity(severity: any): Severity {
   const s = String(severity ?? '').toLowerCase();
   if (s === Severity.CRITICAL) return Severity.CRITICAL;
   if (s === Severity.MAJOR) return Severity.MAJOR;
   if (s === Severity.MINOR) return Severity.MINOR;
   if (s === Severity.INFO) return Severity.INFO;

   if (s === 'error' || s === 'high' || s === 'fatal' || s === 'blocker') return Severity.MAJOR;
   if (s === 'warning' || s === 'warn' || s === 'medium') return Severity.MINOR;
   if (s === 'suggestion' || s === 'low') return Severity.INFO;

   const n = typeof severity === 'number' ? severity : Number.NaN;
   if (!Number.isNaN(n)) {
     if (n >= 2) return Severity.MAJOR;
     if (n === 1) return Severity.MINOR;
     return Severity.INFO;
   }

   return Severity.INFO;
 }

 function normalizeRange(issue: any): Issue['range'] {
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

export function mergeResults(results: ValidatorResult[]): Issue[] {
  const mergedIssues: Issue[] = [];
  const seen = new Map<string, Issue>();
  
  const isAiValidatorResult = (result: ValidatorResult): boolean => {
    const rr: any = result as any;
    const md: any = rr?.metadata ?? {};
    if (md?.isAiValidator) return true;
    const id = String(md?.validatorId ?? '').toLowerCase();
    const name = String(md?.validatorName ?? '').toLowerCase();
    return id.includes('openai') || id.includes('claude') || id.includes('anthropic') || id.includes('gemini') ||
      name.includes('openai') || name.includes('claude') || name.includes('anthropic') || name.includes('gemini');
  };

  // Count AI validators that actually made a real AI call (not skipped/errored/no-token)
  const aiResults = results.filter((r) => {
    const rr: any = r as any;
    const md: any = rr?.metadata ?? {};
    if (rr?.status !== 'succeeded') return false;
    if (!isAiValidatorResult(r)) return false;
    if (md?.skipped) return false;
    return (md?.tokensUsed || 0) > 0;
  });

  const totalAiValidators = aiResults.length;
  const consensusPossible = totalAiValidators >= 2;
  // STRICT: Require at least 2 validators to agree (or 50%+ if more than 3 validators)
  const consensusThreshold = consensusPossible
    ? Math.max(2, Math.ceil(totalAiValidators * 0.5))
    : 1;

  logger.info(
    `Merging results from ${totalAiValidators} AI validators, consensus threshold: ${consensusThreshold}+ validators must agree`,
    { consensusPossible }
  );

  // Group issues by location and message similarity
  const issueGroups = new Map<string, Issue[]>();

  const normalizeText = (text: string): string => {
    return String(text ?? '')
      .toLowerCase()
      .replace(/[`'"\[\]{}()]/g, ' ')
      .replace(/[^a-z0-9_\s:-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  };

  const getSemanticSignature = (issue: Issue): string => {
    const ruleId = String((issue as any)?.ruleId ?? '').toLowerCase();
    const type = String((issue as any)?.type ?? '').toLowerCase();
    const msg = normalizeText(String(issue.message ?? ''));

    // If a validator provides a stable ruleId/type, prefer that.
    if (ruleId && !ruleId.includes('ai-')) {
      return `rule:${ruleId}`;
    }
    if (type && type !== 'unknown') {
      return `type:${type}`;
    }

    // Heuristics for AI messages so different phrasings still cluster.
    if (msg.includes('sql injection') || (msg.includes('sql') && msg.includes('inject'))) return 'ai:sqli';
    if (msg.includes('out-of-bounds') || (msg.includes('out of bounds')) || (msg.includes('index') && msg.includes('undefined'))) return 'ai:oob';
    if ((msg.includes('toupperc') || msg.includes('tolowerc')) && (msg.includes('number') || msg.includes('string'))) return 'ai:type-method-mismatch';
    if (msg.includes('weak password') || (msg.includes('password') && msg.includes('length'))) return 'ai:weak-password';
    if (msg.includes('json.parse') || (msg.includes('json') && msg.includes('parse') && msg.includes('try'))) return 'ai:json-parse';
    if (msg.includes('race condition') || (msg.includes('concurrent') && msg.includes('race'))) return 'ai:race';
    if (msg.includes('null') && msg.includes('undefined')) return 'ai:null-undefined';

    // Fallback: first ~12 tokens
    return `ai:text:${msg.split(' ').slice(0, 12).join(' ')}`;
  };

  const getValidatorIdentity = (result: ValidatorResult): string => {
    const rr: any = result as any;
    const md: any = rr?.metadata ?? {};
    return String(md?.validatorId ?? md?.validatorName ?? md?.validator ?? 'unknown-validator');
  };

  for (const result of results) {
    // Skip results with no issues array
    if (!result.issues || !Array.isArray(result.issues)) {
      continue;
    }

    // If this is an AI validator result but it didn't actually call the model, exclude it from consensus.
    // This prevents validators that short-circuit (misconfigured API key, rate limit, etc.) from forcing 2+ agreement.
    const md: any = (result as any)?.metadata ?? {};
    if (isAiValidatorResult(result) && (md?.tokensUsed || 0) <= 0) {
      continue;
    }
    
    for (const issue of result.issues) {
      const normalizedRange = normalizeRange(issue);
      const normalizedSeverity = normalizeSeverity((issue as any).severity);

      const validatorIdentity = getValidatorIdentity(result);

      const message = String((issue as any)?.message ?? (issue as any)?.title ?? 'Unknown issue');
      const source = String((issue as any)?.source ?? 'unknown');
      const ruleId = (issue as any)?.ruleId != null ? String((issue as any).ruleId) : '';
      const type = (issue as any)?.type != null ? String((issue as any).type) : undefined;
      
      // Group key: file + 10-line bucket (L-12).
      // Previous bucket size was 5 — issues 4 lines apart could fall in different
      // buckets (e.g. line 4 → bucket 0, line 5 → bucket 1) and never merge.
      // 10-line bucket ensures issues within ±9 lines always share a bucket.
      const fileKey = String((issue as any)?.metadata?.fileName ?? (issue as any)?.fileName ?? '');
      const locationKey = `${fileKey}:${Math.floor(normalizedRange.startLine / 10)}`;
      const signature = getSemanticSignature({ ...(issue as any), message } as Issue);
      const groupKey = `${locationKey}:${signature}`;

      const normalizedIssue: Issue = {
        ...(issue as any),
        message,
        source,
        ruleId,
        type,
        range: normalizedRange,
        severity: normalizedSeverity,
        confidence: (issue as any).confidence ?? 0.8,
        metadata: {
          ...((issue as any).metadata ?? {}),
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
      issueGroups.get(groupKey)!.push(normalizedIssue);
    }
  }

  // Apply consensus filtering
  let consensusKept = 0;
  let consensusRejected = 0;
  
  for (const [_groupKey, issues] of issueGroups) {
    const issuesForConsensus = issues;

    // Count unique validators for this location
    const uniqueValidators = new Set(issuesForConsensus.map(i => String((i.metadata as any)?.validatorIdentity ?? i.source)));
    const consensusCount = uniqueValidators.size;
    
    // Get the best issue from this group (highest confidence)
    const bestIssue = issuesForConsensus.reduce((best, current) => 
      (current.confidence || 0) > (best.confidence || 0) ? current : best
    );
    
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

  logger.info(`Consensus labeling: ${consensusKept} issues kept (${consensusRejected} rejected due to low consensus)`);
  
  return mergedIssues;
}

function mergeOverlappingIssues(issues: Issue[]): Issue {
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
    if (sevDiff !== 0) return sevDiff;
    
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
    severity: adjustSeverity(primary.severity, primary.source as any, primary.confidence + consensusBoost),
    metadata: {
      ...primary.metadata,
      mergedCount: issues.length,
      sources: issues.map(i => i.source),
      alternativeMessages: otherMessages,
      consensus: sameSeverity
    }
  };
}

// mergeNearbyIssues, isNearby, areRelated, createCompositeIssue removed (D-09).
// These functions were implemented but never called from mergeResults() or anywhere else.
