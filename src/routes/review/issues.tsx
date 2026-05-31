import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';

import { apiClient } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';

import { AlertCircle, ArrowLeft, CheckCircle, FileCode, Loader2, Wrench } from 'lucide-react';

interface CodeIssue {
  id: string;
  file: string;
  line: number;
  column?: number;
  severity: 'error' | 'warning' | 'info';
  type: string;
  message: string;
  code?: string;
  suggestion?: string;
  description?: string;
  fixed?: boolean;
}

interface ReviewResult {
  repoId: string;
  issues: CodeIssue[];
  summary: {
    totalFiles: number;
    filesWithIssues: number;
    criticalCount: number;
    warningCount: number;
    infoCount: number;
  };
  completedAt: string;
}

interface Repository {
  id: string;
  name: string;
  path: string;
  files: string[];
}

type LocationState = {
  repo?: Repository | null;
  reviewResult?: ReviewResult | null;
};

export default function IssuesPage() {
  const navigate = useNavigate();
  const { repoId } = useParams<{ repoId: string }>();
  const location = useLocation();
  const state = (location.state as LocationState | null) ?? null;

  const [repo, setRepo] = useState<Repository | null>(state?.repo ?? null);
  const [reviewResult, setReviewResult] = useState<ReviewResult | null>(state?.reviewResult ?? null);
  const [selectedIssue, setSelectedIssue] = useState<CodeIssue | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isApplyingFix, setIsApplyingFix] = useState<string | null>(null);

  useEffect(() => {
    if (repoId && !repo) void fetchRepo(repoId);
  }, [repoId, repo]);

  useEffect(() => {
    if (!repoId) return;
    if (reviewResult) return;
    // If user navigated directly (refresh / deep link) we need scan data
    void runScan(repoId);
  }, [repoId, reviewResult]);

  const fetchRepo = async (id: string) => {
    try {
      const response = await apiClient.getRepo(id);
      if (response.success && response.data) {
        setRepo(response.data);
      }
    } catch {
      toast.error('Failed to load repository');
    }
  };

  const runScan = async (id: string) => {
    setIsLoading(true);
    try {
      const response = await apiClient.scanRepository(id);
      if (response.success && response.data) {
        setReviewResult(response.data);
        toast.success('Repository scan completed');
      } else {
        toast.error(response.message || 'Scan failed');
      }
    } catch {
      toast.error('Failed to scan repository');
    } finally {
      setIsLoading(false);
    }
  };

  const handleApplyFix = async (issue: CodeIssue) => {
    if (!repoId) return;

    setIsApplyingFix(issue.id);

    try {
      const response = await apiClient.autofix(repoId, issue);
      if (response.success) {
        if ((response.data as any)?.alreadyResolved) {
          toast.success((response.data as any)?.message || 'This issue is already resolved');
        } else {
          toast.success(`Auto-fix started (task ${response.data?.taskId ?? "unknown"})`);
        }
        issue.fixed = true;
        setSelectedIssue({ ...issue });
      } else {
        toast.error(response.message || 'Failed to start auto-fix');
      }
    } catch {
      toast.error('Failed to start auto-fix');
    } finally {
      setIsApplyingFix(null);
    }
  };

  const getSeverityColor = (severity: string) => {
    switch (severity) {
      case 'error':
        return 'bg-red-500/10 text-red-500 border-red-500/20';
      case 'warning':
        return 'bg-yellow-500/10 text-yellow-500 border-yellow-500/20';
      case 'info':
        return 'bg-blue-500/10 text-blue-500 border-blue-500/20';
      default:
        return 'bg-gray-500/10 text-gray-500';
    }
  };

  const getSeverityIcon = (severity: string) => {
    switch (severity) {
      case 'error':
        return <AlertCircle className="h-4 w-4 text-red-500" />;
      case 'warning':
        return <AlertCircle className="h-4 w-4 text-yellow-500" />;
      case 'info':
        return <CheckCircle className="h-4 w-4 text-blue-500" />;
      default:
        return null;
    }
  };

  const issuesByFile = useMemo(() => {
    const issues = reviewResult?.issues ?? [];
    return issues.reduce((acc, issue) => {
      if (!acc[issue.file]) acc[issue.file] = [];
      acc[issue.file].push(issue);
      return acc;
    }, {} as Record<string, CodeIssue[]>);
  }, [reviewResult]);

  const headerTitle = repo ? repo.name : 'Issues';

  return (
    <div className="min-h-screen bg-bg-3">
      <div className="border-b border-border-primary bg-bg-2 px-6 py-4">
        <div className="flex items-center justify-between max-w-7xl mx-auto">
          <div className="flex items-center gap-3">
            <Button variant="outline" onClick={() => navigate(-1)} className="gap-2">
              <ArrowLeft className="h-4 w-4" />
              Back
            </Button>
            <div>
              <h1 className="text-2xl font-bold text-text-primary">{headerTitle}</h1>
              <p className="text-text-secondary text-sm mt-1">
                {reviewResult ? `Issues: ${reviewResult.issues.length}` : 'Loading...'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {reviewResult && (
              <>
                <Badge variant="outline" className="bg-red-500/10 text-red-500">
                  {reviewResult.summary.criticalCount} Critical
                </Badge>
                <Badge variant="outline" className="bg-yellow-500/10 text-yellow-500">
                  {reviewResult.summary.warningCount} Warnings
                </Badge>
                <Badge variant="outline" className="bg-blue-500/10 text-blue-500">
                  {reviewResult.summary.infoCount} Info
                </Badge>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto p-6">
        {isLoading && (
          <div className="flex items-center gap-2 text-text-secondary">
            <Loader2 className="h-4 w-4 animate-spin" />
            Scanning...
          </div>
        )}

        {!reviewResult && !isLoading ? (
          <div className="bg-bg-2 border border-border-primary rounded-lg p-8 text-center">
            <FileCode className="h-12 w-12 text-text-tertiary mx-auto mb-3" />
            <div className="text-text-secondary">No scan data available.</div>
            <div className="mt-4">
              <Button disabled={!repoId} onClick={() => repoId && runScan(repoId)}>
                Run Scan
              </Button>
            </div>
          </div>
        ) : null}

        {reviewResult ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-4">
            <div className="bg-bg-2 border border-border-primary rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-border-primary text-text-primary font-medium">
                Issues
              </div>
              <div className="max-h-[calc(100vh-220px)] overflow-y-auto">
                {Object.entries(issuesByFile).map(([file, issues]) => (
                  <div key={file}>
                    <div className="px-4 py-2 bg-bg-3 text-sm font-medium text-text-secondary sticky top-0">
                      {file}
                    </div>
                    {issues.map((issue) => (
                      <button
                        key={issue.id}
                        onClick={() => setSelectedIssue(issue)}
                        className={`w-full text-left p-4 border-b border-border-primary hover:bg-bg-3 transition-colors ${
                          selectedIssue?.id === issue.id ? 'bg-bg-3 border-l-2 border-l-brand-primary' : ''
                        }`}
                      >
                        <div className="flex items-start gap-2">
                          {getSeverityIcon(issue.severity)}
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-text-primary truncate">{issue.message}</p>
                            <p className="text-xs text-text-tertiary mt-1">Line {issue.line} • {issue.type}</p>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            </div>

            <div className="min-h-0">
              {selectedIssue ? (
                <Card className="bg-bg-2 border-border-primary">
                  <CardHeader>
                    <div className="flex items-start justify-between">
                      <div className="flex items-center gap-2">
                        {getSeverityIcon(selectedIssue.severity)}
                        <CardTitle className="text-lg">{selectedIssue.message}</CardTitle>
                      </div>
                      <Badge className={getSeverityColor(selectedIssue.severity)}>{selectedIssue.severity}</Badge>
                    </div>
                    <p className="text-sm text-text-secondary">
                      {selectedIssue.file}:{selectedIssue.line}
                    </p>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {selectedIssue.description && (
                      <div>
                        <h4 className="font-medium text-text-primary mb-2">Description</h4>
                        <p className="text-text-secondary">{selectedIssue.description}</p>
                      </div>
                    )}

                    {selectedIssue.code && (
                      <div>
                        <h4 className="font-medium text-text-primary mb-2">Current Code</h4>
                        <div className="bg-bg-3 rounded-lg p-4 font-mono text-sm overflow-x-auto">
                          <pre className="text-text-secondary">{selectedIssue.code}</pre>
                        </div>
                      </div>
                    )}

                    {selectedIssue.suggestion && (
                      <div>
                        <h4 className="font-medium text-text-primary mb-2">Suggested Fix</h4>
                        <div className="bg-bg-3 rounded-lg p-4 font-mono text-sm overflow-x-auto">
                          <pre className="text-green-400">{selectedIssue.suggestion}</pre>
                        </div>
                      </div>
                    )}

                    <div>
                      <h4 className="font-medium text-text-primary mb-2">Type</h4>
                      <Badge variant="outline">{selectedIssue.type}</Badge>
                    </div>

                    {selectedIssue.suggestion && !selectedIssue.fixed && (
                      <div>
                        <Separator className="my-4" />
                        <div className="flex items-center justify-between mb-2">
                          <h4 className="font-medium text-text-primary flex items-center gap-2">
                            <Wrench className="h-4 w-4" />
                            Auto-fix Available
                          </h4>
                          <Button
                            size="sm"
                            onClick={() => handleApplyFix(selectedIssue)}
                            disabled={isApplyingFix === selectedIssue.id}
                          >
                            {isApplyingFix === selectedIssue.id ? (
                              <>
                                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                Applying...
                              </>
                            ) : (
                              'Apply Fix'
                            )}
                          </Button>
                        </div>
                      </div>
                    )}

                    {selectedIssue.fixed && (
                      <div className="flex items-center gap-2 text-green-500">
                        <CheckCircle className="h-5 w-5" />
                        <span>Fix applied successfully</span>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ) : (
                <div className="bg-bg-2 border border-border-primary rounded-lg p-8 text-center text-text-secondary">
                  Select an issue to see details.
                </div>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
