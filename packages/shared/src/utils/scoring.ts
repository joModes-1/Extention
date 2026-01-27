import { Issue, Severity, ValidatorSource } from '../types/validation';

export interface ScoringWeights {
  staticTrust: number;
  agreement: number;
  entropyPenalty: number;
  historyWeight: number;
  signalStrength: number;
}

export const DEFAULT_WEIGHTS: ScoringWeights = {
  staticTrust: 0.35,
  agreement: 0.25,
  entropyPenalty: 0.15,
  historyWeight: 0.15,
  signalStrength: 0.10
};

export function calculateConfidence(
  issues: Issue[],
  weights: ScoringWeights = DEFAULT_WEIGHTS
): number {
  if (issues.length === 0) return 1.0;

  // Group issues by range
  const issuesByRange = new Map<string, Issue[]>();
  issues.forEach(issue => {
    const key = `${issue.range.startLine}-${issue.range.endLine}`;
    if (!issuesByRange.has(key)) {
      issuesByRange.set(key, []);
    }
    issuesByRange.get(key)!.push(issue);
  });

  // Calculate agreement score
  const agreementScore = calculateAgreement(issuesByRange);
  
  // Calculate static trust score
  const staticTrustScore = calculateStaticTrust(issues);
  
  // Calculate entropy (uncertainty)
  const entropyScore = 1 - calculateEntropy(issues);
  
  // Combine scores
  const confidence = 
    weights.staticTrust * staticTrustScore +
    weights.agreement * agreementScore +
    weights.entropyPenalty * entropyScore +
    weights.historyWeight * 0.5 + // Placeholder for historical data
    weights.signalStrength * 0.7; // Placeholder for signal strength

  return Math.max(0, Math.min(1, confidence));
}

function calculateAgreement(issuesByRange: Map<string, Issue[]>): number {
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
    } else {
      // Single validator, neutral agreement
      totalAgreement += 0.5;
      rangeCount++;
    }
  });

  return rangeCount > 0 ? totalAgreement / rangeCount : 0.5;
}

function calculateStaticTrust(issues: Issue[]): number {
  const trustScores: Record<ValidatorSource, number> = {
    [ValidatorSource.ESLINT]: 0.9,
    [ValidatorSource.ESLINT_READY]: 0.85,
    [ValidatorSource.FLAKE8]: 0.9,
    [ValidatorSource.SEMGREP]: 0.95,
    [ValidatorSource.AXE_CORE]: 0.9,
    [ValidatorSource.CONTRAST]: 0.85,
    [ValidatorSource.LOCAL_GRAMMAR]: 0.8,
    [ValidatorSource.GPT4]: 0.75,
    [ValidatorSource.CLAUDE]: 0.75,
    [ValidatorSource.GEMINI]: 0.7,
    [ValidatorSource.GROQ_LLAMA]: 0.72,
    [ValidatorSource.GROQ_LLAMA_70B]: 0.78,
    [ValidatorSource.GROQ_LLAMA_70B_ALT]: 0.76,
    [ValidatorSource.CROSS_VALIDATOR]: 0.6
  };

  const scores = issues.map(i => trustScores[i.source as ValidatorSource] || 0.5);
  return scores.reduce((a, b) => a + b, 0) / scores.length;
}

function calculateEntropy(issues: Issue[]): number {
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

export function adjustSeverity(
  severity: Severity,
  source: ValidatorSource,
  confidence: number
): Severity {
  // Security validators can escalate severity
  const securityValidators = [ValidatorSource.SEMGREP];
  
  if (securityValidators.includes(source) && confidence > 0.8) {
    switch (severity) {
      case Severity.MINOR:
        return Severity.MAJOR;
      case Severity.INFO:
        return Severity.MINOR;
      default:
        return severity;
    }
  }

  // Low confidence can downgrade severity
  if (confidence < 0.3) {
    switch (severity) {
      case Severity.CRITICAL:
        return Severity.MAJOR;
      case Severity.MAJOR:
        return Severity.MINOR;
      case Severity.MINOR:
        return Severity.INFO;
      default:
        return severity;
    }
  }

  return severity;
}

export function sortIssues(issues: Issue[]): Issue[] {
  return issues.sort((a, b) => {
    // First by severity (critical first)
    const severityOrder = {
      [Severity.CRITICAL]: 0,
      [Severity.MAJOR]: 1,
      [Severity.MINOR]: 2,
      [Severity.INFO]: 3
    };

    const severityDiff = severityOrder[a.severity] - severityOrder[b.severity];
    if (severityDiff !== 0) return severityDiff;

    // Then by confidence (high confidence first)
    const confDiff = b.confidence - a.confidence;
    if (Math.abs(confDiff) > 0.1) return confDiff;

    // Finally by line number
    return a.range.startLine - b.range.startLine;
  });
}

export function filterIssuesByPriority(
  issues: Issue[],
  maxIssues: number,
  prioritizeSecurity: boolean = true
): Issue[] {
  let filtered = [...issues];

  if (prioritizeSecurity) {
    const securityIssues = filtered.filter(i => 
      i.tags?.includes('security') || 
      i.source === ValidatorSource.SEMGREP
    );
    const otherIssues = filtered.filter(i => 
      !i.tags?.includes('security') && 
      i.source !== ValidatorSource.SEMGREP
    );
    filtered = [...securityIssues, ...otherIssues];
  }

  filtered = sortIssues(filtered);
  return filtered.slice(0, maxIssues);
}
