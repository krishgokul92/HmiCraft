/**
 * Expression field with autocomplete and inline errors (06 § 6.8, 07 § 7.6 "Binding"). The
 * completion and checking functions come from `@hmicraft/expr` through the caller, so this
 * component stays a plain UI: typing an identifier character or `.` (or Ctrl+Space) asks for
 * completions at the caret; ↑/↓ choose, Enter/Tab accept, Esc closes. Esc without a list drops what
 * was typed, as in the other fields (`typed-text.ts`), unless the caller has its own (`onEscape`).
 */
import { useRef, useState } from 'react';

export interface ExprCompletionItem {
  label: string;
  kind: string;
  detail?: string;
  insertText?: string;
  documentation?: string;
}

export interface ExprCompletion {
  from: number;
  to: number;
  items: readonly ExprCompletionItem[];
}

export interface ExprDiagnostic {
  from: number;
  to: number;
  message: string;
}

export interface ExprServices {
  complete(source: string, offset: number): ExprCompletion | null;
  diagnostics?(source: string): readonly ExprDiagnostic[];
}

/** Replaces `[from, to)` with the item's text; returns the new source and caret. */
export function applyCompletion(
  source: string,
  c: { from: number; to: number },
  item: ExprCompletionItem,
): { source: string; caret: number } {
  const text = item.insertText ?? item.label;
  return {
    source: source.slice(0, c.from) + text + source.slice(c.to),
    caret: c.from + text.length,
  };
}

const TRIGGER_CHAR = /[A-Za-z0-9_.'"]/;

export function ExprInput({
  value,
  onChange,
  services,
  disabled,
  placeholder,
  ariaLabel,
  autoFocus,
  onEnter,
  onEscape,
}: {
  value: string;
  onChange(v: string): void;
  services: ExprServices | null;
  disabled?: boolean | undefined;
  placeholder?: string | undefined;
  ariaLabel?: string | undefined;
  autoFocus?: boolean | undefined;
  /** Enter with no completion list open. */
  onEnter?: (() => void) | undefined;
  /** Escape with no completion list open. */
  onEscape?: (() => void) | undefined;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState<ExprCompletion | null>(null);
  const [index, setIndex] = useState(0);
  const diags = services?.diagnostics?.(value) ?? [];
  /** The expression before the first key: with every key the new one goes to the caller. */
  const before = useRef<string | null>(null);
  const change = (source: string) => {
    before.current ??= value;
    onChange(source);
  };

  const ask = (source: string, caret: number) => {
    const c = services?.complete(source, caret) ?? null;
    setMenu(c && c.items.length > 0 ? c : null);
    setIndex(0);
  };
  const accept = (item: ExprCompletionItem | undefined) => {
    if (!item || !menu) return;
    const r = applyCompletion(value, menu, item);
    change(r.source);
    setMenu(null);
    requestAnimationFrame(() => {
      ref.current?.setSelectionRange(r.caret, r.caret);
      // Accepting a root or object offers its fields right away.
      if (r.source[r.caret - 1] === '.') ask(r.source, r.caret);
    });
  };

  return (
    <span className="expr-field">
      <input
        ref={ref}
        className={`expr-input${diags.length > 0 ? ' invalid' : ''}`}
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={ariaLabel}
        autoFocus={autoFocus}
        aria-autocomplete="list"
        aria-expanded={menu !== null}
        spellCheck={false}
        onChange={(e) => {
          change(e.target.value);
          const caret = e.target.selectionStart ?? e.target.value.length;
          const typed = e.target.value[caret - 1] ?? '';
          if (TRIGGER_CHAR.test(typed)) ask(e.target.value, caret);
          else setMenu(null);
        }}
        onKeyDown={(e) => {
          if (e.key === ' ' && e.ctrlKey) {
            e.preventDefault();
            ask(value, e.currentTarget.selectionStart ?? value.length);
            return;
          }
          if (!menu) {
            if (e.key === 'Enter' && onEnter) {
              e.preventDefault();
              onEnter();
            } else if (e.key === 'Escape' && onEscape) {
              e.stopPropagation();
              onEscape();
            } else if (e.key === 'Escape') {
              if (before.current !== null) {
                e.stopPropagation();
                if (before.current !== value) onChange(before.current);
              }
              e.currentTarget.blur();
            }
            return;
          }
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setIndex((i) => Math.min(menu.items.length - 1, i + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setIndex((i) => Math.max(0, i - 1));
          } else if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault();
            accept(menu.items[index]);
          } else if (e.key === 'Escape') {
            e.stopPropagation();
            setMenu(null);
          }
        }}
        onBlur={() => {
          before.current = null;
          setTimeout(() => setMenu(null), 150);
        }}
      />
      {menu && (
        <ul className="expr-menu" role="listbox" data-keeps-focus>
          {menu.items.slice(0, 50).map((it, i) => (
            <li
              key={`${it.kind}:${it.label}`}
              role="option"
              aria-selected={i === index}
              className={i === index ? 'active' : ''}
              title={it.documentation}
              onMouseDown={(e) => {
                e.preventDefault();
                accept(it);
              }}
            >
              <span className={`expr-kind k-${it.kind}`}>{it.kind[0]}</span>
              <span>{it.label}</span>
              {it.detail && <span className="muted">{it.detail}</span>}
            </li>
          ))}
        </ul>
      )}
      {diags[0] && (
        <span className="expr-error" role="alert">
          {diags[0].message}
        </span>
      )}
    </span>
  );
}
