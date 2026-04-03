import { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router';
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

export default function ReviewPage() {
  const { repoId } = useParams<{ repoId: string }>();
  const navigate = useNavigate();
  const [repo, setRepo] = useState<Repository | null>(null);
  const [reviewResult, setReviewResult] = useState<ReviewResult | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [openFilePath, setOpenFilePath] = useState<string | null>(null);
  const [openFileContent, setOpenFileContent] = useState<string>('');
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [selectedIssue, setSelectedIssue] = useState<CodeIssue | null>(null);
  const [isApplyingFix, setIsApplyingFix] = useState<string | null>(null);

  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [taskMessages, setTaskMessages] = useState<any[]>([]);
  const [diffText, setDiffText] = useState<string>('');
  const [isLoadingDiff, setIsLoadingDiff] = useState(false);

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
    if (!repoId) return;
    
    setIsApplyingFix(issue.id);
    
    try {
      const response = await apiClient.autofix(repoId, issue);
      if (response.success) {
        const taskId = response.data?.taskId ?? null
        toast.success(`Auto-fix started (task ${taskId ?? "unknown"})`);
        if (taskId) {
          setActiveTaskId(taskId)
          setDiffText('')
          setTaskMessages([])
        }
        // Mark issue as fixed locally
        issue.fixed = true;
        setSelectedIssue({ ...issue });

        if (issue.file) {
          void openFile(issue.file)
        }
      } else {
        toast.error(response.message || 'Failed to start auto-fix');
      }
    } catch (error) {
      toast.error('Failed to start auto-fix');
    } finally {
      setIsApplyingFix(null);
    }
  };

  const getSeverityColor = (severity: string) => {
    switch (severity) {
      case 'error': return 'bg-red-500/10 text-red-500 border-red-500/20';
      case 'warning': return 'bg-yellow-500/10 text-yellow-500 border-yellow-500/20';
      case 'info': return 'bg-blue-500/10 text-blue-500 border-blue-500/20';
      default: return 'bg-gray-500/10 text-gray-500';
    }
  };

  const getSeverityIcon = (severity: string) => {
    switch (severity) {
      case 'error': return <AlertCircle className="h-4 w-4 text-red-500" />;
      case 'warning': return <AlertCircle className="h-4 w-4 text-yellow-500" />;
      case 'info': return <CheckCircle className="h-4 w-4 text-blue-500" />;
      default: return null;
    }
  };

  const openFile = async (filePath: string) => {
    if (!repoId) return

    setSelectedFile(filePath)
    setOpenFilePath(filePath)
    setIsLoadingFile(true)

    try {
      const response = await apiClient.getRepoFile(repoId, filePath)
      if (response.success && response.data) {
        setOpenFileContent(response.data.content ?? '')
      } else {
        toast.error(response.message || 'Failed to load file')
      }
    } catch {
      toast.error('Failed to load file')
    } finally {
      setIsLoadingFile(false)
    }
  }

  useEffect(() => {
    if (!repoId || !activeTaskId || !selectedIssue?.file) return

    let cancelled = false

    const poll = async () => {
      try {
        const response = await apiClient.getTaskMessages(activeTaskId)
        if (!cancelled && response.success && response.data) {
          setTaskMessages(response.data.messages ?? [])
        }
      } catch {
        // ignore
      }
    }

    void poll()
    const intervalId = window.setInterval(poll, 2000)

    return () => {
      cancelled = true
      window.clearInterval(intervalId)
    }
  }, [repoId, activeTaskId, selectedIssue?.file])

  useEffect(() => {
    if (!repoId || !activeTaskId || !selectedIssue?.file) return

    let cancelled = false
    setIsLoadingDiff(true)

    const intervalId = window.setInterval(async () => {
      try {
        const text = await apiClient.getAutofixDiffText(repoId, activeTaskId, selectedIssue.file)
        if (!cancelled && text && text.includes('@@')) {
          setDiffText(text)
          setIsLoadingDiff(false)
          window.clearInterval(intervalId)
        }
      } catch {
        // ignore
      }
    }, 2500)

    return () => {
      cancelled = true
      window.clearInterval(intervalId)
    }
  }, [repoId, activeTaskId, selectedIssue?.file])

  // Group issues by file
  const issuesByFile = reviewResult?.issues?.reduce((acc, issue) => {
    if (!acc[issue.file]) {
      acc[issue.file] = [];
    }
    acc[issue.file].push(issue);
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
              {repo ? `${repo.files?.length || 0} files` : 'Loading...'}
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

          {reviewResult && repoId && (
            <Button
              variant="outline"
              onClick={() =>
                navigate(`/review/${repoId}/issues`, {
                  state: { repo, reviewResult },
                })
              }
            >
              Open Issues Page
            </Button>
          )}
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
                onClick={() => void openFile(file)}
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
        <div className="flex-1 flex flex-col">
          <div className="border-b border-border-primary bg-bg-2 px-6 py-3">
            <div className="flex items-center justify-between">
              <div className="text-sm text-text-secondary">
                {openFilePath ? openFilePath : 'Select a file to view'}
              </div>
              <div className="text-xs text-text-tertiary">
                {activeTaskId ? `Task: ${activeTaskId}` : ''}
              </div>
            </div>
          </div>

          <div className="p-6 border-b border-border-primary bg-bg-2">
            <div className="bg-bg-3 rounded-lg border border-border-primary">
              <div className="px-4 py-2 border-b border-border-primary flex items-center justify-between">
                <div className="text-sm font-medium text-text-primary">Editor</div>
                <div className="text-xs text-text-tertiary">{isLoadingFile ? 'Loading...' : ''}</div>
              </div>
              <pre className="p-4 text-xs overflow-auto max-h-[260px] whitespace-pre text-text-secondary font-mono">
                {openFileContent || (openFilePath ? '' : 'Click a file on the left to open it here.')}
              </pre>
            </div>
          </div>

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
            <Tabs defaultValue="issues" className="flex-1 flex flex-col min-h-0">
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

              <TabsContent value="issues" className="flex-1 min-h-0 m-0 overflow-hidden">
                <div className="flex flex-1 min-h-0 overflow-hidden">
                  {/* Issues list */}
                  <div className="w-96 flex-shrink-0 flex flex-col min-h-0 overflow-hidden border-r border-border-primary">
                    <div className="h-full min-h-0 overflow-y-auto">
                      {Object.entries(issuesByFile).map(([file, issues]) => (
                        <div key={file}>
                          <div className="px-4 py-2 bg-bg-2 text-sm font-medium text-text-secondary sticky top-0">
                            {file}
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
                                    Line {issue.line} • {issue.type}
                                  </p>
                                </div>
                              </div>
                            </button>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>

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

                          <Tabs defaultValue="ai" className="w-full">
                            <TabsList>
                              <TabsTrigger value="ai">AI Running</TabsTrigger>
                              <TabsTrigger value="diff">Diff</TabsTrigger>
                              <TabsTrigger value="file">File</TabsTrigger>
                            </TabsList>

                            <TabsContent value="ai" className="mt-3">
                              <div className="bg-bg-3 rounded-lg p-4 border border-border-primary">
                                <div className="text-xs text-text-tertiary mb-2">
                                  {activeTaskId ? `Polling messages for task ${activeTaskId}` : 'No active task'}
                                </div>
                                <pre className="text-xs overflow-auto max-h-[240px] whitespace-pre-wrap text-text-secondary">
                                  {taskMessages.length > 0 ? JSON.stringify(taskMessages, null, 2) : ''}
                                </pre>
                              </div>
                            </TabsContent>

                            <TabsContent value="diff" className="mt-3">
                              <div className="bg-bg-3 rounded-lg p-4 border border-border-primary">
                                <div className="text-xs text-text-tertiary mb-2">
                                  {isLoadingDiff ? 'Waiting for diff...' : diffText ? 'Diff ready' : 'No diff yet'}
                                </div>
                                <pre className="text-xs overflow-auto max-h-[240px] whitespace-pre text-text-secondary font-mono">
                                  {diffText}
                                </pre>
                              </div>
                            </TabsContent>

                            <TabsContent value="file" className="mt-3">
                              <div className="bg-bg-3 rounded-lg p-4 border border-border-primary">
                                <div className="text-xs text-text-tertiary mb-2">{openFilePath ?? ''}</div>
                                <pre className="text-xs overflow-auto max-h-[240px] whitespace-pre text-text-secondary font-mono">
                                  {openFileContent}
                                </pre>
                              </div>
                            </TabsContent>
                          </Tabs>
                          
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
