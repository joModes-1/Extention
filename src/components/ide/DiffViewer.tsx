import { Check, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';

interface DiffLine {
  type: 'add' | 'remove' | 'context' | 'meta' | 'hunk';
  content: string;
  lineNumber: number;
}

interface DiffViewerProps {
  diff: string;
  onAccept?: () => void;
  onReject?: () => void;
  isAccepting?: boolean;
  isRejecting?: boolean;
}

export function DiffViewer({
  diff,
  onAccept,
  onReject,
  isAccepting = false,
  isRejecting = false
}: DiffViewerProps) {
  const parseDiff = (diffText: string): DiffLine[] => {
    const lines: DiffLine[] = [];
    let lineNum = 1;

    diffText.split('\n').forEach((line) => {
      const l = line.endsWith('\r') ? line.slice(0, -1) : line

      // Strip diff metadata rows. They duplicate info already in the header
      // (file name + additions/deletions count) and waste 4 lines of vertical
      // space before users can see the first +/- line. Also skip the lone
      // "Index:" line emitted by some patch generators.
      if (
        l.startsWith('diff ') ||
        l.startsWith('index ') ||
        l.startsWith('Index:') ||
        l.startsWith('===') ||
        l.startsWith('--- ') ||
        l.startsWith('+++ ') ||
        l.startsWith('rename ') ||
        l.startsWith('new file') ||
        l.startsWith('deleted file') ||
        l.startsWith('similarity index') ||
        l.startsWith('dissimilarity index') ||
        l.startsWith('\\ No newline at end of file')
      ) {
        return
      }

      if (l.startsWith('@@')) {
        lines.push({ type: 'hunk', content: l, lineNumber: lineNum++ });
      } else if (l.startsWith('+')) {
        lines.push({ type: 'add', content: l.substring(1), lineNumber: lineNum++ });
      } else if (l.startsWith('-')) {
        lines.push({ type: 'remove', content: l.substring(1), lineNumber: lineNum++ });
      } else if (l.startsWith(' ') || l === '') {
        lines.push({ type: 'context', content: l.startsWith(' ') ? l.substring(1) : l, lineNumber: lineNum++ });
      } else {
        lines.push({ type: 'context', content: l, lineNumber: lineNum++ });
      }
    });

    return lines;
  };

  const lines = parseDiff(diff);
  const additions = lines.filter(l => l.type === 'add').length
  const deletions = lines.filter(l => l.type === 'remove').length
  const hasCodeChanges = additions + deletions > 0

  const getLineColor = (type: DiffLine['type']) => {
    switch (type) {
      case 'add':
        return 'bg-green-500/20 border-l-2 border-green-500';
      case 'remove':
        return 'bg-red-500/20 border-l-2 border-red-500';
      case 'meta':
        return 'bg-[#252526]';
      case 'hunk':
        return 'bg-[#2d2d2d]';
      default:
        return 'bg-transparent';
    }
  };

  const getLinePrefix = (type: DiffLine['type']) => {
    switch (type) {
      case 'add':
        return '+';
      case 'remove':
        return '-';
      case 'hunk':
        return '@';
      case 'meta':
        return ' '; 
      default:
        return ' ';
    }
  };

  const getLinePrefixColor = (type: DiffLine['type']) => {
    switch (type) {
      case 'add':
        return 'text-green-500';
      case 'remove':
        return 'text-red-500';
      case 'hunk':
        return 'text-blue-400';
      case 'meta':
        return 'text-gray-400';
      default:
        return 'text-gray-500';
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#1e1e1e]">
      {/* Header — sticky so it stays visible while scrolling the diff body */}
      <div className="flex-shrink-0 flex items-center justify-between px-4 py-2 bg-[#252526] border-b border-[#333]">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-white">Changes</span>
          <span className="text-xs text-gray-400">
            {additions} additions, {deletions} deletions
          </span>
        </div>
        <div className="flex items-center gap-2">
          {onReject && hasCodeChanges && (
            <Button
              variant="outline"
              size="sm"
              onClick={onReject}
              disabled={isRejecting || isAccepting}
              className="h-7 px-2 text-red-400 border-red-400/30 hover:bg-red-400/10"
            >
              <X className="h-4 w-4 mr-1" />
              {isRejecting ? 'Rejecting...' : 'Reject'}
            </Button>
          )}
          {onAccept && hasCodeChanges && (
            <Button
              variant="outline"
              size="sm"
              onClick={onAccept}
              disabled={isAccepting || isRejecting}
              className="h-7 px-2 text-green-400 border-green-400/30 hover:bg-green-400/10"
            >
              <Check className="h-4 w-4 mr-1" />
              {isAccepting ? 'Accepting...' : 'Accept'}
            </Button>
          )}
        </div>
      </div>

      {/* Diff content — min-h-0 lets the flex child shrink so the inner
          ScrollArea's overflow actually engages instead of pushing the
          container past its parent. Without it the wheel/touch scroll
          looks stuck. */}
      <div className="flex-1 min-h-0">
        <ScrollArea className="h-full">
          {hasCodeChanges ? (
            <div className="font-mono text-sm">
              {lines.map((line, index) => (
                <div
                  key={index}
                  className={`flex ${getLineColor(line.type)}`}
                >
                  <span className="w-12 text-right pr-3 text-[#6e7681] select-none py-0.5">
                    {line.type === 'context' ? line.lineNumber : ''}
                  </span>
                  <span className={`w-6 text-center select-none py-0.5 ${getLinePrefixColor(line.type)}`}>
                    {getLinePrefix(line.type)}
                  </span>
                  <span className={`flex-1 py-0.5 whitespace-pre ${line.type === 'meta' ? 'text-gray-300' : 'text-[#e6edf3]'}`}>
                    {line.content}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center p-8 text-center">
              <div className="text-sm text-white mb-2">No code changes in this diff</div>
              <div className="text-xs text-gray-500">The AI task completed but didn’t modify this file, so there’s nothing to accept or reject.</div>
            </div>
          )}
        </ScrollArea>
      </div>
    </div>
  );
}
