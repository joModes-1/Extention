import { useState } from 'react';
import { Folder, FolderOpen, FileCode, ChevronRight, ChevronDown } from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area';

type FileNode =
  | {
      type: 'folder';
      name: string;
      path: string;
      children: FileNode[];
    }
  | {
      type: 'file';
      name: string;
      path: string;
    };

interface FileExplorerProps {
  nodes: FileNode[];
  selectedFile?: string | null;
  onSelectFile?: (path: string) => void;
  repoName?: string;
}

function getFileIcon(_name: string) {
  const colorClass = 'text-blue-400';
  return <FileCode className={`h-4 w-4 ${colorClass}`} />;
}

function FileTreeItem({
  node,
  depth,
  selectedFile,
  onSelectFile,
  expandedFolders,
  onToggleFolder
}: {
  node: FileNode;
  depth: number;
  selectedFile?: string | null;
  onSelectFile?: (path: string) => void;
  expandedFolders: Set<string>;
  onToggleFolder: (path: string) => void;
}) {
  const isExpanded = expandedFolders.has(node.path);
  const isSelected = node.type === 'file' && selectedFile === node.path;

  if (node.type === 'folder') {
    return (
      <div>
        <button
          onClick={() => onToggleFolder(node.path)}
          className="flex items-center gap-1 w-full py-1 px-2 hover:bg-[#37373d] text-gray-300 text-sm"
          style={{ paddingLeft: `${depth * 12 + 8}px` }}
        >
          <span className="w-4 h-4 flex items-center justify-center">
            {isExpanded ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronRight className="h-3 w-3" />
            )}
          </span>
          {isExpanded ? (
            <FolderOpen className="h-4 w-4 text-yellow-500" />
          ) : (
            <Folder className="h-4 w-4 text-yellow-500" />
          )}
          <span className="truncate">{node.name}</span>
        </button>
        {isExpanded && (
          <div>
            {node.children.map((child) => (
              <FileTreeItem
                key={child.path}
                node={child}
                depth={depth + 1}
                selectedFile={selectedFile}
                onSelectFile={onSelectFile}
                expandedFolders={expandedFolders}
                onToggleFolder={onToggleFolder}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <button
      onClick={() => onSelectFile?.(node.path)}
      className={`flex items-center gap-2 w-full py-1 px-2 text-sm ${
        isSelected
          ? 'bg-[#37373d] text-white'
          : 'text-gray-400 hover:bg-[#2a2d2e] hover:text-gray-200'
      }`}
      style={{ paddingLeft: `${depth * 12 + 28}px` }}
    >
      {getFileIcon(node.name)}
      <span className="truncate">{node.name}</span>
    </button>
  );
}

export function FileExplorer({
  nodes,
  selectedFile,
  onSelectFile,
  repoName = 'Repository'
}: FileExplorerProps) {
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());

  const toggleFolder = (path: string) => {
    const newExpanded = new Set(expandedFolders);
    if (newExpanded.has(path)) {
      newExpanded.delete(path);
    } else {
      newExpanded.add(path);
    }
    setExpandedFolders(newExpanded);
  };

  return (
    <div className="flex flex-col h-full bg-[#252526]">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-2 bg-[#2d2d30] border-b border-[#333]">
        <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
          Explorer
        </span>
      </div>

      {/* Repository name */}
      <div className="px-4 py-2 bg-[#252526]">
        <span className="text-sm font-semibold text-white">{repoName}</span>
      </div>

      {/* File tree */}
      <ScrollArea className="flex-1">
        <div className="py-1">
          {nodes.map((node) => (
            <FileTreeItem
              key={node.path}
              node={node}
              depth={0}
              selectedFile={selectedFile}
              onSelectFile={onSelectFile}
              expandedFolders={expandedFolders}
              onToggleFolder={toggleFolder}
            />
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}
