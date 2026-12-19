/**
 * Shared parts of the State map's drawing (07 § 7.22): what the boxes know while editing,
 * naming in place, arrows and their heads, the legend.
 */
import { createContext, useRef } from 'react';

import type { MapGroup, Problem } from '@hmicraft/model';

import { NO_LIVE, type PlayLive } from './live';

export const KIND_WORDS: Record<string, string> = {
  screen: 'screen',
  component: 'component',
  scene3d: '3D scene',
};

/** What the boxes need to know while the user edits (handles, drop targets, renaming). */
export interface MapLive {
  editable: boolean;
  /** The drop target under a connection being drawn, when it accepts it. */
  over: string | null;
  rename: { group: string; state?: string } | null;
}

/** The run's live picture (stage 3), for the boxes and arrows. */
export const PlayContext = createContext<PlayLive>(NO_LIVE);

export const LiveContext = createContext<MapLive>({ editable: false, over: null, rename: null });

/** A name typed in place: Enter or leaving keeps it, Esc drops it. */
export function RenameInput({
  value,
  onDone,
}: {
  value: string;
  onDone(name: string | null): void;
}) {
  const done = useRef(false);
  const finish = (v: string | null, el: HTMLElement | null) => {
    if (done.current) return;
    done.current = true;
    // After Enter or Esc the keyboard goes back to the map (when left by a click, it stays).
    const map = el?.closest<HTMLElement>('.sm-map');
    onDone(v);
    map?.focus({ preventScroll: true });
  };
  return (
    <input
      className="sm-rename"
      aria-label="Name"
      defaultValue={value}
      autoFocus
      spellCheck={false}
      onFocus={(e) => e.currentTarget.select()}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(e.currentTarget.value, e.currentTarget);
        else if (e.key === 'Escape') finish(null, e.currentTarget);
      }}
      onBlur={(e) => finish(e.currentTarget.value, null)}
    />
  );
}

/** Problems of a group, by its index in the document. */
export function groupProblems(problems: readonly Problem[], g: MapGroup): Problem[] {
  const prefix = `/stateGroups/${String(g.at[1])}/`;
  return problems.filter(
    (p) => p.docId === g.docId && p.code.startsWith('stateMap.') && `${p.path}/`.startsWith(prefix),
  );
}

export function Legend() {
  const line = (cls: string) => (
    <svg width="26" height="8" aria-hidden="true">
      <line x1="0" y1="4" x2="26" y2="4" className={`sm-line ${cls}`} />
    </svg>
  );
  return (
    <div className="sm-legend" aria-hidden="true">
      <span>{line('write')}writes</span>
      <span>{line('read')}reads</span>
      <span>{line('state')}sets state</span>
      <span>
        <span className="sm-chip start">P</span> start state
      </span>
    </div>
  );
}

export function Markers() {
  return (
    <defs>
      {['write', 'read', 'state', 'open', 'rule', 'hi', 'warn'].map((k) => (
        <marker
          key={k}
          id={`sm-head-${k}`}
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M0,0 L10,5 L0,10 z" className={`sm-head ${k}`} />
        </marker>
      ))}
    </defs>
  );
}

interface LineProps {
  id: string;
  d: string;
  kind: string;
  hi: boolean;
  dim: boolean;
  onSelect?: () => void;
  label?: string | readonly string[];
  at?: [number, number];
  below?: boolean;
  showLabel?: boolean;
  warn?: boolean;
  /** While playing: the change that just took this arrow (its id restarts the flash). */
  flash?: number | undefined;
}

export function Line({
  id,
  d,
  kind,
  hi,
  dim,
  onSelect,
  label,
  at,
  below,
  showLabel = true,
  warn,
  flash,
}: LineProps) {
  const head = hi ? 'hi' : warn ? 'warn' : kind;
  const lines = label === undefined ? [] : typeof label === 'string' ? [label] : label;
  return (
    <g className={`sm-edge${hi ? ' hi' : ''}${dim ? ' dim' : ''}`} data-edge={id}>
      <path
        d={d}
        className={`sm-line ${kind}${warn ? ' warn' : ''}`}
        markerEnd={`url(#sm-head-${head})`}
      />
      {flash !== undefined && <path key={flash} d={d} className="sm-flash" />}
      {onSelect && (
        <path
          d={d}
          className="sm-hit"
          data-hit=""
          onClick={(e) => {
            e.stopPropagation();
            onSelect();
          }}
        />
      )}
      {showLabel && at && lines.length > 0 && (
        <text
          x={at[0]}
          y={below ? at[1] + 16 : at[1] - 7 - (lines.length - 1) * 14}
          textAnchor="middle"
          className={`sm-label${hi ? ' hi' : ''}`}
        >
          {lines.map((l, i) => (
            <tspan key={i} x={at[0]} dy={i === 0 ? 0 : 14}>
              {l}
            </tspan>
          ))}
        </text>
      )}
    </g>
  );
}

// ---- whole project ------------------------------------------------------------------------------
