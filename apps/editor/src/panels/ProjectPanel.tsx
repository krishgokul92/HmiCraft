/**
 * Project panel (07 § 7.12): documents grouped by kind. Click opens screens and components in a
 * tab. Actions: new screen/component, rename, duplicate, delete, set as start screen, import
 * assets, reveal in the file manager. New items and Rename (also a double click) edit the name in
 * place: Enter keeps it, Escape leaves the name as it was.
 */
import type { Doc, DocKind } from '@hmicraft/model';
import { LIBRARY_SCENES, type LibraryScene } from '@hmicraft/std-library';
import { useEffect, useRef, useState } from 'react';

import { ASSET_DRAG_TYPE } from '../assets/asset-controller';
import { DOC_DRAG_TYPE } from '../canvas/registry';
import { useDocRename } from '../state/doc-rename';
import { useEditor } from '../state/editor-store';
import { docFolder } from '../shell/project-resources';

export interface ProjectActions {
  openDoc(docId: string): void;
  newDocument(kind: 'screen' | 'component' | 'scene3d' | 'data'): void;
  /** Shows a data source in the Data panel (07 § 7.10). */
  openDataSource?(docId: string): void;
  /** Starts editing a document's name in place (`useDocRename`). */
  renameDocument(docId: string): void;
  /** The name typed in place; returns why it cannot be used, or null. */
  commitRename(docId: string, typed: string): string | null;
  duplicateDocument(docId: string): void;
  deleteDocument(docId: string): void;
  setStartScreen(docId: string): void;
  importAssets(): void;
  /** P1 (07 § 7.11): an SVG file as nodes of the active document, with its layers. */
  importSvgLayers?(): void | Promise<void>;
  /** Adds a scene of the 3D library with its models (07 § 7.13). */
  addFromLibrary?(id: LibraryScene['id']): void | Promise<void>;
  reveal(docId: string): void;
  openTokens(): void;
  /** Shows an asset in the Assets panel and its asset inspector (07 § 7.11). */
  showAsset?(assetId: string): void;
  openStrings(): void;
  /** Places a component (instance or list) or a screen (navigator node) in the active document. */
  insertDocument(kind: 'instance' | 'repeater' | 'navigator' | 'viewport3d', docId: string): void;
}

const SECTIONS: readonly { kind: DocKind; title: string }[] = [
  { kind: 'screen', title: 'Screens' },
  { kind: 'component', title: 'Components' },
  { kind: 'scene3d', title: '3D Scenes' },
  { kind: 'data', title: 'Data' },
  { kind: 'asset', title: 'Assets' },
  { kind: 'tokens', title: 'Themes' },
  { kind: 'strings', title: 'Locales' },
];

/** The subfolder of a screen or component (07 § 7.12), shown before its name. */
function folderOf(doc: Doc): string {
  if (doc.kind === 'screen') return docFolder(doc.path, 'screens');
  if (doc.kind === 'component') return docFolder(doc.path, 'components');
  return '';
}

function label(doc: Doc): string {
  const name = doc.data.name;
  if (typeof name === 'string' && name.length > 0) return name;
  if (doc.kind === 'strings') return String(doc.data.locale ?? doc.path);
  if (doc.kind === 'asset') return doc.path.replace(/^assets\//, '').replace(/\.meta\.json$/, '');
  return doc.path;
}

/** The name of a document, edited in place: selected at first, so typing replaces it. */
function NameField({
  initial,
  commit,
  cancel,
}: {
  initial: string;
  /** False when the name cannot be used (the field stays). */
  commit: (typed: string) => boolean;
  cancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    input.focus();
    input.select();
    input.scrollIntoView?.({ block: 'nearest' });
  }, []);
  const finish = (): void => {
    if (done.current) return;
    if (commit(value)) done.current = true;
  };
  return (
    <input
      ref={ref}
      className="tree-rename"
      aria-label="Name"
      value={value}
      spellCheck={false}
      onChange={(e) => setValue(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          finish();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          done.current = true;
          cancel();
        }
      }}
      onBlur={() => {
        // Leaving the field keeps what was typed, as in a file manager; a name that cannot be
        // used leaves the old one.
        if (!done.current && !commit(value)) cancel();
        done.current = true;
      }}
    />
  );
}

export function ProjectPanel({ actions }: { actions: ProjectActions }) {
  const session = useEditor((s) => s.session);
  useEditor((s) => s.revision);
  const active = useEditor((s) => s.activeDocId);
  const renaming = useDocRename((s) => s.docId);
  const stopRenaming = useDocRename((s) => s.stop);
  const [open, setOpen] = useState<ReadonlySet<DocKind>>(new Set(['screen', 'component', 'asset']));
  const [menu, setMenu] = useState<{ docId: string; x: number; y: number } | null>(null);
  /** The Import menu (07 § 7.11): files, or an SVG as layers. */
  const [importMenu, setImportMenu] = useState<{ x: number; y: number } | null>(null);
  if (!session) return null;
  const store = session.store;
  const project = store.listDocs('project')[0];
  const start = project?.data.startScreen;
  const readOnly = store.readOnly;

  return (
    <div
      className="project-panel"
      onClick={() => {
        setMenu(null);
        setImportMenu(null);
      }}
    >
      <div className="panel-toolbar">
        <button
          type="button"
          disabled={readOnly}
          onClick={() => actions.newDocument('screen')}
          title="New screen"
        >
          + Screen
        </button>
        <button
          type="button"
          disabled={readOnly}
          onClick={() => actions.newDocument('component')}
          title="New component"
        >
          + Component
        </button>
        <button
          type="button"
          disabled={readOnly}
          onClick={() => actions.newDocument('scene3d')}
          title="New 3D scene"
        >
          + 3D Scene
        </button>
        <button
          type="button"
          disabled={readOnly}
          onClick={() => actions.newDocument('data')}
          title="New data source (data.<name>): values, lists, simulated signals"
        >
          + Data
        </button>
        <span className="split-btn">
          <button
            type="button"
            disabled={readOnly}
            onClick={() => actions.importAssets()}
            title="Import images, fonts, glTF models, environments and CSV recordings"
          >
            Import…
          </button>
          {(actions.importSvgLayers ?? actions.addFromLibrary) && (
            <button
              type="button"
              className="split-toggle"
              disabled={readOnly}
              aria-label="More import options"
              aria-haspopup="menu"
              aria-expanded={importMenu !== null}
              onClick={(e) => {
                e.stopPropagation();
                setMenu(null);
                const r = e.currentTarget.getBoundingClientRect();
                setImportMenu(importMenu ? null : { x: r.left, y: r.bottom });
              }}
            >
              ▾
            </button>
          )}
        </span>
      </div>
      {importMenu && (
        <ul
          className="context-menu"
          style={{ left: importMenu.x, top: importMenu.y }}
          role="menu"
          aria-label="Import"
        >
          <li
            role="menuitem"
            onClick={() => {
              setImportMenu(null);
              actions.importAssets();
            }}
          >
            Import files…
          </li>
          {actions.importSvgLayers !== undefined && (
            <li
              role="menuitem"
              title="Puts the drawing into the open screen or component, with its groups, names, gradients and texts"
              onClick={() => {
                setImportMenu(null);
                void actions.importSvgLayers?.();
              }}
            >
              Import SVG as layers…
            </li>
          )}
          {actions.addFromLibrary !== undefined &&
            LIBRARY_SCENES.map((scene) => (
              <li
                key={scene.id}
                role="menuitem"
                title={`From the 3D library: ${scene.about}`}
                onClick={() => {
                  setImportMenu(null);
                  void actions.addFromLibrary?.(scene.id);
                }}
              >
                Add {scene.title.toLowerCase()}
              </li>
            ))}
        </ul>
      )}
      {SECTIONS.map(({ kind, title }) => {
        const docs = store.listDocs(kind);
        // A section opens while one of its items is being named.
        const isOpen = open.has(kind) || docs.some((d) => d.id === renaming);
        return (
          <div key={kind} className="tree-section">
            <button
              type="button"
              className="tree-header"
              onClick={() => {
                const next = new Set(open);
                if (next.has(kind)) next.delete(kind);
                else next.add(kind);
                setOpen(next);
              }}
            >
              {isOpen ? '▾' : '▸'} {title} <span className="count">{docs.length}</span>
            </button>
            {isOpen &&
              docs.map((d) => {
                const openable =
                  d.kind === 'screen' || d.kind === 'component' || d.kind === 'scene3d';
                const nameable =
                  !readOnly &&
                  (d.kind === 'screen' ||
                    d.kind === 'component' ||
                    d.kind === 'scene3d' ||
                    d.kind === 'data');
                const editing = renaming === d.id && nameable;
                return (
                  <div
                    key={d.id}
                    draggable={!editing && (openable || d.kind === 'asset')}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'copy';
                      // Assets drop on a canvas (images, models) or a scene tab (07 § 7.11).
                      if (d.kind === 'asset') {
                        e.dataTransfer.setData(ASSET_DRAG_TYPE, d.id);
                        return;
                      }
                      e.dataTransfer.setData(
                        DOC_DRAG_TYPE,
                        JSON.stringify({ docId: d.id, kind: d.kind, name: label(d) }),
                      );
                    }}
                    className={`tree-item ${active === d.id ? 'active' : ''} ${openable ? '' : 'muted-item'}`}
                    title={d.path}
                    onClick={() => {
                      if (openable) actions.openDoc(d.id);
                      else if (d.kind === 'tokens') actions.openTokens();
                      else if (d.kind === 'strings') actions.openStrings();
                      else if (d.kind === 'asset') actions.showAsset?.(d.id);
                      else if (d.kind === 'data') actions.openDataSource?.(d.id);
                    }}
                    onDoubleClick={() => {
                      if (nameable) actions.renameDocument(d.id);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setMenu({ docId: d.id, x: e.clientX, y: e.clientY });
                    }}
                  >
                    {folderOf(d) !== '' && <span className="muted">{folderOf(d)}/</span>}
                    {editing ? (
                      <NameField
                        key={d.id}
                        initial={label(d)}
                        commit={(typed) => {
                          const problem = actions.commitRename(d.id, typed);
                          if (problem !== null) {
                            useEditor.getState().toast(problem, 'error');
                            return false;
                          }
                          stopRenaming();
                          return true;
                        }}
                        cancel={stopRenaming}
                      />
                    ) : (
                      label(d)
                    )}
                    {d.id === start && (
                      <span className="star" title="Start screen">
                        {' '}
                        ★
                      </span>
                    )}
                    {store.dirtyDocs().includes(d.id) && <span className="dirty"> ●</span>}
                  </div>
                );
              })}
          </div>
        );
      })}
      {menu && (
        <ul className="context-menu" style={{ left: menu.x, top: menu.y }} role="menu">
          {(() => {
            const d = store.getDoc(menu.docId);
            if (!d) return null;
            const items: [string, () => void, boolean][] = [
              [
                'Open',
                () => actions.openDoc(d.id),
                d.kind === 'screen' || d.kind === 'component' || d.kind === 'scene3d',
              ],
              [
                'Insert instance',
                () => actions.insertDocument('instance', d.id),
                !readOnly && d.kind === 'component' && active !== null && active !== d.id,
              ],
              [
                'Insert as list (repeater)',
                () => actions.insertDocument('repeater', d.id),
                !readOnly && d.kind === 'component' && active !== null && active !== d.id,
              ],
              [
                'Insert as 3D viewport',
                () => actions.insertDocument('viewport3d', d.id),
                !readOnly && d.kind === 'scene3d' && active !== null && active !== d.id,
              ],
              [
                'Insert as navigator',
                () => actions.insertDocument('navigator', d.id),
                !readOnly && d.kind === 'screen' && active !== null && active !== d.id,
              ],

              [
                'Rename',
                () => actions.renameDocument(d.id),
                !readOnly &&
                  (d.kind === 'screen' ||
                    d.kind === 'component' ||
                    d.kind === 'scene3d' ||
                    d.kind === 'data'),
              ],
              [
                'Duplicate',
                () => actions.duplicateDocument(d.id),
                !readOnly &&
                  (d.kind === 'screen' ||
                    d.kind === 'component' ||
                    d.kind === 'scene3d' ||
                    d.kind === 'data'),
              ],
              [
                'Set as start screen',
                () => actions.setStartScreen(d.id),
                !readOnly && d.kind === 'screen' && d.id !== start,
              ],
              ['Delete…', () => actions.deleteDocument(d.id), !readOnly && d.kind !== 'project'],
              ['Reveal in file manager', () => actions.reveal(d.id), true],
            ];
            return items
              .filter(([, , enabled]) => enabled)
              .map(([text, fn]) => (
                <li
                  key={text}
                  role="menuitem"
                  onClick={() => {
                    setMenu(null);
                    fn();
                  }}
                >
                  {text}
                </li>
              ));
          })()}
        </ul>
      )}
    </div>
  );
}
