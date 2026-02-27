const fs = require('fs');
const path = require('path');

const { loadValidators, getValidatorInstances } = require('../dist/validators');
const { runValidators } = require('../dist/orchestrator/runner');
const { mergeResults } = require('../dist/orchestrator/merger');

function isValidMergedSeverity(sev) {
  return sev === 'critical' || sev === 'major' || sev === 'minor' || sev === 'info';
}

describe('Comprehensive validator + merge output (UI/Ai result)', () => {
  test('logs per-validator findings and merged issues with normalized severity/range', async () => {
    process.env.VALIDATOR_TIMEOUT_MS = '0';
    process.env.ESLINT_TIMEOUT_MS = '0';

    await loadValidators();
    const validators = await getValidatorInstances();

    const repoRoot = path.resolve(__dirname, '..', '..', '..');
    const filePath = path.join(repoRoot, 'test-comprehensive-errors.ts');
    const content = fs.readFileSync(filePath, 'utf-8');

    const input = {
      content,
      fileName: 'test-comprehensive-errors.ts',
      language: 'typescript'
    };

    const context = {
      privacyMode: 'local-only',
      workspaceRoot: repoRoot
    };

    const results = await runValidators(validators, input, context, {
      layeredMode: true,
      userPlan: 'free'
    });

    const perValidator = results.map(r => {
      const md = r.metadata || {};
      return {
        validatorId: md.validatorId,
        validatorName: md.validatorName,
        issues: (r.issues || []).length,
        ms: md.executionTime,
        error: md.error
      };
    });

    console.log('[TEST_VALIDATION] per-validator summary', perValidator);

    const merged = mergeResults(results);

    console.log(
      '[TEST_VALIDATION] merged issues (returned to UI) sample',
      merged.slice(0, 50).map((i, idx) => ({
        idx,
        severity: i.severity,
        source: i.source,
        ruleId: i.ruleId,
        message: i.message,
        range: i.range,
        confidence: i.confidence,
        mergedCount: i.metadata && i.metadata.mergedCount,
        sources: i.metadata && i.metadata.sources
      }))
    );

    expect(Array.isArray(results)).toBe(true);
    expect(Array.isArray(merged)).toBe(true);
    expect(merged.length).toBeGreaterThan(0);

    for (const issue of merged) {
      expect(isValidMergedSeverity(issue.severity)).toBe(true);
      expect(issue.range).toBeTruthy();
      expect(typeof issue.range.startLine).toBe('number');
      expect(typeof issue.range.startCol).toBe('number');
      expect(typeof issue.range.endLine).toBe('number');
      expect(typeof issue.range.endCol).toBe('number');
      expect(issue.range.startLine).toBeGreaterThanOrEqual(1);
      expect(issue.range.startCol).toBeGreaterThanOrEqual(1);
      expect(issue.range.endLine).toBeGreaterThanOrEqual(1);
      expect(issue.range.endCol).toBeGreaterThanOrEqual(1);
    }
  }, 120000);
});
