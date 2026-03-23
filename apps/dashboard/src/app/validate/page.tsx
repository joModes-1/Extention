'use client';

import { useState } from 'react';
import { ValidationResults } from '@/components/ValidationResults';
import { 
  DocumentTextIcon, 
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

export default function ValidatePage() {
  const [code, setCode] = useState('');
  const [filePath, setFilePath] = useState('');
  const [folderPath, setFolderPath] = useState('');
  const [validationMode, setValidationMode] = useState<'file' | 'folder'>('file');
  const [language, setLanguage] = useState('javascript');
  const [isValidating, setIsValidating] = useState(false);
  const [isApplyingFixes, setIsApplyingFixes] = useState(false);
  const [validationResult, setValidationResult] = useState<ValidationResult | null>(null);
  const [applyFixResult, setApplyFixResult] = useState<string | null>(null);

  const handleValidate = async () => {
    if (validationMode === 'file' && !code.trim()) {
      alert('Please enter some code to validate');
      return;
    }
    if (validationMode === 'folder' && !folderPath.trim()) {
      alert('Please enter a folder path to validate');
      return;
    }

    setIsValidating(true);
    setValidationResult(null);
    setApplyFixResult(null);

    try {
      const isFolder = validationMode === 'folder';
      const response = await fetch('http://localhost:3000/api/v1/validate/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': 'dashboard-key'
        },
        body: JSON.stringify({
          content: isFolder ? undefined : code,
          folderPath: isFolder ? folderPath : undefined,
          fileName: isFolder ? undefined : (filePath || 'untitled.js'),
          language: language,
          sequential: true,
          autoFix: true,
          preferences: {
            privacyMode: 'third-party-allowed',
            maxIssues: 50
          }
        })
      });

      const data = await response.json();
      
      if (data.success) {
        setValidationResult(data.data);
      } else {
        alert(`Validation failed: ${data.error}`);
      }
    } catch (error) {
      console.error('Validation error:', error);
      alert('Failed to validate code. Make sure the API server is running.');
    } finally {
      setIsValidating(false);
    }
  };

  const handleApplyFixes = async (issues: Issue[]) => {
    if (!filePath) {
      alert('Please specify a file path to apply fixes');
      return;
    }

    setIsApplyingFixes(true);
    setApplyFixResult(null);

    try {
      const response = await fetch('http://localhost:3000/api/v1/apply-fix', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': 'dashboard-key'
        },
        body: JSON.stringify({
          filePath: filePath,
          issues: issues,
          mode: 'sequential',
          source: 'dashboard'
        })
      });

      const data = await response.json();
      
      if (data.success) {
        setApplyFixResult(`✅ Successfully applied ${data.data.fixesApplied} fixes to ${filePath}`);
        setTimeout(() => {
          handleValidate();
        }, 1000);
      } else {
        setApplyFixResult(`❌ Failed to apply fixes: ${data.error}`);
      }
    } catch (error) {
      console.error('Apply fixes error:', error);
      setApplyFixResult('❌ Failed to apply fixes. Make sure the API server is running.');
    } finally {
      setIsApplyingFixes(false);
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
                Validation Mode
              </label>
              <div className="flex gap-2">
                <button
                  onClick={() => setValidationMode('file')}
                  className={`flex-1 px-4 py-2 rounded-lg border ${validationMode === 'file' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-700 border-gray-300 dark:bg-gray-700 dark:text-white dark:border-gray-600'}`}
                >
                  Single File
                </button>
                <button
                  onClick={() => setValidationMode('folder')}
                  className={`flex-1 px-4 py-2 rounded-lg border ${validationMode === 'folder' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-700 border-gray-300 dark:bg-gray-700 dark:text-white dark:border-gray-600'}`}
                >
                  Folder
                </button>
              </div>
            </div>

            {validationMode === 'file' ? (
              <>
                <div className="mb-4">
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    File Path (for applying fixes)
                  </label>
                  <input
                    type="text"
                    value={filePath}
                    onChange={(e) => setFilePath(e.target.value)}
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
                    onChange={(e) => setLanguage(e.target.value)}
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
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="Enter your code here..."
                    rows={15}
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent dark:bg-gray-700 dark:text-white font-mono text-sm"
                  />
                </div>
              </>
            ) : (
              <>
                <div className="mb-4">
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    Folder Path
                  </label>
                  <input
                    type="text"
                    value={folderPath}
                    onChange={(e) => setFolderPath(e.target.value)}
                    placeholder="e.g., /path/to/your/project"
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent dark:bg-gray-700 dark:text-white"
                  />
                  <p className="text-xs text-gray-500 mt-1">
                    All supported files (.js, .ts, .tsx, .py, etc.) in this folder will be validated
                  </p>
                </div>

                <div className="mb-4">
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    Language Filter (optional)
                  </label>
                  <select
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent dark:bg-gray-700 dark:text-white"
                  >
                    <option value="javascript">All Languages</option>
                    <option value="javascript">JavaScript</option>
                    <option value="typescript">TypeScript</option>
                    <option value="python">Python</option>
                    <option value="java">Java</option>
                    <option value="cpp">C++</option>
                  </select>
                </div>
              </>
            )}

            <button
              onClick={handleValidate}
              disabled={isValidating || (validationMode === 'file' && !code.trim()) || (validationMode === 'folder' && !folderPath.trim())}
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
                  <span>Run {validationMode === 'folder' ? 'Folder' : 'Sequential'} Validation</span>
                </>
              )}
            </button>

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
                filePath={validationMode === 'folder' ? (folderPath || 'folder') : (filePath || 'untitled.js')}
                onApplyFixes={handleApplyFixes}
                isApplyingFixes={isApplyingFixes}
                isFolderValidation={validationMode === 'folder'}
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
    </div>
  );
}
