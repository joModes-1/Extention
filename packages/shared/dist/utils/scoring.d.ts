import { Issue, Severity, ValidatorSource } from '../types/validation';
export interface ScoringWeights {
    staticTrust: number;
    agreement: number;
    entropyPenalty: number;
    historyWeight: number;
    signalStrength: number;
}
export declare const DEFAULT_WEIGHTS: ScoringWeights;
export declare function calculateConfidence(issues: Issue[], weights?: ScoringWeights): number;
export declare function adjustSeverity(severity: Severity, source: ValidatorSource, confidence: number): Severity;
export declare function sortIssues(issues: Issue[]): Issue[];
export declare function filterIssuesByPriority(issues: Issue[], maxIssues: number, prioritizeSecurity?: boolean): Issue[];
//# sourceMappingURL=scoring.d.ts.map