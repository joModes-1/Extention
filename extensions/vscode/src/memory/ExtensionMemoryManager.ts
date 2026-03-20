/**
 * Memory/Checkpoint integration for VS Code Extension
 * Provides snapshot and restore functionality for AI validation fixes
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';

export interface FileSnapshot {
  timestamp: number;
  filePath: string;
  originalContent: string;
  fixedContent?: string;
  hash: string;
  issuesFound: number;
  issuesFixed?: number;
}

export interface ValidationEntry {
  id: string;
  timestamp: number;
  filePath: string;
  fileHash: string;
  originalContent: string;
  validationResult: any;
  snapshot?: FileSnapshot;
  hasFixes: boolean;
  restored?: boolean;
  restoreTimestamp?: number;
}

export class ExtensionMemoryManager {
  private memoryDir: string;
  private stateFile: string;
  private state: {
    validations: ValidationEntry[];
    snapshots: FileSnapshot[];
    currentVersion: Record<string, string>;
  };
  private context: vscode.ExtensionContext;

  constructor(context: vscode.ExtensionContext) {
    this.context = context;
    this.memoryDir = path.join(context.globalStorageUri.fsPath, 'memory');
    this.stateFile = path.join(this.memoryDir, 'state.json');
    this.state = { validations: [], snapshots: [], currentVersion: {} };
    this.ensureDirectory();
    this.loadState();
  }

  private ensureDirectory(): void {
    if (!fs.existsSync(this.memoryDir)) {
      fs.mkdirSync(this.memoryDir, { recursive: true });
    }
  }

  private loadState(): void {
    if (fs.existsSync(this.stateFile)) {
      try {
        const data = fs.readFileSync(this.stateFile, 'utf-8');
        this.state = JSON.parse(data);
      } catch (error) {
        console.error('Failed to load memory state:', error);
        this.state = { validations: [], snapshots: [], currentVersion: {} };
      }
    }
  }

  private saveState(): void {
    try {
      fs.writeFileSync(this.stateFile, JSON.stringify(this.state, null, 2));
    } catch (error) {
      console.error('Failed to save memory state:', error);
    }
  }

  private computeHash(content: string): string {
    return createHash('sha256').update(content).digest('hex').slice(0, 16);
  }

  private generateId(): string {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
  }

  /**
   * Create a snapshot before applying fixes
   */
  createSnapshot(document: vscode.TextDocument, issuesFound: number): FileSnapshot {
    const content = document.getText();
    const filePath = document.fileName;
    
    const snapshot: FileSnapshot = {
      timestamp: Date.now(),
      filePath,
      originalContent: content,
      hash: this.computeHash(content),
      issuesFound
    };

    this.state.snapshots.push(snapshot);
    this.state.currentVersion[filePath] = snapshot.hash;
    this.saveState();

    return snapshot;
  }

  /**
   * Record validation result
   */
  recordValidation(
    document: vscode.TextDocument,
    validationResult: any,
    snapshot?: FileSnapshot
  ): ValidationEntry {
    const content = document.getText();
    const filePath = document.fileName;
    
    // Auto-create snapshot if none provided (pre-validation checkpoint)
    if (!snapshot) {
      const issueCount = validationResult?.issues?.length || 0;
      snapshot = this.createSnapshot(document, issueCount);
    }
    
    const entry: ValidationEntry = {
      id: this.generateId(),
      timestamp: Date.now(),
      filePath,
      fileHash: this.computeHash(content),
      originalContent: content,
      validationResult,
      snapshot,
      hasFixes: snapshot?.fixedContent !== undefined
    };

    this.state.validations.push(entry);
    this.saveState();

    return entry;
  }

  /**
   * Show diff between original and fixed content
   */
  async showDiff(timestamp: number): Promise<void> {
    const snapshot = this.state.snapshots.find(s => s.timestamp === timestamp);
    if (!snapshot) {
      vscode.window.showErrorMessage('Snapshot not found');
      return;
    }

    const originalUri = vscode.Uri.parse(`ai-validator-original:${snapshot.filePath}?timestamp=${timestamp}`);
    const fixedUri = vscode.Uri.parse(`ai-validator-fixed:${snapshot.filePath}?timestamp=${timestamp}`);

    // Register content providers temporarily
    const originalProvider = vscode.workspace.registerTextDocumentContentProvider('ai-validator-original', {
      provideTextDocumentContent: () => snapshot.originalContent
    });
    const fixedProvider = vscode.workspace.registerTextDocumentContentProvider('ai-validator-fixed', {
      provideTextDocumentContent: () => snapshot.fixedContent || snapshot.originalContent
    });

    try {
      await vscode.commands.executeCommand(
        'vscode.diff',
        originalUri,
        fixedUri,
        `AI Fix: ${path.basename(snapshot.filePath)}`,
        { preview: false }
      );
    } finally {
      // Cleanup providers after a delay
      setTimeout(() => {
        originalProvider.dispose();
        fixedProvider.dispose();
      }, 5000);
    }
  }

  /**
   * Restore file to snapshot
   */
  async restoreSnapshot(timestamp: number): Promise<boolean> {
    const snapshot = this.state.snapshots.find(s => s.timestamp === timestamp);
    if (!snapshot) {
      vscode.window.showErrorMessage('Snapshot not found');
      return false;
    }

    const document = await vscode.workspace.openTextDocument(snapshot.filePath);
    const editor = await vscode.window.showTextDocument(document);

    const fullRange = new vscode.Range(
      document.positionAt(0),
      document.positionAt(document.getText().length)
    );

    const success = await editor.edit(editBuilder => {
      editBuilder.replace(fullRange, snapshot.originalContent);
    });

    if (success) {
      snapshot.timestamp = Date.now();
      
      const validation = this.state.validations.find(v => v.snapshot?.timestamp === timestamp);
      if (validation) {
        validation.restored = true;
        validation.restoreTimestamp = Date.now();
      }
      
      this.saveState();
      vscode.window.showInformationMessage('✓ File restored to pre-fix state');
      return true;
    } else {
      vscode.window.showErrorMessage('Failed to restore file');
      return false;
    }
  }

  /**
   * Get validation timeline
   */
  getTimeline(filePath?: string): ValidationEntry[] {
    let entries = this.state.validations;
    if (filePath) {
      entries = entries.filter(v => v.filePath === filePath);
    }
    return entries.sort((a, b) => b.timestamp - a.timestamp);
  }

  /**
   * Get all snapshots
   */
  getSnapshots(filePath?: string): FileSnapshot[] {
    let snapshots = this.state.snapshots;
    if (filePath) {
      snapshots = snapshots.filter(s => s.filePath === filePath);
    }
    return snapshots.sort((a, b) => b.timestamp - a.timestamp);
  }

  /**
   * Check if file has changed since last validation
   */
  hasChanged(document: vscode.TextDocument): boolean {
    const currentHash = this.computeHash(document.getText());
    const storedHash = this.state.currentVersion[document.fileName];
    return storedHash !== currentHash;
  }

  /**
   * Clear all memory
   */
  clear(): void {
    this.state = { validations: [], snapshots: [], currentVersion: {} };
    this.saveState();
    vscode.window.showInformationMessage('Memory cleared');
  }

  /**
   * Get memory statistics
   */
  getStats(): { validations: number; snapshots: number; files: number } {
    return {
      validations: this.state.validations.length,
      snapshots: this.state.snapshots.length,
      files: Object.keys(this.state.currentVersion).length
    };
  }
}

export default ExtensionMemoryManager;
