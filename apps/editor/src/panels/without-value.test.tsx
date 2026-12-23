/**
 * What a binding shows while it has no value (05 § 5.2), from the project to the Inspector: a
 * field that is bound does not keep the number that was drawn (07 § 7.6). Uses the Drive Demo.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { DRIVE_DEMO_FILES, DRIVE_DEMO_ROOT } from '../platform/drive-demo';
import { MemoryPlatform } from '../platform/memory';
import { findNode, rootNode, type NodeData } from '../project/nodes';
import { ProjectSession } from '../project/session';
import { EditorController } from '../shell/editor-controller';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import { Inspector } from './Inspector';

let c: EditorController;

afterEach(() => {
  cleanup();
  c.dispose();
  useEditor.getState().setSession(null);
  useEditor.setState({ activeDocId: null });
});

async function select(docId: string, nodeId: string): Promise<() => NodeData> {
  const { session } = await ProjectSession.open(
    new MemoryPlatform({ files: DRIVE_DEMO_FILES }),
    DRIVE_DEMO_ROOT,
    M.modelApi,
    { autosaveIntervalMs: null },
  );
  useEditor.getState().setSession(session);
  c = new EditorController(session, () => {});
  useEditor.setState({ activeDocId: docId });
  useEditor.getState().setSelection(docId, [nodeId]);
  render(<Inspector actions={c} />);
  return () => findNode(rootNode(c.store.getDoc(docId)), nodeId)!.node;
}

/** Binds a row of the Inspector; the field "Without a value" reads this before Enter. */
function bind(row: string, source: string): string {
  const badge = screen
    .getByText(row, { selector: '.prop-row *' })
    .closest('.prop-row')!
    .querySelector<HTMLElement>('.kind-badge')!;
  fireEvent.click(badge);
  fireEvent.click(screen.getByRole('menuitem', { name: 'ƒ Binding…' }));
  const box = screen.getByRole('textbox', { name: 'Binding expression' });
  fireEvent.change(box, { target: { value: source } });
  const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Without a value' });
  const shown = field.value;
  act(() => void fireEvent.keyDown(field, { key: 'Enter' }));
  return shown;
}

describe('07.6 binding a drawn number to a live value', () => {
  it('a text shows dashes, with what stands around the number', async () => {
    const node = await select('scr_home', 'n_gearD');
    expect(node().props?.['text']).toBe('D');
    expect(bind('text', "round(data.vehicle.speed) + ' km/h'")).toBe('-- km/h');
    expect(node().props?.['text']).toEqual({
      $bind: "round(data.vehicle.speed) + ' km/h'",
      fallback: '-- km/h',
    });
    // The gear is a plain field: it always has a value, and the letter stays.
    act(() => c.store.undo());
    expect(bind('text', 'data.vehicle.gear')).toBe('D');
    expect(node().props?.['text']).toEqual({ $bind: 'data.vehicle.gear', fallback: 'D' });
  });

  it('a param passes on that there is no value', async () => {
    const node = await select('scr_home', 'n_gauge');
    act(() => c.setParam('scr_home', 'n_gauge', 'params', 'value', 88));
    expect(bind('value', 'data.vehicle.speed')).toBe('');
    expect((node().params as Record<string, unknown>)['value']).toEqual({
      $bind: 'data.vehicle.speed',
    });
  });
});
