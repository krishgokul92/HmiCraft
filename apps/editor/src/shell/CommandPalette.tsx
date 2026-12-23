/**
 * Command palette (Ctrl+Shift+P) and quick open (Ctrl+P) (07 § 7.18). One searchable list:
 * commands with their shortcuts, or documents to open.
 */
import { useMemo, useState } from 'react';

import { useEditor } from '../state/editor-store';
import type { AppCommand } from './command-list';

interface Item {
  key: string;
  title: string;
  detail: string;
  disabled: boolean;
  run(): void;
}

/** Fuzzy match: every query character appears in order. Returns a score (lower is better) or null. */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (q === '') return 0;
  const direct = t.indexOf(q);
  if (direct >= 0) return direct;
  let i = 0;
  let gaps = 0;
  for (const ch of q) {
    const j = t.indexOf(ch, i);
    if (j < 0) return null;
    gaps += j - i;
    i = j + 1;
  }
  return 100 + gaps;
}

interface PaletteProps {
  commands: () => readonly AppCommand[];
  documents: () => readonly { id: string; name: string; path: string; kind: string }[];
  openDoc(id: string): void;
}

export function CommandPalette(props: PaletteProps) {
  const mode = useEditor((s) => s.palette);
  // Mounted only while open, so the query starts empty every time.
  return mode === null ? null : <PaletteBody key={mode} mode={mode} {...props} />;
}

function PaletteBody({
  mode,
  commands,
  documents,
  openDoc,
}: PaletteProps & { mode: 'commands' | 'open' }) {
  const close = () => useEditor.getState().setPalette(null);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);

  const items = useMemo<Item[]>(() => {
    const all: Item[] =
      mode === 'commands'
        ? commands().map((c) => ({
            key: c.id,
            title: `${c.group}: ${c.title}`,
            detail: c.shortcut ?? '',
            disabled: !c.enabled(),
            run: c.run,
          }))
        : documents().map((d) => ({
            key: d.id,
            title: d.name,
            detail: d.path,
            disabled: false,
            run: () => openDoc(d.id),
          }));
    return all
      .map((it) => ({
        it,
        s: fuzzyScore(query, `${it.title} ${mode === 'open' ? it.detail : ''}`),
      }))
      .filter((x): x is { it: Item; s: number } => x.s !== null)
      .sort(
        (a, b) =>
          a.s - b.s ||
          Number(a.it.disabled) - Number(b.it.disabled) ||
          a.it.title.localeCompare(b.it.title),
      )
      .map((x) => x.it)
      .slice(0, 60);
  }, [mode, query, commands, documents, openDoc]);

  const pick = (it: Item | undefined) => {
    if (!it || it.disabled) return;
    close();
    it.run();
  };

  return (
    <div className="modal-backdrop palette-backdrop" onMouseDown={close}>
      <div
        className="palette"
        role="dialog"
        aria-label={mode === 'commands' ? 'Command palette' : 'Quick open'}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <input
          autoFocus
          aria-label={mode === 'commands' ? 'Type a command' : 'Type a document name'}
          placeholder={mode === 'commands' ? 'Type a command…' : 'Go to screen or component…'}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') close();
            else if (e.key === 'ArrowDown') {
              e.preventDefault();
              setIndex((i) => Math.min(items.length - 1, i + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setIndex((i) => Math.max(0, i - 1));
            } else if (e.key === 'Enter') {
              // The same press must not reach what the command opens: a question that puts the
              // focus on one of its buttons would be answered at once.
              e.preventDefault();
              pick(items[index]);
            }
          }}
        />
        <ul role="listbox">
          {items.map((it, i) => (
            <li
              key={it.key}
              role="option"
              aria-selected={i === index}
              aria-disabled={it.disabled}
              className={`${i === index ? 'active' : ''} ${it.disabled ? 'disabled' : ''}`}
              onMouseEnter={() => setIndex(i)}
              onClick={() => pick(it)}
            >
              <span>{it.title}</span>
              <span className="muted">{it.detail}</span>
            </li>
          ))}
          {items.length === 0 && <li className="muted">No matches.</li>}
        </ul>
      </div>
    </div>
  );
}
