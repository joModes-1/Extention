import * as vscode from 'vscode';
import {
    acceptHunk,
    computeHunks,
    detectEol,
    hunkIndexAt,
    hunkLabel,
    rejectHunkEdit,
    splitLines,
    type Hunk,
} from '../chat/inlineDiffModel';

/** Context key, true while the active editor has changes to review. Keybindings use it. */
const CONTEXT_KEY = 'villa.inlineDiffActive';

interface Session {
    uri: vscode.Uri;
    /** The file as it was before the engine edited it, minus the changes accepted since. */
    baseline: string[];
}

/**
 * Review engine edits in the editor, change by change, like Cursor.
 *
 * The engine has already written the new code into the file. Each change shows its new lines in
 * green, with Accept / Reject buttons above it; the lines it replaced are in the hover and counted
 * in the buttons. Accept keeps the new lines; Reject writes the old lines back. The logic lives in
 * ../chat/inlineDiffModel (unit-tested); this class only draws it and runs the commands.
 *
 * One difference from Cursor: Cursor draws the removed lines as real rows between the editor's
 * lines. That uses an editor-internal widget its fork of VS Code has and extensions do not, so here
 * removed lines are shown in the hover and as a −N count instead.
 */
export class InlineDiffProvider implements vscode.CodeLensProvider, vscode.HoverProvider, vscode.Disposable {
    private readonly sessions = new Map<string, Session>();
    private readonly disposables: vscode.Disposable[] = [];
    private readonly lensEmitter = new vscode.EventEmitter<void>();
    readonly onDidChangeCodeLenses = this.lensEmitter.event;
    private renderTimer: NodeJS.Timeout | undefined;

    private readonly added = vscode.window.createTextEditorDecorationType({
        isWholeLine: true,
        backgroundColor: new vscode.ThemeColor('diffEditor.insertedLineBackground'),
        overviewRulerColor: new vscode.ThemeColor('editorOverviewRuler.addedForeground'),
        overviewRulerLane: vscode.OverviewRulerLane.Right,
        borderColor: new vscode.ThemeColor('editorGutter.addedBackground'),
        borderStyle: 'solid',
        borderWidth: '0 0 0 3px',
    });

    /** A pure deletion has no new line to colour, so mark where the lines were with a red rule. */
    private readonly deletion = vscode.window.createTextEditorDecorationType({
        isWholeLine: true,
        borderColor: new vscode.ThemeColor('editorGutter.deletedBackground'),
        borderStyle: 'solid',
        borderWidth: '2px 0 0 0',
        overviewRulerColor: new vscode.ThemeColor('editorOverviewRuler.deletedForeground'),
        overviewRulerLane: vscode.OverviewRulerLane.Left,
    });

    constructor() {
        this.disposables.push(
            this.added,
            this.deletion,
            this.lensEmitter,
            vscode.languages.registerCodeLensProvider({ scheme: 'file' }, this),
            vscode.languages.registerHoverProvider({ scheme: 'file' }, this),
            vscode.workspace.onDidChangeTextDocument((e) => {
                if (this.sessions.has(e.document.uri.toString())) this.scheduleRender();
            }),
            vscode.window.onDidChangeVisibleTextEditors(() => this.scheduleRender()),
            vscode.window.onDidChangeActiveTextEditor(() => this.updateContextKey()),
            vscode.commands.registerCommand('villa.inlineDiff.acceptChange', (uri?: vscode.Uri, index?: number) => this.acceptChange(uri, index)),
            vscode.commands.registerCommand('villa.inlineDiff.rejectChange', (uri?: vscode.Uri, index?: number) => this.rejectChange(uri, index)),
            vscode.commands.registerCommand('villa.inlineDiff.acceptAll', (uri?: vscode.Uri) => this.acceptAll(uri)),
            vscode.commands.registerCommand('villa.inlineDiff.rejectAll', (uri?: vscode.Uri) => this.rejectAll(uri)),
            vscode.commands.registerCommand('villa.inlineDiff.next', () => this.jump(1)),
            vscode.commands.registerCommand('villa.inlineDiff.previous', () => this.jump(-1)),
        );
    }

    /**
     * Start reviewing a file the engine edited. `original` is its text from before the edit.
     * Returns false (and does nothing) when the file did not change.
     */
    async review(uri: vscode.Uri, original: string, current: string): Promise<boolean> {
        // Compare with the file as written to disk: an open editor may not have reloaded yet, and
        // its reload will trigger a render anyway.
        if (current === original) return false;
        this.sessions.set(uri.toString(), { uri, baseline: splitLines(original) });
        this.scheduleRender(0);
        return true;
    }

    /** Files with changes still to review. */
    pendingFiles(): vscode.Uri[] {
        return [...this.sessions.values()].map((s) => s.uri);
    }

    // ── state ────────────────────────────────────────────────────────────────

    private async state(uri: vscode.Uri): Promise<{ session: Session; doc: vscode.TextDocument; lines: string[]; hunks: Hunk[] } | null> {
        const session = this.sessions.get(uri.toString());
        if (!session) return null;
        const doc = await vscode.workspace.openTextDocument(uri);
        const lines = splitLines(doc.getText());
        return { session, doc, lines, hunks: computeHunks(session.baseline, lines) };
    }

    /** The file a command acts on: the one passed in, else the active editor's. */
    private target(uri?: vscode.Uri): vscode.Uri | undefined {
        return uri instanceof vscode.Uri ? uri : vscode.window.activeTextEditor?.document.uri;
    }

    /** The change a command acts on: the index passed in, else the one at the cursor. */
    private pick(uri: vscode.Uri, hunks: Hunk[], index?: number): number {
        if (typeof index === 'number') return index;
        const editor = vscode.window.activeTextEditor;
        const line = editor && editor.document.uri.toString() === uri.toString() ? editor.selection.active.line : 0;
        return hunkIndexAt(hunks, line);
    }

    // ── commands ─────────────────────────────────────────────────────────────

    async acceptChange(uri?: vscode.Uri, index?: number): Promise<void> {
        const u = this.target(uri);
        const st = u && (await this.state(u));
        if (!u || !st) return;
        const i = this.pick(u, st.hunks, index);
        if (i < 0 || !st.hunks[i]) return;
        st.session.baseline = acceptHunk(st.session.baseline, st.hunks[i]);
        this.finishIfDone(u, st.session, st.lines);
        this.scheduleRender(0);
    }

    async rejectChange(uri?: vscode.Uri, index?: number): Promise<void> {
        const u = this.target(uri);
        const st = u && (await this.state(u));
        if (!u || !st) return;
        const i = this.pick(u, st.hunks, index);
        if (i < 0 || !st.hunks[i]) return;
        await this.applyRejects(st.doc, st.lines, [st.hunks[i]]);
    }

    async acceptAll(uri?: vscode.Uri): Promise<void> {
        const u = this.target(uri);
        if (!u || !this.sessions.has(u.toString())) return;
        this.end(u);
        await this.saveIfOpen(u);
    }

    async rejectAll(uri?: vscode.Uri): Promise<void> {
        const u = this.target(uri);
        const st = u && (await this.state(u));
        if (!u || !st) return;
        await this.applyRejects(st.doc, st.lines, st.hunks);
    }

    /** Write the old lines back for these changes, in one undoable edit, then save. */
    private async applyRejects(doc: vscode.TextDocument, lines: string[], hunks: Hunk[]): Promise<void> {
        const eol = detectEol(doc.getText());
        const edit = new vscode.WorkspaceEdit();
        // Bottom-up, so earlier line numbers stay valid while later changes are rewritten.
        for (const h of [...hunks].sort((a, b) => b.start - a.start)) {
            const e = rejectHunkEdit(lines, h, eol);
            edit.replace(doc.uri, new vscode.Range(e.startLine, e.startChar, e.endLine, e.endChar), e.text);
        }
        if (!(await vscode.workspace.applyEdit(edit))) {
            void vscode.window.showWarningMessage('Villa: could not undo that change. The file may have changed on disk.');
            return;
        }
        // The engine saved its version to disk; save the rejection too, so disk matches what you see.
        await doc.save();
        const session = this.sessions.get(doc.uri.toString());
        if (session) this.finishIfDone(doc.uri, session, splitLines(doc.getText()));
        this.scheduleRender(0);
    }

    private finishIfDone(uri: vscode.Uri, session: Session, lines: string[]): void {
        if (computeHunks(session.baseline, lines).length === 0) this.end(uri);
    }

    private end(uri: vscode.Uri): void {
        this.sessions.delete(uri.toString());
        for (const editor of vscode.window.visibleTextEditors) {
            if (editor.document.uri.toString() === uri.toString()) {
                editor.setDecorations(this.added, []);
                editor.setDecorations(this.deletion, []);
            }
        }
        this.lensEmitter.fire();
        this.updateContextKey();
    }

    private async saveIfOpen(uri: vscode.Uri): Promise<void> {
        const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
        if (doc?.isDirty) await doc.save();
    }

    /** Move the cursor to the next or previous change in the active file. */
    private async jump(direction: 1 | -1): Promise<void> {
        const editor = vscode.window.activeTextEditor;
        const st = editor && (await this.state(editor.document.uri));
        if (!editor || !st || st.hunks.length === 0) return;
        const line = editor.selection.active.line;
        const starts = st.hunks.map((h) => h.start);
        const target = direction === 1
            ? starts.find((s) => s > line) ?? starts[0]
            : [...starts].reverse().find((s) => s < line) ?? starts[starts.length - 1];
        const pos = new vscode.Position(Math.min(target, editor.document.lineCount - 1), 0);
        editor.selection = new vscode.Selection(pos, pos);
        editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    }

    // ── drawing ──────────────────────────────────────────────────────────────

    private scheduleRender(delay = 60): void {
        if (this.renderTimer) clearTimeout(this.renderTimer);
        this.renderTimer = setTimeout(() => void this.render(), delay);
    }

    private async render(): Promise<void> {
        for (const editor of vscode.window.visibleTextEditors) {
            const session = this.sessions.get(editor.document.uri.toString());
            if (!session) continue;
            const lines = splitLines(editor.document.getText());
            const hunks = computeHunks(session.baseline, lines);
            if (hunks.length === 0) {
                // The user typed or undid their way back to the original: nothing left to review.
                this.end(editor.document.uri);
                continue;
            }
            const added: vscode.Range[] = [];
            const deletions: vscode.Range[] = [];
            for (const h of hunks) {
                if (h.added.length) {
                    added.push(new vscode.Range(h.start, 0, h.start + h.added.length - 1, 0));
                } else {
                    const at = Math.min(h.start, editor.document.lineCount - 1);
                    deletions.push(new vscode.Range(at, 0, at, 0));
                }
            }
            editor.setDecorations(this.added, added);
            editor.setDecorations(this.deletion, deletions);
        }
        this.lensEmitter.fire();
        this.updateContextKey();
    }

    private updateContextKey(): void {
        const uri = vscode.window.activeTextEditor?.document.uri;
        void vscode.commands.executeCommand('setContext', CONTEXT_KEY, !!uri && this.sessions.has(uri.toString()));
    }

    provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
        const session = this.sessions.get(document.uri.toString());
        if (!session) return [];
        const hunks = computeHunks(session.baseline, splitLines(document.getText()));
        if (hunks.length === 0) return [];
        const lenses: vscode.CodeLens[] = [];
        const top = new vscode.Range(0, 0, 0, 0);
        lenses.push(
            new vscode.CodeLens(top, { title: `$(sparkle) Villa changed ${hunks.length} place${hunks.length === 1 ? '' : 's'}`, command: 'villa.inlineDiff.next', tooltip: 'Go to the next change' }),
            new vscode.CodeLens(top, { title: '$(check-all) Accept all', command: 'villa.inlineDiff.acceptAll', arguments: [document.uri], tooltip: 'Keep every change (Ctrl+Shift+Enter)' }),
            new vscode.CodeLens(top, { title: '$(discard) Reject all', command: 'villa.inlineDiff.rejectAll', arguments: [document.uri], tooltip: 'Put the original code back everywhere (Ctrl+Shift+Backspace)' }),
        );
        hunks.forEach((h, i) => {
            const at = new vscode.Range(Math.min(h.start, document.lineCount - 1), 0, Math.min(h.start, document.lineCount - 1), 0);
            lenses.push(
                new vscode.CodeLens(at, { title: '$(check) Accept', command: 'villa.inlineDiff.acceptChange', arguments: [document.uri, i], tooltip: 'Keep this change (Ctrl+Alt+Y)' }),
                new vscode.CodeLens(at, { title: '$(close) Reject', command: 'villa.inlineDiff.rejectChange', arguments: [document.uri, i], tooltip: 'Put the original lines back (Ctrl+Alt+N)' }),
                new vscode.CodeLens(at, { title: hunkLabel(h), command: '', tooltip: h.removed.length ? 'Hover the green lines to see the removed code' : 'New lines' }),
            );
        });
        return lenses;
    }

    /** Hovering a change shows what it replaced: the part Cursor draws between the lines. */
    provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
        const session = this.sessions.get(document.uri.toString());
        if (!session) return undefined;
        const hunks = computeHunks(session.baseline, splitLines(document.getText()));
        const h = hunks.find((x) => position.line >= x.start && position.line < x.start + Math.max(x.added.length, 1));
        if (!h || h.removed.length === 0) return undefined;
        const md = new vscode.MarkdownString();
        md.appendMarkdown(`**Villa replaced ${h.removed.length} line${h.removed.length === 1 ? '' : 's'}:**\n`);
        md.appendCodeblock(h.removed.map((l) => `- ${l}`).join('\n'), 'diff');
        md.appendMarkdown('\nReject to put them back.');
        return new vscode.Hover(md);
    }

    dispose(): void {
        if (this.renderTimer) clearTimeout(this.renderTimer);
        this.sessions.clear();
        for (const d of this.disposables) d.dispose();
    }
}
