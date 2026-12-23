/**
 * The menu bar in the title bar (07 § 7.1). Click opens a menu, moving over another one while a
 * menu is open switches to it; F10 starts from the keyboard, ← and → go along the bar.
 */
import { useEffect, useRef, useState } from 'react';

import { MenuList, useDismiss, type MenuEntry } from '../ui/Menu';
import type { AppMenu } from './app-menus';

export function MenuBar({ menus }: { menus: readonly AppMenu[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<{
    index: number;
    entries: readonly MenuEntry[];
    keyboard: boolean;
  } | null>(null);
  /** What had the focus before the menu; it gets it back. */
  const before = useRef<HTMLElement | null>(null);

  const titles = () => [
    ...(ref.current?.querySelectorAll<HTMLButtonElement>(':scope > div > button') ?? []),
  ];
  const show = (index: number, keyboard: boolean) => {
    const i = (index + menus.length) % menus.length;
    if (open === null && !ref.current?.contains(document.activeElement))
      before.current = document.activeElement as HTMLElement | null;
    setOpen({ index: i, entries: menus[i]!.entries(), keyboard });
  };
  const close = (refocus: boolean) => {
    setOpen(null);
    if (refocus) before.current?.focus?.();
  };
  useDismiss(
    open !== null,
    () => ref.current,
    () => close(false),
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F10' || e.shiftKey || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      before.current = document.activeElement as HTMLElement | null;
      titles()[0]?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div
      ref={ref}
      className="menu-bar"
      data-keeps-focus
      role="menubar"
      aria-label="Menu"
      onKeyDown={(e) => {
        const at = open?.index ?? titles().indexOf(document.activeElement as HTMLButtonElement);
        const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (step !== 0) {
          if (open !== null) show(at + step, true);
          else titles()[(at + step + menus.length) % menus.length]?.focus();
        } else if (open === null && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) show(at, true);
        else if (open === null && e.key === 'Escape') close(true);
        else return;
        e.preventDefault();
      }}
    >
      {menus.map((m, i) => (
        <div key={m.title} role="none">
          <button
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={open?.index === i}
            // On press, like the menus of the system.
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              if (open?.index === i) close(true);
              else show(i, false);
            }}
            onPointerEnter={() => {
              if (open !== null && open.index !== i) show(i, false);
            }}
            onClick={(e) => {
              // From the keyboard or a screen reader; a pointer already opened it.
              if (e.detail === 0 && open?.index !== i) show(i, true);
            }}
          >
            {m.title}
          </button>
          {open?.index === i && (
            <MenuList
              key={m.title}
              entries={open.entries}
              label={m.title}
              focusFirst={open.keyboard}
              onDone={() => close(true)}
            />
          )}
        </div>
      ))}
    </div>
  );
}
