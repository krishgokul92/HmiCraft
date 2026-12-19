/**
 * The whole-project State map (07 § 7.22): document cards with their groups and triggers, data
 * values, and the lines between them.
 */
import { useContext, type ReactNode } from 'react';

import type { MapGroup } from '@hmicraft/model';

import { useEditor } from '../state/editor-store';
import { curve, sidePoint, sidesFor, type Box, type Measure, type ProjectLayout } from './layout';
import { KIND_WORDS, Line, LiveContext, Markers, PlayContext, groupProblems } from './map-parts';
import { useStateMap, type MapSel } from './map-store';
import type { MapModel } from './model';
import type { ProjectCard, ProjectScene, SceneEdge } from './scene';

interface ProjectViewProps {
  model: MapModel;
  scene: ProjectScene;
  layout: ProjectLayout;
  measure: Measure;
  selected: MapSel | null;
}

function touches(e: SceneEdge, sel: MapSel): boolean {
  switch (sel.kind) {
    case 'edge':
      return e.id === sel.edge;
    case 'doc':
      return e.from.box === `doc:${sel.docId}` || e.to.box === `doc:${sel.docId}`;
    case 'data':
      return e.from.box === `data:${sel.path}` || e.to.box === `data:${sel.path}`;
    case 'group':
      return e.from.row === `g:${sel.group}` || e.to.row === `g:${sel.group}`;
    case 'trigger':
      return e.from.row === `t:${sel.trigger}` || e.to.row === `t:${sel.trigger}`;
    default:
      return false;
  }
}

export function ProjectView({ model, scene, layout, measure, selected }: ProjectViewProps) {
  const live = useContext(LiveContext);
  const play = useContext(PlayContext);
  const select = (s: MapSel) => useStateMap.getState().select(s);
  const boxOf = (id: string): Box => ({ ...layout.pos.get(id)!, ...measure(id) });
  const rowY = (box: Box, row: string | undefined): number | undefined => {
    if (row === undefined) return undefined;
    const r = measure(row);
    return r.top === undefined ? undefined : box.y + r.top + r.h / 2;
  };
  const isSel = (s: MapSel): boolean =>
    selected !== null && JSON.stringify(selected) === JSON.stringify(s);
  // Several lines into one row: their labels show when one is selected.
  const into = new Map<string, number>();
  for (const e of scene.edges) {
    const k = `${e.to.box}/${e.to.row ?? ''}`;
    into.set(k, (into.get(k) ?? 0) + 1);
  }
  const lines: ReactNode[] = [];
  for (const e of scene.edges) {
    if (!layout.pos.has(e.from.box) || !layout.pos.has(e.to.box)) continue;
    const crowded = (into.get(`${e.to.box}/${e.to.row ?? ''}`) ?? 0) > 1;
    const a = boxOf(e.from.box);
    const b = boxOf(e.to.box);
    const [s1, s2] = sidesFor(a, b);
    const p1 = sidePoint(a, s1, rowY(a, e.from.row));
    const p2 = sidePoint(b, s2, rowY(b, e.to.row));
    const c = curve(p1, s1, [p2[0] + (s2 === 'l' ? -2 : 2), p2[1]], s2, s1 === s2 ? 50 : undefined);
    const hi = selected !== null && touches(e, selected);
    lines.push(
      <Line
        key={e.id}
        id={e.id}
        d={c.d}
        kind={e.kind}
        hi={hi}
        dim={selected !== null && !hi}
        warn={e.ignored}
        label={e.label}
        at={c.mid}
        showLabel={e.label !== '' && (hi || (e.kind !== 'read' && !crowded))}
        onSelect={() => select({ kind: 'edge', edge: e.id })}
      />,
    );
  }
  return (
    <>
      <svg className="sm-edges" aria-hidden="false">
        <Markers />
        {lines}
      </svg>
      {scene.cards.map((c) => (
        <Card key={c.id} card={c} model={model} pos={layout.pos.get(c.id)!} isSel={isSel} />
      ))}
      {scene.pills.map((p) => {
        const pt = layout.pos.get(p.id)!;
        const d = p.data;
        const sel = isSel({ kind: 'data', path: d.path });
        return (
          <div
            key={p.id}
            className={`sm-data${sel ? ' sel' : ''}${live.over === `pill|${d.path}` ? ' drop-ok' : ''}`}
            data-mid={p.id}
            data-hit=""
            data-move={p.id}
            data-drop={`pill|${d.path}`}
            role="button"
            tabIndex={-1}
            style={{ left: pt.x, top: pt.y }}
            onClick={(e) => {
              e.stopPropagation();
              select({ kind: 'data', path: d.path });
            }}
            onDoubleClick={() => useEditor.getState().showPanel('data')}
          >
            <span className="sm-data-name">{d.path.replace(/^data\./, '')}</span>
            <span className={`sm-data-value${play.on && d.path in play.data ? ' live' : ''}`}>
              {play.on && d.path in play.data
                ? liveValue(play.data[d.path])
                : d.value !== undefined
                  ? JSON.stringify(d.value)
                  : d.kind === 'unknown'
                    ? 'not declared'
                    : ''}
              {d.simulated && <span className="sm-tag">simulated</span>}
            </span>
            {live.editable && (
              <span
                className="sm-handle"
                data-handle={`pill|${d.path}`}
                title="Drag to a state group: it reacts to this value"
              />
            )}
          </div>
        );
      })}
    </>
  );
}

function Card({
  card,
  model,
  pos,
  isSel,
}: {
  card: ProjectCard;
  model: MapModel;
  pos: { x: number; y: number };
  isSel: (s: MapSel) => boolean;
}) {
  const select = (s: MapSel) => useStateMap.getState().select(s);
  const d = card.doc;
  const sel = isSel({ kind: 'doc', docId: d.id });
  return (
    <div
      className={`sm-card${sel ? ' sel' : ''}`}
      data-mid={card.id}
      data-hit=""
      data-move={card.id}
      style={{ left: pos.x, top: pos.y }}
      onClick={(e) => {
        e.stopPropagation();
        select({ kind: 'doc', docId: d.id });
      }}
      onDoubleClick={() => useStateMap.getState().showDoc(d.id)}
      title="Double-click to show this document's states"
    >
      <header>
        {d.name}
        <span className="sm-kind">{KIND_WORDS[d.kind] ?? d.kind}</span>
      </header>
      {card.rows.map((r) =>
        r.group ? (
          <GroupRow key={r.id} id={r.id} group={r.group} model={model} isSel={isSel} />
        ) : (
          <div
            key={r.id}
            className={`sm-row sm-trig${isSel({ kind: 'trigger', trigger: r.trigger!.key }) ? ' sel' : ''}`}
            data-mid={r.id}
            data-row=""
            onClick={(e) => {
              e.stopPropagation();
              select({ kind: 'trigger', trigger: r.trigger!.key });
            }}
          >
            {r.trigger!.cause}
          </div>
        ),
      )}
      {card.rows.length === 0 && <div className="sm-row sm-muted">No state groups</div>}
    </div>
  );
}

function GroupRow({
  id,
  group: g,
  model,
  isSel,
}: {
  id: string;
  group: MapGroup;
  model: MapModel;
  isSel: (s: MapSel) => boolean;
}) {
  const live = useContext(LiveContext);
  const play = useContext(PlayContext);
  const now = play.counts.get(g.docId)?.get(g.name);
  const problems = groupProblems(model.problems, g);
  const sel = isSel({ kind: 'group', group: g.key });
  const drop = `row|${g.key}`;
  return (
    <div
      className={`sm-row${sel ? ' sel' : ''}${live.over === drop ? ' drop-ok' : ''}`}
      data-mid={id}
      data-row=""
      data-drop={drop}
      onClick={(e) => {
        e.stopPropagation();
        useStateMap.getState().select({ kind: 'group', group: g.key });
      }}
    >
      <div className="sm-g">
        {g.name}
        <span className="sm-tag">{g.auto ? 'automatic' : 'manual'}</span>
      </div>
      <div className="sm-chips">
        {g.states.map((s) => (
          <span
            key={s.name}
            className={`sm-chip${s.name === g.initial ? ' start' : ''}${(now?.get(s.name) ?? 0) > 0 ? ' cur' : ''}`}
          >
            {s.name}
          </span>
        ))}
      </div>
      {problems.length > 0 && (
        <div className="sm-warn">
          ⚠{' '}
          {problems.some((p) => p.code === 'stateMap.sameRules')
            ? problems
                .find((p) => p.code === 'stateMap.sameRules')!
                .message.replace(/^Group "[^"]*" has the /, '')
            : `${problems.length} state${problems.length > 1 ? 's' : ''} never reached`}
        </div>
      )}
      {live.editable && (
        <span
          className="sm-handle"
          data-handle={drop}
          title="Drag to a data value: each state writes its name there"
        />
      )}
    </div>
  );
}

// ---- one document ---------------------------------------------------------------------------------

/** A live data value, short: numbers to two decimals. */
function liveValue(v: unknown): string {
  if (typeof v === 'number') return String(Math.round(v * 100) / 100);
  return JSON.stringify(v) ?? '';
}
