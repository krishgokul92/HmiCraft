/** Toolbar (07 § 7.1): tools, undo/redo, save, snapping, device profile, Claude and Play. */
import { useEditor, type Tool } from '../state/editor-store';
import { usePlay } from '../state/play-store';
import { AgentButton } from '../agent/AgentDialog';
import { ChatButton } from '../agent/chat/ChatPanel';
import { PreviewButton } from '../preview/PreviewDialog';
import { Icon, type IconName } from '../ui/Icon';

const TOOLS: readonly { tool: Tool; label: string; key: string; icon: IconName }[] = [
  { tool: 'select', label: 'Select', key: 'V', icon: 'select' },
  { tool: 'rect', label: 'Rectangle', key: 'R', icon: 'rect' },
  { tool: 'ellipse', label: 'Ellipse', key: 'O', icon: 'ellipse' },
  { tool: 'arc', label: 'Arc', key: 'A', icon: 'arc' },
  { tool: 'text', label: 'Text', key: 'T', icon: 'text' },
  { tool: 'image', label: 'Image', key: 'I', icon: 'picture' },
  { tool: 'frame', label: 'Group frame', key: 'F', icon: 'frame' },
  { tool: 'path', label: 'Path', key: 'P', icon: 'path' },
];

export interface ToolbarProps {
  themes: readonly string[];
  locales: readonly string[];
  defaultTheme: string;
  defaultLocale: string;
  devices: readonly { id: string; name: string }[];
  activeDevice: string | null;
  onDevice(id: string): void;
  onSave(): void;
  onUndo(): void;
  onRedo(): void;
  /** Opens Project settings (device profiles, themes, locales, page transitions). */
  onSettings?(): void;
}

export function Toolbar(p: ToolbarProps) {
  const session = useEditor((s) => s.session);
  useEditor((s) => s.revision);
  const tool = useEditor((s) => s.tool);
  const setTool = useEditor((s) => s.setTool);
  const snapping = useEditor((s) => s.snapping);
  const setSnapping = useEditor((s) => s.setSnapping);
  const grid = useEditor((s) => s.grid);
  const setGrid = useEditor((s) => s.setGrid);
  const previewTheme = useEditor((s) => s.previewTheme);
  const previewLocale = useEditor((s) => s.previewLocale);
  const setPreview = useEditor((s) => s.setPreview);
  const store = session?.store;
  const dirty = session?.isDirty() ?? false;
  const readOnly = store?.readOnly ?? false;

  return (
    <header className="toolbar" role="toolbar" aria-label="Main toolbar">
      <div className="tools" role="radiogroup" aria-label="Tools">
        {TOOLS.map((t) => (
          <button
            key={t.tool}
            type="button"
            role="radio"
            aria-checked={tool === t.tool}
            className={tool === t.tool ? 'active' : ''}
            title={`${t.label} (${t.key})`}
            disabled={readOnly && t.tool !== 'select'}
            onClick={() => setTool(t.tool)}
          >
            <Icon name={t.icon} />
          </button>
        ))}
      </div>
      <span className="sep" />
      <button
        type="button"
        onClick={p.onUndo}
        disabled={!store?.canUndo()}
        aria-label="Undo"
        title={`Undo ${store?.undoLabel() ?? ''} (Ctrl+Z)`}
      >
        <Icon name="undo" />
      </button>
      <button
        type="button"
        onClick={p.onRedo}
        disabled={!store?.canRedo()}
        aria-label="Redo"
        title={`Redo ${store?.redoLabel() ?? ''} (Ctrl+Shift+Z)`}
      >
        <Icon name="redo" />
      </button>
      <button
        type="button"
        onClick={p.onSave}
        disabled={!dirty || readOnly}
        aria-label="Save"
        title="Save (Ctrl+S)"
      >
        <Icon name="save" />
      </button>
      <span className="sep" />
      <button
        type="button"
        aria-pressed={snapping}
        aria-label="Snap"
        title="Snap to edges, centers and guides (hold Ctrl to bypass)"
        onClick={() => setSnapping(!snapping)}
      >
        <Icon name="snap" />
      </button>
      <button
        type="button"
        aria-pressed={grid.snap}
        aria-label="Grid"
        title={`Snap to the ${grid.size} px grid`}
        onClick={() => setGrid({ snap: !grid.snap })}
      >
        <Icon name="grid" />
      </button>
      {readOnly && <span className="badge warn">Read only</span>}
      <span className="spacer" />
      <label title="Preview theme (not saved)">
        <select
          aria-label="Preview theme"
          value={previewTheme ?? p.defaultTheme}
          onChange={(e) =>
            setPreview({ theme: e.target.value === p.defaultTheme ? null : e.target.value })
          }
        >
          {p.themes.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </label>
      {p.locales.length > 1 && (
        <label title="Preview locale (not saved)">
          <select
            aria-label="Preview locale"
            value={previewLocale ?? p.defaultLocale}
            onChange={(e) =>
              setPreview({ locale: e.target.value === p.defaultLocale ? null : e.target.value })
            }
          >
            {p.locales.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
      )}
      <label title="Device profile">
        <select
          value={p.activeDevice ?? ''}
          onChange={(e) => p.onDevice(e.target.value)}
          aria-label="Device profile"
        >
          {p.devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </label>
      {p.onSettings && (
        <button
          type="button"
          title="Project settings: device profiles, themes, locales, page transitions"
          aria-label="Project settings"
          onClick={p.onSettings}
        >
          <Icon name="settings" />
        </button>
      )}
      <span className="sep" />
      <PreviewButton />
      <AgentButton />
      <ChatButton />
      <PlayButtons />
    </header>
  );
}

/** Play (F5), Play from here (Shift+F5) and Stop (07 § 7.15). */
function PlayButtons() {
  const status = usePlay((s) => s.status);
  const fromHere = useEditor((s) => {
    const id = s.activeDocId;
    return id !== null && s.session?.store.getDoc(id)?.kind === 'screen' ? id : null;
  });
  if (status !== 'stopped') {
    return (
      <button
        type="button"
        className="play-btn stop"
        title="Stop (F5)"
        aria-label="Stop"
        onClick={() => usePlay.getState().stop()}
      >
        <Icon name="stop" size={15} /> Stop
      </button>
    );
  }
  return (
    <span className="play-buttons">
      <button
        type="button"
        className="play-btn primary"
        title="Play from the start screen (F5)"
        onClick={() => usePlay.getState().start(null)}
      >
        <Icon name="play" size={15} /> Play
      </button>
      <button
        type="button"
        className="play-btn secondary"
        title="Play from this screen (Shift+F5)"
        aria-label="Play from here"
        disabled={fromHere === null}
        onClick={() => fromHere && usePlay.getState().start(fromHere)}
      >
        Play here
      </button>
    </span>
  );
}
