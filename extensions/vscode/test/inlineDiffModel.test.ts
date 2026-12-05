/**
 * Inline diff model tests: no VS Code, no network. Run with `npm test`.
 *
 * The property that matters: whatever the engine changed, rejecting every change restores the
 * original exactly, accepting every change leaves nothing to review, and a mix of the two lands
 * where you expect. That has to hold at file edges (first line, last line, trailing newline or
 * not) and for CRLF files, which is where whole-line edits usually break.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
    acceptHunk,
    applyLineEdit,
    computeHunks,
    detectEol,
    hunkIndexAt,
    hunkLabel,
    rejectHunkEdit,
    splitLines,
} from '../src/chat/inlineDiffModel';

/** Reject the change at `index` in `current`, given `baseline`; returns the new document text. */
function rejectOne(baseline: string, current: string, index: number): string {
    const hunks = computeHunks(splitLines(baseline), splitLines(current));
    return applyLineEdit(current, rejectHunkEdit(splitLines(current), hunks[index], detectEol(current)));
}

/** Reject changes one at a time, always the first remaining one, the way a user clicks down a file. */
function rejectAll(baseline: string, current: string): string {
    let doc = current;
    for (let guard = 0; guard < 50; guard++) {
        if (computeHunks(splitLines(baseline), splitLines(doc)).length === 0) return doc;
        doc = rejectOne(baseline, doc, 0);
    }
    throw new Error('reject loop did not converge');
}

/** Accept changes one at a time; returns the final baseline lines. */
function acceptAll(baseline: string, current: string): string[] {
    let base = splitLines(baseline);
    const cur = splitLines(current);
    for (let guard = 0; guard < 50; guard++) {
        const hunks = computeHunks(base, cur);
        if (hunks.length === 0) return base;
        base = acceptHunk(base, hunks[0]);
    }
    throw new Error('accept loop did not converge');
}

// Before/after pairs covering the edge cases of whole-line edits.
const CASES: Array<[string, string, string]> = [
    ['one line changed in the middle', 'a\nb\nc\n', 'a\nB\nc\n'],
    ['lines added in the middle', 'a\nb\nc\n', 'a\nb\nx\ny\nc\n'],
    ['lines removed in the middle', 'a\nb\nc\nd\n', 'a\nd\n'],
    ['first line changed', 'a\nb\n', 'A\nb\n'],
    ['lines added at the top', 'a\nb\n', 'x\ny\na\nb\n'],
    ['first line removed', 'a\nb\nc\n', 'b\nc\n'],
    ['last line changed, trailing newline', 'a\nb\nc\n', 'a\nb\nC\n'],
    ['last line changed, no trailing newline', 'a\nb\nc', 'a\nb\nC'],
    ['lines appended, no trailing newline', 'a\nb', 'a\nb\nc\nd'],
    ['lines appended, trailing newline', 'a\nb\n', 'a\nb\nc\nd\n'],
    ['last lines removed, no trailing newline', 'a\nb\nc\nd', 'a\nb'],
    ['last lines removed, trailing newline', 'a\nb\nc\nd\n', 'a\nb\n'],
    ['trailing newline added', 'a\nb', 'a\nb\n'],
    ['trailing newline removed', 'a\nb\n', 'a\nb'],
    ['everything replaced', 'a\nb\n', 'x\ny\nz\n'],
    ['file emptied', 'a\nb\n', ''],
    ['empty file filled', '', 'a\nb\n'],
    ['several separate changes', 'l1\nl2\nl3\nl4\nl5\nl6\nl7\nl8\n', 'l1\nL2\nl3\nl4\nnew\nl5\nl6\nl8\n'],
    ['CRLF file', 'a\r\nb\r\nc\r\n', 'a\r\nB\r\nb2\r\nc\r\n'],
    ['CRLF, last line removed', 'a\r\nb\r\nc', 'a\r\nb'],
];

describe('inline diff model', () => {
    for (const [name, before, after] of CASES) {
        test(`reject all restores the original: ${name}`, () => {
            assert.equal(rejectAll(before, after), before);
        });
        test(`accept all leaves nothing to review: ${name}`, () => {
            assert.deepEqual(acceptAll(before, after), splitLines(after));
        });
    }

    test('identical text has no changes', () => {
        assert.deepEqual(computeHunks(splitLines('a\nb\n'), splitLines('a\nb\n')), []);
    });

    test('a replaced line is one change holding both sides', () => {
        const [h] = computeHunks(splitLines('a\nb\nc\n'), splitLines('a\nB1\nB2\nc\n'));
        assert.deepEqual(h, { start: 1, added: ['B1', 'B2'], origStart: 1, removed: ['b'] });
        assert.equal(hunkLabel(h), '−1 +2');
    });

    test('separate changes stay separate, with their own positions', () => {
        const hunks = computeHunks(splitLines('l1\nl2\nl3\nl4\nl5\n'), splitLines('l1\nX\nl3\nl4\nl5\nY\n'));
        assert.equal(hunks.length, 2);
        assert.deepEqual(hunks.map((h) => h.start), [1, 5]);
    });

    test('accept one change, reject the other: keeps exactly the accepted one', () => {
        const before = 'l1\nl2\nl3\nl4\nl5\n';
        const after = 'l1\nX\nl3\nl4\nl5\nY\n';
        // Accept the first change (X), then reject what remains (Y).
        let base = splitLines(before);
        base = acceptHunk(base, computeHunks(base, splitLines(after))[0]);
        const baseText = base.join('\n');
        const final = rejectAll(baseText, after);
        assert.equal(final, 'l1\nX\nl3\nl4\nl5\n');
    });

    test('rejecting a later change first keeps the earlier one intact', () => {
        const before = 'l1\nl2\nl3\nl4\n';
        const after = 'l1\nX\nl3\nY\n';
        const doc = rejectOne(before, after, 1);
        assert.equal(doc, 'l1\nX\nl3\nl4\n');
        assert.equal(computeHunks(splitLines(before), splitLines(doc)).length, 1);
    });

    test('user edits outside the changes do not disturb them', () => {
        const before = 'a\nb\nc\nd\ne\n';
        const engine = 'a\nB\nc\nd\ne\n';
        const typed = 'a\nB\nc\nd\ne\nnote\n'; // the user adds a line at the end while reviewing
        const hunks = computeHunks(splitLines(before), splitLines(typed));
        assert.equal(hunks.length, 2, 'the typed line shows as a change too, so nothing is hidden');
        assert.deepEqual(hunks[0].added, ['B']);
        void engine;
    });

    test('hunkIndexAt picks the change under the cursor, else the nearest', () => {
        const hunks = computeHunks(splitLines('l1\nl2\nl3\nl4\nl5\nl6\nl7\n'), splitLines('l1\nX\nl3\nl4\nl5\nl6\nY\n'));
        assert.equal(hunkIndexAt(hunks, 1), 0);
        assert.equal(hunkIndexAt(hunks, 6), 1);
        assert.equal(hunkIndexAt(hunks, 2), 0);
        assert.equal(hunkIndexAt(hunks, 5), 1);
        assert.equal(hunkIndexAt([], 3), -1);
    });

    test('detectEol keeps the file style', () => {
        assert.equal(detectEol('a\r\nb'), '\r\n');
        assert.equal(detectEol('a\nb'), '\n');
        assert.equal(detectEol('single'), '\n');
    });
});
