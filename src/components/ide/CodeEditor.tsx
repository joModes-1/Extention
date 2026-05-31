import { useMemo, useRef, useState, useCallback } from 'react';

const escapeHtml = (text: string): string => {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
};

// Diff types for line status
type LineDiffType = 'added' | 'removed' | 'modified' | 'unchanged';

interface LineDiff {
  lineNumber: number;
  type: LineDiffType;
  oldContent?: string;
  newContent: string;
}

const highlightToHtml = (code: string): string => {
  // Large-file guard: highlight is expensive in the browser.
  // Fallback to plain escaped text to keep the UI responsive.
  const lines = code.split('\n').length;
  if (code.length > 120_000 || lines > 2_000) {
    return escapeHtml(code);
  }

  const keywords = [
    'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while',
    'class', 'import', 'export', 'from', 'async', 'await', 'try', 'catch', 'throw',
    'new', 'this', 'typeof', 'instanceof', 'in', 'of', 'true', 'false', 'null', 'undefined',
    'interface', 'type', 'enum', 'extends', 'implements'
  ];
  const types = ['string', 'number', 'boolean', 'any', 'void', 'never', 'unknown', 'object', 'Array', 'Promise', 'Record'];

  const kw = keywords.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const ty = types.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');

  // Order matters: comments/strings first.
  // Named capture groups let us classify matches without re-parsing inserted HTML.
  const pattern = new RegExp(
    [
      '(?<comment>(?:\\/\\*[\\s\\S]*?\\*\\/)|(?:\\/\\/.*$))',
      '(?<string>(?:"(?:\\\\.|[^"\\\\])*?")|(?:\'(?:\\\\.|[^\'\\\\])*?\')|(?:`[^`]*`))',
      // JSX tag names: <Tag, </Tag
      '(?<jsxTag>(?:<\\/?)(?:[A-Za-z][A-Za-z0-9_$\\.:\\-]*))',
      // JSX attribute names: attr= or data-x=
      '(?<jsxAttr>(?:\\b[A-Za-z_:\\-][A-Za-z0-9_:\\-]*)(?=\\s*=))',
      '(?<number>\\b\\d+(?:\\.\\d+)?\\b)',
      `(?<keyword>\\b(?:${kw})\\b)`,
      `(?<type>\\b(?:${ty})\\b)`,
      // Function calls: foo(
      '(?<fnCall>\\b[A-Za-z_$][A-Za-z0-9_$]*\\b(?=\\s*\\())',
      // Object keys: key:
      '(?<objKey>(?:\\b[A-Za-z_$][A-Za-z0-9_$]*\\b)(?=\\s*:))',
      // Operators / punctuation
      '(?<op>[{}()\\[\\];,\\.\\<\\>:\\+\\-\\*\\/=%!?|&\\^~]+)'
    ].join('|'),
    'gm'
  );

  const colorFor = (match: string, groups?: Record<string, string>): string => {
    if (groups?.comment) return '#6a9955';
    if (groups?.string) return '#ce9178';
    if (groups?.jsxTag) return '#569cd6';
    if (groups?.jsxAttr) return '#9cdcfe';
    if (groups?.keyword) return '#c586c0';
    if (groups?.type) return '#4ec9b0';
    if (groups?.number) return '#b5cea8';
    if (groups?.fnCall) return '#dcdcaa';
    if (groups?.objKey) return '#9cdcfe';
    if (groups?.op) return '#d4d4d4';
    // Fallbacks
    if (match.startsWith('/*') || match.startsWith('//')) return '#6a9955';
    if (match.startsWith('"') || match.startsWith("'") || match.startsWith('`')) return '#ce9178';
    return '#d4d4d4';
  };

  const out: string[] = [];
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(code)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (start > lastIndex) {
      out.push(escapeHtml(code.slice(lastIndex, start)));
    }
    const raw = m[0];
    const groups = (m as any).groups as Record<string, string> | undefined;
    out.push(`<span style=\"color:${colorFor(raw, groups)}\">${escapeHtml(raw)}</span>`);
    lastIndex = end;
  }
  if (lastIndex < code.length) {
    out.push(escapeHtml(code.slice(lastIndex)));
  }
  return out.join('');
};

interface CodeEditorProps {
  content: string;
  originalContent?: string; // For diff comparison
  language?: string;
  filePath?: string;
  readOnly?: boolean;
  onChange?: (value: string) => void;
  showLineNumbers?: boolean;
  showDiffIndicators?: boolean;
  onSave?: () => void;
  isDirty?: boolean;
}

// Simple line-based diff to detect added/modified lines
function computeLineDiff(original: string, current: string): LineDiff[] {
  // Normalize: remove trailing newlines to avoid phantom blank lines
  const normalize = (s: string) => s.replace(/\n+$/, '');
  const originalLines = normalize(original).split('\n');
  const currentLines = normalize(current).split('\n');
  const diffs: LineDiff[] = [];

  const maxLines = Math.max(originalLines.length, currentLines.length);

  for (let i = 0; i < maxLines; i++) {
    const oldLine = originalLines[i] ?? '';
    const newLine = currentLines[i] ?? '';

    if (i >= originalLines.length) {
      // Line was added (skip if empty to avoid phantom lines)
      if (newLine !== '' || i < currentLines.length - 1) {
        diffs.push({
          lineNumber: i + 1,
          type: 'added',
          newContent: newLine,
        });
      }
    } else if (i >= currentLines.length) {
      // Line was removed
      diffs.push({
        lineNumber: i + 1,
        type: 'removed',
        oldContent: oldLine,
        newContent: '',
      });
    } else if (oldLine !== newLine) {
      // Line was modified
      diffs.push({
        lineNumber: i + 1,
        type: 'modified',
        oldContent: oldLine,
        newContent: newLine,
      });
    } else {
      // Unchanged
      diffs.push({
        lineNumber: i + 1,
        type: 'unchanged',
        newContent: newLine,
      });
    }
  }

  return diffs;
}

export function CodeEditor({
  content,
  originalContent,
  language = 'typescript',
  filePath,
  readOnly = true,
  onChange,
  showLineNumbers = true,
  showDiffIndicators = false,
  onSave,
  isDirty = false,
}: CodeEditorProps) {
  const lineNumbersRef = useRef<HTMLDivElement>(null);
  const codeRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const [cursorLine, setCursorLine] = useState<number | null>(null);

  // Compute diff for line indicators
  const lineDiffs = useMemo(() => {
    if (!showDiffIndicators || !originalContent || readOnly) return null;
    return computeLineDiff(originalContent, content);
  }, [originalContent, content, showDiffIndicators, readOnly]);

  // Use useMemo to avoid re-splitting on every render
  const lines = useMemo(() => content.split('\n'), [content]);
  const highlightedHtml = useMemo(() => highlightToHtml(content), [content]);

  // Sync scroll from textarea to line numbers + highlighted pre layer
  const handleTextareaScroll = useCallback(() => {
    if (lineNumbersRef.current && textareaRef.current) {
      lineNumbersRef.current.scrollTop = textareaRef.current.scrollTop;
    }
    if (preRef.current && textareaRef.current) {
      preRef.current.scrollTop = textareaRef.current.scrollTop;
      preRef.current.scrollLeft = textareaRef.current.scrollLeft;
    }
  }, []);

  // Track cursor position to highlight current line
  const handleKeyUp = useCallback((e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const textarea = e.currentTarget;
    const cursorPosition = textarea.selectionStart;
    const textBeforeCursor = textarea.value.substring(0, cursorPosition);
    const lineNumber = textBeforeCursor.split('\n').length;
    setCursorLine(lineNumber);

    // Handle Ctrl+S / Cmd+S for save
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault();
      onSave?.();
    }
  }, [onSave]);

  const handleClick = useCallback((e: React.MouseEvent<HTMLTextAreaElement>) => {
    const textarea = e.currentTarget;
    const cursorPosition = textarea.selectionStart;
    const textBeforeCursor = textarea.value.substring(0, cursorPosition);
    const lineNumber = textBeforeCursor.split('\n').length;
    setCursorLine(lineNumber);
  }, []);


  // Get diff indicator for line number gutter
  const getLineNumberDiffClass = (lineNum: number): string => {
    if (!lineDiffs) return '';
    const diff = lineDiffs.find(d => d.lineNumber === lineNum);
    if (!diff) return '';

    switch (diff.type) {
      case 'added':
        return 'text-green-400';
      case 'removed':
        return 'text-red-400 line-through';
      case 'modified':
        return 'text-yellow-400';
      default:
        return '';
    }
  };

  // Get diff symbol for line number
  const getDiffSymbol = (lineNum: number): string => {
    if (!lineDiffs) return '';
    const diff = lineDiffs.find(d => d.lineNumber === lineNum);
    if (!diff) return '';

    switch (diff.type) {
      case 'added':
        return '+';
      case 'removed':
        return '-';
      case 'modified':
        return '~';
      default:
        return '';
    }
  };

  return (
    <div className="flex-1 min-h-0 bg-[#1e1e1e] font-mono text-sm flex overflow-hidden">
      {/* Line numbers - syncs scroll with code */}
      {showLineNumbers && (
        <div
          ref={lineNumbersRef}
          className="w-14 flex-shrink-0 bg-[#1e1e1e] border-r border-[#333] text-right pr-2 py-4 select-none overflow-hidden"
          style={{ lineHeight: '1.5rem' }}
        >
          {lines.map((_, i) => {
            const lineNum = i + 1;
            const diffClass = getLineNumberDiffClass(lineNum);
            const diffSymbol = getDiffSymbol(lineNum);
            const isCursorLine = cursorLine === lineNum;

            return (
              <div
                key={i}
                className={`relative ${diffClass} ${isCursorLine ? 'text-white font-bold' : 'text-[#858585]'}`}
              >
                {showDiffIndicators && diffSymbol && (
                  <span className="absolute left-0 text-xs opacity-70">{diffSymbol}</span>
                )}
                <span className={showDiffIndicators && diffSymbol ? 'ml-3' : ''}>{lineNum}</span>
              </div>
            );
          })}
        </div>
      )}

      {/* Code content */}
      <div
        ref={codeRef}
        className="flex-1 overflow-auto relative"
      >
        {readOnly ? (
          <pre
            className="py-4 pl-4 text-[#d4d4d4] whitespace-pre leading-6"
            data-language={language}
            data-filepath={filePath}
            dangerouslySetInnerHTML={{ __html: highlightedHtml }}
          />
        ) : (
          <div className="relative flex-1 h-full">
            {/* Highlighted layer (non-interactive) */}
            <pre
              ref={preRef}
              className="absolute inset-0 overflow-hidden py-4 pl-4 whitespace-pre leading-6 pointer-events-none text-[#d4d4d4]"
              data-language={language}
              data-filepath={filePath}
              dangerouslySetInnerHTML={{ __html: highlightedHtml }}
            />

            {/* Editable textarea */}
            <textarea
              ref={textareaRef}
              value={content}
              onChange={(e) => onChange?.(e.target.value)}
              onKeyUp={handleKeyUp}
              onClick={handleClick}
              onScroll={handleTextareaScroll}
              className="absolute inset-0 w-full h-full py-4 pl-4 bg-transparent outline-none resize-none whitespace-pre leading-6 caret-purple-400 text-transparent selection:bg-purple-500/30"
              spellCheck={false}
              style={{ tabSize: 2 }}
            />

            {/* Dirty indicator */}
            {isDirty && (
              <div className="absolute top-2 right-2 z-20 flex items-center gap-1.5 px-2 py-1 bg-yellow-500/20 border border-yellow-500/30 rounded text-xs text-yellow-400">
                <span className="w-2 h-2 rounded-full bg-yellow-400 animate-pulse" />
                Modified
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
