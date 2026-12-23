/**
 * Autosave recovery (07 § 7.2): Restore / Discard / **Compare** (P1). Compare shows a unified
 * diff of each autosaved document against its file on disk.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '../App';
import { MemoryPlatform } from '../platform/memory';
import { SAMPLE_PROJECT_FILES, SAMPLE_PROJECT_ROOT } from '../platform/sample-project';
import { AUTOSAVE_PATH } from '../project/session';
import { useEditor } from '../state/editor-store';
import { diffHunks, diffLines, diffStats, splitLines } from './text-diff';
import { openSample } from '../test-app';

afterEach(() => {
  cleanup();
  useEditor.getState().session?.dispose();
  useEditor.getState().setSession(null);
  useEditor.getState().setRecovery([]);
});

const kinds = (old: string, now: string) =>
  diffLines(old, now).map(
    (l) => `${l.kind === 'same' ? ' ' : l.kind === 'add' ? '+' : '-'}${l.text}`,
  );

describe('07.2 Compare: line diff', () => {
  it('finds the shortest set of changed lines', () => {
    expect(kinds('a\nb\nc\n', 'a\nB\nc\n')).toEqual([' a', '-b', '+B', ' c']);
    expect(kinds('a\nb\nc\nd', 'a\nc\nd\ne')).toEqual([' a', '-b', ' c', ' d', '+e']);
    expect(kinds('', 'x\ny\n')).toEqual(['+x', '+y']);
    expect(kinds('x\r\ny\r\n', 'x\ny\n')).toEqual([' x', ' y']);
    // Myers on a middle with several edits keeps the common lines.
    expect(kinds('1\n2\n3\n4\n5\n6', '1\n3\n4\nX\n6\n7')).toEqual([
      ' 1',
      '-2',
      ' 3',
      ' 4',
      '-5',
      '+X',
      ' 6',
      '+7',
    ]);
    expect(splitLines('a\n')).toEqual(['a']);
    expect(diffStats(diffLines('a\nb', 'a\nc\nd'))).toEqual({ added: 2, deleted: 1 });
  });

  it('gives up on alignment past the edit limit and shows the middle as replaced', () => {
    const lines = diffLines('a\nb\nc\nz', 'a\nx\ny\nz', 1);
    expect(lines.map((l) => l.kind)).toEqual(['same', 'del', 'del', 'add', 'add', 'same']);
  });

  it('groups changes into hunks with three lines of context', () => {
    const old = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
    const now = [...old];
    now[4] = 'changed 5';
    now[24] = 'changed 25';
    const hunks = diffHunks(diffLines(old.join('\n'), now.join('\n')));
    expect(hunks).toHaveLength(2);
    expect(hunks[0]).toMatchObject({ oldStart: 2, oldLines: 7, newStart: 2, newLines: 7 });
    expect(hunks[0]!.lines.map((l) => l.text)).toEqual([
      'line 2',
      'line 3',
      'line 4',
      'line 5',
      'changed 5',
      'line 6',
      'line 7',
      'line 8',
    ]);
    expect(hunks[1]).toMatchObject({ oldStart: 22, newStart: 22 });
    // Close changes share one hunk.
    now[8] = 'changed 9';
    expect(diffHunks(diffLines(old.join('\n'), now.join('\n')))).toHaveLength(2);
    expect(diffHunks(diffLines('a', 'a'))).toEqual([]);
  });
});

const HOME = `${SAMPLE_PROJECT_ROOT}/screens/home.screen.json`;

async function openWithAutosave(docs: Record<string, string>) {
  const platform = new MemoryPlatform({
    files: {
      ...SAMPLE_PROJECT_FILES,
      [`${SAMPLE_PROJECT_ROOT}/${AUTOSAVE_PATH}`]: JSON.stringify({ savedAtMs: 5000, docs }),
    },
    now: () => 1000,
  });
  render(<App platform={platform} sampleRoot={SAMPLE_PROJECT_ROOT} />);
  openSample();
  return screen.findByRole('dialog', { name: 'Restore unsaved changes?' });
}

describe('07.2 autosave recovery: Compare (memory platform)', () => {
  it('compares each autosaved document with its file on disk, then restores', async () => {
    const disk = SAMPLE_PROJECT_FILES[HOME]!;
    const autosaved = disk.replace('"name": "Home"', '"name": "Home (edited)"');
    expect(autosaved).not.toBe(disk);
    const dialog = await openWithAutosave({
      'screens/home.screen.json': autosaved,
      'screens/extra.screen.json': '{\n  "id": "scr_extra",\n}\n',
    });
    expect(within(dialog).getByRole('button', { name: 'Restore' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Discard' })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Compare' }));

    // A document with no file on disk shows as wholly new (listed first: candidates sort by path).
    const extra = within(dialog).getByRole('region', {
      name: 'Changes in screens/extra.screen.json',
    });
    expect(within(extra).getByText(/the whole document is new/)).toBeTruthy();
    expect(
      within(extra)
        .getAllByRole('row')
        .filter((r) => r.className === 'diff-add'),
    ).toHaveLength(3);

    fireEvent.click(within(dialog).getByRole('button', { name: 'screens/home.screen.json' }));
    const homeDiff = within(dialog).getByRole('region', {
      name: 'Changes in screens/home.screen.json',
    });
    const rows = within(homeDiff).getAllByRole('row');
    expect(rows[0]!.textContent).toMatch(/^@@ −\d+,\d+ \+\d+,\d+ @@$/);
    const changed = rows.filter((r) => r.className !== 'diff-same' && r.className !== 'diff-hunk');
    expect(changed.map((r) => r.className)).toEqual(['diff-del', 'diff-add']);
    expect(changed[0]!.textContent).toContain('"name": "Home"');
    expect(changed[1]!.textContent).toContain('"name": "Home (edited)"');
    expect(within(dialog).getAllByText('+1').length).toBeGreaterThan(0);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Hide comparison' }));
    expect(within(dialog).queryByRole('region')).toBeNull();
    // The new file is broken: Restore says so, and nothing is lost while the question is open.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore' }));
    await waitFor(() =>
      expect(useEditor.getState().toasts.map((t) => t.text)).toContainEqual(
        expect.stringMatching(/^screens\/extra\.screen\.json cannot be restored: /),
      ),
    );
    expect(screen.getByRole('dialog', { name: 'Restore unsaved changes?' })).toBeTruthy();
    fireEvent.click(
      within(dialog).getByRole('checkbox', { name: 'Restore screens/extra.screen.json' }),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Restore unsaved changes?' })).toBeNull(),
    );
    const store = useEditor.getState().session!.store;
    expect(store.getDoc('scr_home')!.data.name).toBe('Home (edited)');
  });
});
