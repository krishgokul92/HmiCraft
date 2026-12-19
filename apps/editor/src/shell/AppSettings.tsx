/**
 * The settings of the app (07 § 7.19): how the editor looks, where new projects go, and Claude's
 * key. Shown as a page of the start page and as a dialog over an open project.
 */
import { useEffect, useState } from 'react';
import { create } from 'zustand';

import { useChat } from '../agent/chat/chat-store';
import type { PlatformServices } from '../platform/types';
import { useAppTheme, type Appearance } from '../state/app-theme';
import { useCanvasPrefs } from '../state/canvas-prefs';
import './app-settings.css';

export const useAppSettings = create<{ open: boolean; setOpen(open: boolean): void }>()((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));

const LOOKS: readonly { id: Appearance; title: string; text: string }[] = [
  { id: 'night', title: 'Night', text: 'Oxblood with lume' },
  { id: 'day', title: 'Day', text: 'Lume with oxblood' },
  { id: 'system', title: 'Like the system', text: 'Follows Windows, macOS or Linux' },
];

export function AppSettings({ platform }: { platform: PlatformServices }) {
  const appearance = useAppTheme((s) => s.appearance);
  const wheelZooms = useCanvasPrefs((s) => s.wheelZooms);
  const hints = useCanvasPrefs((s) => s.hints);
  const minimap = useCanvasPrefs((s) => s.minimap);
  const [folder, setFolder] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [keyEnd, setKeyEnd] = useState<string | null | undefined>(undefined);
  const api = platform.claudeApi;
  useEffect(() => {
    let live = true;
    const show = <T,>(p: Promise<T>, use: (v: T) => void) =>
      void p.then(
        (v) => live && use(v),
        (e: unknown) => live && setProblem(e instanceof Error ? e.message : String(e)),
      );
    show(platform.newProjects.folder(), setFolder);
    if (api !== undefined) show(api.key(), setKeyEnd);
    return () => {
      live = false;
    };
  }, [platform, api]);
  return (
    <div className="app-settings">
      <section>
        <h3>Appearance</h3>
        <div className="looks" role="radiogroup" aria-label="Appearance">
          {LOOKS.map((l) => (
            <button
              key={l.id}
              type="button"
              role="radio"
              aria-checked={appearance === l.id}
              className={`look look-${l.id}`}
              onClick={() => useAppTheme.getState().setAppearance(l.id)}
            >
              <span className="look-picture" aria-hidden="true" />
              <strong>{l.title}</strong>
              <span>{l.text}</span>
            </button>
          ))}
        </div>
        <p className="muted">
          This changes the editor only. The themes of your project stay as they are.
        </p>
      </section>
      <section>
        <h3>Canvas</h3>
        <label className="toggle">
          <input
            type="checkbox"
            checked={wheelZooms}
            onChange={(e) => useCanvasPrefs.getState().setWheelZooms(e.target.checked)}
          />{' '}
          The mouse wheel zooms (off: it scrolls, as suits a touchpad; Ctrl+wheel zooms)
        </label>
        <label className="toggle">
          <input
            type="checkbox"
            checked={hints}
            onChange={(e) => useCanvasPrefs.getState().setHints(e.target.checked)}
          />{' '}
          Show a shortcut tip in the canvas's corner
        </label>
        <label className="toggle">
          <input
            type="checkbox"
            checked={minimap}
            onChange={(e) => useCanvasPrefs.getState().setMinimap(e.target.checked)}
          />{' '}
          Show a minimap of the whole canvas (also on the State map)
        </label>
      </section>
      <section>
        <h3>New projects</h3>
        <div className="setting-row">
          <span className="path" title={folder ?? undefined}>
            {folder ?? '…'}
          </span>
          <button
            type="button"
            onClick={() =>
              void platform.newProjects.pickFolder().then(
                (f) => f !== null && setFolder(f),
                (e: unknown) => setProblem(e instanceof Error ? e.message : String(e)),
              )
            }
          >
            Change…
          </button>
        </div>
      </section>
      <section>
        <h3>Claude</h3>
        {api === undefined ? (
          <p className="muted">The Claude panel needs the HmiCraft desktop app.</p>
        ) : typeof keyEnd === 'string' ? (
          <div className="setting-row">
            <span>Your API key ends in {keyEnd}. It is kept in the key store of your system.</span>
            <button
              type="button"
              onClick={() =>
                void api.clearKey().then(() => {
                  setKeyEnd(null);
                  useChat.getState().setKey(null);
                })
              }
            >
              Remove key
            </button>
          </div>
        ) : (
          <p className="muted">
            {keyEnd === null
              ? 'No API key yet. Open a project and choose Tools › Ask Claude to add one.'
              : 'Looking for a key…'}
          </p>
        )}
      </section>
      {problem !== null && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

/** The settings over an open project. */
export function AppSettingsDialog({ platform }: { platform: PlatformServices }) {
  const open = useAppSettings((s) => s.open);
  const close = () => useAppSettings.getState().setOpen(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  if (!open) return null;
  return (
    <div className="modal-backdrop">
      <div
        className="modal app-settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-settings-title"
      >
        <h2 id="app-settings-title">Settings</h2>
        <AppSettings platform={platform} />
        <div className="modal-actions">
          <button type="button" onClick={close}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
