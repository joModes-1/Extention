"use strict";
/**
 * Memory/Checkpoint integration for VS Code Extension
 * Provides snapshot and restore functionality for AI validation fixes
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.ExtensionMemoryManager = void 0;
const vscode = __importStar(require("vscode"));
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const crypto_1 = require("crypto");
class ExtensionMemoryManager {
    constructor(context) {
        this.context = context;
        this.memoryDir = path.join(context.globalStorageUri.fsPath, 'memory');
        this.stateFile = path.join(this.memoryDir, 'state.json');
        this.state = { validations: [], snapshots: [], currentVersion: {} };
        this.ensureDirectory();
        this.loadState();
    }
    ensureDirectory() {
        if (!fs.existsSync(this.memoryDir)) {
            fs.mkdirSync(this.memoryDir, { recursive: true });
        }
    }
    loadState() {
        if (fs.existsSync(this.stateFile)) {
            try {
                const data = fs.readFileSync(this.stateFile, 'utf-8');
                this.state = JSON.parse(data);
            }
            catch (error) {
                console.error('Failed to load memory state:', error);
                this.state = { validations: [], snapshots: [], currentVersion: {} };
            }
        }
    }
    saveState() {
        try {
            fs.writeFileSync(this.stateFile, JSON.stringify(this.state, null, 2));
        }
        catch (error) {
            console.error('Failed to save memory state:', error);
        }
    }
    computeHash(content) {
        return (0, crypto_1.createHash)('sha256').update(content).digest('hex').slice(0, 16);
    }
    generateId() {
        return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
    }
    /**
     * Create a snapshot before applying fixes
     */
    createSnapshot(document, issuesFound) {
        const content = document.getText();
        const filePath = document.fileName;
        const snapshot = {
            timestamp: Date.now(),
            filePath,
            originalContent: content,
            hash: this.computeHash(content),
            issuesFound
        };
        this.state.snapshots.push(snapshot);
        this.state.currentVersion[filePath] = snapshot.hash;
        this.saveState();
        vscode.window.showInformationMessage(`📸 Pre-fix snapshot created for ${path.basename(filePath)}`, 'View Diff', 'Dismiss').then(selection => {
            if (selection === 'View Diff') {
                this.showDiff(snapshot.timestamp);
            }
        });
        return snapshot;
    }
    /**
     * Record validation result
     */
    recordValidation(document, validationResult, snapshot) {
        const content = document.getText();
        const filePath = document.fileName;
        const entry = {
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
    async showDiff(timestamp) {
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
            await vscode.commands.executeCommand('vscode.diff', originalUri, fixedUri, `AI Fix: ${path.basename(snapshot.filePath)}`, { preview: false });
        }
        finally {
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
    async restoreSnapshot(timestamp) {
        const snapshot = this.state.snapshots.find(s => s.timestamp === timestamp);
        if (!snapshot) {
            vscode.window.showErrorMessage('Snapshot not found');
            return false;
        }
        const document = await vscode.workspace.openTextDocument(snapshot.filePath);
        const editor = await vscode.window.showTextDocument(document);
        const fullRange = new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length));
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
        }
        else {
            vscode.window.showErrorMessage('Failed to restore file');
            return false;
        }
    }
    /**
     * Get validation timeline
     */
    getTimeline(filePath) {
        let entries = this.state.validations;
        if (filePath) {
            entries = entries.filter(v => v.filePath === filePath);
        }
        return entries.sort((a, b) => b.timestamp - a.timestamp);
    }
    /**
     * Get all snapshots
     */
    getSnapshots(filePath) {
        let snapshots = this.state.snapshots;
        if (filePath) {
            snapshots = snapshots.filter(s => s.filePath === filePath);
        }
        return snapshots.sort((a, b) => b.timestamp - a.timestamp);
    }
    /**
     * Check if file has changed since last validation
     */
    hasChanged(document) {
        const currentHash = this.computeHash(document.getText());
        const storedHash = this.state.currentVersion[document.fileName];
        return storedHash !== currentHash;
    }
    /**
     * Clear all memory
     */
    clear() {
        this.state = { validations: [], snapshots: [], currentVersion: {} };
        this.saveState();
        vscode.window.showInformationMessage('Memory cleared');
    }
    /**
     * Get memory statistics
     */
    getStats() {
        return {
            validations: this.state.validations.length,
            snapshots: this.state.snapshots.length,
            files: Object.keys(this.state.currentVersion).length
        };
    }
}
exports.ExtensionMemoryManager = ExtensionMemoryManager;
exports.default = ExtensionMemoryManager;
//# sourceMappingURL=ExtensionMemoryManager.js.map