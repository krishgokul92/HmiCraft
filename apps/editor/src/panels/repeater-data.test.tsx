/**
 * A repeater's list data (02 § 2.6.11) authored from the Data panel's fields: the Inspector's
 * List data picker binds `items` to a list field, and item params see `item` (typed from the
 * list) and `index` when they are bound (06 § 6.4). Uses the golden demo's documents.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DRIVE_DEMO_FILES, DRIVE_DEMO_ROOT } from '../platform/drive-demo';
import { MemoryPlatform } from '../platform/memory';
import { findNode, rootNode, type NodeData } from '../project/nodes';
import { ProjectSession } from '../project/session';
import {
  dataSourceUsers,
  freeDataSourceName,
  listDataPaths,
  repeaterItemType,
} from '../shell/data-scope';
import { EditorController } from '../shell/editor-controller';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import { RepeaterSection, type ParamsActions } from './ParamsSection';

let controller: EditorController | null = null;

afterEach(() => {
  cleanup();
  controller?.dispose();
  controller = null;
  useEditor.getState().setSession(null);
  useEditor.setState({ activeDocId: null });
});

async function openDemo(): Promise<EditorController> {
  const platform = new MemoryPlatform({ files: DRIVE_DEMO_FILES });
  const { session } = await ProjectSession.open(platform, DRIVE_DEMO_ROOT, M.modelApi, {
    autosaveIntervalMs: null,
  });
  useEditor.getState().setSession(session);
  controller = new EditorController(session, () => {});
  useEditor.setState({ activeDocId: 'scr_library' });
  return controller;
}

const listNode = (c: EditorController): NodeData =>
  findNode(rootNode(c.store.getDoc('scr_library')), 'n_list')!.node;

describe('02.6.11 repeater list data', () => {
  it('lists the list fields and types `item` from the bound list', async () => {
    const c = await openDemo();
    expect(listDataPaths(c.store)).toEqual([{ path: 'data.media.tracks', count: 30 }]);
    expect(c.listDataPaths()).toEqual(listDataPaths(c.store));
    expect(repeaterItemType(c.store, 'scr_library', 'n_list')).toEqual({
      kind: 'object',
      fields: {
        id: { kind: 'string' },
        title: { kind: 'string' },
        artist: { kind: 'string' },
        durationMs: { kind: 'number' },
        duration: { kind: 'string' },
      },
    });
    // Items that are not a plain data path give an untyped item.
    expect(repeaterItemType(c.store, 'scr_library', 'n_root')).toEqual({ kind: 'any' });
  });

  it('06.4 item params bound to item.* check against the item type, not "unknown name"', async () => {
    const c = await openDemo();
    const plain = c.valueKindSources().checkBinding('item.title', 'string');
    expect(plain.join()).toMatch(/Unknown name 'item'/);
    const sources = c.itemValueKindSources('scr_library', 'n_list');
    expect(sources.checkBinding('item.title', 'string')).toEqual([]);
    expect(sources.checkBinding('index == data.media.currentIndex', 'boolean')).toEqual([]);
    const done = sources.bindingServices!('string').complete('item.', 5);
    expect(done?.items.map((i) => i.label)).toEqual(
      expect.arrayContaining(['id', 'title', 'artist', 'durationMs', 'duration']),
    );
  });

  it('the List data picker binds items to a list field in one undo step', async () => {
    const c = await openDemo();
    // Start from a repeater whose items are a literal list.
    c.store.apply(
      M.setProps('scr_library', [{ nodeId: 'n_list', prop: 'items', value: [] }], 'Reset items'),
    );
    const actions: ParamsActions = {
      components: () => c.components(),
      componentParams: (id) => c.componentParams(id),
      setNodeField: vi.fn(),
      setParam: vi.fn(),
      imageAssets: () => [],
      valueKindSources: () => c.valueKindSources(),
      openDoc: vi.fn(),
      listDataPaths: () => c.listDataPaths(),
      setRepeaterItems: (d, n, items) => c.setRepeaterItems(d, n, items),
      itemValueKindSources: (d, n) => c.itemValueKindSources(d, n),
    };
    const { rerender } = render(
      <RepeaterSection docId="scr_library" node={listNode(c)} readOnly={false} actions={actions} />,
    );
    const picker = screen.getByRole<HTMLSelectElement>('combobox', { name: 'List data' });
    expect(picker.value).toBe('');
    expect([...picker.options].map((o) => o.textContent)).toEqual([
      '(choose a list)',
      'data.media.tracks (30 items)',
    ]);
    const before = c.store.history().applied;
    fireEvent.change(picker, { target: { value: 'data.media.tracks' } });
    expect(listNode(c).props?.['items']).toEqual({ $bind: 'data.media.tracks', fallback: [] });
    expect(c.store.history().applied).toBe(before + 1);
    rerender(
      <RepeaterSection docId="scr_library" node={listNode(c)} readOnly={false} actions={actions} />,
    );
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'List data' }).value).toBe(
      'data.media.tracks',
    );
    // Another expression shows as such, and is kept until a list is chosen.
    c.store.apply(
      M.setProps(
        'scr_library',
        [{ nodeId: 'n_list', prop: 'items', value: { $bind: 'slice(data.media.tracks, 0, 5)' } }],
        'Bind items',
      ),
    );
    rerender(
      <RepeaterSection docId="scr_library" node={listNode(c)} readOnly={false} actions={actions} />,
    );
    expect(screen.getByRole('option', { name: 'ƒ slice(data.media.tracks, 0, 5)' })).toBeTruthy();
  });

  it('07.12 finds the documents that read a data source; names new sources', async () => {
    const c = await openDemo();
    const users = dataSourceUsers(c.store, 'media');
    expect(users).toEqual(expect.arrayContaining(['Library', 'Now Playing']));
    expect(users).not.toContain('Vehicle');
    expect(freeDataSourceName(c.store)).toBe('data');
    expect(freeDataSourceName(c.store, 'media')).toBe('media2');
  });
});
