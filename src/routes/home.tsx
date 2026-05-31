import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '@/contexts/auth-context';
import { apiClient, githubApi } from '@/lib/api-client';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  Code2, Github, Upload, Trash2, ExternalLink,
  Search, Lock, Globe, GitBranch, Eye, EyeOff, Sparkles,
  ArrowRight, Zap, ShieldCheck, Bot, ChevronRight, Link2, User,
} from 'lucide-react';
import { toast } from 'sonner';
import { format } from 'date-fns';

/** Villa page background — deep navy/purple gradient (not flat black) */
const PAGE_BG = 'linear-gradient(135deg, #0a0a0f 0%, #0d0d1a 50%, #0a0f0a 100%)';

/* ─── AI Chat ─────────────────────────────────────────────────────── */
interface ChatMessage { id: string; role: 'user' | 'assistant'; content: string; }

const AI_REPLIES: Record<string, string> = {
  default: "I'm Villa AI — your code review assistant. Connect a GitHub repo or upload a ZIP and I'll scan every file for bugs, vulnerabilities, and improvement opportunities.",
  hello: "Hey! Ready to review some code? Connect your GitHub repo using the button below, or upload a ZIP file to get started in seconds.",
  help: "Here's what I can do:\n\n• Scan your entire repo for issues\n• Detect security vulnerabilities (OWASP Top 10)\n• Auto-fix bugs and code smells\n• Review individual files with full AI context\n\nJust connect a repo to begin!",
  security: "I check for SQL injection, XSS, exposed secrets, insecure dependencies, broken authentication, and more — fully mapped to OWASP Top 10.",
  how: "Simple:\n1. Connect GitHub or upload a ZIP\n2. Villa AI scans your code\n3. Review issues by severity\n4. Apply auto-fixes in one click",
  fix: "Villa AI can auto-fix most issues directly in your codebase. Just click 'Apply Fix' next to any detected issue — the AI rewrites only the affected code.",
};
function getAIReply(msg: string): string {
  const l = msg.toLowerCase();
  if (/hello|hi\b|hey/.test(l)) return AI_REPLIES.hello;
  if (/help|what can|feature/.test(l)) return AI_REPLIES.help;
  if (/secur|vuln|owasp|hack/.test(l)) return AI_REPLIES.security;
  if (/how|work|start|begin/.test(l)) return AI_REPLIES.how;
  if (/fix|auto|patch/.test(l)) return AI_REPLIES.fix;
  return AI_REPLIES.default;
}

/* ─── Types ───────────────────────────────────────────────────────── */
interface Repository { id: string; name: string; url?: string; path: string; createdAt: string; updatedAt: string; fileCount: number; language?: string; }
interface GitHubRepo { id: number; name: string; fullName: string; description: string; private: boolean; url: string; cloneUrl: string; defaultBranch: string; updatedAt: string; }

function PageBackdrop() {
  return (
    <div className="fixed inset-0 pointer-events-none overflow-hidden">
      <div className="absolute inset-0 opacity-[0.03]" style={{ backgroundImage: 'linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px)', backgroundSize: '60px 60px' }} />
      <div className="absolute top-1/4 left-1/4 w-96 h-96 rounded-full blur-3xl opacity-20" style={{ background: 'radial-gradient(circle, #6366f1 0%, transparent 70%)' }} />
      <div className="absolute bottom-1/4 right-1/4 w-80 h-80 rounded-full blur-3xl opacity-15" style={{ background: 'radial-gradient(circle, #8b5cf6 0%, transparent 70%)' }} />
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] rounded-full blur-3xl opacity-10" style={{ background: 'radial-gradient(circle, #4f46e5 0%, transparent 70%)' }} />
    </div>
  );
}

/* ─── Component ───────────────────────────────────────────────────── */
export default function Home() {
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();

  const [repos, setRepos] = useState<Repository[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isCloning, setIsCloning] = useState(false);

  const [cloneUrl, setCloneUrl] = useState('');
  const [cloneBranch, setCloneBranch] = useState('main');
  const [cloneToken, setCloneToken] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [showCloneForm, setShowCloneForm] = useState(false);

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const [githubConnected, setGithubConnected] = useState(false);
  const [githubRepos, setGithubRepos] = useState<GitHubRepo[]>([]);
  const [isLoadingGithub, setIsLoadingGithub] = useState(false);
  const [showGithubDialog, setShowGithubDialog] = useState(false);

  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [chatMessages, isTyping]);

  const sendChat = () => {
    const text = chatInput.trim();
    if (!text || isTyping) return;
    setChatMessages(p => [...p, { id: Date.now().toString(), role: 'user', content: text }]);
    setChatInput('');
    if (textareaRef.current) { textareaRef.current.style.height = 'auto'; }
    setIsTyping(true);
    setTimeout(() => {
      setChatMessages(p => [...p, { id: Date.now() + 'a', role: 'assistant', content: getAIReply(text) }]);
      setIsTyping(false);
    }, 800 + Math.random() * 500);
  };

  const fetchRepos = async () => {
    setIsLoading(true);
    try {
      const r = await apiClient.listRepos();
      if (r.success && r.data) setRepos(r.data.repositories || []);
    } catch { toast.error('Failed to load repositories'); }
    finally { setIsLoading(false); }
  };

  const checkGithub = async () => {
    try { const r = await githubApi.getStatus(); if (r.success && r.data) setGithubConnected(r.data.connected); } catch { }
  };

  const fetchGithubRepos = async () => {
    setIsLoadingGithub(true);
    try {
      const r = await githubApi.listRepos();
      if (r.success && r.data) { setGithubRepos(r.data); setShowGithubDialog(true); }
      else toast.error('Failed to load GitHub repositories');
    } catch (e: any) { toast.error(e?.message || 'Failed'); }
    finally { setIsLoadingGithub(false); }
  };

  const handleGithub = () => { githubConnected ? fetchGithubRepos() : githubApi.connect(); };

  const handleImport = async (repo: GitHubRepo) => {
    setIsCloning(true);
    try {
      const r = await apiClient.cloneRepo(repo.fullName.split('/')[0], repo.name, repo.defaultBranch);
      if (r.success && r.data) { toast.success(`Imported ${repo.fullName}`); setShowGithubDialog(false); navigate(`/review/${r.data.repoId}`); }
      else toast.error(r.message || 'Failed');
    } catch (e: any) { toast.error(e?.message || 'Failed'); }
    finally { setIsCloning(false); }
  };

  const handleClone = async () => {
    if (!cloneUrl.trim()) { toast.error('Enter a GitHub URL'); return; }
    const m = cloneUrl.match(/github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?$/);
    if (!m) { toast.error('Invalid GitHub URL'); return; }
    if (isPrivate && !cloneToken.trim()) { toast.error('Token required for private repos'); return; }
    setIsCloning(true);
    try {
      const r = await apiClient.cloneRepo(m[1], m[2], cloneBranch || 'main', isPrivate ? cloneToken : undefined);
      if (r.success && r.data) { toast.success('Cloned!'); setShowCloneForm(false); navigate(`/review/${r.data.repoId}`); }
      else toast.error(r.message || 'Failed');
    } catch (e: any) { toast.error(e?.message || 'Failed'); }
    finally { setIsCloning(false); }
  };

  const handleDelete = async (id: string) => {
    try {
      const r = await apiClient.deleteRepo(id);
      if (r.success) { toast.success('Deleted'); setRepos(p => p.filter(x => x.id !== id)); }
      else toast.error('Failed to delete');
    } catch { toast.error('Failed to delete'); }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    const fd = new FormData(); fd.append('file', file);
    try {
      const r = await apiClient.uploadRepo(fd);
      if (r.success && r.data) { toast.success('Uploaded!'); const id = r.data.repoId || r.data.id; if (id) navigate(`/review/${id}`); }
      else toast.error(r.message || 'Failed');
    } catch { toast.error('Upload failed'); }
    e.target.value = '';
  };

  useEffect(() => {
    if (isAuthenticated) { fetchRepos(); checkGithub(); }
  }, [isAuthenticated]);

  useEffect(() => {
    const h = (e: MessageEvent) => { if (e.data === 'github_connected') { setGithubConnected(true); toast.success('GitHub connected'); fetchGithubRepos(); } };
    window.addEventListener('message', h);
    return () => window.removeEventListener('message', h);
  }, []);

  const filteredRepos = repos.filter(r => (r.name || '').toLowerCase().includes(searchQuery.toLowerCase()));

  /* ── NOT LOGGED IN ─────────────────────────────────────────────── */
  if (!isAuthenticated) {
    return (
      <div className="min-h-screen flex flex-col" style={{ background: PAGE_BG }}>
        <PageBackdrop />

        <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-4 py-20 text-center">
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-semibold mb-8 tracking-wide" style={{ background: 'rgba(99,102,241,0.15)', border: '1px solid rgba(99,102,241,0.3)', color: '#a5b4fc' }}>
            <Sparkles className="h-3.5 w-3.5" />
            AI-POWERED CODE REVIEW
          </div>

          <h1 className="text-7xl font-bold leading-[1.05] mb-6 max-w-3xl" style={{ color: '#fff' }}>
            Review Code.<br />
            <span style={{ background: 'linear-gradient(135deg, #6366f1, #a78bfa, #c4b5fd)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
              Fix Faster.
            </span>
          </h1>

          <p className="text-lg mb-10 max-w-xl leading-relaxed" style={{ color: 'rgba(255,255,255,0.5)' }}>
            Connect your GitHub repo or drop a ZIP. Villa AI scans every file, finds real issues, and applies fixes in one click.
          </p>

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              onClick={() => navigate('/login')}
              className="flex items-center gap-2 px-7 py-3.5 rounded-xl font-semibold text-sm text-white transition-all hover:opacity-90 hover:scale-[1.02]"
              style={{ background: 'linear-gradient(135deg, #6366f1, #8b5cf6)' }}
            >
              <Sparkles className="h-4 w-4" /> Start for Free <ArrowRight className="h-4 w-4" />
            </button>
            <button
              onClick={() => navigate('/login')}
              className="flex items-center gap-2 px-7 py-3.5 rounded-xl font-semibold text-sm transition-all hover:opacity-90"
              style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.12)', color: 'rgba(255,255,255,0.8)' }}
            >
              <Github className="h-4 w-4" /> Continue with GitHub
            </button>
          </div>
        </div>

        <div className="relative z-10 border-t py-16 px-4" style={{ borderColor: 'rgba(255,255,255,0.06)', background: 'rgba(255,255,255,0.02)' }}>
          <div className="max-w-5xl mx-auto grid md:grid-cols-3 gap-6">
            {[
              { icon: Bot, label: 'AI Analysis', desc: 'Deep code review powered by frontier models — security, performance, logic bugs.' },
              { icon: Zap, label: 'Instant Fixes', desc: 'One-click auto-fix rewrites only the affected code, nothing else.' },
              { icon: ShieldCheck, label: 'Security Scanning', desc: 'OWASP Top 10, exposed secrets, injection risks — caught before production.' },
            ].map(({ icon: Icon, label, desc }) => (
              <div key={label} className="group p-6 rounded-2xl transition-all" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)' }}>
                <div className="w-10 h-10 rounded-xl flex items-center justify-center mb-4" style={{ background: 'rgba(99,102,241,0.15)' }}>
                  <Icon className="h-5 w-5" style={{ color: '#818cf8' }} />
                </div>
                <p className="font-semibold text-sm mb-2" style={{ color: '#fff' }}>{label}</p>
                <p className="text-sm leading-relaxed" style={{ color: 'rgba(255,255,255,0.45)' }}>{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  /* ── LOGGED IN ─────────────────────────────────────────────────── */
  return (
    <div className="min-h-screen" style={{ background: PAGE_BG }}>
      <PageBackdrop />

      <div className="relative z-10 max-w-2xl mx-auto px-4 py-14 space-y-6">

        <div className="text-center space-y-3 pb-2">
          <h1 className="text-4xl font-bold" style={{ color: '#fff' }}>
            What are you reviewing today?
          </h1>
          <p className="text-sm" style={{ color: 'rgba(255,255,255,0.4)' }}>
            Ask Villa AI, connect GitHub, or drop a ZIP below
          </p>
        </div>

        <div className="rounded-2xl overflow-hidden" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.1)', boxShadow: '0 0 0 1px rgba(99,102,241,0.08), 0 24px 60px rgba(15,15,26,0.8)' }}>

          {(chatMessages.length > 0 || isTyping) && (
            <div className="overflow-y-auto px-5 pt-5 pb-2 space-y-4" style={{ maxHeight: 320 }}>
              {chatMessages.map(msg => (
                <div key={msg.id} className={`flex gap-3 ${msg.role === 'user' ? 'flex-row-reverse' : ''}`}>
                  <div className="shrink-0 w-7 h-7 rounded-full flex items-center justify-center" style={
                    msg.role === 'user'
                      ? { background: 'linear-gradient(135deg,#6366f1,#8b5cf6)' }
                      : { background: 'rgba(99,102,241,0.15)', border: '1px solid rgba(99,102,241,0.25)' }
                  }>
                    {msg.role === 'user'
                      ? <User className="h-3.5 w-3.5 text-white" />
                      : <Bot className="h-3.5 w-3.5" style={{ color: '#818cf8' }} />}
                  </div>
                  <div className="max-w-[80%] px-4 py-2.5 text-sm leading-relaxed whitespace-pre-line"
                    style={msg.role === 'user'
                      ? { background: 'linear-gradient(135deg,#6366f1,#8b5cf6)', color: '#fff', borderRadius: '18px 4px 18px 18px' }
                      : { background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', color: 'rgba(255,255,255,0.85)', borderRadius: '4px 18px 18px 18px' }}
                  >
                    {msg.content}
                  </div>
                </div>
              ))}
              {isTyping && (
                <div className="flex gap-3">
                  <div className="shrink-0 w-7 h-7 rounded-full flex items-center justify-center" style={{ background: 'rgba(99,102,241,0.15)', border: '1px solid rgba(99,102,241,0.25)' }}>
                    <Bot className="h-3.5 w-3.5" style={{ color: '#818cf8' }} />
                  </div>
                  <div className="px-4 py-3 flex items-center gap-1.5" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '4px 18px 18px 18px' }}>
                    {[0, 150, 300].map(d => <span key={d} className="w-1.5 h-1.5 rounded-full animate-bounce" style={{ background: 'rgba(255,255,255,0.4)', animationDelay: `${d}ms` }} />)}
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>
          )}

          <div className="px-5 pt-5 pb-3">
            <textarea
              ref={textareaRef}
              rows={3}
              placeholder="Ask Villa AI anything about your code…"
              value={chatInput}
              onChange={e => {
                setChatInput(e.target.value);
                e.target.style.height = 'auto';
                e.target.style.height = Math.min(e.target.scrollHeight, 160) + 'px';
              }}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); } }}
              className="w-full resize-none focus:outline-none text-base leading-relaxed"
              style={{ background: 'transparent', border: 'none', color: 'rgba(255,255,255,0.85)', caretColor: '#818cf8', minHeight: 72 }}
            />
          </div>

          <div className="px-4 pb-4 flex items-center justify-between gap-3">
            <button
              onClick={handleGithub}
              disabled={isLoadingGithub}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition-all disabled:opacity-50"
              style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.55)' }}
              onMouseEnter={e => { (e.currentTarget as HTMLElement).style.borderColor = 'rgba(99,102,241,0.5)'; (e.currentTarget as HTMLElement).style.color = '#a5b4fc'; }}
              onMouseLeave={e => { (e.currentTarget as HTMLElement).style.borderColor = 'rgba(255,255,255,0.1)'; (e.currentTarget as HTMLElement).style.color = 'rgba(255,255,255,0.55)'; }}
            >
              <Github className="h-3.5 w-3.5" />
              {isLoadingGithub ? 'Loading…' : githubConnected ? 'GitHub' : '+ Add GitHub'}
              {githubConnected && <span className="w-1.5 h-1.5 rounded-full bg-green-400" />}
            </button>

            <button
              onClick={sendChat}
              disabled={!chatInput.trim() || isTyping}
              className="w-9 h-9 flex items-center justify-center rounded-xl transition-all disabled:opacity-30"
              style={{ background: 'linear-gradient(135deg,#6366f1,#8b5cf6)' }}
            >
              <ArrowRight className="h-4 w-4 text-white" />
            </button>
          </div>
        </div>

        <label
          className="group block rounded-2xl cursor-pointer transition-all"
          style={{ background: 'rgba(255,255,255,0.03)', border: '2px dashed rgba(255,255,255,0.1)' }}
          onMouseEnter={e => { (e.currentTarget as HTMLElement).style.borderColor = 'rgba(99,102,241,0.4)'; (e.currentTarget as HTMLElement).style.background = 'rgba(99,102,241,0.04)'; }}
          onMouseLeave={e => { (e.currentTarget as HTMLElement).style.borderColor = 'rgba(255,255,255,0.1)'; (e.currentTarget as HTMLElement).style.background = 'rgba(255,255,255,0.03)'; }}
        >
          <input type="file" accept=".zip" onChange={handleUpload} className="hidden" />
          <div className="flex flex-col items-center justify-center py-8 gap-3">
            <div className="w-12 h-12 rounded-2xl flex items-center justify-center" style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.08)' }}>
              <Upload className="h-5 w-5" style={{ color: 'rgba(255,255,255,0.4)' }} />
            </div>
            <div className="text-center">
              <p className="text-sm font-medium" style={{ color: 'rgba(255,255,255,0.7)' }}>Upload a ZIP file</p>
              <p className="text-xs mt-1" style={{ color: 'rgba(255,255,255,0.3)' }}>Click to browse or drag &amp; drop</p>
            </div>
          </div>
        </label>

        <div className="text-center">
          <button
            onClick={() => setShowCloneForm(v => !v)}
            className="inline-flex items-center gap-1.5 text-xs transition-colors"
            style={{ color: 'rgba(255,255,255,0.3)' }}
            onMouseEnter={e => { (e.currentTarget as HTMLElement).style.color = 'rgba(255,255,255,0.6)'; }}
            onMouseLeave={e => { (e.currentTarget as HTMLElement).style.color = 'rgba(255,255,255,0.3)'; }}
          >
            <Link2 className="h-3.5 w-3.5" />
            Clone from a GitHub URL
            <ChevronRight className={`h-3.5 w-3.5 transition-transform ${showCloneForm ? 'rotate-90' : ''}`} />
          </button>

          {showCloneForm && (
            <div className="mt-4 p-5 rounded-2xl text-left space-y-4" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label className="text-xs flex items-center gap-1.5" style={{ color: 'rgba(255,255,255,0.5)' }}>
                    <Globe className="h-3.5 w-3.5" /> Repository URL
                  </Label>
                  <Input placeholder="https://github.com/owner/repo" value={cloneUrl} onChange={e => setCloneUrl(e.target.value)} disabled={isCloning}
                    className="text-sm" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)', color: '#fff' }} />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs flex items-center gap-1.5" style={{ color: 'rgba(255,255,255,0.5)' }}>
                    <GitBranch className="h-3.5 w-3.5" /> Branch
                  </Label>
                  <Input placeholder="main" value={cloneBranch} onChange={e => setCloneBranch(e.target.value)} disabled={isCloning}
                    className="text-sm" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)', color: '#fff' }} />
                </div>
              </div>
              <div className="flex items-center justify-between rounded-xl p-3" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)' }}>
                <div className="flex items-center gap-2.5">
                  {isPrivate ? <Lock className="h-4 w-4" style={{ color: '#818cf8' }} /> : <Globe className="h-4 w-4" style={{ color: 'rgba(255,255,255,0.3)' }} />}
                  <div>
                    <p className="text-sm font-medium" style={{ color: 'rgba(255,255,255,0.7)' }}>Private Repository</p>
                    <p className="text-xs" style={{ color: 'rgba(255,255,255,0.3)' }}>{isPrivate ? 'Requires Personal Access Token' : 'Public — no token needed'}</p>
                  </div>
                </div>
                <Switch checked={isPrivate} onCheckedChange={setIsPrivate} disabled={isCloning} />
              </div>
              {isPrivate && (
                <div className="space-y-1.5">
                  <Label className="text-xs" style={{ color: 'rgba(255,255,255,0.5)' }}>Personal Access Token</Label>
                  <div className="relative">
                    <Input type={showToken ? 'text' : 'password'} placeholder="ghp_xxxxxxxxxxxxxxxxxxxx" value={cloneToken} onChange={e => setCloneToken(e.target.value)} disabled={isCloning} className="pr-10 text-sm" style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)', color: '#fff' }} />
                    <button type="button" className="absolute right-3 top-1/2 -translate-y-1/2" style={{ color: 'rgba(255,255,255,0.4)' }} onClick={() => setShowToken(v => !v)}>
                      {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              )}
              <div className="flex gap-2 justify-end">
                <button onClick={() => setShowCloneForm(false)} disabled={isCloning} className="px-4 py-2 rounded-xl text-sm font-medium transition-all" style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.6)' }}>Cancel</button>
                <button onClick={handleClone} disabled={isCloning || !cloneUrl.trim()} className="px-4 py-2 rounded-xl text-sm font-semibold text-white transition-all disabled:opacity-40" style={{ background: 'linear-gradient(135deg,#6366f1,#8b5cf6)' }}>
                  {isCloning ? 'Cloning…' : 'Clone Repository'}
                </button>
              </div>
            </div>
          )}
        </div>

        {(repos.length > 0 || isLoading) && (
          <div className="space-y-3 pt-4" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-widest" style={{ color: 'rgba(255,255,255,0.3)' }}>
                Recent &nbsp;<span style={{ color: 'rgba(255,255,255,0.2)' }}>({repos.length})</span>
              </p>
              {repos.length > 4 && (
                <div className="relative">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3 w-3" style={{ color: 'rgba(255,255,255,0.3)' }} />
                  <input
                    placeholder="Search…"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    className="pl-7 pr-3 py-1.5 rounded-lg text-xs w-36 focus:outline-none"
                    style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.08)', color: 'rgba(255,255,255,0.7)' }}
                  />
                </div>
              )}
            </div>

            {isLoading ? (
              <div className="space-y-2">
                {[1, 2, 3].map(i => <div key={i} className="h-14 rounded-xl animate-pulse" style={{ background: 'rgba(255,255,255,0.04)' }} />)}
              </div>
            ) : (
              <div className="space-y-2">
                {filteredRepos.map(repo => (
                  <div
                    key={repo.id}
                    onClick={() => navigate(`/review/${repo.id}`)}
                    className="group flex items-center justify-between px-4 py-3.5 rounded-xl cursor-pointer transition-all"
                    style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)' }}
                    onMouseEnter={e => { (e.currentTarget as HTMLElement).style.borderColor = 'rgba(99,102,241,0.3)'; (e.currentTarget as HTMLElement).style.background = 'rgba(99,102,241,0.05)'; }}
                    onMouseLeave={e => { (e.currentTarget as HTMLElement).style.borderColor = 'rgba(255,255,255,0.07)'; (e.currentTarget as HTMLElement).style.background = 'rgba(255,255,255,0.04)'; }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: 'rgba(99,102,241,0.15)' }}>
                        <Code2 className="h-4 w-4" style={{ color: '#818cf8' }} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate" style={{ color: 'rgba(255,255,255,0.85)' }}>{repo.name}</p>
                        <p className="text-xs truncate" style={{ color: 'rgba(255,255,255,0.3)' }}>
                          {repo.fileCount} files{repo.language && ` · ${repo.language}`} · {format(new Date(repo.updatedAt), 'MMM d, yyyy')}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0 ml-3">
                      {repo.url && (
                        <button onClick={e => { e.stopPropagation(); window.open(repo.url, '_blank'); }} className="w-7 h-7 rounded-lg flex items-center justify-center transition-all" style={{ color: 'rgba(255,255,255,0.3)' }} onMouseEnter={e => { (e.currentTarget as HTMLElement).style.color = 'rgba(255,255,255,0.7)'; }} onMouseLeave={e => { (e.currentTarget as HTMLElement).style.color = 'rgba(255,255,255,0.3)'; }}>
                          <ExternalLink className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button onClick={e => { e.stopPropagation(); handleDelete(repo.id); }} className="w-7 h-7 rounded-lg flex items-center justify-center transition-all" style={{ color: 'rgba(255,255,255,0.3)' }} onMouseEnter={e => { (e.currentTarget as HTMLElement).style.color = '#f87171'; }} onMouseLeave={e => { (e.currentTarget as HTMLElement).style.color = 'rgba(255,255,255,0.3)'; }}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                      <span className="ml-1 text-xs font-medium flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity" style={{ color: '#818cf8' }}>
                        Review <ChevronRight className="h-3.5 w-3.5" />
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <Dialog open={showGithubDialog} onOpenChange={setShowGithubDialog}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-hidden flex flex-col" style={{ background: '#141424', border: '1px solid rgba(255,255,255,0.1)' }}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-white">
              <Github className="h-5 w-5" /> Import from GitHub
            </DialogTitle>
            <DialogDescription style={{ color: 'rgba(255,255,255,0.4)' }}>Select a repository to import and review</DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto py-4 space-y-2">
            {githubRepos.length === 0 ? (
              <p className="text-center py-8" style={{ color: 'rgba(255,255,255,0.4)' }}>No repositories found</p>
            ) : githubRepos.map(repo => (
              <div key={repo.id} className="flex items-center justify-between p-3 rounded-xl transition-all" style={{ border: '1px solid rgba(255,255,255,0.07)', background: 'rgba(255,255,255,0.03)' }}>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-sm truncate" style={{ color: 'rgba(255,255,255,0.85)' }}>{repo.fullName}</span>
                    {repo.private && <Lock className="h-3 w-3 shrink-0" style={{ color: '#818cf8' }} />}
                  </div>
                  {repo.description && <p className="text-xs truncate mt-0.5" style={{ color: 'rgba(255,255,255,0.4)' }}>{repo.description}</p>}
                </div>
                <button onClick={() => handleImport(repo)} disabled={isCloning} className="ml-4 px-3 py-1.5 rounded-lg text-xs font-semibold text-white disabled:opacity-50 transition-all" style={{ background: 'linear-gradient(135deg,#6366f1,#8b5cf6)' }}>
                  {isCloning ? 'Importing…' : 'Import'}
                </button>
              </div>
            ))}
          </div>
          <DialogFooter>
            <button onClick={() => setShowGithubDialog(false)} className="px-4 py-2 rounded-xl text-sm font-medium" style={{ background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.6)' }}>Close</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
