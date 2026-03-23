import { useState, useEffect } from 'react';
import { useParams } from 'react-router';
import { apiClient } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { AlertCircle, CheckCircle, FileCode, Loader2, Play, Wrench } from 'lucide-react';
import { toast } from 'sonner';

interface CodeIssue {
  id: string;
  filePath: string;
  line: number;
  severity: 'critical' | 'warning' | 'info';
  category: string;
  message: string;
  suggestion?: string;
  fix?: {
    description: string;
    code: string;
  };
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

export default function ReviewPage() {
  const { repoId } = useParams<{ repoId: string }>();
  const [repo, setRepo] = useState<Repository | null>(null);
  const [reviewResult, setReviewResult] = useState<ReviewResult | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [selectedIssue, setSelectedIssue] = useState<CodeIssue | null>(null);
  const [isApplyingFix, setIsApplyingFix] = useState<string | null>(null);

  useEffect(() => {
    if (repoId) {
      fetchRepo(repoId);
    }
  }, [repoId]);

  const fetchRepo = async (id: string) => {
    try {
      const response = await apiClient.getRepo(id);
      if (response.success && response.data) {
        setRepo(response.data);
      }
    } catch (error) {
      toast.error('Failed to load repository');
    }
  };

  const handleScan = async () => {
    if (!repoId) return;
    
    setIsScanning(true);
    setReviewResult(null);
    
    try {
      const response = await apiClient.scanRepository(repoId);
      if (response.success && response.data) {
        setReviewResult(response.data);
        toast.success('Repository scan completed');
      } else {
        toast.error(response.message || 'Scan failed');
      }
    } catch (error) {
      toast.error('Failed to scan repository');
    } finally {
      setIsScanning(false);
    }
  };

  const handleApplyFix = async (issue: CodeIssue) => {
    if (!repoId || !issue.fix) return;
    
    setIsApplyingFix(issue.id);
    
    try {
      const response = await apiClient.applyFix(repoId, issue.filePath, issue.fix);
      if (response.success) {
        toast.success(`Fix applied to ${issue.filePath}`);
        // Refresh the review
        handleScan();
      } else {
        toast.error(response.message || 'Failed to apply fix');
      }
    } catch (error) {
      toast.error('Failed to apply fix');
    } finally {
      setIsApplyingFix(null);
    }
  };

  const getSeverityColor = (severity: string) => {
    switch (severity) {
      case 'critical': return 'bg-red-500/10 text-red-500 border-red-500/20';
      case 'warning': return 'bg-yellow-500/10 text-yellow-500 border-yellow-500/20';
      case 'info': return 'bg-blue-500/10 text-blue-500 border-blue-500/20';
      default: return 'bg-gray-500/10 text-gray-500';
    }
  };

  const getSeverityIcon = (severity: string) => {
    switch (severity) {
      case 'critical': return <AlertCircle className="h-4 w-4 text-red-500" />;
      case 'warning': return <AlertCircle className="h-4 w-4 text-yellow-500" />;
      case 'info': return <CheckCircle className="h-4 w-4 text-blue-500" />;
      default: return null;
    }
  };

  // Group issues by file
  const issuesByFile = reviewResult?.issues.reduce((acc, issue) => {
    if (!acc[issue.filePath]) {
      acc[issue.filePath] = [];
    }
    acc[issue.filePath].push(issue);
    return acc;
  }, {} as Record<string, CodeIssue[]>) || {};

  return (
    <div className="min-h-screen bg-bg-3">
      <div className="border-b border-border-primary bg-bg-2 px-6 py-4">
        <div className="flex items-center justify-between max-w-7xl mx-auto">
          <div>
            <h1 className="text-2xl font-bold text-text-primary">
              {repo ? repo.name : 'Code Review'}
            </h1>
            <p className="text-text-secondary text-sm mt-1">
              {repo ? `${repo.files.length} files` : 'Loading...'}
            </p>
          </div>
          <Button 
            onClick={handleScan} 
            disabled={isScanning || !repoId}
            className="gap-2"
          >
            {isScanning ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Scanning...
              </>
            ) : (
              <>
                <Play className="h-4 w-4" />
                Scan Repository
              </>
            )}
          </Button>
        </div>
      </div>

      <div className="flex h-[calc(100vh-80px)]">
        {/* Left sidebar - File tree */}
        <div className="w-64 border-r border-border-primary bg-bg-2 flex flex-col">
          <div className="p-4 border-b border-border-primary">
            <h2 className="font-semibold text-text-primary flex items-center gap-2">
              <FileCode className="h-4 w-4" />
              Files
            </h2>
          </div>
          <ScrollArea className="flex-1">
            {repo?.files.map((file) => (
              <button
                key={file}
                onClick={() => setSelectedFile(file)}
                className={`w-full text-left px-4 py-2 text-sm hover:bg-bg-3 transition-colors ${
                  selectedFile === file ? 'bg-bg-3 text-brand-primary' : 'text-text-secondary'
                }`}
              >
                {file.split('/').pop()}
              </button>
            ))}
          </ScrollArea>
        </div>

        {/* Main content */}
        <div className="flex-1 flex flex-col overflow-hidden">
          {!reviewResult ? (
            <div className="flex-1 flex items-center justify-center">
              <div className="text-center">
                <FileCode className="h-16 w-16 text-text-tertiary mx-auto mb-4" />
                <h3 className="text-xl font-semibold text-text-primary mb-2">
                  Ready to Review
                </h3>
                <p className="text-text-secondary max-w-md">
                  Click "Scan Repository" to analyze your code for issues, 
                  bugs, and improvement opportunities.
                </p>
              </div>
            </div>
          ) : (
            <Tabs defaultValue="issues" className="flex-1 flex flex-col">
              <div className="border-b border-border-primary px-6 py-3 bg-bg-2">
                <div className="flex items-center justify-between max-w-7xl mx-auto">
                  <TabsList>
                    <TabsTrigger value="issues">
                      Issues ({reviewResult.issues.length})
                    </TabsTrigger>
                    <TabsTrigger value="summary">Summary</TabsTrigger>
                  </TabsList>
                  
                  <div className="flex gap-2">
                    <Badge variant="outline" className="bg-red-500/10 text-red-500">
                      {reviewResult.summary.criticalCount} Critical
                    </Badge>
                    <Badge variant="outline" className="bg-yellow-500/10 text-yellow-500">
                      {reviewResult.summary.warningCount} Warnings
                    </Badge>
                    <Badge variant="outline" className="bg-blue-500/10 text-blue-500">
                      {reviewResult.summary.infoCount} Info
                    </Badge>
                  </div>
                </div>
              </div>

              <TabsContent value="issues" className="flex-1 m-0 overflow-hidden">
                <div className="flex h-full">
                  {/* Issues list */}
                  <ScrollArea className="w-96 border-r border-border-primary">
                    {Object.entries(issuesByFile).map(([filePath, issues]) => (
                      <div key={filePath}>
                        <div className="px-4 py-2 bg-bg-2 text-sm font-medium text-text-secondary sticky top-0">
                          {filePath}
                        </div>
                        {issues.map((issue) => (
                          <button
                            key={issue.id}
                            onClick={() => setSelectedIssue(issue)}
                            className={`w-full text-left p-4 border-b border-border-primary hover:bg-bg-2 transition-colors ${
                              selectedIssue?.id === issue.id ? 'bg-bg-2 border-l-2 border-l-brand-primary' : ''
                            }`}
                          >
                            <div className="flex items-start gap-2">
                              {getSeverityIcon(issue.severity)}
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium text-text-primary truncate">
                                  {issue.message}
                                </p>
                                <p className="text-xs text-text-tertiary mt-1">
                                  Line {issue.line} • {issue.category}
                                </p>
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    ))}
                  </ScrollArea>

                  {/* Issue detail */}
                  <div className="flex-1 p-6 overflow-auto">
                    {selectedIssue ? (
                      <Card className="bg-bg-2 border-border-primary">
                        <CardHeader>
                          <div className="flex items-start justify-between">
                            <div className="flex items-center gap-2">
                              {getSeverityIcon(selectedIssue.severity)}
                              <CardTitle className="text-lg">{selectedIssue.message}</CardTitle>
                            </div>
                            <Badge className={getSeverityColor(selectedIssue.severity)}>
                              {selectedIssue.severity}
                            </Badge>
                          </div>
                          <p className="text-sm text-text-secondary">
                            {selectedIssue.filePath}:{selectedIssue.line}
                          </p>
                        </CardHeader>
                        <CardContent className="space-y-4">
                          <div>
                            <h4 className="font-medium text-text-primary mb-2">Category</h4>
                            <p className="text-text-secondary">{selectedIssue.category}</p>
                          </div>
                          
                          {selectedIssue.suggestion && (
                            <div>
                              <h4 className="font-medium text-text-primary mb-2">Suggestion</h4>
                              <p className="text-text-secondary">{selectedIssue.suggestion}</p>
                            </div>
                          )}
                          
                          {selectedIssue.fix && (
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
                              <div className="bg-bg-3 rounded-lg p-4 font-mono text-sm">
                                <p className="text-text-tertiary mb-2">{selectedIssue.fix.description}</p>
                                <pre className="text-text-secondary overflow-x-auto">
                                  {selectedIssue.fix.code}
                                </pre>
                              </div>
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    ) : (
                      <div className="h-full flex items-center justify-center text-text-tertiary">
                        Select an issue to view details
                      </div>
                    )}
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="summary" className="flex-1 m-0 p-6 overflow-auto">
                <div className="max-w-2xl mx-auto space-y-6">
                  <Card className="bg-bg-2 border-border-primary">
                    <CardHeader>
                      <CardTitle>Review Summary</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="grid grid-cols-2 gap-4">
                        <div className="p-4 bg-bg-3 rounded-lg">
                          <p className="text-3xl font-bold text-text-primary">
                            {reviewResult.summary.totalFiles}
                          </p>
                          <p className="text-text-secondary">Total Files</p>
                        </div>
                        <div className="p-4 bg-bg-3 rounded-lg">
                          <p className="text-3xl font-bold text-text-primary">
                            {reviewResult.summary.filesWithIssues}
                          </p>
                          <p className="text-text-secondary">Files with Issues</p>
                        </div>
                        <div className="p-4 bg-red-500/10 rounded-lg">
                          <p className="text-3xl font-bold text-red-500">
                            {reviewResult.summary.criticalCount}
                          </p>
                          <p className="text-text-secondary">Critical Issues</p>
                        </div>
                        <div className="p-4 bg-yellow-500/10 rounded-lg">
                          <p className="text-3xl font-bold text-yellow-500">
                            {reviewResult.summary.warningCount}
                          </p>
                          <p className="text-text-secondary">Warnings</p>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                </div>
              </TabsContent>
            </Tabs>
          )}
        </div>
      </div>
    </div>
  );
}
