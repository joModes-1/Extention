'use client';

import { useState } from 'react';
import { ValidationResults } from '@/components/ValidationResults';
import { 
  PlayIcon, 
  CheckCircleIcon,
  ExclamationTriangleIcon
} from '@heroicons/react/24/outline';

interface Issue {
  id: string;
  type: string;
  severity: 'critical' | 'major' | 'minor' | 'info';
  message: string;
  source: string;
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
  };
  metadata?: {
    sequentialVersions?: string[];
    finalEnhancedCode?: string;
  };
}

export default function ValidatePage() {
  const [code, setCode] = useState('');
  const [filePath, setFilePath] = useState('');
  const [language, setLanguage] = useState('javascript');
  const [isValidating, setIsValidating] = useState(false);
  const [isApplyingFixes, setIsApplyingFixes] = useState(false);
  const [validationResult, setValidationResult] = useState<ValidationResult | null>(null);
  const [applyFixResult, setApplyFixResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const [pendingIssues, setPendingIssues] = useState<Issue[]>([]);

  const handleValidate = async () => {
    if (!code.trim()) {
      setError('Please enter some code to validate');
      return;
    }

    setIsValidating(true);
    setValidationResult(null);
    setApplyFixResult(null);
    setError(null);

    try {
      const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000'}/api/v1/validate/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': process.env.NEXT_PUBLIC_API_KEY || 'dashboard-key'
        },
        body: JSON.stringify({
          content: code.slice(0, 100000), // Limit input size
          fileName: filePath || 'untitled.js',
          language: language,
          sequential: true,
          autoFix: true,
          preferences: {
            privacyMode: 'third-party-allowed',
            maxIssues: 50
          }
        })
      });

      const data = await response.json().catch(() => {
        throw new Error('Invalid JSON response from server');
      });
      
      if (data.success) {
        setValidationResult(data.data);
      } else {
        setError(`Validation failed: ${data.error}`);
      }
    } catch (error) {
      console.error('Validation error:', error);
      setError('Failed to validate code. Make sure the API server is running.');
    } finally {
      setIsValidating(false);
    }
  };

  // Validate file path and show confirmation
  const validateFilePath = (path: string): boolean => {
    if (!path || path.trim() === '') {
      setError('Please specify a file path');
      return false;
    }
    
    // Basic path validation
    const dangerousPatterns = [
      /\.\./,  // Parent directory traversal
      /^\//,   // Absolute paths
      /\\/,   // Windows paths
      /\s/,    // Spaces in filename
    ];
    
    const hasDangerousPattern = dangerousPatterns.some(pattern => pattern.test(path));
    if (hasDangerousPattern) {
      setError('Invalid file path. Please use a relative path without spaces or special characters.');
      return false;
    }
    
    // Check file extension
    const allowedExtensions = ['.js', '.jsx', '.ts', '.tsx', '.py', '.java', '.cpp', '.c'];
    const hasValidExtension = allowedExtensions.some(ext => path.endsWith(ext));
    if (!hasValidExtension) {
      setError('Invalid file type. Only JS, TS, Python, Java, and C++ files are allowed.');
      return false;
    }
    
    return true;
  };

  const handleApplyFixes = async (issues: Issue[]) => {
    if (!validateFilePath(filePath)) {
      return;
    }

    // Show confirmation dialog
    setPendingIssues(issues);
    setShowConfirmDialog(true);
  };

  const confirmApplyFixes = async () => {
    setShowConfirmDialog(false);
    setIsApplyingFixes(true);
    setApplyFixResult(null);
    setError(null);

    try {
      const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000'}/api/v1/apply-fix`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': process.env.NEXT_PUBLIC_API_KEY || 'dashboard-key'
        },
        body: JSON.stringify({
          filePath: filePath,
          issues: pendingIssues,
          mode: 'sequential',
          source: 'dashboard'
        })
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }
      
      const data = await response.json().catch(() => {
        throw new Error('Invalid JSON response from server');
      });
      
      if (data.success) {
        setApplyFixResult(`✅ Successfully applied ${data.data.fixesApplied} fixes to ${filePath}`);
        // Debounced validation call
        setTimeout(() => {
          if (!isValidating) {
            handleValidate();
          }
        }, 1000);
      } else {
        setApplyFixResult(`❌ Failed to apply fixes: ${data.error}`);
      }
    } catch (error) {
      console.error('Apply fixes error:', error);
      setApplyFixResult('❌ Failed to apply fixes. Make sure the API server is running.');
    } finally {
      setIsApplyingFixes(false);
      setPendingIssues([]);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white">
            Code Validation
          </h1>
          <p className="mt-2 text-gray-600 dark:text-gray-400">
            Validate your code with sequential Layer 1-2-3 processing and apply fixes automatically
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow-lg p-6">
            <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-4">
              Code Input
            </h2>
            
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                File Path (for applying fixes)
              </label>
              <input
                type="text"
                value={filePath}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setFilePath(e.target.value)}
                placeholder="e.g., /path/to/your/file.js"
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent dark:bg-gray-700 dark:text-white"
              />
            </div>

            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                Language
              </label>
              <select
                value={language}
                onChange={(e: React.ChangeEvent<HTMLSelectElement>) => setLanguage(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent dark:bg-gray-700 dark:text-white"
              >
                <option value="javascript">JavaScript</option>
                <option value="typescript">TypeScript</option>
                <option value="python">Python</option>
                <option value="java">Java</option>
                <option value="cpp">C++</option>
              </select>
            </div>

            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                Code
              </label>
              <textarea
                value={code}
                onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setCode(e.target.value)}
                placeholder="Enter your code here..."
                rows={15}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent dark:bg-gray-700 dark:text-white font-mono text-sm"
              />
            </div>

            <button
              onClick={handleValidate}
              disabled={isValidating || !code.trim()}
              className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center space-x-2"
            >
              {isValidating ? (
                <>
                  <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                  <span>Validating...</span>
                </>
              ) : (
                <>
                  <PlayIcon className="w-4 h-4" />
                  <span>Run Sequential Validation</span>
                </>
              )}
            </button>

            {error && (
              <div className="alert alert-error mb-4">
                <div className="alert-icon">
                  <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                  </svg>
                  <span className="alert-message">{error}</span>
                </div>
              </div>
            )}

            {applyFixResult && (
              <div className={`alert ${applyFixResult.startsWith('✅') ? 'alert-success' : 'alert-error'}`}>
                <div className="alert-icon">
                  {applyFixResult.startsWith('✅') ? (
                    <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  ) : (
                    <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                    </svg>
                  )}
                  <span className="alert-message">{applyFixResult}</span>
                </div>
              </div>
            )}
          </div>

          <div>
            {validationResult ? (
              <ValidationResults
                result={validationResult}
                filePath={filePath || 'untitled.js'}
                onApplyFixes={handleApplyFixes}
                isApplyingFixes={isApplyingFixes}
              />
            ) : (
              <div className="validate-card">
                <div className="empty-state">
                  <svg className="empty-state-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                  <h3 className="empty-state-title">
                    No validation results yet
                  </h3>
                  <p className="empty-state-text">
                    Enter your code and click Run Sequential Validation to see results
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="process-card">
          <h3 className="process-title">
            🔄 Sequential Validation Process
          </h3>
          <div className="process-grid">
            <div className="process-step">
              <div className="process-number">1</div>
              <h4 className="process-step-title">Layer 1: Syntax</h4>
              <p className="process-step-text">
                ESLint finds syntax errors → AutoFixEngine applies fixes → Updated code
              </p>
            </div>
            <div className="process-step">
              <div className="process-number">2</div>
              <h4 className="process-step-title">Layer 2: Patterns</h4>
              <p className="process-step-text">
                Pattern validators find security/performance issues → Apply fixes → Enhanced code
              </p>
            </div>
            <div className="process-step">
              <div className="process-number">3</div>
              <h4 className="process-step-title">Layer 3: AI Consensus</h4>
              <p className="process-step-text">
                AI models collaborate → Pick best solution → Production-ready code
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Confirmation Dialog */}
      {showConfirmDialog && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl p-6 max-w-md w-full mx-4">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">
              Confirm Apply Fixes
            </h3>
            <p className="text-gray-600 dark:text-gray-400 mb-6">
              Are you sure you want to apply {pendingIssues.length} fix(es) to <span className="font-mono text-sm">{filePath}</span>? 
              This will modify the file directly.
            </p>
            <div className="flex space-x-4">
              <button
                onClick={() => setShowConfirmDialog(false)}
                className="flex-1 px-4 py-2 bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-white rounded-lg hover:bg-gray-300 dark:hover:bg-gray-600 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={confirmApplyFixes}
                disabled={isApplyingFixes}
                className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {isApplyingFixes ? 'Applying...' : 'Apply Fixes'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
