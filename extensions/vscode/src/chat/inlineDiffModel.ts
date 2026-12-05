/**
 * Inline diff model: the logic behind reviewing an engine edit change by change, kept free of
 * `vscode` so it is unit-tested (test/inlineDiffModel.test.ts).
 *
 * The shape follows how Cursor reviews AI edits (traced in its workbench bundle, v3.21):
 * the NEW text is already in the file; each change records the lines it replaced; Accept keeps
 * the new lines; Reject writes the replaced lines back over them.
 *
 * Here the state is just a baseline: the file as it was before the edit. Changes are always
 * diff(baseline, current), so they stay correct while the user types:
 *   - accept a change → copy its new lines into the baseline (the diff disappears there);
 *   - reject a change → copy its old lines back into the document (same result).
 * The review is done when baseline and document are equal.
 */
import { diffArrays } from 'diff';

/** One change. Line numbers are 0-based. `start` is in the current document, `origStart` in the baseline. */
export interface Hunk {
    /** First line of the change in the current document (where its new lines begin, or where removed lines were). */
    start: number;
    /** The new lines now in the document, starting at `start`. Empty for a pure deletion. */
    added: string[];
    /** First line of the change in the baseline. */
    origStart: number;
    /** The baseline lines this change replaced. Empty for a pure insertion. */
    removed: string[];
}

/** Split text into lines the way VS Code counts them: a trailing newline gives a last, empty line. */
export function splitLines(text: string): string[] {
    return text.split(/\r\n|\r|\n/);
}

/** The newline style to write back: whichever the text already uses, LF if it has none. */
export function detectEol(text: string): '\r\n' | '\n' {
    return /\r\n/.test(text) ? '\r\n' : '\n';
}

/** The changes between `baseline` and `current`, in document order. Adjacent remove + add form one change. */
export function computeHunks(baseline: string[], current: string[]): Hunk[] {
    const hunks: Hunk[] = [];
    let cur = 0;
    let orig = 0;
    let open: Hunk | null = null;
    for (const part of diffArrays(baseline, current)) {
        const n = part.count ?? part.value.length;
        if (!part.added && !part.removed) {
            if (open) { hunks.push(open); open = null; }
            cur += n;
            orig += n;
            continue;
        }
        if (!open) open = { start: cur, added: [], origStart: orig, removed: [] };
        if (part.removed) {
            open.removed.push(...part.value);
            orig += n;
        } else {
            open.added.push(...part.value);
            cur += n;
        }
    }
    if (open) hunks.push(open);
    return hunks;
}

/** The baseline after accepting `hunk`: its new lines replace the lines it removed. */
export function acceptHunk(baseline: string[], hunk: Hunk): string[] {
    return [
        ...baseline.slice(0, hunk.origStart),
        ...hunk.added,
        ...baseline.slice(hunk.origStart + hunk.removed.length),
    ];
}

/** A text edit by line and character, 0-based, as `vscode.Range` takes it. */
export interface LineEdit {
    startLine: number;
    startChar: number;
    endLine: number;
    endChar: number;
    text: string;
}

/**
 * The edit that replaces lines [start, endExclusive) of `lines` with `replacement`.
 *
 * Whole-line edits need care at the end of the file: there is no "start of the next line" to end
 * the range on, so the newline is taken from the line before instead.
 */
export function replaceLinesEdit(lines: string[], start: number, endExclusive: number, replacement: string[], eol: string): LineEdit {
    const last = lines.length - 1;
    if (endExclusive <= last) {
        // Normal case: end the range at the start of the first line we keep.
        return { startLine: start, startChar: 0, endLine: endExclusive, endChar: 0, text: replacement.map((l) => l + eol).join('') };
    }
    // The range runs to the end of the file.
    if (start > last) {
        // Nothing to replace: append after the last line.
        return { startLine: last, startChar: lines[last].length, endLine: last, endChar: lines[last].length, text: replacement.map((l) => eol + l).join('') };
    }
    if (replacement.length === 0 && start > 0) {
        // Delete to the end, together with the newline that ends the line before.
        return { startLine: start - 1, startChar: lines[start - 1].length, endLine: last, endChar: lines[last].length, text: '' };
    }
    return { startLine: start, startChar: 0, endLine: last, endChar: lines[last].length, text: replacement.join(eol) };
}

/** The edit that rejects `hunk`: its old lines go back over its new ones. */
export function rejectHunkEdit(current: string[], hunk: Hunk, eol: string): LineEdit {
    return replaceLinesEdit(current, hunk.start, hunk.start + hunk.added.length, hunk.removed, eol);
}

/** Apply a LineEdit to text. The extension lets VS Code do this; tests use it to check the edits. */
export function applyLineEdit(text: string, edit: LineEdit): string {
    const lines = splitLines(text);
    const eol = detectEol(text);
    const offset = (line: number, ch: number): number => {
        let o = 0;
        for (let i = 0; i < line; i++) o += lines[i].length + eol.length;
        return o + ch;
    };
    return text.slice(0, offset(edit.startLine, edit.startChar)) + edit.text + text.slice(offset(edit.endLine, edit.endChar));
}

/** The change nearest to a cursor line: the one containing it, else the closest one. -1 if there are none. */
export function hunkIndexAt(hunks: Hunk[], line: number): number {
    let best = -1;
    let bestDist = Infinity;
    hunks.forEach((h, i) => {
        const end = h.start + Math.max(h.added.length, 1) - 1;
        const dist = line < h.start ? h.start - line : line > end ? line - end : 0;
        if (dist < bestDist) { best = i; bestDist = dist; }
    });
    return best;
}

/** A short label for a change, like "−3 +5". */
export function hunkLabel(h: Hunk): string {
    const parts: string[] = [];
    if (h.removed.length) parts.push(`−${h.removed.length}`);
    if (h.added.length) parts.push(`+${h.added.length}`);
    return parts.join(' ');
}
