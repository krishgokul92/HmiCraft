/**
 * One document on the State map (07 § 7.22): a frame per state group with its rules, states,
 * on-enter actions and arrows, and the handles to edit them.
 */
import { useContext, type ReactNode } from 'react';

import { useEditor } from '../state/editor-store';
import { timeWords } from './describe';
import { curve, sidePoint, type Box, type DocLayout, type Measure } from './layout';
import { addRule, addStateTo, commitRename } from './map-actions';
import { Line, LiveContext, Markers, PlayContext, RenameInput } from './map-parts';
import { useStateMap, type MapSel } from './map-store';
import type { MapModel } from './model';
import type { DocFrame, DocScene } from './scene';

/** A curve between two boxes in different rows, bowed to the left of its direction. */
function bow(p: Box, q: Box): { d: string; mid: [number, number] } {
  const down = q.y > p.y;
  const ax = p.x + p.w / 2;
  const ay = down ? p.y + p.h : p.y;
  const bx = q.x + q.w / 2;
  const by = down ? q.y - 2 : q.y + q.h + 2;
  const len = Math.hypot(bx - ax, by - ay) || 1;
  const nx = (by - ay) / len;
  const ny = -(bx - ax) / len;
  const shift = 16;
  const b = 0.3 * len;
  const a: [number, number] = [ax + nx * shift, ay];
  const z: [number, number] = [bx + nx * shift, by];
  const c1: [number, number] = [a[0] + nx * b, a[1] + ny * b];
  const c2: [number, number] = [z[0] + nx * b, z[1] + ny * b];
  const f = (n: number) => Math.round(n * 10) / 10;
  return {
    d: `M${f(a[0])},${f(a[1])} C${f(c1[0])},${f(c1[1])} ${f(c2[0])},${f(c2[1])} ${f(z[0])},${f(z[1])}`,
    mid: [(a[0] + 3 * c1[0] + 3 * c2[0] + z[0]) / 8, (a[1] + 3 * c1[1] + 3 * c2[1] + z[1]) / 8],
  };
}

interface DocViewProps {
  model: MapModel;
  scene: DocScene;
  layout: DocLayout;
  measure: Measure;
  selected: MapSel | null;
}

export function DocView({ model, scene, layout, measure, selected }: DocViewProps) {
  return (
    <>
      {scene.frames.map((f) => (
        <FrameBack
          key={f.id}
          frame={f}
          box={layout.frames.get(f.id)!}
          model={model}
          selected={selected}
        />
      ))}
      <svg className="sm-edges">
        <Markers />
        {scene.frames.map((f) => (
          <FrameLines key={f.id} frame={f} layout={layout} measure={measure} selected={selected} />
        ))}
      </svg>
      {scene.frames.map((f) => (
        <FrameBoxes key={f.id} frame={f} layout={layout} selected={selected} />
      ))}
    </>
  );
}

function frameSummary(f: DocFrame): string {
  const g = f.group;
  const time = g.durationMs > 0 ? `changes in ${timeWords(g.durationMs)}` : 'changes instantly';
  if (!g.auto) return time;
  const n = g.rules.length;
  return `${n} rule${n === 1 ? '' : 's'} · first match wins · ${time}`;
}

function FrameBack({
  frame: f,
  box,
  model,
  selected,
}: {
  frame: DocFrame;
  box: Box;
  model: MapModel;
  selected: MapSel | null;
}) {
  const live = useContext(LiveContext);
  const sel = selected?.kind === 'group' && selected.group === f.group.key;
  const docName = (id: string) => model.map.docs.find((d) => d.id === id)?.name ?? id;
  const renaming = live.rename?.group === f.group.key && live.rename.state === undefined;
  return (
    <div
      className={`sm-frame${sel ? ' sel' : ''}`}
      data-frame={f.group.key}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
      title={live.editable ? 'Double-click empty space for a new state' : undefined}
      onDoubleClick={(e) => {
        if (!live.editable || (e.target as HTMLElement).closest('header')) return;
        addStateTo(f.group);
      }}
    >
      <header
        data-hit=""
        onClick={(e) => {
          e.stopPropagation();
          useStateMap.getState().select({ kind: 'group', group: f.group.key });
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          if (live.editable) useStateMap.getState().setRename({ group: f.group.key });
        }}
      >
        {renaming ? (
          <RenameInput
            value={f.group.name}
            onDone={(name) =>
              name === null
                ? useStateMap.getState().setRename(null)
                : commitRename(f.group, undefined, name)
            }
          />
        ) : (
          <b>{f.group.name}</b>
        )}
        <span className="sm-tag">{f.group.auto ? 'automatic' : 'manual'}</span>
        <span className="sm-muted">{frameSummary(f)}</span>
        {f.bound.length > 0 && (
          <span className="sm-muted">
            · also set from an expression by{' '}
            {[...new Set(f.bound.map((l) => docName(l.site)))].join(', ')}
          </span>
        )}
        <span className="spacer" />
        {f.ignored.length > 0 && (
          <span className="sm-warn">
            ⚠ {f.ignored.length} set-state action{f.ignored.length > 1 ? 's are' : ' is'} ignored
          </span>
        )}
        {f.notes.map((n) => (
          <span key={n} className="sm-warn">
            ⚠ {n.replace(/^Group "[^"]*" has the /, 'The ')}
          </span>
        ))}
        {live.editable && (
          <button
            type="button"
            className="link-btn"
            title="A new state, named in place"
            onClick={(e) => {
              e.stopPropagation();
              addStateTo(f.group);
            }}
          >
            + State
          </button>
        )}
        {live.editable && f.group.auto && (
          <button
            type="button"
            className="link-btn"
            title="A new rule at the end, before otherwise"
            onClick={(e) => {
              e.stopPropagation();
              addRule(f.group);
            }}
          >
            + Rule
          </button>
        )}
      </header>
    </div>
  );
}

function FrameBoxes({
  frame: f,
  layout,
  selected,
}: {
  frame: DocFrame;
  layout: DocLayout;
  selected: MapSel | null;
}) {
  const live = useContext(LiveContext);
  const play = useContext(PlayContext);
  const select = (s: MapSel) => useStateMap.getState().select(s);
  const g = f.group;
  const at = (id: string) => {
    const p = layout.pos.get(id);
    return p ? { left: p.x, top: p.y } : { left: 0, top: 0 };
  };
  return (
    <>
      {f.rules.map((r) => {
        const sel =
          selected?.kind === 'rule' && selected.group === g.key && selected.index === r.index;
        return (
          <div
            key={r.id}
            className={`sm-rule${r.index < 0 ? ' else' : ''}${sel ? ' sel' : ''}`}
            data-mid={r.id}
            data-hit=""
            style={at(r.id)}
            onClick={(e) => {
              e.stopPropagation();
              select({ kind: 'rule', group: g.key, index: r.index });
            }}
          >
            {r.index < 0 ? (
              'otherwise'
            ) : (
              <>
                <span
                  className="n"
                  data-reorder={
                    live.editable && g.rules.length > 1 ? `${g.key}|${r.index}` : undefined
                  }
                  title={
                    live.editable && g.rules.length > 1
                      ? 'Drag up or down to change the order'
                      : undefined
                  }
                >
                  {r.index + 1}
                </span>
                <code>{r.when}</code>
              </>
            )}
            {live.editable && (
              <span
                className="sm-handle"
                data-handle={`rule|${g.key}|${r.index}`}
                title="Drag to another state to change where this rule leads"
              />
            )}
          </div>
        );
      })}
      {f.states.map((s) => {
        const sel =
          selected?.kind === 'state' && selected.group === g.key && selected.state === s.state.name;
        const n = s.state.overrides;
        const drop = `state|${g.key}|${s.state.name}`;
        // While playing: how many live instances are in this state.
        const now = play.counts.get(g.docId)?.get(g.name)?.get(s.state.name) ?? 0;
        const many = (play.perDoc.get(g.docId) ?? 0) > 1;
        const renaming = live.rename?.group === g.key && live.rename.state === s.state.name;
        return (
          <div
            key={s.id}
            className={`sm-state${sel ? ' sel' : ''}${s.unreachable ? ' unreached' : ''}${live.over === drop ? ' drop-ok' : ''}${now > 0 ? ' live' : ''}`}
            data-mid={s.id}
            data-hit=""
            data-drop={drop}
            data-move={live.editable && !g.auto ? s.id : undefined}
            style={at(s.id)}
            title="Double-click to open the document with this state pinned"
            onClick={(e) => {
              e.stopPropagation();
              select({ kind: 'state', group: g.key, state: s.state.name });
            }}
            onDoubleClick={() => {
              const ui = useEditor.getState();
              ui.setPinned(g.docId, { group: g.name, state: s.state.name });
              ui.openDoc(g.docId);
            }}
          >
            {renaming ? (
              <RenameInput
                value={s.state.name}
                onDone={(name) =>
                  name === null
                    ? useStateMap.getState().setRename(null)
                    : commitRename(g, s.state.name, name)
                }
              />
            ) : (
              <b>
                {s.state.name}
                {s.start && <span className="sm-tag">start</span>}
              </b>
            )}
            <small>
              {now > 0 && many ? `now in ${now} of ${play.perDoc.get(g.docId)} · ` : ''}
              {s.unreachable ? '⚠ never reached · ' : ''}
              {n === 0 ? 'no changes' : `${n} change${n > 1 ? 's' : ''}`}
            </small>
            {live.editable && !g.auto && (
              <span
                className="sm-handle"
                data-handle={drop}
                title="Drag to another state to add an arrow"
              />
            )}
          </div>
        );
      })}
      {f.effects.map((e) => {
        const sel = selected?.kind === 'trigger' && selected.trigger === e.trigger.key;
        const shown = e.lines.slice(0, 4);
        return (
          <div
            key={e.id}
            className={`sm-effect${sel ? ' sel' : ''}`}
            data-mid={e.id}
            data-hit=""
            style={at(e.id)}
            onClick={(ev) => {
              ev.stopPropagation();
              select({ kind: 'trigger', trigger: e.trigger.key });
            }}
          >
            <b>
              {e.exit ? 'On exit' : 'On enter'}
              {e.state === null ? ', every state' : ''}
            </b>
            {shown.map((l, i) => (
              <span key={i}>{l}</span>
            ))}
            {e.lines.length > shown.length && <span>+{e.lines.length - shown.length} more</span>}
            {e.lines.length === 0 && <span>nothing yet</span>}
          </div>
        );
      })}
    </>
  );
}

function FrameLines({
  frame: f,
  layout,
  measure,
  selected,
}: {
  frame: DocFrame;
  layout: DocLayout;
  measure: Measure;
  selected: MapSel | null;
}) {
  const play = useContext(PlayContext);
  const select = (s: MapSel) => useStateMap.getState().select(s);
  const g = f.group;
  const box = (id: string): Box | null => {
    const p = layout.pos.get(id);
    return p ? { ...p, ...measure(id) } : null;
  };
  const stateId = (name: string) => `s:${g.key}:${name}`;
  const selState = selected?.kind === 'state' && selected.group === g.key ? selected.state : null;
  const any = selected !== null;
  const out: ReactNode[] = [];

  if (g.auto) {
    for (const r of f.rules) {
      const a = box(r.id);
      const b = box(stateId(r.state));
      if (!a || !b) continue;
      const c = curve(sidePoint(a, 'r'), 'r', [b.x - 2, b.y + b.h / 2], 'l', 30);
      const hi =
        (selected?.kind === 'rule' && selected.group === g.key && selected.index === r.index) ||
        selState === r.state;
      out.push(
        <Line
          key={r.id}
          id={r.id}
          d={c.d}
          kind="rule"
          hi={hi}
          dim={any && !hi}
          flash={play.flashes.get(`${g.key}|>${r.state}`)?.id}
          onSelect={() => select({ kind: 'rule', group: g.key, index: r.index })}
        />,
      );
    }
  } else {
    const order = new Map(f.states.map((s, i) => [s.state.name, i]));
    for (const a of f.arcs) {
      const p = box(stateId(a.from));
      const q = box(stateId(a.to));
      if (!p || !q) continue;
      const sameRow = Math.abs(p.y - q.y) < 1;
      const fwd = (order.get(a.from) ?? 0) < (order.get(a.to) ?? 0);
      const span = Math.abs((order.get(a.to) ?? 0) - (order.get(a.from) ?? 0));
      const k = 40 + 12 * Math.min(4, span);
      let c;
      if (!sameRow) {
        // Rows apart (a moved state): the arrow bows to its left, so the arrow back bows the
        // other way and both labels show.
        c = bow(p, q);
      } else if (fwd) {
        c = curve([p.x + p.w * 0.72, p.y], 't', [q.x + q.w * 0.28, q.y - 2], 't', k);
      } else {
        c = curve([p.x + p.w * 0.28, p.y + p.h], 'b', [q.x + q.w * 0.72, q.y + q.h + 2], 'b', k);
      }
      const hi =
        (selected?.kind === 'edge' && selected.edge === a.id) ||
        selState === a.from ||
        selState === a.to;
      out.push(
        <Line
          key={a.id}
          id={a.id}
          d={c.d}
          kind="rule"
          hi={hi}
          dim={any && !hi}
          label={a.labels}
          at={c.mid}
          below={sameRow && !fwd}
          flash={play.flashes.get(`${g.key}|${a.from}>${a.to}`)?.id}
          onSelect={() => select({ kind: 'edge', edge: a.id })}
        />,
      );
    }
    for (const s of f.stubs) {
      const q = box(stateId(s.to));
      if (!q) continue;
      const cx = q.x + q.w / 2;
      const top = q.y - 46;
      const hi = (selected?.kind === 'edge' && selected.edge === s.id) || selState === s.to;
      // A change into this state flashes the stub, unless an arrow from the state it left
      // explains it.
      const step = play.flashes.get(`${g.key}|>${s.to}`);
      const flash =
        step !== undefined && !f.arcs.some((a) => a.from === step.from && a.to === s.to)
          ? step.id
          : undefined;
      out.push(
        <g key={s.id} className={`sm-edge${hi ? ' hi' : ''}${any && !hi ? ' dim' : ''}`}>
          {flash !== undefined && (
            <path key={flash} d={`M${cx},${top} L${cx},${q.y}`} className="sm-flash" />
          )}
          <circle cx={cx} cy={top} r={5} className="sm-any" />
          <path
            d={`M${cx},${top + 6} L${cx},${q.y - 2}`}
            className="sm-line rule"
            markerEnd={`url(#sm-head-${hi ? 'hi' : 'rule'})`}
          />
          <path
            d={`M${cx},${top - 8} L${cx},${q.y}`}
            className="sm-hit"
            data-hit=""
            onClick={(e) => {
              e.stopPropagation();
              select({ kind: 'edge', edge: s.id });
            }}
          />
          <text
            x={cx + 10}
            y={top + 4 - (s.labels.length - 1) * 14}
            className={`sm-label start${hi ? ' hi' : ''}`}
          >
            {s.labels.map((l, i) => (
              <tspan key={i} x={cx + 10} dy={i === 0 ? 0 : 14}>
                {l}
              </tspan>
            ))}
          </text>
        </g>,
      );
    }
  }
  // On-enter and on-exit actions.
  for (const e of f.effects) {
    const eb = box(e.id);
    if (!eb) continue;
    const from = e.state === null ? f.states.map((s) => s.state.name) : [e.state];
    for (const name of from) {
      const sb = box(stateId(name));
      if (!sb) continue;
      const c = g.auto
        ? curve(
            sidePoint(sb, 'r'),
            'r',
            [eb.x - 2, Math.min(Math.max(sb.y + sb.h / 2, eb.y + 10), eb.y + eb.h - 10)],
            'l',
            20,
          )
        : e.state === null
          ? curve(sidePoint(sb, 'r'), 'r', [eb.x - 2, eb.y + 16], 'l', 30)
          : curve(sidePoint(sb, 'b'), 'b', [eb.x + Math.min(eb.w, sb.w) / 2, eb.y - 2], 't', 16);
      const hi =
        (selected?.kind === 'trigger' && selected.trigger === e.trigger.key) || selState === name;
      out.push(
        <Line key={`${e.id}:${name}`} id={e.id} d={c.d} kind="write" hi={hi} dim={any && !hi} />,
      );
    }
  }
  return <>{out}</>;
}
