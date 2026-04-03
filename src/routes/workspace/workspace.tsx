import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router';
import { useWorkspaces } from '@/hooks/use-workspaces';
import { useTerminal } from '@/hooks/use-terminal';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { ScrollArea } from '@/components/ui/scroll-area';
import { 
  Play, 
  Square, 
  Trash2, 
  Terminal, 
  Code2, 
  ChevronLeft,
  Loader2,
  Copy,
  CheckCircle
} from 'lucide-react';
import { toast } from 'sonner';
import { WorkspaceStatusIndicator } from '@/components/workspace/workspace-status';
import type { ExecutionResult } from '@/lib/api-client';

export default function WorkspacePage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const navigate = useNavigate();
  const { workspaces, startWorkspace, stopWorkspace, deleteWorkspace, executeCode, isLoading } = useWorkspaces();
  const workspace = workspaces.find(w => w.workspaceId === workspaceId);
  
  const [activeTab, setActiveTab] = useState<'terminal' | 'code'>('terminal');
  const [code, setCode] = useState('');
  const [executionResult, setExecutionResult] = useState<ExecutionResult | null>(null);
  const [isExecuting, setIsExecuting] = useState(false);
  const terminalContainerRef = useRef<HTMLDivElement>(null);

  const { terminalRef, isConnected, isConnecting } = useTerminal({
    workspaceId: workspaceId || '',
    onData: (_data) => {
      // Terminal data is handled internally
    },
    onError: (error) => {
      toast.error(`Terminal error: ${error.message}`);
    },
  });

  useEffect(() => {
    if (terminalRef.current && terminalContainerRef.current) {
      terminalContainerRef.current.appendChild(terminalRef.current);
    }
  }, [terminalRef]);

  const handleStart = async () => {
    if (!workspaceId) return;
    try {
      await startWorkspace(workspaceId);
      toast.success('Workspace started');
    } catch (error) {
      toast.error('Failed to start workspace');
    }
  };

  const handleStop = async () => {
    if (!workspaceId) return;
    try {
      await stopWorkspace(workspaceId);
      toast.success('Workspace stopped');
    } catch (error) {
      toast.error('Failed to stop workspace');
    }
  };

  const handleDelete = async () => {
    if (!workspaceId) return;
    if (!confirm('Are you sure you want to delete this workspace?')) return;
    
    try {
      await deleteWorkspace(workspaceId);
      toast.success('Workspace deleted');
      navigate('/repositories');
    } catch (error) {
      toast.error('Failed to delete workspace');
    }
  };

  const handleExecute = async () => {
    if (!workspaceId || !code.trim()) return;
    
    setIsExecuting(true);
    try {
      const result = await executeCode(workspaceId, code, workspace?.language || 'javascript');
      setExecutionResult(result);
      if (result.status === 'success') {
        toast.success('Code executed successfully');
      } else {
        toast.error('Code execution failed');
      }
    } catch (error) {
      toast.error('Failed to execute code');
    } finally {
      setIsExecuting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-screen">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  if (!workspace) {
    return (
      <div className="flex flex-col items-center justify-center h-screen gap-4">
        <p className="text-lg text-muted-foreground">Workspace not found</p>
        <Button onClick={() => navigate('/repositories')}>
          <ChevronLeft className="w-4 h-4 mr-2" />
          Back to Repositories
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b bg-card">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="sm" onClick={() => navigate('/repositories')}>
            <ChevronLeft className="w-4 h-4" />
          </Button>
          <div>
            <h1 className="text-xl font-semibold">{workspace.name}</h1>
            <p className="text-sm text-muted-foreground">
              {workspace.language} • Created {new Date(workspace.createdAt).toLocaleDateString()}
            </p>
          </div>
        </div>
        
        <div className="flex items-center gap-4">
          <WorkspaceStatusIndicator status={workspace.status} showLabel />
          
          <div className="flex items-center gap-2">
            {workspace.status === 'stopped' && (
              <Button onClick={handleStart} size="sm">
                <Play className="w-4 h-4 mr-2" />
                Start
              </Button>
            )}
            {workspace.status === 'running' && (
              <Button onClick={handleStop} variant="outline" size="sm">
                <Square className="w-4 h-4 mr-2" />
                Stop
              </Button>
            )}
            <Button onClick={handleDelete} variant="destructive" size="sm">
              <Trash2 className="w-4 h-4 mr-2" />
              Delete
            </Button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex">
        {/* Sidebar */}
        <div className="w-16 border-r bg-card flex flex-col items-center py-4 gap-2">
          <Button
            variant={activeTab === 'terminal' ? 'secondary' : 'ghost'}
            size="icon"
            onClick={() => setActiveTab('terminal')}
          >
            <Terminal className="w-5 h-5" />
          </Button>
          <Button
            variant={activeTab === 'code' ? 'secondary' : 'ghost'}
            size="icon"
            onClick={() => setActiveTab('code')}
          >
            <Code2 className="w-5 h-5" />
          </Button>
        </div>

        {/* Content Area */}
        <div className="flex-1 p-4">
          {activeTab === 'terminal' ? (
            <Card className="h-full flex flex-col">
              <CardHeader className="flex flex-row items-center justify-between py-3">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Terminal className="w-4 h-4" />
                  Terminal
                  {isConnecting && (
                    <Badge variant="secondary" className="text-xs">
                      <Loader2 className="w-3 h-3 mr-1 animate-spin" />
                      Connecting...
                    </Badge>
                  )}
                  {isConnected && (
                    <Badge variant="default" className="text-xs bg-green-500">
                      Connected
                    </Badge>
                  )}
                </CardTitle>
              </CardHeader>
              <Separator />
              <CardContent className="flex-1 p-0">
                <div 
                  ref={terminalContainerRef}
                  className="h-full bg-[#1e1e1e] rounded-b-lg"
                />
              </CardContent>
            </Card>
          ) : (
            <div className="h-full flex gap-4">
              {/* Code Editor */}
              <Card className="flex-1 flex flex-col">
                <CardHeader className="py-3">
                  <CardTitle className="text-sm font-medium flex items-center gap-2">
                    <Code2 className="w-4 h-4" />
                    Code Editor
                  </CardTitle>
                </CardHeader>
                <Separator />
                <CardContent className="flex-1 p-0">
                  <textarea
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder={`// Enter your ${workspace.language || 'code'} here...\n// Example:\nconsole.log('Hello, World!');`}
                    className="w-full h-full p-4 font-mono text-sm bg-muted resize-none focus:outline-none"
                    spellCheck={false}
                  />
                </CardContent>
                <div className="p-4 border-t flex justify-end gap-2">
                  <Button
                    onClick={handleExecute}
                    disabled={isExecuting || !code.trim()}
                  >
                    {isExecuting ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        Running...
                      </>
                    ) : (
                      <>
                        <Play className="w-4 h-4 mr-2" />
                        Run Code
                      </>
                    )}
                  </Button>
                </div>
              </Card>

              {/* Output */}
              <Card className="w-1/3 flex flex-col">
                <CardHeader className="py-3">
                  <CardTitle className="text-sm font-medium">Output</CardTitle>
                </CardHeader>
                <Separator />
                <CardContent className="flex-1 p-0">
                  <ScrollArea className="h-full">
                    {executionResult ? (
                      <div className="p-4 space-y-4">
                        <div className="flex items-center gap-2">
                          {executionResult.status === 'success' ? (
                            <CheckCircle className="w-5 h-5 text-green-500" />
                          ) : (
                            <Copy className="w-5 h-5 text-red-500" />
                          )}
                          <span className={executionResult.status === 'success' ? 'text-green-500' : 'text-red-500'}>
                            {executionResult.status === 'success' ? 'Success' : 'Failed'}
                          </span>
                          <span className="text-muted-foreground text-sm">
                            ({executionResult.duration}ms)
                          </span>
                        </div>
                        
                        {executionResult.stdout && (
                          <div>
                            <p className="text-xs text-muted-foreground mb-1">stdout:</p>
                            <pre className="bg-muted p-2 rounded text-xs overflow-auto">
                              {executionResult.stdout}
                            </pre>
                          </div>
                        )}
                        
                        {executionResult.stderr && (
                          <div>
                            <p className="text-xs text-red-500 mb-1">stderr:</p>
                            <pre className="bg-red-50 dark:bg-red-950 p-2 rounded text-xs text-red-600 overflow-auto">
                              {executionResult.stderr}
                            </pre>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center justify-center h-full text-muted-foreground">
                        Run code to see output
                      </div>
                    )}
                  </ScrollArea>
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
