/**
 * Memory/Checkpoint System for AI Validator
 * 
 * Features:
 * 1. Pre-fix snapshots - Save file state before AI applies fixes
 * 2. Validation timeline - Complete history of all validations
 * 3. One-click restore - Rollback to any previous state
 * 4. Diff viewing - Compare original vs fixed versions
 */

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

export interface MemoryState {
  validations: ValidationEntry[];
  snapshots: FileSnapshot[];
  currentVersion: Record<string, string>; // filePath -> hash
}

export class MemoryManager {
  private memoryDir: string;
  private state: MemoryState;
  private stateFile: string;

  constructor(baseDir?: string) {
    this.memoryDir = baseDir || path.join(process.env.HOME || process.env.USERPROFILE || '.', '.ai-validator', 'memory');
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
  createSnapshot(filePath: string, content: string, issuesFound: number): FileSnapshot {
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

    // Also save to separate file for easy access
    const snapshotFile = path.join(this.memoryDir, `snapshot-${snapshot.timestamp}-${path.basename(filePath)}.json`);
    fs.writeFileSync(snapshotFile, JSON.stringify(snapshot, null, 2));

    return snapshot;
  }

  /**
   * Record validation result with optional snapshot
   */
  recordValidation(
    filePath: string,
    content: string,
    validationResult: any,
    snapshot?: FileSnapshot
  ): ValidationEntry {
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
   * Update snapshot with fixed content after AI applies fixes
   */
  updateSnapshotWithFixes(timestamp: number, fixedContent: string, issuesFixed: number): void {
    const snapshot = this.state.snapshots.find(s => s.timestamp === timestamp);
    if (snapshot) {
      snapshot.fixedContent = fixedContent;
      snapshot.issuesFixed = issuesFixed;
      this.saveState();
    }
  }

  /**
   * Restore file to a specific snapshot
   */
  restoreSnapshot(timestamp: number): boolean {
    const snapshot = this.state.snapshots.find(s => s.timestamp === timestamp);
    if (!snapshot) {
      console.error(`Snapshot not found: ${timestamp}`);
      return false;
    }

    try {
      fs.writeFileSync(snapshot.filePath, snapshot.originalContent);
      
      // Mark as restored
      snapshot.timestamp = Date.now();
      
      const validation = this.state.validations.find(v => v.snapshot?.timestamp === timestamp);
      if (validation) {
        validation.restored = true;
        validation.restoreTimestamp = Date.now();
      }
      
      this.saveState();
      return true;
    } catch (error) {
      console.error('Failed to restore snapshot:', error);
      return false;
    }
  }

  /**
   * Get diff between original and fixed content
   */
  getDiff(timestamp: number): { original: string; fixed: string; diff: string } | null {
    const snapshot = this.state.snapshots.find(s => s.timestamp === timestamp);
    if (!snapshot) return null;

    return {
      original: snapshot.originalContent,
      fixed: snapshot.fixedContent || snapshot.originalContent,
      diff: this.generateDiff(snapshot.originalContent, snapshot.fixedContent || '')
    };
  }

  private generateDiff(original: string, fixed: string): string {
    const origLines = original.split('\n');
    const fixedLines = fixed.split('\n');
    let diff = '';

    const maxLines = Math.max(origLines.length, fixedLines.length);
    
    for (let i = 0; i < maxLines; i++) {
      const origLine = origLines[i] || '';
      const fixedLine = fixedLines[i] || '';
      
      if (origLine !== fixedLine) {
        if (origLine) diff += `- ${origLine}\n`;
        if (fixedLine) diff += `+ ${fixedLine}\n`;
      }
    }

    return diff || 'No changes';
  }

  /**
   * Get validation timeline for a file
   */
  getTimeline(filePath?: string): ValidationEntry[] {
    if (filePath) {
      return this.state.validations
        .filter(v => v.filePath === filePath)
        .sort((a, b) => b.timestamp - a.timestamp);
    }
    return this.state.validations.sort((a, b) => b.timestamp - a.timestamp);
  }

  /**
   * Get all snapshots
   */
  getSnapshots(filePath?: string): FileSnapshot[] {
    if (filePath) {
      return this.state.snapshots
        .filter(s => s.filePath === filePath)
        .sort((a, b) => b.timestamp - a.timestamp);
    }
    return this.state.snapshots.sort((a, b) => b.timestamp - a.timestamp);
  }

  /**
   * Get current version hash for a file
   */
  getCurrentVersion(filePath: string): string | undefined {
    return this.state.currentVersion[filePath];
  }

  /**
   * Check if file has changed since last validation
   */
  hasChanged(filePath: string, currentContent: string): boolean {
    const currentHash = this.computeHash(currentContent);
    const storedHash = this.state.currentVersion[filePath];
    return storedHash !== currentHash;
  }

  /**
   * Clear all memory
   */
  clear(): void {
    this.state = { validations: [], snapshots: [], currentVersion: {} };
    this.saveState();
    
    // Clean up snapshot files
    const files = fs.readdirSync(this.memoryDir);
    for (const file of files) {
      if (file.startsWith('snapshot-')) {
        fs.unlinkSync(path.join(this.memoryDir, file));
      }
    }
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

export default MemoryManager;
