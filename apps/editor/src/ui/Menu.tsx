/**
 * Menus of the app shell (07 § 7.1): a list with separators, check marks, shortcuts and submenus,
 * used by the menu bar and the ⋯ buttons. Arrow keys move, → opens a submenu, ← and Esc leave it,
 * a letter jumps to the next entry that starts with it.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';

import { Icon } from './Icon';
import './menu.css';

export interface MenuItem {
  id: string;
  title: string;
  shortcut?: string;
  /** Shows a check mark in front; `false` keeps the space. */
  checked?: boolean;
  disabled?: boolean;
  /** A small picture in front of the title. */
  picture?: ReactNode;
  run?(): void;
  /** A submenu; `run` is then not used. */
  items?: readonly MenuEntry[];
}

/** An entry, or a separator. */
export type MenuEntry = MenuItem | null;

/** Drops separators at the ends and double ones, which filtering leaves behind. */
export function tidy(entries: readonly MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const e of entries) if (e !== null || (out.length > 0 && out.at(-1) !== null)) out.push(e);
  while (out.at(-1) === null) out.pop();
  return out;
}

const SUBMENU_DELAY_MS = 140;

export function MenuList({
  entries,
  label,
  onDone,
  onLeave,
  focusFirst = false,
  className = '',
  style,
}: {
  entries: readonly MenuEntry[];
  label: string;
  /** An entry ran, or Esc was pressed: the whole menu closes. */
  onDone(): void;
  /** ← in a submenu: only this list closes. */
  onLeave?: () => void;
  /** Opened with the keyboard. */
  focusFirst?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLUListElement>(null);
  const [sub, setSub] = useState<{ id: string; keyboard: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isSubmenu = onLeave !== undefined;

  const buttons = () => [
    ...(ref.current?.querySelectorAll<HTMLButtonElement>(':scope > li > button:not(:disabled)') ??
      []),
  ];
  useEffect(() => {
    if (focusFirst) buttons()[0]?.focus();
    else if (!isSubmenu) ref.current?.focus();
  }, [focusFirst, isSubmenu]);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  // A submenu opens to the left, or higher, when there is no room.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const r = el.getBoundingClientRect();
    if (isSubmenu && r.right > window.innerWidth - 4) el.classList.add('flip');
    if (r.bottom > window.innerHeight - 4)
      el.style.marginTop = `${Math.max(4 - r.top, window.innerHeight - 4 - r.bottom)}px`;
    else if (!isSubmenu && r.right > window.innerWidth - 4)
      el.style.marginLeft = `${window.innerWidth - 4 - r.right}px`;
  }, [isSubmenu]);

  const hover = (id: string | null) => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(
      () => setSub(id === null ? null : { id, keyboard: false }),
      SUBMENU_DELAY_MS,
    );
  };
  const choose = (item: MenuItem, keyboard: boolean) => {
    if (item.items !== undefined) {
      setSub({ id: item.id, keyboard });
      return;
    }
    onDone();
    item.run?.();
  };
  const onKeyDown = (e: ReactKeyboardEvent) => {
    const list = buttons();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    const go = (i: number) => list[(i + list.length) % list.length]?.focus();
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at < 0 ? -1 : at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(-1);
    else if (e.key === 'Escape') onDone();
    else if (e.key === 'ArrowLeft' && onLeave !== undefined) onLeave();
    else if (e.key === 'ArrowRight' && list[at]?.getAttribute('aria-haspopup') === 'menu')
      setSub({ id: list[at]!.dataset['id']!, keyboard: true });
    else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const letter = e.key.toLowerCase();
      const order = [...list.slice(at + 1), ...list.slice(0, at + 1)];
      order.find((b) => b.dataset['title']?.toLowerCase().startsWith(letter))?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const marks = entries.some((e) => e?.checked !== undefined);
  return (
    <ul
      ref={ref}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      className={`app-menu ${isSubmenu ? 'submenu' : ''} ${className}`}
      style={style}
      onKeyDown={onKeyDown}
    >
      {entries.map((item, i) =>
        item === null ? (
          <li key={`sep${i}`} className="separator" role="separator" />
        ) : (
          <li key={item.id} role="none">
            <button
              type="button"
              role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
              aria-checked={item.checked}
              aria-haspopup={item.items !== undefined ? 'menu' : undefined}
              aria-expanded={item.items !== undefined ? sub?.id === item.id : undefined}
              className={sub?.id === item.id ? 'open' : undefined}
              data-id={item.id}
              data-title={item.title}
              disabled={item.disabled === true || item.items?.length === 0}
              onPointerEnter={(e) => {
                e.currentTarget.focus();
                hover(item.items === undefined ? null : item.id);
              }}
              // detail 0: pressed with the keyboard.
              onClick={(e) => choose(item, e.detail === 0)}
            >
              {marks && (
                <span className="mark">{item.checked && <Icon name="check" size={14} />}</span>
              )}
              {item.picture}
              <span className="title">{item.title}</span>
              {item.shortcut !== undefined && <span className="shortcut">{item.shortcut}</span>}
              {item.items !== undefined && <Icon name="chevron" size={12} />}
            </button>
            {item.items !== undefined && sub?.id === item.id && (
              <MenuList
                entries={item.items}
                label={item.title}
                focusFirst={sub.keyboard}
                onDone={onDone}
                onLeave={() => {
                  setSub(null);
                  ref.current?.querySelector<HTMLElement>(`[data-id="${item.id}"]`)?.focus();
                }}
              />
            )}
          </li>
        ),
      )}
    </ul>
  );
}

/** Closes a menu when the user clicks elsewhere or leaves the window. */
export function useDismiss(open: boolean, inside: () => HTMLElement | null, close: () => void) {
  const latest = useRef({ inside, close });
  useEffect(() => {
    latest.current = { inside, close };
  });
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!latest.current.inside()?.contains(e.target as Node)) latest.current.close();
    };
    const onBlur = () => latest.current.close();
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [open]);
}

/** A button that opens a menu below it. */
export function MenuButton({
  label,
  entries,
  className,
  children,
}: {
  label: string;
  entries(): readonly MenuEntry[];
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState<readonly MenuEntry[] | null>(null);
  useDismiss(
    open !== null,
    () => ref.current,
    () => setOpen(null),
  );
  return (
    <span className="menu-button" ref={ref}>
      <button
        type="button"
        className={className}
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open !== null}
        onClick={() => setOpen(open === null ? tidy(entries()) : null)}
      >
        {children}
      </button>
      {open !== null && (
        <MenuList entries={open} label={label} className="below" onDone={() => setOpen(null)} />
      )}
    </span>
  );
}
