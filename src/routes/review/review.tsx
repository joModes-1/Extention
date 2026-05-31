import { useMemo, useState, useEffect, useRef } from 'react';
import { useParams } from 'react-router';
import { apiClient, validateApi } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { AlertCircle, CheckCircle, ChevronLeft, ChevronRight, ChevronDown, Loader2, Save, X, Bot, Sparkles, File, Folder, Wrench, ShieldCheck, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { CodeEditor, DiffViewer, AIChatPanel, FileExplorer } from '@/components/ide';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';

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
  // Fields added by the unified /validate endpoint:
  source?: 'audit-static' | 'scan-ai';
  category?: 'SECURITY' | 'COMPLIANCE' | 'PERMISSIONS' | 'CONTENT' | 'QUALITY' | 'CONFIGURATION' | 'DEPENDENCIES';
  storeRule?: string;
  ruleId?: string;
  suggestedFix?: { description: string; replacement: string };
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
    // Added by /validate:
    auditFindings?: number;
    scanFindings?: number;
    storeReady?: boolean;
  };
  scores?: { android?: number; ios?: number; overall: number };
  platform?: { primary: string; targets: string[] } | null;
  completedAt: string;
}

interface Repository {
  id: string;
  name: string;
  path: string;
  files: string[];
}

type FileTreeNode =
	| {
			type: "folder"
			name: string
			path: string
			children: FileTreeNode[]
		}
	| {
			type: "file"
			name: string
			path: string
		}

export default function ReviewPage() {
  const { repoId } = useParams<{ repoId: string }>();
  const [repo, setRepo] = useState<Repository | null>(null);
  const [reviewResult, setReviewResult] = useState<ReviewResult | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [openFilePath, setOpenFilePath] = useState<string | null>(null);
  const [openFileContent, setOpenFileContent] = useState<string>('');
  const [, setIsLoadingFile] = useState(false);
  const [selectedIssue, setSelectedIssue] = useState<CodeIssue | null>(null);
  const [isApplyingFix, setIsApplyingFix] = useState<string | null>(null);

  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [taskMessages, setTaskMessages] = useState<any[]>([]);
  const [diffText, setDiffText] = useState<string>('');
  const [isLoadingDiff, setIsLoadingDiff] = useState(false);
  // True when diff polling hard-stopped without ever receiving a real change.
  // Lets the UI distinguish "still working" from "AI finished without editing the file"
  // (e.g. replace_in_file SEARCH-block mismatch silently reverted the edit).
  const [noFixApplied, setNoFixApplied] = useState(false);
  const [isAcceptingDiff, setIsAcceptingDiff] = useState(false);
  const [isRejectingDiff, setIsRejectingDiff] = useState(false);
  const [activeTab, setActiveTab] = useState('issues');
  const [lastTaskMessageAt, setLastTaskMessageAt] = useState<Date | null>(null);
  const [lastDiffPollAt, setLastDiffPollAt] = useState<Date | null>(null);
  const [editorView, setEditorView] = useState<'code' | 'diff'>('code');
  const [editedFiles, setEditedFiles] = useState<string[]>([])
  const [lastEditedAt, setLastEditedAt] = useState<Date | null>(null)

  // Live editing state
  const [originalFileContent, setOriginalFileContent] = useState<string>('');
  const [isEditingEnabled] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);


  const lastHandledEditRef = useRef<{ taskId: string; file: string } | null>(null)
  const liveReloadTimerRef = useRef<number | null>(null)
  const msgPollLastCountRef = useRef<number>(0)
  const msgPollIdleTicksRef = useRef<number>(0)
  const msgPollTotalTicksRef = useRef<number>(0)
  const diffPollTotalTicksRef = useRef<number>(0)

  const normalizePath = (p: string | null | undefined): string | null => {
    if (!p) return null
    return String(p).replace(/\\/g, '/').replace(/^\//, '')
  }

  const openFilePathNorm = normalizePath(openFilePath)

	const fileTree = useMemo<FileTreeNode[]>(() => {
		const files = (repo?.files || [])
		const root: { type: "folder"; name: string; path: string; children: FileTreeNode[] } = {
			type: "folder",
			name: "",
			path: "",
			children: [],
		}

		const ensureFolder = (
			parent: { type: "folder"; name: string; path: string; children: FileTreeNode[] },
			name: string,
			pathStr: string,
		): { type: "folder"; name: string; path: string; children: FileTreeNode[] } => {
			const existing = parent.children.find(
				(c): c is { type: "folder"; name: string; path: string; children: FileTreeNode[] } =>
					c.type === "folder" && c.name === name,
			)
			if (existing) return existing

			const created: { type: "folder"; name: string; path: string; children: FileTreeNode[] } = {
				type: "folder",
				name,
				path: pathStr,
				children: [],
			}
			parent.children.push(created)
			return created
		}

		files.forEach((rawPath) => {
			const filePath = normalizePath(String(rawPath))
			if (!filePath) return

			const parts = filePath.split('/').filter(Boolean)
			let current = root
			let currentPath = ''

			for (let i = 0; i < parts.length; i++) {
				const part = parts[i]
				const isFile = i === parts.length - 1
				currentPath = currentPath ? `${currentPath}/${part}` : part

				if (isFile) {
					const exists = current.children.some((c) => c.type === 'file' && c.path === currentPath)
					if (!exists) {
						current.children.push({ type: 'file', name: part, path: currentPath })
					}
				} else {
					current = ensureFolder(current, part, currentPath)
				}
			}
		})

		const sortTree = (nodes: FileTreeNode[]): FileTreeNode[] => {
			const sorted = [...nodes].sort((a, b) => {
				if (a.type !== b.type) return a.type === 'folder' ? -1 : 1
				return a.name.localeCompare(b.name)
			})
			return sorted.map((n) => (n.type === 'folder' ? { ...n, children: sortTree(n.children) } : n))
		}

		return sortTree(root.children)
	}, [repo?.files])

  const FileTree = ({ nodes, depth }: { nodes: FileTreeNode[]; depth: number }) => {
    return (
      <div>
        {nodes.map((node) => {
          if (node.type === "file") {
            return (
              <button
                key={node.path}
                onClick={() => void openFile(node.path)}
                className={`w-full text-left px-2 py-1.5 text-sm hover:bg-bg-3 transition-colors flex items-center gap-2 ${
                  selectedFile === node.path ? "bg-bg-3 text-brand-primary" : "text-text-secondary"
                }`}
                style={{ paddingLeft: `${8 + depth * 14}px` }}
              >
                <File className="h-4 w-4 flex-shrink-0 opacity-70" />
                <span className="truncate">{node.name}</span>
              </button>
            )
          }

          return (
            <Collapsible key={node.path} defaultOpen={depth < 1}>
              <CollapsibleTrigger asChild>
                <button
                  className="group w-full text-left px-2 py-1.5 text-sm hover:bg-bg-3 transition-colors flex items-center gap-2 text-text-secondary"
                  style={{ paddingLeft: `${8 + depth * 14}px` }}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="flex items-center">
                      <span className="group-data-[state=open]:hidden">
                        <ChevronRight className="h-4 w-4" />
                      </span>
                      <span className="hidden group-data-[state=open]:block">
                        <ChevronDown className="h-4 w-4" />
                      </span>
                    </span>
                    <Folder className="h-4 w-4 flex-shrink-0 opacity-70" />
                    <span className="truncate">{node.name}</span>
                  </span>
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <FileTree nodes={node.children} depth={depth + 1} />
              </CollapsibleContent>
            </Collapsible>
          )
        })}
      </div>
    )
  }

  useEffect(() => {
    if (repoId) {
      fetchRepo(repoId);
    }
  }, [repoId]);

  useEffect(() => {
    const selectedFileNorm = normalizePath(selectedIssue?.file)
    if (diffText && selectedFileNorm && openFilePathNorm) {
      if (selectedFileNorm === openFilePathNorm) {
        setEditorView('diff')
        return
      }
    }
    setEditorView('code')
  }, [diffText, openFilePathNorm, selectedIssue?.file]);

  const handleAcceptAutofix = async () => {
    if (!repoId || !activeTaskId || !selectedIssue?.file) return
    const file = normalizePath(selectedIssue.file)
    if (!file) return
    setIsAcceptingDiff(true)
    try {
      const resp = await apiClient.acceptAutofix(repoId, activeTaskId, file)
      if (resp.success) {
        toast.success('Changes accepted')
        // Stop live reload timer to prevent it from overwriting our state
        if (liveReloadTimerRef.current) {
          window.clearInterval(liveReloadTimerRef.current)
          liveReloadTimerRef.current = null
        }
        setDiffText('')
        setActiveTaskId(null)
        setNoFixApplied(false)
        setEditorView('code')
        // Fetch snapshot from backend to get the REAL original content (before AI edit)
        // Then fetch current file content and show diff between them
        setIsLoadingFile(true)
        try {
          const [snapshotResp, fileResp] = await Promise.all([
            apiClient.getAutofixSnapshot(repoId, activeTaskId, file),
            apiClient.getRepoFile(repoId, file),
          ])

          if (fileResp.success && fileResp.data) {
            const newContent = fileResp.data.content ?? ''
            setOpenFileContent(newContent)

            // Use snapshot content as original (this is the content BEFORE AI edit)
            if (snapshotResp.success && snapshotResp.data) {
              setOriginalFileContent(snapshotResp.data.originalContent)
              setHasUnsavedChanges(newContent !== snapshotResp.data.originalContent)
            } else {
              // Fallback: if no snapshot, just set original to new (no diff shown)
              setOriginalFileContent(newContent)
              setHasUnsavedChanges(false)
            }
          }
        } finally {
          setIsLoadingFile(false)
        }
      } else {
        toast.error(resp.message || 'Failed to accept changes')
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : ''
      toast.error(msg || 'Failed to accept changes')
    } finally {
      setIsAcceptingDiff(false)
    }
  }

  const handleRejectAutofix = async () => {
    if (!repoId || !activeTaskId || !selectedIssue?.file) return
    const file = normalizePath(selectedIssue.file)
    if (!file) return
    setIsRejectingDiff(true)
    try {
      const resp = await apiClient.rejectAutofix(repoId, activeTaskId, file)
      if (resp.success) {
        toast.success('Changes rejected and reverted')
        setDiffText('')
        setActiveTaskId(null)
        setNoFixApplied(false)
        setEditorView('code')
        // Reset state after rejection
        setOriginalFileContent('')
        setHasUnsavedChanges(false)
        void openFile(file)
      } else {
        toast.error(resp.message || 'Failed to reject changes')
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : ''
      toast.error(msg || 'Failed to reject changes')
    } finally {
      setIsRejectingDiff(false)
    }
  }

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

  const handleValidate = async () => {
    if (!repoId) return;

    setIsScanning(true);
    setReviewResult(null);

    try {
      // /validate runs static audit + AI compliance scan in parallel and
      // returns one merged report. Replaces the old two-button flow
      // (Scan + Audit) with a single Pre-Submission Validation pass.
      const response = await validateApi.run(repoId, { maxFiles: 50 });
      if (response.success && response.data) {
        setReviewResult(response.data as unknown as ReviewResult);
        const ready = response.data.summary?.storeReady;
        const blockers = response.data.summary?.criticalCount ?? 0;
        if (ready) {
          toast.success(`Store-ready — no blocking issues found.`);
        } else {
          toast.warning(`${blockers} blocker${blockers === 1 ? '' : 's'} must be fixed before store submission.`);
        }
        if (response.data.partial?.auditFailed) toast.error('Static audit branch failed (partial result).');
        if (response.data.partial?.scanFailed) toast.error('AI scan branch failed (partial result).');
      } else {
        toast.error(response.message || 'Validation failed');
      }
    } catch (error) {
      toast.error('Failed to validate repository');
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
        // Server short-circuits when the suggested replacement is already present in the file —
        // no task is started, nothing to poll. Mark the issue resolved and skip the diff flow.
        if ((response.data as any)?.alreadyResolved) {
          toast.success((response.data as any)?.message || 'This issue is already resolved');
          issue.fixed = true;
          setSelectedIssue({ ...issue });
          return;
        }
        const taskId = response.data?.taskId ?? null
        toast.success(`Auto-fix started (task ${taskId ?? "unknown"})`);
        if (taskId) {
          setActiveTaskId(taskId)
          setDiffText('')
          setTaskMessages([])
          setEditedFiles([])
          setLastEditedAt(null)
          setNoFixApplied(false)
          msgPollLastCountRef.current = 0
          msgPollIdleTicksRef.current = 0
          msgPollTotalTicksRef.current = 0
          diffPollTotalTicksRef.current = 0
          setActiveTab('diff')  // Auto-switch to Changes tab
          setIsLoadingDiff(true)
          setLastTaskMessageAt(null)
          setLastDiffPollAt(null)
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

  const openFile = async (filePath: string, options?: { originalContent?: string }) => {
    if (!repoId) return

    const normalized = normalizePath(filePath) ?? filePath

    setSelectedFile(normalized)
    setOpenFilePath(normalized)
    setIsLoadingFile(true)

    try {
      const response = await apiClient.getRepoFile(repoId, normalized)
      if (response.success && response.data) {
        const content = response.data.content ?? ''
        setOpenFileContent(content)

        // If originalContent provided in options, use it (for showing AI diffs)
        // Otherwise use the fetched content (fresh load)
        if (options?.originalContent !== undefined) {
          setOriginalFileContent(options.originalContent)
          setHasUnsavedChanges(content !== options.originalContent)
        } else {
          setOriginalFileContent(content)
          setHasUnsavedChanges(false)
        }
      } else {
        toast.error(response.message || 'Failed to load file')
      }
    } catch {
      toast.error('Failed to load file')
    } finally {
      setIsLoadingFile(false)
    }
  }

  // Handle file content changes
  const handleFileChange = (newContent: string) => {
    setOpenFileContent(newContent)
    setHasUnsavedChanges(newContent !== originalFileContent)
  }

  // Save file changes
  const handleSaveFile = async () => {
    if (!repoId || !openFilePath) return

    const normalized = normalizePath(openFilePath)
    if (!normalized) return

    setIsSaving(true)
    try {
      const response = await apiClient.saveRepoFile(repoId, normalized, openFileContent)
      if (response.success) {
        setOriginalFileContent(openFileContent)
        setHasUnsavedChanges(false)
        toast.success('File saved successfully')
      } else {
        toast.error(response.message || 'Failed to save file')
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to save file'
      toast.error(msg)
    } finally {
      setIsSaving(false)
    }
  }

  useEffect(() => {
    const file = normalizePath(selectedIssue?.file)
    if (!repoId || !activeTaskId || !file) return

    let cancelled = false

    const poll = async () => {
      try {
        msgPollTotalTicksRef.current += 1
        const response = await apiClient.getTaskMessages(activeTaskId)
        if (!cancelled && response.success && response.data) {
          const msgs = response.data.messages ?? []

			// Stop polling once the task appears idle and we already have something to show.
			// This prevents the UI from spamming /messages forever.
			if (msgs.length === msgPollLastCountRef.current) {
				msgPollIdleTicksRef.current += 1
			} else {
				msgPollLastCountRef.current = msgs.length
				msgPollIdleTicksRef.current = 0
			}

          setTaskMessages(msgs)
          if (msgs.length > 0) {
            setLastTaskMessageAt(new Date())
          }

          // Some backends never publish a diff via the /diff endpoint but DO emit
          // an editedExistingFile tool message. If we see it, reload the file
          // immediately and stop the spinner.
          const findEditedExistingFile = (): { path?: string; patch?: string } | null => {
            for (const m of msgs) {
              // The task message may be already an object, or contain JSON in text/content.
              const candidates: unknown[] = [m, (m as any)?.text, (m as any)?.content]
              for (const c of candidates) {
                if (!c) continue

                // Case 1: message is already a parsed tool payload
                if (typeof c === 'object') {
                  const obj: any = c
                  if (obj.tool === 'editedExistingFile' || obj?.ask?.tool === 'editedExistingFile') {
                    return {
                      path: obj.path ?? obj?.ask?.path,
                      patch: obj.content ?? obj?.ask?.content,
                    }
                  }
                }

                // Case 2: JSON string
                if (typeof c === 'string') {
                  if (!c.includes('editedExistingFile')) continue
                  try {
                    const parsed: any = JSON.parse(c)
                    if (parsed?.tool === 'editedExistingFile' || parsed?.ask?.tool === 'editedExistingFile') {
                      return {
                        path: parsed.path ?? parsed?.ask?.path,
                        patch: parsed.content ?? parsed?.ask?.content,
                      }
                    }
                  } catch {
                    // ignore
                  }
                }
              }
            }
            return null
          }

          const edited = findEditedExistingFile()
          const editedPath = normalizePath(edited?.path)
          if (editedPath) {
            const last = lastHandledEditRef.current
            if (!last || last.taskId !== activeTaskId || last.file !== editedPath) {
              lastHandledEditRef.current = { taskId: activeTaskId, file: editedPath }
              setIsLoadingDiff(false)
              setLastEditedAt(new Date())
              setEditedFiles((prev) => (prev.includes(editedPath) ? prev : [editedPath, ...prev].slice(0, 10)))

              // Fetch proper unified diff from backend instead of using raw AI patch
              // (AI patch uses SEARCH/REPLACE format which DiffViewer can't parse)
              // Delay slightly to ensure file has been written to disk before we read it for diff.
              if (repoId && activeTaskId) {
                setTimeout(() => {
                  void apiClient.getAutofixDiffText(repoId, activeTaskId, editedPath).then((text) => {
                    console.log('[Diff Debug] Received diff text, length:', text?.length, 'type:', typeof text)
                    console.log('[Diff Debug] First 200 chars:', text?.substring(0, 200))
                    if (typeof text === 'string' && text.trim().length > 0) {
                      console.log('[Diff Debug] Setting diffText state')
                      setDiffText(text)
                    } else {
                      console.log('[Diff Debug] Diff text empty or invalid, not setting state')
                    }
                  })
                }, 500)
              }

              // Fetch snapshot from backend to get the original content (before AI edit)
              // Then reload file to get current content (after AI edit)
              const isSameFile = normalizePath(openFilePath) === editedPath
              if (isSameFile && repoId && activeTaskId) {
                void apiClient.getAutofixSnapshot(repoId, activeTaskId, editedPath).then((snapshotResp) => {
                  if (snapshotResp.success && snapshotResp.data) {
                    // Reload file with original content from snapshot
                    void openFile(editedPath, { originalContent: snapshotResp.data.originalContent })
                  } else {
                    // Fallback: reload without original content
                    void openFile(editedPath)
                  }
                })
              } else {
                // Different file or no repo/task, just reload normally
                void openFile(editedPath)
              }

              // "Live" reload: for a short time after an edit event, keep reloading the file
              // so the user sees additional writes without needing to click anything.
              if (liveReloadTimerRef.current) {
                window.clearInterval(liveReloadTimerRef.current)
                liveReloadTimerRef.current = null
              }
              const startedAt = Date.now()
              liveReloadTimerRef.current = window.setInterval(() => {
                if (Date.now() - startedAt > 15000) {
                  if (liveReloadTimerRef.current) window.clearInterval(liveReloadTimerRef.current)
                  liveReloadTimerRef.current = null
                  return
                }
                // Just reload file without changing originalFileContent
                // The openFile function will preserve existing originalFileContent when not provided
                void openFile(editedPath)
              }, 1000)
            }
          }

			// If we have a diff OR saw an edit, and the task has been idle for a while, stop polling.
			if (!cancelled && msgPollIdleTicksRef.current >= 6 && (diffText.trim().length > 0 || editedFiles.length > 0)) {
				cancelled = true
				setIsLoadingDiff(false)
				window.clearInterval(intervalId)
				if (liveReloadTimerRef.current) {
					window.clearInterval(liveReloadTimerRef.current)
					liveReloadTimerRef.current = null
				}
			}

			// Hard stop: if the task stays idle for too long (even with no changes), stop polling to prevent loops.
			if (!cancelled && (msgPollIdleTicksRef.current >= 12 || msgPollTotalTicksRef.current >= 60)) {
				cancelled = true
				setIsLoadingDiff(false)
				if (diffText.trim().length === 0 && editedFiles.length === 0) {
					setNoFixApplied(true)
				}
				window.clearInterval(intervalId)
				if (liveReloadTimerRef.current) {
					window.clearInterval(liveReloadTimerRef.current)
					liveReloadTimerRef.current = null
				}
			}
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
      if (liveReloadTimerRef.current) {
        window.clearInterval(liveReloadTimerRef.current)
        liveReloadTimerRef.current = null
      }
    }
  }, [repoId, activeTaskId, selectedIssue?.file, diffText, editedFiles.length])

  useEffect(() => {
    const file = normalizePath(selectedIssue?.file)
    if (!repoId || !activeTaskId || !file) return

    let cancelled = false
    setIsLoadingDiff(true)

    const pollDiff = async () => {
      try {
        diffPollTotalTicksRef.current += 1
        const text = await apiClient.getAutofixDiffText(repoId, activeTaskId, file)
        if (!cancelled) {
          setLastDiffPollAt(new Date())
        }
        // Accept any non-empty diff text. Some backends don't include @@ hunk headers.
        if (!cancelled && typeof text === 'string' && text.trim().length > 0) {
          setDiffText(text)
          setIsLoadingDiff(false)
          setLastDiffPollAt(new Date())
			cancelled = true
			window.clearInterval(intervalId)
        }

			// Hard stop if no diff ever arrives (prevents endless polling when AI makes no change)
			if (!cancelled && diffPollTotalTicksRef.current >= 30) {
				cancelled = true
				setIsLoadingDiff(false)
				setNoFixApplied(true)
				window.clearInterval(intervalId)
			}
      } catch {
        // ignore
      }
    }

    void pollDiff()
    const intervalId = window.setInterval(pollDiff, 2000)

    return () => {
      cancelled = true
      window.clearInterval(intervalId)
      setIsLoadingDiff(false)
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

  // Convert FileTreeNode to FileExplorer format
  const convertToFileExplorerNodes = (nodes: FileTreeNode[]): any[] => {
    return nodes.map(node => {
      if (node.type === 'folder') {
        return {
          type: 'folder' as const,
          name: node.name,
          path: node.path,
          children: convertToFileExplorerNodes(node.children)
        };
      }
      return {
        type: 'file' as const,
        name: node.name,
        path: node.path
      };
    });
  };

  // AI Chat messages
  interface ChatMessage {
    id: string;
    role: 'user' | 'assistant' | 'system';
    content: string;
    timestamp: Date;
    isCode?: boolean;
  }
  const [aiMessages, setAiMessages] = useState<ChatMessage[]>([]);

  const handleSendMessage = async (message: string) => {
    setAiMessages(prev => [...prev, {
      id: Date.now().toString(),
      role: 'user',
      content: message,
      timestamp: new Date()
    }]);
    
    // TODO: Integrate with AI API
    setTimeout(() => {
      setAiMessages(prev => [...prev, {
        id: (Date.now() + 1).toString(),
        role: 'assistant',
        content: 'AI is analyzing your request...',
        timestamp: new Date()
      }]);
    }, 500);
  };

  return (
    <div className="h-screen bg-[#1e1e1e] flex flex-col overflow-hidden">
      {/* IDE Header */}
      <div className="h-12 bg-[#252526] border-b border-[#333] flex items-center px-4 justify-between">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" className="h-8 w-8 text-gray-400 hover:text-white">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-white">{repo?.name || 'Code Review'}</span>
            <span className="text-xs text-gray-500">{repo?.files?.length || 0} files</span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {reviewResult && (
            <div className="flex items-center gap-2 mr-2">
              {/* Store-ready / not-ready pill — primary signal */}
              {reviewResult.summary.storeReady !== undefined && (
                <Badge
                  variant="outline"
                  className={
                    reviewResult.summary.storeReady
                      ? 'bg-green-500/10 text-green-400 border-green-500/40'
                      : 'bg-red-500/10 text-red-400 border-red-500/40'
                  }
                >
                  {reviewResult.summary.storeReady ? (
                    <ShieldCheck className="h-3.5 w-3.5 mr-1" />
                  ) : (
                    <ShieldAlert className="h-3.5 w-3.5 mr-1" />
                  )}
                  {reviewResult.summary.storeReady ? 'Store Ready' : 'Not Store Ready'}
                </Badge>
              )}
              {/* Score (0–100) */}
              {reviewResult.scores?.overall !== undefined && (
                <Badge
                  variant="outline"
                  className={
                    reviewResult.scores.overall >= 80
                      ? 'bg-green-500/10 text-green-400 border-green-500/30'
                      : reviewResult.scores.overall >= 50
                        ? 'bg-yellow-500/10 text-yellow-400 border-yellow-500/30'
                        : 'bg-red-500/10 text-red-400 border-red-500/30'
                  }
                >
                  Score {reviewResult.scores.overall}
                </Badge>
              )}
              <Badge variant="outline" className="bg-red-500/10 text-red-400 border-red-500/30">
                {reviewResult.summary.criticalCount} Blockers
              </Badge>
              <Badge variant="outline" className="bg-yellow-500/10 text-yellow-400 border-yellow-500/30">
                {reviewResult.summary.warningCount} Warnings
              </Badge>
            </div>
          )}
          <Button
            onClick={handleValidate}
            disabled={isScanning || !repoId}
            size="sm"
            className="gap-2 bg-purple-600 hover:bg-purple-700"
          >
            {isScanning ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Validating...
              </>
            ) : (
              <>
                <ShieldCheck className="h-4 w-4" />
                Validate
              </>
            )}
          </Button>
        </div>
      </div>

      {/* IDE Layout */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left: File Explorer */}
        <div className="w-60 flex-shrink-0">
          <FileExplorer
            nodes={convertToFileExplorerNodes(fileTree)}
            selectedFile={selectedFile}
            onSelectFile={openFile}
            repoName={repo?.name}
          />
        </div>

        {/* Center: Editor + Bottom Panel */}
        <div className="flex-1 flex flex-col min-w-0">
          <ResizablePanelGroup direction="vertical" className="flex-1">
            {/* Editor Area */}
            <ResizablePanel defaultSize={65} minSize={30}>
              <div className="h-full min-h-0 flex flex-col bg-[#1e1e1e]">
                {/* Editor Tabs */}
                <div className="h-9 flex-shrink-0 bg-[#252526] flex items-center px-2 border-b border-[#333] justify-between">
                  {openFilePath ? (
                    <div className="flex items-center gap-2 px-3 py-1 bg-[#1e1e1e] text-sm text-white border-t-2 border-purple-500">
                      <File className="h-3.5 w-3.5 text-blue-400" />
                      <span className="truncate max-w-xs">{openFilePath}</span>
                      {hasUnsavedChanges && (
                        <span className="text-xs text-yellow-400">●</span>
                      )}
                      <button className="ml-2 text-gray-500 hover:text-white">
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ) : (
                    <span className="text-sm text-gray-500 px-3">No file open</span>
                  )}

                  {openFilePath && (
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditorView('code')}
                        className={`h-7 px-2 text-xs ${editorView === 'code' ? 'bg-[#1e1e1e] text-white' : 'text-gray-400 hover:text-white'}`}
                      >
                        {isEditingEnabled ? 'Edit' : 'Code'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditorView('diff')}
                        disabled={!diffText || normalizePath(selectedIssue?.file) !== normalizePath(openFilePath)}
                        className={`h-7 px-2 text-xs ${editorView === 'diff' ? 'bg-[#1e1e1e] text-white' : 'text-gray-400 hover:text-white'}`}
                      >
                        Diff
                      </Button>
                      {hasUnsavedChanges && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={handleSaveFile}
                          disabled={isSaving}
                          className="h-7 px-2 text-xs text-green-400 hover:text-green-300 hover:bg-green-400/10"
                        >
                          {isSaving ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Save className="h-3.5 w-3.5" />
                          )}
                          <span className="ml-1">Save</span>
                        </Button>
                      )}
                    </div>
                  )}
                </div>

                {/* Main Editor Pane — wrap in a flex-1 min-h-0 box so the DiffViewer/CodeEditor
                    inside take only the remaining space after the toolbar above. Without
                    min-h-0 the child's internal scroll never engages and the body overflows. */}
                <div className="flex-1 min-h-0 flex flex-col">
                {openFilePath ? (
                  editorView === 'diff' && diffText && normalizePath(selectedIssue?.file) === normalizePath(openFilePath) ? (
                    <DiffViewer
                      diff={diffText}
                      onAccept={handleAcceptAutofix}
                      onReject={handleRejectAutofix}
                      isAccepting={isAcceptingDiff}
                      isRejecting={isRejectingDiff}
                    />
                  ) : (
                    <CodeEditor
                      content={openFileContent}
                      originalContent={originalFileContent}
                      filePath={openFilePath}
                      readOnly={!isEditingEnabled}
                      onChange={handleFileChange}
                      onSave={handleSaveFile}
                      showDiffIndicators={isEditingEnabled && originalFileContent !== ''}
                      isDirty={hasUnsavedChanges}
                    />
                  )
                ) : (
                  <div className="flex-1 flex items-center justify-center">
                    <div className="text-center">
                      <Bot className="h-16 w-16 text-purple-500/30 mx-auto mb-4" />
                      <p className="text-gray-500 text-sm">Select a file to start editing</p>
                    </div>
                  </div>
                )}
                </div>
              </div>
            </ResizablePanel>

            <ResizableHandle withHandle className="bg-[#333]" />

            {/* Bottom Panel - Issues & Diff */}
            <ResizablePanel defaultSize={35} minSize={20}>
              <div className="h-full min-h-0 bg-[#252526] flex flex-col">
                {!reviewResult ? (
                  <div className="flex-1 flex items-center justify-center">
                    <div className="text-center">
                      <Sparkles className="h-12 w-12 text-purple-500/30 mx-auto mb-3" />
                      <p className="text-gray-500 text-sm mb-2">Ready to Review</p>
                      <p className="text-gray-600 text-xs">Click "Scan" to analyze your code</p>
                    </div>
                  </div>
                ) : (
                  <Tabs value={activeTab} onValueChange={setActiveTab} className="flex-1 min-h-0 flex flex-col">
                    <div className="flex items-center justify-between px-4 py-2 border-b border-[#333] bg-[#2d2d30]">
                      <TabsList className="bg-[#333]">
                        <TabsTrigger value="issues" className="data-[state=active]:bg-[#1e1e1e] text-gray-400 data-[state=active]:text-white">
                          Issues ({reviewResult.issues.length})
                        </TabsTrigger>
                        <TabsTrigger value="diff" className="data-[state=active]:bg-[#1e1e1e] text-gray-400 data-[state=active]:text-white">
                          Changes
                        </TabsTrigger>
                        <TabsTrigger value="summary" className="data-[state=active]:bg-[#1e1e1e] text-gray-400 data-[state=active]:text-white">
                          Summary
                        </TabsTrigger>
                      </TabsList>
                    </div>

                    <TabsContent value="issues" className="flex-1 min-h-0 m-0 overflow-hidden">
                      <div className="h-full flex">
                        {/* Issues List */}
                        <div className="w-72 border-r border-[#333] bg-[#252526] overflow-auto">
                          {Object.entries(issuesByFile).map(([file, issues]) => (
                            <div key={file}>
                              <div className="px-3 py-1.5 bg-[#2d2d30] text-xs text-gray-400 font-medium sticky top-0">
                                {file}
                              </div>
                              {issues.map((issue) => (
                                <button
                                  key={issue.id}
                                  onClick={() => setSelectedIssue(issue)}
                                  className={`w-full text-left px-3 py-2 border-b border-[#333] hover:bg-[#3c3c3c] transition-colors ${
                                    selectedIssue?.id === issue.id ? 'bg-[#3c3c3c] border-l-2 border-l-purple-500' : ''
                                  }`}
                                >
                                  <div className="flex items-start gap-2">
                                    {getSeverityIcon(issue.severity)}
                                    <div className="flex-1 min-w-0">
                                      <p className="text-xs text-gray-300 truncate">{issue.message}</p>
                                      <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                        {issue.category && (
                                          <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                                            {issue.category}
                                          </span>
                                        )}
                                        {issue.source && (
                                          <span className={`text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded border ${
                                            issue.source === 'audit-static'
                                              ? 'bg-blue-500/15 text-blue-300 border-blue-500/30'
                                              : 'bg-purple-500/15 text-purple-300 border-purple-500/30'
                                          }`}>
                                            {issue.source === 'audit-static' ? 'STATIC' : 'AI'}
                                          </span>
                                        )}
                                        <span className="text-[10px] text-gray-500">
                                          Line {issue.line}
                                        </span>
                                      </div>
                                    </div>
                                  </div>
                                </button>
                              ))}
                            </div>
                          ))}
                        </div>

                        {/* Issue Details */}
                        <div className="flex-1 bg-[#1e1e1e] overflow-auto p-4">
                          {selectedIssue ? (
                            <div className="space-y-4">
                              <div className="flex items-start justify-between">
                                <div className="flex items-center gap-2">
                                  {getSeverityIcon(selectedIssue.severity)}
                                  <h3 className="text-sm font-semibold text-white">{selectedIssue.message}</h3>
                                </div>
                                <Badge className={`${getSeverityColor(selectedIssue.severity)} text-xs`}>
                                  {selectedIssue.severity}
                                </Badge>
                              </div>

                              {/* Compliance metadata row: category + source + storeRule */}
                              {(selectedIssue.category || selectedIssue.source || selectedIssue.storeRule) && (
                                <div className="flex items-center gap-2 flex-wrap">
                                  {selectedIssue.category && (
                                    <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                                      {selectedIssue.category}
                                    </span>
                                  )}
                                  {selectedIssue.source && (
                                    <span className={`text-[10px] uppercase tracking-wider px-2 py-0.5 rounded border ${
                                      selectedIssue.source === 'audit-static'
                                        ? 'bg-blue-500/15 text-blue-300 border-blue-500/30'
                                        : 'bg-purple-500/15 text-purple-300 border-purple-500/30'
                                    }`}>
                                      {selectedIssue.source === 'audit-static' ? 'Static Audit' : 'AI Reviewer'}
                                    </span>
                                  )}
                                  {selectedIssue.ruleId && (
                                    <span className="text-[10px] text-gray-500 font-mono">
                                      {selectedIssue.ruleId}
                                    </span>
                                  )}
                                </div>
                              )}

                              {selectedIssue.storeRule && (
                                <div className="bg-amber-500/10 border border-amber-500/30 rounded p-2 flex items-start gap-2">
                                  <ShieldAlert className="h-3.5 w-3.5 text-amber-400 mt-0.5 flex-shrink-0" />
                                  <p className="text-xs text-amber-200">
                                    <span className="font-semibold">Store policy: </span>
                                    {selectedIssue.storeRule}
                                  </p>
                                </div>
                              )}

                              {selectedIssue.description && (
                                <div className="bg-[#252526] rounded p-3">
                                  <p className="text-xs text-gray-400">{selectedIssue.description}</p>
                                </div>
                              )}

                              {selectedIssue.suggestion && !selectedIssue.fixed && (
                                <div className="flex items-center justify-between bg-[#252526] rounded p-3">
                                  <span className="text-xs text-gray-400 flex items-center gap-2">
                                    <Wrench className="h-3.5 w-3.5" />
                                    Auto-fix available
                                  </span>
                                  <Button
                                    size="sm"
                                    onClick={() => handleApplyFix(selectedIssue)}
                                    disabled={!repoId || isApplyingFix === selectedIssue.id}
                                    className="h-7 text-xs bg-purple-600 hover:bg-purple-700"
                                  >
                                    {isApplyingFix === selectedIssue.id ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                      'Apply Fix'
                                    )}
                                  </Button>
                                </div>
                              )}

                              {selectedIssue.fixed && (
                                <div className="flex items-center gap-2 text-green-400 text-sm">
                                  <CheckCircle className="h-4 w-4" />
                                  Fix applied successfully
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="h-full flex items-center justify-center text-gray-500 text-sm">
                              Select an issue to view details
                            </div>
                          )}
                        </div>
                      </div>
                    </TabsContent>

                    <TabsContent value="diff" className="flex-1 min-h-0 m-0 overflow-hidden">
                      {diffText ? (
                        <DiffViewer
                          diff={diffText}
                          onAccept={handleAcceptAutofix}
                          onReject={handleRejectAutofix}
                          isAccepting={isAcceptingDiff}
                          isRejecting={isRejectingDiff}
                        />
                      ) : noFixApplied ? (
                        <div className="h-full flex flex-col items-center justify-center p-8 text-center">
                          <AlertCircle className="h-8 w-8 text-yellow-500 mb-3" />
                          <p className="text-white font-medium mb-2">AI did not modify the file</p>
                          <p className="text-gray-400 text-sm max-w-md mb-4">
                            The auto-fix task finished without making any changes. The model's
                            suggested edit may have failed to apply (e.g. the search block didn&apos;t
                            match). You can try again or edit the file manually.
                          </p>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => selectedIssue && handleApplyFix(selectedIssue)}
                            disabled={!selectedIssue || isApplyingFix === selectedIssue?.id}
                          >
                            Retry auto-fix
                          </Button>
                        </div>
                      ) : isLoadingDiff || activeTaskId ? (
                        <div className="h-full flex flex-col items-center justify-center p-8">
                          <div className="flex items-center gap-3 mb-4">
                            <Loader2 className="h-5 w-5 animate-spin text-purple-500" />
                            <span className="text-white font-medium">AI is fixing the code...</span>
                          </div>
                          <div className="text-xs text-gray-500 mb-4">
                            <div>Task: {activeTaskId ?? '—'}</div>
                            <div>Last message: {lastTaskMessageAt ? lastTaskMessageAt.toLocaleTimeString() : '—'}</div>
                            <div>Last diff check: {lastDiffPollAt ? lastDiffPollAt.toLocaleTimeString() : '—'}</div>
                            <div>Last edit: {lastEditedAt ? lastEditedAt.toLocaleTimeString() : '—'}</div>
                          </div>

                          {editedFiles.length > 0 && (
                            <div className="w-full max-w-md bg-[#1e1e1e] rounded-lg p-4 mb-4">
                              <div className="text-xs text-gray-400 mb-2">Edited files</div>
                              <div className="flex flex-col gap-1">
                                {editedFiles.map((p) => (
                                  <button
                                    key={p}
                                    onClick={() => void openFile(p)}
                                    className="text-left text-xs text-purple-300 hover:text-purple-200 truncate"
                                    title={p}
                                  >
                                    {p}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          {taskMessages.length > 0 ? (
                            <div className="w-full max-w-md bg-[#1e1e1e] rounded-lg p-4 space-y-2">
                              {taskMessages.slice(-5).map((msg, idx) => (
                                <div key={idx} className="flex items-start gap-2 text-sm">
                                  <Bot className="h-4 w-4 text-purple-400 mt-0.5 flex-shrink-0" />
                                  <span className="text-gray-300">{msg.content || msg.message || JSON.stringify(msg)}</span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p className="text-gray-500 text-sm">Analyzing issue and generating fix...</p>
                          )}
                        </div>
                      ) : (
                        <div className="h-full flex items-center justify-center text-gray-500 text-sm">
                          No changes to display
                        </div>
                      )}
                    </TabsContent>

                    <TabsContent value="summary" className="flex-1 m-0 p-4 overflow-auto">
                      <div className="grid grid-cols-2 gap-3 max-w-md">
                        <div className="bg-[#252526] rounded p-3">
                          <p className="text-2xl font-bold text-white">{reviewResult.summary.totalFiles}</p>
                          <p className="text-xs text-gray-400">Total Files</p>
                        </div>
                        <div className="bg-[#252526] rounded p-3">
                          <p className="text-2xl font-bold text-white">{reviewResult.summary.filesWithIssues}</p>
                          <p className="text-xs text-gray-400">Files with Issues</p>
                        </div>
                        <div className="bg-red-500/10 rounded p-3">
                          <p className="text-2xl font-bold text-red-400">{reviewResult.summary.criticalCount}</p>
                          <p className="text-xs text-gray-400">Critical Issues</p>
                        </div>
                        <div className="bg-yellow-500/10 rounded p-3">
                          <p className="text-2xl font-bold text-yellow-400">{reviewResult.summary.warningCount}</p>
                          <p className="text-xs text-gray-400">Warnings</p>
                        </div>
                      </div>
                    </TabsContent>
                  </Tabs>
                )}
              </div>
            </ResizablePanel>
          </ResizablePanelGroup>
        </div>

        {/* Right: AI Chat Panel — unified view, no more dual-panel toggle */}
        <div className="w-80 flex-shrink-0 border-l border-[#333]">
          <AIChatPanel
            fileContext={openFileContent || undefined}
            fileName={openFilePath || undefined}
          />
        </div>
      </div>
    </div>
  );
}
