import { useState, useRef, useEffect } from 'react';
import { Send, Bot, User, Wand2, Code2 } from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area';
import { chatApi } from '@/lib/api-client';
import { toast } from 'sonner';

interface Message {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: Date;
  isCode?: boolean;
}

interface AIChatPanelProps {
  messages: Message[];
  onSendMessage: (message: string) => void;
  isLoading?: boolean;
  suggestions?: string[];
  fileContext?: string;
  fileName?: string;
}

export function AIChatPanel({
  suggestions = [
    'Fix all issues in this file',
    'Refactor this code to be cleaner',
    'Add error handling',
    'Explain what this code does',
  ],
  fileContext,
  fileName,
}: AIChatPanelProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isLoading]);

  const sendMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || isLoading) return;

    const userMsg: Message = {
      id: Date.now().toString(),
      role: 'user',
      content: trimmed,
      timestamp: new Date(),
    };
    setMessages(prev => [...prev, userMsg]);
    setInput('');
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
    setIsLoading(true);

    try {
      // Build conversation history for context
      const history = [...messages, userMsg].map(m => ({ role: m.role as string, content: m.content }));
      const response = await chatApi.send(history, fileContext, fileName);

      const content = (response as any).data?.content || (response as any).content || 'No response received.';
      setMessages(prev => [...prev, {
        id: Date.now().toString() + 'a',
        role: 'assistant',
        content,
        timestamp: new Date(),
      }]);
    } catch (error: any) {
      toast.error(error?.message || 'AI request failed. Check your API key in Settings.');
      setMessages(prev => [...prev, {
        id: Date.now().toString() + 'e',
        role: 'assistant',
        content: '⚠️ Failed to get a response. Make sure your API key is configured in Settings → AI API Configuration.',
        timestamp: new Date(),
      }]);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-full" style={{ background: '#1a1a2e', borderLeft: '1px solid rgba(255,255,255,0.06)' }}>
      {/* Header */}
      <div className="flex items-center gap-2.5 px-4 py-3 shrink-0" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)', background: 'rgba(13,13,26,0.6)' }}>
        <div className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ background: 'rgba(99,102,241,0.2)' }}>
          <Bot className="h-4 w-4" style={{ color: '#818cf8' }} />
        </div>
        <span className="font-semibold text-sm" style={{ color: '#e2e8f0' }}>AI Assistant</span>
        <div className="ml-auto w-1.5 h-1.5 rounded-full bg-green-400" />
      </div>

      {/* Messages */}
      <ScrollArea className="flex-1">
        <div ref={scrollRef} className="py-4 px-3 space-y-4">
          {messages.length === 0 ? (
            /* Empty state — suggestions */
            <div className="text-center py-6 space-y-4">
              <div className="w-14 h-14 rounded-2xl flex items-center justify-center mx-auto" style={{ background: 'rgba(99,102,241,0.15)', border: '1px solid rgba(99,102,241,0.2)' }}>
                <Wand2 className="h-7 w-7" style={{ color: '#818cf8' }} />
              </div>
              <p className="text-xs leading-relaxed px-2" style={{ color: 'rgba(255,255,255,0.4)' }}>
                Ask me to fix issues, refactor code, or explain how something works.
              </p>
              <div className="space-y-1.5">
                {suggestions.map((s, i) => (
                  <button
                    key={i}
                    onClick={() => sendMessage(s)}
                    className="flex items-center gap-2 w-full text-left px-3 py-2 rounded-xl text-xs transition-all"
                    style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)', color: 'rgba(255,255,255,0.6)' }}
                    onMouseEnter={e => { (e.currentTarget as HTMLElement).style.borderColor = 'rgba(99,102,241,0.35)'; (e.currentTarget as HTMLElement).style.color = '#a5b4fc'; }}
                    onMouseLeave={e => { (e.currentTarget as HTMLElement).style.borderColor = 'rgba(255,255,255,0.06)'; (e.currentTarget as HTMLElement).style.color = 'rgba(255,255,255,0.6)'; }}
                  >
                    <Code2 className="h-3.5 w-3.5 shrink-0" style={{ color: '#818cf8' }} />
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map(msg => (
              <div key={msg.id} className={`flex gap-2.5 ${msg.role === 'user' ? 'flex-row-reverse' : ''}`}>
                <div className="shrink-0 w-6 h-6 rounded-full flex items-center justify-center" style={
                  msg.role === 'user'
                    ? { background: 'linear-gradient(135deg,#6366f1,#8b5cf6)' }
                    : { background: 'rgba(99,102,241,0.15)', border: '1px solid rgba(99,102,241,0.2)' }
                }>
                  {msg.role === 'user'
                    ? <User className="h-3 w-3 text-white" />
                    : <Bot className="h-3 w-3" style={{ color: '#818cf8' }} />}
                </div>
                <div
                  className="max-w-[85%] px-3 py-2 rounded-xl text-xs leading-relaxed whitespace-pre-wrap"
                  style={msg.role === 'user'
                    ? { background: 'linear-gradient(135deg,#6366f1,#8b5cf6)', color: '#fff', borderRadius: '14px 4px 14px 14px' }
                    : { background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.07)', color: 'rgba(255,255,255,0.85)', borderRadius: '4px 14px 14px 14px' }}
                >
                  {msg.content}
                </div>
              </div>
            ))
          )}

          {/* Typing indicator */}
          {isLoading && (
            <div className="flex gap-2.5">
              <div className="shrink-0 w-6 h-6 rounded-full flex items-center justify-center" style={{ background: 'rgba(99,102,241,0.15)', border: '1px solid rgba(99,102,241,0.2)' }}>
                <Bot className="h-3 w-3" style={{ color: '#818cf8' }} />
              </div>
              <div className="px-3 py-2.5 rounded-xl flex items-center gap-1" style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.07)', borderRadius: '4px 14px 14px 14px' }}>
                {[0, 150, 300].map(d => (
                  <span key={d} className="w-1 h-1 rounded-full animate-bounce" style={{ background: 'rgba(255,255,255,0.4)', animationDelay: `${d}ms` }} />
                ))}
              </div>
            </div>
          )}
        </div>
      </ScrollArea>

      {/* Input */}
      <div className="px-3 pb-3 pt-2 shrink-0" style={{ borderTop: '1px solid rgba(255,255,255,0.06)', background: 'rgba(13,13,26,0.5)' }}>
        <div className="flex gap-2 items-end">
          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            onChange={e => {
              setInput(e.target.value);
              e.target.style.height = 'auto';
              e.target.style.height = Math.min(e.target.scrollHeight, 100) + 'px';
            }}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(input); } }}
            placeholder="Ask AI to fix, refactor, or explain…"
            disabled={isLoading}
            className="flex-1 resize-none rounded-xl px-3 py-2 text-xs focus:outline-none transition-all"
            style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.09)', color: 'rgba(255,255,255,0.85)', minHeight: 36, caretColor: '#818cf8' }}
          />
          <button
            onClick={() => sendMessage(input)}
            disabled={!input.trim() || isLoading}
            className="w-8 h-8 shrink-0 flex items-center justify-center rounded-xl transition-all disabled:opacity-30"
            style={{ background: 'linear-gradient(135deg,#6366f1,#8b5cf6)' }}
          >
            <Send className="h-3.5 w-3.5 text-white" />
          </button>
        </div>
        <p className="text-xs mt-1.5" style={{ color: 'rgba(255,255,255,0.2)' }}>Enter to send · Shift+Enter for new line</p>
      </div>
    </div>
  );
}
