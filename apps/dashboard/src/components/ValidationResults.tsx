'use client';

import { useState } from 'react';
import '../styles/validate.css';

interface Issue {
  id: string;
  type: string;
  severity: 'critical' | 'major' | 'minor' | 'info';
  message: string;
  source: string;
  fileName?: string;
  confidence: number;
  range?: {
    startLine: number;
    startCol: number;
    endLine: number;
    endCol: number;
  };
  suggestedFix?: {
    description: string;
    replacement: string;
    range: {
      startLine: number;
      startCol: number;
      endLine: number;
      endCol: number;
    };
  };
  ruleId?: string;
  tags?: string[];
}

interface ValidationResult {
  issues: Issue[];
  stats: {
    latencyMs: number;
    validatorsRun: string[];
    costEstimate: number;
    confidence: number;
    totalFiles?: number;
    filesValidated?: number;
    filesWithErrors?: number;
  };
  metadata?: {
    sequentialVersions?: string[];
    finalEnhancedCode?: string;
    isFolderValidation?: boolean;
    folderPath?: string;
  };
}

interface ValidationResultsProps {
  result: ValidationResult;
  filePath: string;
  onApplyFixes: (issues: Issue[]) => void;
  isApplyingFixes: boolean;
  isFolderValidation?: boolean;
}

export function ValidationResults({ 
  result, 
  filePath, 
  onApplyFixes, 
  isApplyingFixes,
  isFolderValidation = false
}: ValidationResultsProps) {
  const [selectedIssues, setSelectedIssues] = useState<string[]>([]);
  
  const fixableIssues = result.issues.filter(issue => issue.suggestedFix);
  const allSelected = selectedIssues.length === fixableIssues.length && fixableIssues.length > 0;
  
  // Debug logging
  console.log('ValidationResults Debug:', {
    totalIssues: result.issues.length,
    fixableIssues: fixableIssues.length,
    selectedIssues: selectedIssues.length,
    issues: result.issues.map(i => ({ 
      id: i.id, 
      message: i.message, 
      hasFix: !!i.suggestedFix 
    }))
  });
  
  const getSeverityIcon = (severity: string) => {
    const color = severity === 'critical' ? '#ef4444' : 
                  severity === 'major' ? '#f97316' : 
                  severity === 'minor' ? '#eab308' : '#3b82f6';
    return (
      <svg className="issue-icon" fill="none" stroke={color} viewBox="0 0 24 24" style={{width: '20px', height: '20px'}}>
        {severity === 'critical' ? (
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" />
        ) : (
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
        )}
      </svg>
    );
  };

  const getSeverityClass = (severity: string) => {
    return `issue-${severity}`;
  };

  const handleToggleIssue = (issueId: string) => {
    setSelectedIssues(prev => 
      prev.includes(issueId) 
        ? prev.filter(id => id !== issueId)
        : [...prev, issueId]
    );
  };

  const handleToggleAll = () => {
    if (allSelected) {
      setSelectedIssues([]);
    } else {
      setSelectedIssues(fixableIssues.map(issue => issue.id));
    }
  };

  const handleApplySelected = () => {
    const issuesToFix = result.issues.filter(issue => 
      selectedIssues.includes(issue.id)
    );
    onApplyFixes(issuesToFix);
  };

  return (
    <div className="validation-results">
      {/* Header */}
      <div className="results-header">
        <div>
          <h2 className="results-title">
            {isFolderValidation ? 'Folder Validation Results' : 'Validation Results'}
          </h2>
          <p className="issue-location">
            {filePath}
            {isFolderValidation && result.stats.totalFiles && (
              <span> ({result.stats.totalFiles} files)</span>
            )}
          </p>
        </div>
        <div style={{display: 'flex', alignItems: 'center', gap: '1rem'}}>
          <div style={{textAlign: 'right'}}>
            <div className="issue-location">Confidence</div>
            <div style={{fontSize: '1.125rem', fontWeight: '600', color: '#10b981'}}>
              {(result.stats.confidence * 100).toFixed(1)}%
            </div>
          </div>
        </div>
      </div>

      {/* Stats */}
      <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginBottom: '1.5rem'}}>
        <div style={{background: '#f9fafb', padding: '1rem', borderRadius: '0.5rem'}}>
          <div style={{display: 'flex', alignItems: 'center'}}>
            <svg style={{width: '20px', height: '20px', color: '#f97316', marginRight: '0.5rem'}} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
            <div>
              <div className="issue-location">Issues Found</div>
              <div style={{fontSize: '1.125rem', fontWeight: '600', color: '#111827'}}>
                {result.issues.length}
              </div>
            </div>
          </div>
        </div>
        
        {isFolderValidation && (
          <div style={{background: '#f9fafb', padding: '1rem', borderRadius: '0.5rem'}}>
            <div style={{display: 'flex', alignItems: 'center'}}>
              <svg style={{width: '20px', height: '20px', color: '#3b82f6', marginRight: '0.5rem'}} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
              </svg>
              <div>
                <div className="issue-location">Files Scanned</div>
                <div style={{fontSize: '1.125rem', fontWeight: '600', color: '#111827'}}>
                  {result.stats.totalFiles || result.stats.filesValidated || '-'}
                </div>
              </div>
            </div>
          </div>
        )}
        
        <div style={{background: '#f9fafb', padding: '1rem', borderRadius: '0.5rem'}}>
          <div style={{display: 'flex', alignItems: 'center'}}>
            <svg style={{width: '20px', height: '20px', color: '#3b82f6', marginRight: '0.5rem'}} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
            <div>
              <div className="issue-location">Fixable</div>
              <div style={{fontSize: '1.125rem', fontWeight: '600', color: '#111827'}}>
                {fixableIssues.length}
              </div>
            </div>
          </div>
        </div>

        <div style={{background: '#f9fafb', padding: '1rem', borderRadius: '0.5rem'}}>
          <div style={{display: 'flex', alignItems: 'center'}}>
            <svg style={{width: '20px', height: '20px', color: '#10b981', marginRight: '0.5rem'}} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <div>
              <div className="issue-location">Time</div>
              <div style={{fontSize: '1.125rem', fontWeight: '600', color: '#111827'}}>
                {result.stats.latencyMs}ms
              </div>
            </div>
          </div>
        </div>

        <div style={{background: '#f9fafb', padding: '1rem', borderRadius: '0.5rem'}}>
          <div style={{display: 'flex', alignItems: 'center'}}>
            <svg style={{width: '20px', height: '20px', color: '#8b5cf6', marginRight: '0.5rem'}} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
            </svg>
            <div>
              <div className="issue-location">Validators</div>
              <div style={{fontSize: '1.125rem', fontWeight: '600', color: '#111827'}}>
                {result.stats.validatorsRun.length}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Sequential Processing Info */}
      {result.metadata?.sequentialVersions && (
        <div style={{background: '#dbeafe', border: '1px solid #93c5fd', borderRadius: '0.5rem', padding: '1rem', marginBottom: '1.5rem'}}>
          <h3 style={{fontSize: '0.875rem', fontWeight: '600', color: '#1e3a8a', marginBottom: '0.5rem'}}>
            🔄 Sequential Processing Complete
          </h3>
          <p style={{fontSize: '0.875rem', color: '#3730a3'}}>
            Code processed through {result.metadata.sequentialVersions.length} layers: 
            Layer 1 (Syntax) → Layer 2 (Patterns) → Layer 3 (AI Consensus)
          </p>
        </div>
      )}

      {/* Apply Fixes Section - Hidden for folder validation */}
      {fixableIssues.length > 0 && !isFolderValidation ? (
        <div style={{background: '#d1fae5', border: '1px solid #6ee7b7', borderRadius: '0.5rem', padding: '1rem', marginBottom: '1.5rem'}}>
          <div style={{display: 'flex', alignItems: 'center', justifyContent: 'space-between'}}>
            <div>
              <h3 style={{fontSize: '0.875rem', fontWeight: '600', color: '#065f46'}}>
                🔧 Auto-Fix Available
              </h3>
              <p style={{fontSize: '0.875rem', color: '#047857', marginTop: '0.25rem'}}>
                {selectedIssues.length} of {fixableIssues.length} fixes selected
              </p>
            </div>
            <div style={{display: 'flex', alignItems: 'center', gap: '0.5rem'}}>
              <label style={{display: 'flex', alignItems: 'center'}}>
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={handleToggleAll}
                  style={{marginRight: '0.5rem'}}
                />
                <span style={{fontSize: '0.875rem', color: '#047857'}}>
                  Select All
                </span>
              </label>
              <button
                onClick={handleApplySelected}
                disabled={selectedIssues.length === 0 || isApplyingFixes}
                style={{
                  padding: '0.5rem 1rem',
                  background: selectedIssues.length === 0 || isApplyingFixes ? '#9ca3af' : '#10b981',
                  color: 'white',
                  border: 'none',
                  borderRadius: '0.375rem',
                  cursor: selectedIssues.length === 0 || isApplyingFixes ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem'
                }}
              >
                {isApplyingFixes ? (
                  <>
                    <div className="spinner"></div>
                    <span>Applying...</span>
                  </>
                ) : (
                  <>
                    <svg style={{width: '16px', height: '16px'}} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                    <span>Apply Fixes</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      ) : (
        result.issues.length > 0 && (
          <div style={{background: '#fef3c7', border: '1px solid #fbbf24', borderRadius: '0.5rem', padding: '1rem', marginBottom: '1.5rem'}}>
            <p style={{fontSize: '0.875rem', color: '#78350f'}}>
              ℹ️ No auto-fixable issues found. {result.issues.length} issue(s) require manual review.
            </p>
          </div>
        )
      )}

      {/* Issues List */}
      <div style={{marginTop: '1rem'}}>
        <h3 style={{fontSize: '1.125rem', fontWeight: '600', color: '#111827', marginBottom: '1rem'}}>
          Issues Detected
        </h3>
        
        {result.issues.length === 0 ? (
          <div style={{textAlign: 'center', padding: '2rem'}}>
            <svg style={{width: '48px', height: '48px', color: '#10b981', margin: '0 auto 1rem'}} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <p style={{fontSize: '1.125rem', fontWeight: '500', color: '#111827', marginBottom: '0.5rem'}}>
              No issues found!
            </p>
            <p className="issue-location">
              Your code looks great.
            </p>
          </div>
        ) : (
          <div style={{display: 'flex', flexDirection: 'column', gap: '1rem'}}>
            {result.issues.map((issue, index) => (
              <div
                key={issue.id || index}
                className={`issue-item issue-${issue.severity}`}
                style={{borderLeft: `3px solid ${issue.severity === 'critical' ? '#ef4444' : issue.severity === 'major' ? '#f97316' : issue.severity === 'minor' ? '#eab308' : '#3b82f6'}`}}
              >
                <div style={{display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between'}}>
                  <div style={{display: 'flex', alignItems: 'flex-start', gap: '0.75rem', flex: 1}}>
                    {issue.suggestedFix && (
                      <input
                        type="checkbox"
                        checked={selectedIssues.includes(issue.id)}
                        onChange={() => handleToggleIssue(issue.id)}
                        style={{marginTop: '0.25rem'}}
                      />
                    )}
                    <div style={{flex: 1}}>
                      <div style={{display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem'}}>
                        {getSeverityIcon(issue.severity)}
                        <span style={{fontSize: '0.75rem', fontWeight: '600', textTransform: 'uppercase', padding: '0.125rem 0.5rem', borderRadius: '0.25rem',
                          background: issue.severity === 'critical' ? '#fee2e2' : issue.severity === 'major' ? '#fed7aa' : issue.severity === 'minor' ? '#fef3c7' : '#dbeafe',
                          color: issue.severity === 'critical' ? '#991b1b' : issue.severity === 'major' ? '#92400e' : issue.severity === 'minor' ? '#78350f' : '#1e3a8a'
                        }}>
                          {issue.severity}
                        </span>
                      </div>
                      <p className="issue-message" style={{marginBottom: '0.25rem'}}>
                        {issue.message}
                      </p>
                      <p className="issue-location">
                        {issue.fileName || filePath}
                        {issue.range && `:${issue.range.startLine}:${issue.range.startCol}`}
                      </p>
                      {issue.range && (
                        <p className="issue-location" style={{fontSize: '0.75rem', color: '#9ca3af'}}>
                          Lines {issue.range.startLine}-{issue.range.endLine}, Columns {issue.range.startCol}-{issue.range.endCol}
                        </p>
                      )}
                      {issue.suggestedFix && (
                        <div className="issue-fix">
                          <div className="fix-description">
                            {issue.suggestedFix.description}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
