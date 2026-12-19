/**
 * The title bar (07 § 7.1), drawn by the page: logo, menus, what is open, and the window's
 * buttons. It moves the window; a double click maximizes it (Tauri's drag region). In a browser
 * the window buttons are left out.
 */
import { useEffect, useState, type ReactNode } from 'react';

import { LogoMark } from '../brand/Logo';
import type { WindowFrame } from '../platform/types';
import './title-bar.css';

export function TitleBar({
  frame,
  title,
  path,
  tone = 'brand',
  children,
}: {
  frame: WindowFrame | undefined;
  /** What is open; also the window's title in the task bar. */
  title: string;
  /** The folder of the open project, as a tooltip. */
  path?: string;
  /** `deep`: the start page, whose sidebar carries the color. */
  tone?: 'brand' | 'deep';
  /** The menu bar. */
  children?: ReactNode;
}) {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => frame?.onMaximized(setMaximized), [frame]);
  const windowTitle = title === 'HmiCraft' ? title : `${title} - HmiCraft`;
  useEffect(() => {
    document.title = windowTitle;
    frame?.setTitle(windowTitle);
  }, [frame, windowTitle]);
  return (
    <header
      className={`title-bar ${tone}${frame !== undefined && !frame.buttons ? ' system-buttons' : ''}`}
      data-tauri-drag-region
    >
      <span className="title-bar-logo" data-tauri-drag-region>
        <LogoMark size={18} />
      </span>
      {children}
      <span className="title-bar-title" title={path} data-tauri-drag-region>
        {title}
      </span>
      {frame?.buttons === true && (
        <span className="window-buttons">
          <button type="button" aria-label="Minimize" onClick={() => frame.minimize()}>
            <svg viewBox="0 0 10 10" aria-hidden="true">
              <path d="M0 5h10" />
            </svg>
          </button>
          <button
            type="button"
            aria-label={maximized ? 'Restore' : 'Maximize'}
            onClick={() => frame.toggleMaximize()}
          >
            <svg viewBox="0 0 10 10" aria-hidden="true">
              <path d={maximized ? 'M.5 2.5h7v7h-7zM2.500 2.500v-2h7v7h-2' : 'M.5.5h9v9h-9z'} />
            </svg>
          </button>
          <button
            type="button"
            className="window-close"
            aria-label="Close window"
            onClick={() => frame.close()}
          >
            <svg viewBox="0 0 10 10" aria-hidden="true">
              <path d="M0 0l10 10M10 0L0 10" />
            </svg>
          </button>
        </span>
      )}
    </header>
  );
}
