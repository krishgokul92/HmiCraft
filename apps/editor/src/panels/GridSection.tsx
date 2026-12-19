/**
 * Inspector › Layout for grids (07 § 7.6, P1 grid layout 02 § 2.6.3, 05 § 5.4.3): the column and
 * row track editors of a grid container, and the placement of a grid's child (line, span).
 */
import { useState } from 'react';

import { isMixed, type Mixed } from '../ui/fields';

/** A valid track (02 § 2.6.3): `"120"` px, `"1fr"`, `"auto"`. */
export const TRACK_RE = /^([0-9]+(\.[0-9]+)?(fr)?|auto)$/;

/** Normalizes what a user types into a track: trims, lowercases, `"1 fr"` → `"1fr"`; or null. */
export function parseTrackInput(input: string): string | null {
  const t = input.trim().toLowerCase().replace(/\s+/g, '').replace(/px$/, '');
  return TRACK_RE.test(t) ? t : null;
}

/** Layout props that do not apply to a grid container (stack only, 02 § 2.6.3). */
const STACK_ONLY = new Set(['direction', 'alignItems', 'justifyContent', 'wrap']);

/** Whether the Layout section shows a prop for the container's layout mode. */
export function layoutPropShown(prop: string, layout: unknown): boolean {
  return layout !== 'grid' || !STACK_ONLY.has(prop);
}

/** The literal track list of a value, or null if it is not one (a binding, a token…). */
export function trackList(value: unknown): string[] | null {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) && value.every((v) => typeof v === 'string') ? [...value] : null;
}

function TrackInput({
  value,
  disabled,
  label,
  onCommit,
}: {
  value: string;
  disabled: boolean;
  label: string;
  onCommit(track: string): void;
}) {
  const [text, setText] = useState(value);
  const [editing, setEditing] = useState(false);
  if (!editing && text !== value) setText(value);
  const parsed = parseTrackInput(text);
  return (
    <input
      aria-label={label}
      className={`grid-track${parsed === null ? ' invalid' : ''}`}
      disabled={disabled}
      value={text}
      title='"120" (px), "1fr" or "auto"'
      onFocus={() => setEditing(true)}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        setEditing(false);
        if (parsed !== null && parsed !== value) onCommit(parsed);
        else setText(value);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setText(value);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/** One track list (`gridColumns` or `gridRows`): a field per track, add and remove. */
export function GridTracksField({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: readonly string[] | Mixed;
  disabled: boolean;
  onChange(tracks: string[]): void;
}) {
  if (isMixed(value)) {
    return (
      <div className="grid-tracks" aria-label={label}>
        <span className="field-label">{label}</span>
        <span className="muted">—</span>
      </div>
    );
  }
  const tracks = [...value];
  return (
    <div className="grid-tracks" role="group" aria-label={label}>
      <span className="field-label">{label}</span>
      <span className="grid-track-list">
        {tracks.length === 0 && <span className="muted small-note">auto</span>}
        {tracks.map((t, i) => (
          <span key={i} className="grid-track-item">
            <TrackInput
              value={t}
              disabled={disabled}
              label={`${label} ${i + 1}`}
              onCommit={(next) => onChange(tracks.map((x, j) => (j === i ? next : x)))}
            />
            <button
              type="button"
              className="icon-btn"
              title={`Remove ${label.toLowerCase()} ${i + 1}`}
              disabled={disabled}
              onClick={() => onChange(tracks.filter((_, j) => j !== i))}
            >
              ✕
            </button>
          </span>
        ))}
        <button
          type="button"
          className="secondary small-btn"
          title={`Add a ${label.toLowerCase() === 'columns' ? 'column' : 'row'} (1fr)`}
          disabled={disabled}
          onClick={() => onChange([...tracks, '1fr'])}
        >
          +
        </button>
      </span>
    </div>
  );
}

/**
 * A grid line field (`gridColumn`/`gridRow`, 1-based, null = automatic placement): an "auto"
 * checkbox and the line number.
 */
export function GridLineField({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: number | null | Mixed;
  disabled: boolean;
  onChange(line: number | null): void;
}) {
  const mixed = isMixed(value);
  const auto = !mixed && value === null;
  return (
    <div className="field grid-line-field">
      <span className="field-label">{label}</span>
      <span className="field-control">
        <label className="inline-check">
          <input
            type="checkbox"
            aria-label={`${label} auto`}
            disabled={disabled}
            checked={auto}
            onChange={(e) => onChange(e.target.checked ? null : 1)}
          />
          auto
        </label>
        {!auto && (
          <input
            aria-label={label}
            className="num"
            type="number"
            min={1}
            step={1}
            disabled={disabled}
            placeholder={mixed ? '—' : undefined}
            value={mixed ? '' : String(value)}
            onChange={(e) => {
              const n = Math.floor(Number(e.target.value));
              if (Number.isFinite(n) && n >= 1) onChange(n);
            }}
          />
        )}
      </span>
    </div>
  );
}
