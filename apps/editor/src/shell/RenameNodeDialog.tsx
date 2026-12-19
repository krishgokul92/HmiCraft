/**
 * Rename node… (F2, P1 refactoring, 01 § 1.6): a new name for the selected node, with a preview
 * of the expressions that read it by name (`nodes.<name>`, 06 § 6.4) and will follow it. Renaming
 * in Layers or the Inspector does the same without the preview.
 */
import { useEffect, useState } from 'react';

import * as M from './model-commands';
import { findNode, rootNode } from '../project/nodes';
import { docView, useEditor } from '../state/editor-store';
import { useUiRequests } from '../state/ui-requests';
import '../ui/binding-presets.css';

export interface RenameNodeActions {
  renameNode(
    docId: string,
    nodeId: string,
    name: string,
    opts?: { updateReferences?: boolean },
  ): void;
}

/** The single selected node of the active 2D or 3D document, if renaming it is possible. */
export function renameTarget(): { docId: string; nodeId: string } | null {
  const st = useEditor.getState();
  const docId = st.activeDocId;
  const store = st.session?.store;
  if (!docId || !store || store.readOnly) return null;
  const sel = docView(st, docId).selection;
  if (sel.length !== 1) return null;
  const nodeId = sel[0]!;
  return findNode(rootNode(store.getDoc(docId)), nodeId) ? { docId, nodeId } : null;
}

function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return (
    !!el &&
    (el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      el.tagName === 'SELECT' ||
      el.isContentEditable)
  );
}

const MAX_SHOWN = 50;

export function RenameNodeDialog({ actions }: { actions: RenameNodeActions }) {
  const request = useUiRequests((s) => s.rename);
  const session = useEditor((s) => s.session);

  // F2 opens the dialog for the selected node (07 § 7.18 lists the command in the palette).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F2' || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      const target = renameTarget();
      if (!target) return;
      e.preventDefault();
      useUiRequests.getState().openRename(target);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const store = session?.store;
  const node =
    request && store ? findNode(rootNode(store.getDoc(request.docId)), request.nodeId)?.node : null;
  if (!request || !store || !node) return null;
  return (
    <RenameForm
      key={`${request.docId}/${request.nodeId}`}
      docId={request.docId}
      nodeId={request.nodeId}
      current={node.name}
      actions={actions}
    />
  );
}

function RenameForm({
  docId,
  nodeId,
  current,
  actions,
}: {
  docId: string;
  nodeId: string;
  current: string;
  actions: RenameNodeActions;
}) {
  const [name, setName] = useState(current);
  const [update, setUpdate] = useState(true);
  const store = useEditor.getState().session?.store;
  const close = () => useUiRequests.getState().closeRename();
  const valid = M.isIdentifier(name);
  let preview: M.NodeRenamePreview | null = null;
  if (store && valid) {
    try {
      preview = M.previewNodeRename(store, docId, nodeId, name);
    } catch {
      preview = null;
    }
  }
  const refs = preview?.references ?? [];
  const unchanged = name === current;
  const submit = () => {
    if (!valid || unchanged) return;
    actions.renameNode(docId, nodeId, name, { updateReferences: update });
    close();
  };

  return (
    <div className="modal-backdrop">
      <form
        className="modal rename-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rename-title"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            close();
          }
        }}
      >
        <h2 id="rename-title">Rename node</h2>
        <label className="preset-field">
          <span>Name</span>
          <input
            autoFocus
            aria-label="Node name"
            value={name}
            spellCheck={false}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {!valid && (
          <p className="error small">
            Use letters, digits and _, and don’t start with a digit (used in expressions as
            nodes.&lt;name&gt;).
          </p>
        )}
        {preview && preview.name !== name && (
          <p className="muted small">
            Another node is called {name}; this one becomes <code>{preview.name}</code>.
          </p>
        )}
        {preview?.shared && (
          <p className="muted small">
            Another node is also called {preview.from}: expressions keep reading that one.
          </p>
        )}
        {valid && !unchanged && !preview?.shared && (
          <>
            <label className="preset-check">
              <input
                type="checkbox"
                checked={update && refs.length > 0}
                disabled={refs.length === 0}
                onChange={(e) => setUpdate(e.target.checked)}
              />{' '}
              {refs.length === 0
                ? 'No expression reads this node by name'
                : `Update ${refs.length} expression${refs.length === 1 ? '' : 's'} that read nodes.${current}`}
            </label>
            {refs.length > 0 && (
              <ul className="rename-refs" aria-label="Affected expressions">
                {refs.slice(0, MAX_SHOWN).map((r) => (
                  <li key={r.pointer}>
                    <span className="muted">{r.where}</span>
                    <code className="before">{r.before}</code>
                    <code>{update ? r.after : r.before}</code>
                  </li>
                ))}
                {refs.length > MAX_SHOWN && (
                  <li className="muted">…and {refs.length - MAX_SHOWN} more</li>
                )}
              </ul>
            )}
          </>
        )}
        <div className="modal-actions">
          <button type="submit" disabled={!valid || unchanged}>
            Rename
          </button>
          <button type="button" className="secondary" onClick={close}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
