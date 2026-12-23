/**
 * Escape in the text fields of the panels (07 § 7.6): what was typed is dropped, the project stays
 * as it was, and no undo step is left behind. Goes through every field that the panels show for
 * the Drive Demo, one document and one node type after the other.
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { AssetsPanel } from '../assets/AssetsPanel';
import { useAssetPanel } from '../assets/asset-store';
import { DRIVE_DEMO_FILES, DRIVE_DEMO_ROOT } from '../platform/drive-demo';
import { MemoryPlatform } from '../platform/memory';
import { rootNode, type NodeData } from '../project/nodes';
import { ProjectSession } from '../project/session';
import { EditorController } from '../shell/editor-controller';
import * as M from '../shell/model-commands';
import { useDataSelection } from '../state/data-selection';
import { useEditor } from '../state/editor-store';
import { useTimeline } from '../state/timeline-store';
import { closeController } from './behavior-fixture';
import { DataPanel } from './DataPanel';
import { Inspector } from './Inspector';
import { StatesPanel } from './StatesPanel';
import { StringTable } from './StringTable';
import { TimelinePanel } from './TimelinePanel';
import { TokenEditor } from './TokenEditor';
import { TriggersPanel } from './TriggersPanel';

let c: EditorController | null = null;

afterEach(() => {
  cleanup();
  useAssetPanel.getState().reset();
  useDataSelection.getState().select(null);
  useTimeline.getState().reset();
  closeController(c);
  c = null;
});

async function openDemo(): Promise<EditorController> {
  const { session } = await ProjectSession.open(
    new MemoryPlatform({ files: DRIVE_DEMO_FILES }),
    DRIVE_DEMO_ROOT,
    M.modelApi,
    { autosaveIntervalMs: null },
  );
  useEditor.getState().setSession(session);
  c = new EditorController(session, () => {});
  return c;
}

/** The fields that take typed text. */
const FIELDS = 'input:not([type]), input[type="text"], input[type="number"], textarea';
const fieldsIn = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(FIELDS)].filter(
    (f) => !f.disabled && !f.readOnly,
  );
const nameOf = (f: HTMLElement) =>
  f.getAttribute('aria-label') ?? f.closest('label')?.textContent ?? f.outerHTML;

/** Types in each field and presses Escape; gives the names of those that changed the project. */
function changedByEscape(controller: EditorController, view: ReactElement): string[] {
  const { container, unmount } = render(view);
  const steps = () => controller.session.store.history().applied;
  const start = steps();
  const changed: string[] = [];
  const count = fieldsIn(container).length;
  for (let i = 0; i < count; i++) {
    const field = fieldsIn(container)[i];
    if (field === undefined) break;
    const name = nameOf(field);
    act(() => field.focus());
    fireEvent.change(field, { target: { value: field.value === '7' ? '8' : '7' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    // In an expression the first one closes the list of names.
    fireEvent.keyDown(field, { key: 'Escape' });
    act(() => field.blur());
    if (steps() === start) continue;
    changed.push(name);
    act(() => {
      while (steps() > start) controller.undo();
    });
  }
  unmount();
  return changed;
}

/** The rows of the Data panel: each source and each of its fields. */
function dataRows(controller: EditorController): string[] {
  return controller.session.store.listDocs('data').flatMap((doc) => {
    const source = `data.${String(doc.data.name)}`;
    return [source, ...Object.keys(doc.data['fields'] as object).map((f) => `${source}.${f}`)];
  });
}

/** The first node of each type in a document. */
function oneOfEach(root: NodeData | null): NodeData[] {
  const out = new Map<string, NodeData>();
  const visit = (n: NodeData) => {
    if (!out.has(n.type)) out.set(n.type, n);
    for (const child of n.children ?? []) visit(child);
  };
  if (root) visit(root);
  return [...out.values()];
}

describe('07.6 Escape drops what was typed', () => {
  it('in the tables of tokens, strings, data and assets', async () => {
    const controller = await openDemo();
    expect(changedByEscape(controller, <TokenEditor actions={controller} />)).toEqual([]);
    expect(changedByEscape(controller, <StringTable actions={controller} />)).toEqual([]);
    for (const row of [null, ...dataRows(controller)]) {
      act(() => useDataSelection.getState().select(row));
      expect(changedByEscape(controller, <DataPanel actions={controller} />)).toEqual([]);
    }
    for (const asset of controller.session.store.listDocs('asset')) {
      act(() => useAssetPanel.getState().select(asset.id));
      expect(changedByEscape(controller, <AssetsPanel actions={controller.assets} />)).toEqual([]);
    }
  });

  it.each(['screen', 'component', 'scene3d'] as const)(
    'in the Inspector, Triggers, States and Timeline of each %s',
    async (kind) => {
      const controller = await openDemo();
      const docs = controller.session.store.listDocs(kind);
      expect(docs.length).toBeGreaterThan(0);
      const seen = new Set<string>();
      const changed: string[] = [];
      for (const doc of docs) {
        act(() => useEditor.setState({ activeDocId: doc.id }));
        // Nothing selected shows the document itself.
        const nodes = [null, ...oneOfEach(rootNode(doc)).filter((n) => !seen.has(n.type))];
        for (const node of nodes) {
          if (node) seen.add(node.type);
          act(() => useEditor.getState().setSelection(doc.id, node ? [node.id] : []));
          const fields = changedByEscape(
            controller,
            <>
              <Inspector actions={controller} />
              <TriggersPanel actions={controller} />
              {node === null && <StatesPanel actions={controller} />}
              {node === null && <TimelinePanel actions={controller} />}
            </>,
          );
          for (const f of fields) changed.push(`${doc.id} ${node?.type ?? 'document'}: ${f}`);
        }
      }
      expect(changed).toEqual([]);
    },
    60_000,
  );
});
