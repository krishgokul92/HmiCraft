/**
 * Editor P1 2D (07 § 7.3, 07 § 7.6, 07 § 7.16): Inspector fields for path data, viewBox, shadow,
 * isolate and virtualize; the string table's font fallback row; the Path tool and point editing
 * through the canvas controller.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CanvasController, type CanvasContext, type Transient } from '../canvas/controller';
import type { CanvasEngine } from '../canvas/engine';
import type { NodeData } from '../project/nodes';
import type { ProjectSession } from '../project/session';
import { useEditor, type Tool } from '../state/editor-store';
import { editStarts } from '../state/recording';
import { Inspector, type InspectorActions } from './Inspector';
import { StringTable, type StringActions } from './StringTable';
import { NEW_SHADOW, parseViewBox } from './VectorFields';

const DOC = 'scr_a';

function setupInspector(selection: string[]) {
  const docs = [
    {
      id: DOC,
      kind: 'screen',
      path: 'screens/a.screen.json',
      data: {
        name: 'A',
        root: {
          id: 'n_root',
          type: 'group',
          name: 'root',
          children: [
            {
              id: 'n_path',
              type: 'path',
              name: 'path',
              props: { d: 'M0 0 L10 10', viewBox: [0, 0, 10, 10] },
            },
            { id: 'n_rect', type: 'rect', name: 'rect' },
            { id: 'n_list', type: 'repeater', name: 'list', template: 'cmp_row' },
          ],
        },
      },
    },
  ];
  const session = {
    store: {
      readOnly: false,
      getDoc: (id: string) => docs.find((d) => d.id === id),
      listDocs: (kind?: string) => docs.filter((d) => !kind || d.kind === kind),
    },
  } as unknown as ProjectSession;
  useEditor.setState({
    session,
    activeDocId: DOC,
    revision: 0,
    pinned: {},
    docViews: { [DOC]: { view: null, selection, scope: null } },
  });
  const actions = {
    setProps: vi.fn(),
    breakCoalescing: vi.fn(),
    renameNode: vi.fn(),
    setNodeField: vi.fn(),
    setParam: vi.fn(),
    openDoc: vi.fn(),
    componentParams: vi.fn(() => ({})),
    components: () => [],
    imageAssets: () => [],
    setBehavior: vi.fn(),
    exposeAsParam: vi.fn(),
    valueKindSources: () => ({
      tokensFor: () => [],
      stringKeys: () => [],
      addStringKey: vi.fn(),
      checkBinding: () => [],
    }),
  };
  render(<Inspector actions={actions as unknown as InspectorActions} />);
  return { actions };
}

afterEach(() => {
  cleanup();
  useEditor.setState({ session: null, activeDocId: null, docViews: {}, revision: 0 });
});

describe('07.6 Inspector: P1 2D props', () => {
  it('edits path data (with its syntax check) and the viewBox', () => {
    const { actions } = setupInspector(['n_path']);
    const d = screen.getByLabelText('d') as HTMLTextAreaElement;
    fireEvent.focus(d);
    fireEvent.change(d, { target: { value: 'M0 0 L10' } });
    fireEvent.blur(d);
    expect(actions.setProps).toHaveBeenLastCalledWith(
      DOC,
      [{ nodeId: 'n_path', prop: 'd', value: 'M0 0 L10' }],
      'Change d',
      expect.any(String),
    );
    const vb = screen.getByLabelText('viewBox') as HTMLInputElement;
    expect(vb.value).toBe('0 0 10 10');
    fireEvent.focus(vb);
    fireEvent.change(vb, { target: { value: '' } });
    fireEvent.blur(vb);
    // Empty = null = the bounds of d: the prop is removed.
    expect(actions.setProps).toHaveBeenLastCalledWith(
      DOC,
      [{ nodeId: 'n_path', prop: 'viewBox', value: undefined }],
      'Change viewBox',
      expect.any(String),
    );
    expect(screen.getByLabelText('lineJoin')).toBeTruthy();
    expect(screen.getByLabelText('trimEnd')).toBeTruthy();
    expect(screen.getByLabelText('isolate')).toBeTruthy();
    expect(parseViewBox('0 0 0 5')).toBeUndefined();
    expect(parseViewBox('1, 2, 3, 4')).toEqual([1, 2, 3, 4]);
  });

  it('adds a rect shadow; isolate and virtualize are checkboxes', () => {
    const { actions } = setupInspector(['n_rect']);
    const shadowRow = screen.getByText('shadow').closest('label') as HTMLElement;
    fireEvent.click(within(shadowRow).getByText('Add'));
    expect(actions.setProps).toHaveBeenLastCalledWith(
      DOC,
      [{ nodeId: 'n_rect', prop: 'shadow', value: NEW_SHADOW }],
      'Change shadow',
      expect.any(String),
    );
    fireEvent.click(screen.getByLabelText('isolate'));
    expect(actions.setProps).toHaveBeenLastCalledWith(
      DOC,
      [{ nodeId: 'n_rect', prop: 'isolate', value: true }],
      'Change isolate',
      expect.any(String),
    );
    // 02 § 2.6.1: light. Every 2D node has it.
    for (const prop of ['glow', 'glowStrength', 'blur'])
      expect(screen.getByLabelText(prop)).toBeTruthy();
    expect(screen.getByText('glowColor')).toBeTruthy();
    cleanup();
    const list = setupInspector(['n_list']);
    fireEvent.click(screen.getByLabelText('virtualize'));
    expect(list.actions.setProps).toHaveBeenLastCalledWith(
      DOC,
      [{ nodeId: 'n_list', prop: 'virtualize', value: true }],
      'Change virtualize',
      expect.any(String),
    );
  });
});

describe('07.16 string table: per-locale font fallback (P1)', () => {
  it('edits the fallback families of a locale', () => {
    useEditor.setState({ session: { store: { readOnly: false } } as unknown as ProjectSession });
    const setFontFallback = vi.fn();
    const actions: StringActions = {
      locales: () => ['en-US', 'ja-JP'],
      defaultLocale: () => 'en-US',
      strings: () => ({}),
      setString: vi.fn(),
      addStringKey: vi.fn(),
      renameStringKey: vi.fn(),
      deleteStringKey: vi.fn(),
      fontFallback: (l) => (l === 'ja-JP' ? ['Noto Sans JP'] : []),
      setFontFallback,
    };
    render(<StringTable actions={actions} />);
    const ja = screen.getByLabelText('Font fallback for ja-JP') as HTMLInputElement;
    expect(ja.value).toBe('Noto Sans JP');
    fireEvent.focus(ja);
    fireEvent.change(ja, { target: { value: 'Noto Sans JP, , Noto Emoji ' } });
    fireEvent.blur(ja);
    expect(setFontFallback).toHaveBeenCalledWith('ja-JP', ['Noto Sans JP', 'Noto Emoji']);
  });
});

describe('07.3 Path tool and point editing (P1)', () => {
  function controller(doc: NodeData, selection: string[] = []) {
    let tool: Tool = 'path';
    let sel = selection;
    const transients: Transient[] = [];
    const inserted: { parentId: string; node: NodeData }[] = [];
    const setProps = vi.fn();
    const engine = {
      worldMatrix: (id: string) => (id === 'n_p' ? [2, 0, 0, 2, 100, 100] : [1, 0, 0, 1, 0, 0]),
      layoutBox: (id: string) => (id === 'n_p' ? { x: 0, y: 0, width: 50, height: 50 } : null),
      pick: () => [],
      viewportSize: () => ({ width: 800, height: 600 }),
    } as unknown as CanvasEngine;
    const ctx = {
      engine,
      doc: () => doc,
      guides: () => ({ x: [], y: [] }),
      getView: () => ({ scale: 1, x: 0, y: 0 }),
      setView: vi.fn(),
      selection: () => sel,
      setSelection: (ids: readonly string[]) => {
        sel = [...ids];
      },
      scope: () => null,
      setScope: vi.fn(),
      tool: () => tool,
      setTool: (t: Tool) => {
        tool = t;
      },
      snapping: () => false,
      grid: () => null,
      starts: () => editStarts(undefined, { key: null, state: null }, () => undefined),
      actions: {
        setProps,
        insertNode: (parentId: string, node: NodeData) => inserted.push({ parentId, node }),
        breakCoalescing: vi.fn(),
        newNodeId: () => 'n_new',
      },
      onTransient: (t: Transient) => transients.push(t),
      pickImage: async () => null,
      openDoc: vi.fn(),
      editText: vi.fn(),
    } as unknown as CanvasContext;
    return {
      c: new CanvasController(ctx),
      inserted,
      transients,
      setProps,
      tool: () => tool,
      sel: () => sel,
    };
  }
  const at = (x: number, y: number, target: object = { kind: 'canvas' }) => ({
    screen: [x, y] as const,
    button: 0,
    shift: false,
    alt: false,
    ctrl: false,
    target: target as { kind: 'canvas' },
  });
  const root: NodeData = { id: 'n_root', type: 'group', name: 'root', children: [] };

  it('clicks add corners, a drag pulls out a curve, Enter finishes an open path', () => {
    const t = controller(root);
    t.c.pointerDown(at(10, 10));
    t.c.pointerUp(at(10, 10));
    t.c.pointerDown(at(50, 10));
    t.c.pointerMove(at(60, 30)); // drag: handles of the second anchor
    t.c.pointerUp(at(60, 30));
    t.c.pointerMove(at(90, 10)); // rubber band
    expect(t.transients.at(-1)?.pathDraft?.commands.at(-1)?.op).toBe('C');
    t.c.pointerDown(at(90, 10));
    t.c.pointerUp(at(90, 10));
    expect(t.c.pathKey('Enter')).toBe(true);
    expect(t.inserted).toHaveLength(1);
    const { node, parentId } = t.inserted[0]!;
    expect(parentId).toBe('n_root');
    expect(node).toMatchObject({
      type: 'path',
      name: 'path',
      props: { fill: null, stroke: '#000000FF' },
    });
    // The dragged anchor curves both segments around it (its handles mirror).
    expect(node.props?.['d']).toBe('M0 9C0 9 30 -11 40 9C50 29 80 9 80 9');
    expect(node.props).toMatchObject({ x: 10, y: 1, width: 80, height: 18 });
    expect(t.tool()).toBe('select');
    expect(t.sel()).toEqual(['n_new']);
    expect(t.c.pathKey('Enter')).toBe(false);
  });

  it('clicking the first anchor closes the path; Backspace removes the last anchor', () => {
    const t = controller(root);
    for (const [x, y] of [
      [0, 0],
      [40, 0],
      [99, 99],
    ] as const) {
      t.c.pointerDown(at(x, y));
      t.c.pointerUp(at(x, y));
    }
    expect(t.c.pathKey('Backspace')).toBe(true);
    t.c.pointerDown(at(0, 40));
    t.c.pointerUp(at(0, 40));
    t.c.pointerDown(at(3, 2)); // within 8 px of the first anchor
    expect(t.inserted[0]?.node.props).toMatchObject({
      x: 0,
      y: 0,
      width: 40,
      height: 40,
      d: 'M0 0L40 0L0 40Z',
      fill: '#D9D9D9FF',
    });
  });

  it('drags an anchor of the selected path, in its box space', () => {
    const doc: NodeData = {
      id: 'n_root',
      type: 'group',
      name: 'root',
      children: [
        {
          id: 'n_p',
          type: 'path',
          name: 'p',
          props: { d: 'M0 0 L10 10', viewBox: [0, 0, 10, 10] },
        },
      ],
    };
    const t = controller(doc, ['n_p']);
    t.c.pointerDown(at(120, 120, { kind: 'pathPoint', index: 1 }));
    // 20 screen px = 10 box px (world scale 2) = 2 viewBox units (50 px box / 10 units).
    t.c.pointerMove(at(140, 120));
    expect(t.setProps).toHaveBeenLastCalledWith(
      [{ nodeId: 'n_p', prop: 'd', value: 'M0 0L12 10' }],
      'Move path point',
      expect.any(String),
    );
    t.c.pointerUp(at(140, 120));
  });
});
