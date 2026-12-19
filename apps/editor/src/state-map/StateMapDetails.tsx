/**
 * The Inspector while the State map is in front (07 § 7.22): what is selected on the map, where
 * it comes from, and buttons to the panels that change it.
 */
import type { ReactNode } from 'react';

import {
  removeMapActions,
  removeTriggerAt,
  type MapLink,
  type MapTrigger,
  type StateLink,
} from '@hmicraft/model';

import { useEditor } from '../state/editor-store';
import { actionWords, stateLinkWords, timeWords } from './describe';
import { useStateMap } from './map-store';
import { usePlayLive } from './live';
import { useMapModel, useMapScene } from './model';
import { arrowItems, editor } from './map-actions';
import { ArrowEdit, GroupEdit, RuleEdit, StateEdit } from './map-editors';
import { rulesWords } from './scene';

const KIND_WORDS: Record<string, string> = {
  screen: 'Screen',
  component: 'Component',
  scene3d: '3D scene',
};

/** Shows a trigger in the Triggers panel: its document in front, its node selected. */
function showTrigger(t: MapTrigger): void {
  const ui = useEditor.getState();
  ui.openDoc(t.docId);
  ui.setSelection(t.docId, t.nodeId === null ? [] : [t.nodeId]);
  ui.showPanel('triggers');
}

function showStates(docId: string): void {
  const ui = useEditor.getState();
  ui.openDoc(docId);
  ui.showPanel('states');
}

function Item({
  title,
  sub,
  onClick,
}: {
  title: ReactNode;
  sub?: ReactNode;
  onClick?: (() => void) | undefined;
}) {
  return (
    <div
      className={`sm-item${onClick ? ' link' : ''}`}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onKeyDown={(e) => {
        if (onClick && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onClick();
        }
      }}
    >
      {title}
      {sub !== undefined && <small>{sub}</small>}
    </div>
  );
}

export function StateMapDetails() {
  const model = useMapModel();
  const scene = useMapScene(model);
  const sel = useStateMap((s) => s.selected);
  const play = usePlayLive();
  if (model === null) return <p className="panel-empty">No project open.</p>;
  if (sel === null)
    return (
      <p className="panel-empty">
        Select a box or an arrow on the State map to see where it comes from. Double-click a
        document to see its states.
      </p>
    );
  const map = model.map;
  const docName = (id: string) => map.docs.find((d) => d.id === id)?.name ?? id;
  const where = (t: MapTrigger | undefined) =>
    t === undefined
      ? ''
      : `${docName(t.docId)}${t.nodeName ? ` · ${t.nodeName}` : ''} · on ${t.on}`;
  const groupOf = (key: string) => map.groups.get(key);
  const select = useStateMap.getState().select;

  /** One link, in words, with a jump to its trigger or group. */
  const linkItem = (l: MapLink, rulesOf?: ReadonlyMap<string, number[]>): ReactNode => {
    const t = 'trigger' in l && l.trigger !== undefined ? map.triggers.get(l.trigger) : undefined;
    switch (l.kind) {
      case 'state': {
        const g = groupOf(l.group);
        const to = l.cycle ? 'its next state' : (l.state ?? 'a state from an expression');
        return (
          <Item
            key={l.id}
            title={`${stateLinkWords(map, l, docName(l.site))} → ${g?.name ?? '?'} = ${to}`}
            sub={`${where(t)}${l.from ? ` · only in ${l.from}` : ''}${l.ignored ? ' · ignored: the group is automatic' : ''}`}
            onClick={t ? () => showTrigger(t) : undefined}
          />
        );
      }
      case 'write':
        return (
          <Item
            key={l.id}
            title={`${docName(l.site)}: ${t?.cause ?? '?'}${l.afterMs > 0 ? ` · after ${timeWords(l.afterMs)}` : ''}`}
            sub={`writes ${l.data} · ${where(t)}`}
            onClick={t ? () => showTrigger(t) : undefined}
          />
        );
      case 'open':
        return (
          <Item
            key={l.id}
            title={`${docName(l.site)}: ${t?.cause ?? '?'} → opens ${docName(l.doc)}`}
            sub={where(t)}
            onClick={t ? () => showTrigger(t) : undefined}
          />
        );
      case 'read': {
        const g = l.group !== undefined ? groupOf(l.group) : undefined;
        if (l.what === 'rule' && g)
          return (
            <Item
              key={l.id}
              title={`${docName(g.docId)} · ${g.name}`}
              sub={`${rulesWords(rulesOf?.get(g.key) ?? [l.rule ?? 0])} ${(rulesOf?.get(g.key)?.length ?? 1) > 1 ? 'read' : 'reads'} it`}
              onClick={() => select({ kind: 'group', group: g.key })}
            />
          );
        if (l.what === 'param' && g)
          return (
            <Item
              key={l.id}
              title={`${docName(g.docId)} · ${g.name}`}
              sub={`through param ${l.param ?? '?'} in ${docName(l.site)}`}
              onClick={() => select({ kind: 'group', group: g.key })}
            />
          );
        return (
          <Item
            key={l.id}
            title={`${docName(l.site)}: ${t?.cause ?? '?'}`}
            sub={l.what === 'dataChanged' ? 'waits for it to change' : 'reads it in its condition'}
            onClick={t ? () => showTrigger(t) : undefined}
          />
        );
      }
    }
  };

  switch (sel.kind) {
    case 'doc': {
      const d = map.docs.find((x) => x.id === sel.docId);
      if (!d) return null;
      return (
        <div className="inspector sm-ins">
          <section>
            <h3>{KIND_WORDS[d.kind] ?? d.kind}</h3>
            <div className="sm-big">{d.name}</div>
            <div className="sm-muted">{d.path}</div>
            {d.uses > 0 && (
              <div className="sm-muted">
                Placed in {d.uses} place{d.uses > 1 ? 's' : ''}
              </div>
            )}
          </section>
          <section>
            <h3>State groups</h3>
            {d.groups.length === 0 && <div className="sm-muted">None</div>}
            {d.groups.map((g) => (
              <Item
                key={g.key}
                title={g.name}
                sub={`${g.auto ? 'automatic' : 'manual'} · ${g.states.map((s) => s.name).join(', ')}`}
                onClick={() => select({ kind: 'group', group: g.key })}
              />
            ))}
            <div className="sm-btns">
              <button type="button" onClick={() => useStateMap.getState().showDoc(d.id)}>
                Show its states
              </button>
              <button type="button" onClick={() => useEditor.getState().openDoc(d.id)}>
                Open on canvas
              </button>
            </div>
          </section>
        </div>
      );
    }
    case 'group':
    case 'state':
    case 'rule': {
      const g = groupOf(sel.group);
      // Gone (deleted, renamed, an undo): nothing to show.
      if (!g || (sel.kind === 'state' && !g.states.some((s) => s.name === sel.state)))
        return <p className="panel-empty">Select a box or an arrow on the State map.</p>;
      if (sel.kind === 'rule' && sel.index >= g.rules.length)
        return <p className="panel-empty">Select a box or an arrow on the State map.</p>;
      const problems = model.problems.filter(
        (p) => p.docId === g.docId && `${p.path}/`.startsWith(`/stateGroups/${String(g.at[1])}/`),
      );
      const into = map.links.filter((l): l is StateLink => l.kind === 'state' && l.group === g.key);
      const reads = [...new Set(g.rules.flatMap((r) => r.reads))];
      const effects = [...map.triggers.values()].filter(
        (t) =>
          t.docId === g.docId &&
          t.group === g.name &&
          (t.on === 'stateEntered' || t.on === 'stateExited') &&
          (sel.kind !== 'state' || t.state === undefined || t.state === sel.state),
      );
      const head =
        sel.kind === 'rule' ? (
          <section>
            <h3>
              {sel.index < 0 ? `Otherwise, in ${g.name}` : `Rule ${sel.index + 1} of ${g.name}`}
            </h3>
            {/* Editable: the Edit section below shows the condition and the state. */}
            {!editor() && sel.index >= 0 && (
              <pre className="sm-code">{g.rules[sel.index]?.when}</pre>
            )}
            {!editor() && (
              <div className="sm-row2">
                <span className="sm-lab">Then</span>
                <b>{sel.index < 0 ? (g.otherwise ?? g.initial) : g.rules[sel.index]?.state}</b>
              </div>
            )}
            {sel.index < 0 && <div className="sm-muted">When no rule is true.</div>}
            {sel.index >= 0 && (g.rules[sel.index]?.reads.length ?? 0) > 0 && (
              <div className="sm-pills">
                {g.rules[sel.index]!.reads.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className="sm-pill"
                    onClick={() => select({ kind: 'data', path: p })}
                  >
                    {p}
                  </button>
                ))}
              </div>
            )}
          </section>
        ) : sel.kind === 'state' ? (
          <section>
            <h3>State</h3>
            <div className="sm-big">{sel.state}</div>
            <div className="sm-muted">
              {docName(g.docId)} · {g.name}
              {sel.state === g.initial ? ' · start state' : ''}
            </div>
            {play.on && (
              <div className="sm-row2">
                <span className="sm-lab">Now</span>
                {(play.counts.get(g.docId)?.get(g.name)?.get(sel.state) ?? 0) > 0
                  ? `current (${play.counts.get(g.docId)!.get(g.name)!.get(sel.state)} of ${play.perDoc.get(g.docId) ?? 0})`
                  : 'not current'}
              </div>
            )}
            <div className="sm-muted">
              {(() => {
                const n = g.states.find((s) => s.name === sel.state)?.overrides ?? 0;
                return n === 0 ? 'Changes nothing yet' : `Changes ${n} prop${n > 1 ? 's' : ''}`;
              })()}
            </div>
          </section>
        ) : (
          <section>
            <h3>State group</h3>
            <div className="sm-big">{g.name}</div>
            <div className="sm-muted">
              {docName(g.docId)} ·{' '}
              {g.auto ? 'automatic: rules choose the state' : 'manual: triggers set the state'}
            </div>
            <div className="sm-muted">
              Changes {g.durationMs > 0 ? `in ${timeWords(g.durationMs)}` : 'instantly'}
            </div>
            {play.on && <NowLine counts={play.counts.get(g.docId)?.get(g.name)} />}
            <div className="sm-pills">
              {g.states.map((s) => (
                <button
                  key={s.name}
                  type="button"
                  className={`sm-pill${s.name === g.initial ? ' start' : ''}`}
                  onClick={() => select({ kind: 'state', group: g.key, state: s.name })}
                >
                  {s.name}
                </button>
              ))}
            </div>
          </section>
        );
      const reachedBy =
        sel.kind === 'rule'
          ? []
          : into.filter(
              (l) =>
                sel.kind === 'group' || l.cycle || l.state === sel.state || l.from === sel.state,
            );
      const chosenBy =
        sel.kind === 'state' && g.auto
          ? g.rules.flatMap((r, i) => (r.state === sel.state ? [i] : []))
          : [];
      return (
        <div className="inspector sm-ins">
          {head}
          {sel.kind === 'state' && <StateEdit g={g} state={sel.state} />}
          {sel.kind === 'group' && <GroupEdit g={g} />}
          {sel.kind === 'rule' && <RuleEdit g={g} index={sel.index} />}
          {g.auto && sel.kind === 'group' && (
            <section>
              <h3>Rules, first match wins</h3>
              {g.rules.map((r, i) => (
                <Item
                  key={i}
                  title={`${i + 1} → ${r.state}`}
                  sub={r.when}
                  onClick={() => select({ kind: 'rule', group: g.key, index: i })}
                />
              ))}
              <Item title={`otherwise → ${g.otherwise ?? g.initial}`} />
            </section>
          )}
          {sel.kind === 'state' && g.auto && (
            <section>
              <h3>Chosen by</h3>
              {chosenBy.map((i) => (
                <Item
                  key={i}
                  title={`Rule ${i + 1}`}
                  sub={g.rules[i]!.when}
                  onClick={() => select({ kind: 'rule', group: g.key, index: i })}
                />
              ))}
              {(g.otherwise ?? g.initial) === sel.state && (
                <Item title="Otherwise" sub="When no rule is true" />
              )}
              {chosenBy.length === 0 && (g.otherwise ?? g.initial) !== sel.state && (
                <div className="sm-warn">No rule chooses it.</div>
              )}
            </section>
          )}
          {!g.auto && sel.kind !== 'rule' && (
            <section>
              <h3>{sel.kind === 'state' ? 'Arrows in and out' : 'Set by'}</h3>
              {reachedBy.length === 0 && <div className="sm-muted">Nothing sets it.</div>}
              {reachedBy.map((l) => linkItem(l))}
            </section>
          )}
          {g.auto && into.length > 0 && sel.kind === 'group' && (
            <section>
              <h3>Ignored</h3>
              <div className="sm-warn">
                These set a state of an automatic group; the rules decide, so they do nothing.
              </div>
              {into.map((l) => linkItem(l))}
            </section>
          )}
          {effects.length > 0 && sel.kind !== 'rule' && (
            <section>
              <h3>On enter and exit</h3>
              {effects.map((t) => (
                <Item
                  key={t.key}
                  title={`${t.on === 'stateExited' ? 'On exit' : 'On enter'} ${t.state ?? 'every state'}`}
                  sub={t.actions.map((a) => actionWords(a, docName)).join(' · ') || 'nothing yet'}
                  onClick={() => showTrigger(t)}
                />
              ))}
            </section>
          )}
          {g.auto && sel.kind === 'group' && reads.length > 0 && (
            <section>
              <h3>Reads</h3>
              <div className="sm-pills">
                {reads.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className="sm-pill"
                    onClick={() => select({ kind: 'data', path: p })}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </section>
          )}
          {problems.length > 0 && (
            <section>
              <h3>Problems</h3>
              {problems.map((p) => (
                <div key={`${p.code}${p.path}`} className="sm-warn">
                  {p.message}
                </div>
              ))}
            </section>
          )}
          <section>
            <div className="sm-btns">
              <button type="button" onClick={() => showStates(g.docId)}>
                Show in States panel
              </button>
              {sel.kind === 'state' && (
                <button
                  type="button"
                  onClick={() => {
                    const ui = useEditor.getState();
                    ui.setPinned(g.docId, { group: g.name, state: sel.state });
                    ui.openDoc(g.docId);
                  }}
                >
                  Open with it pinned
                </button>
              )}
            </div>
          </section>
        </div>
      );
    }
    case 'data': {
      const d = map.data.find((x) => x.path === sel.path);
      const writes = map.links.filter((l) => l.kind === 'write' && l.data === sel.path);
      // Rules of one group read it once on the list ("rules 1–4").
      const reads: MapLink[] = [];
      const byGroup = new Map<string, number[]>();
      for (const l of map.links) {
        if (l.kind !== 'read' || l.data !== sel.path) continue;
        if (l.what === 'rule' && l.group !== undefined) {
          const seen = byGroup.get(l.group);
          if (seen) {
            seen.push(l.rule ?? 0);
            continue;
          }
          byGroup.set(l.group, [l.rule ?? 0]);
        }
        reads.push(l);
      }
      return (
        <div className="inspector sm-ins">
          <section>
            <h3>Data value</h3>
            <div className="sm-big mono">{sel.path}</div>
            {d && (
              <>
                <div className="sm-row2">
                  <span className="sm-lab">Kind</span>
                  {d.kind === 'unknown'
                    ? 'not declared'
                    : d.simulated
                      ? `${d.kind} (simulated)`
                      : 'value'}
                </div>
                {d.value !== undefined && (
                  <div className="sm-row2">
                    <span className="sm-lab">{d.simulated ? 'Design value' : 'Starts at'}</span>
                    <code>{JSON.stringify(d.value)}</code>
                  </div>
                )}
              </>
            )}
          </section>
          <section>
            <h3>Written by</h3>
            {writes.length === 0 && (
              <div className="sm-muted">
                {d?.simulated ? 'The simulation.' : 'Nothing: it keeps its value.'}
              </div>
            )}
            {writes.map((l) => linkItem(l))}
          </section>
          <section>
            <h3>Read by</h3>
            {reads.length === 0 && <div className="sm-muted">No rule or trigger.</div>}
            {reads.map((l) => linkItem(l, byGroup))}
          </section>
          <section>
            <div className="sm-btns">
              <button type="button" onClick={() => useEditor.getState().showPanel('data')}>
                Show in Data panel
              </button>
            </div>
          </section>
        </div>
      );
    }
    case 'trigger': {
      const t = map.triggers.get(sel.trigger);
      if (!t) return null;
      const out = map.links.filter(
        (l) => 'trigger' in l && l.trigger === t.key && l.kind !== 'read',
      );
      return (
        <div className="inspector sm-ins">
          <section>
            <h3>Trigger</h3>
            <div className="sm-big">{t.cause}</div>
            <div className="sm-muted">{where(t)}</div>
          </section>
          <section>
            <h3>Actions</h3>
            {t.actions.length === 0 && <div className="sm-muted">None yet</div>}
            {t.actions.map((a, i) => (
              <div key={i} className="sm-line-item">
                {actionWords(a, docName)}
              </div>
            ))}
          </section>
          {out.length > 0 && (
            <section>
              <h3>On the map</h3>
              {out.map((l) => linkItem(l))}
            </section>
          )}
          <section>
            <div className="sm-btns">
              <button type="button" onClick={() => showTrigger(t)}>
                Show in Triggers panel
              </button>
              {editor() && (
                <button
                  type="button"
                  onClick={() => {
                    if (
                      editor()?.runMapEdit(() =>
                        removeTriggerAt(t.docId, t.at, `Delete ${t.cause}`),
                      )
                    )
                      select(null);
                  }}
                >
                  Delete trigger
                </button>
              )}
            </div>
          </section>
        </div>
      );
    }
    case 'edge': {
      let links: readonly MapLink[] = [];
      let title = 'Line';
      if (scene?.scope === 'project') {
        const e = scene.scene.edges.find((x) => x.id === sel.edge);
        links = e?.links ?? [];
        title =
          e === undefined
            ? 'Line'
            : {
                state: 'Sets a state',
                write: 'Writes a value',
                read: 'Reads a value',
                open: 'Opens an overlay',
              }[e.kind];
      } else if (scene?.scope === 'doc') {
        for (const f of scene.scene?.frames ?? []) {
          const a = f.arcs.find((x) => x.id === sel.edge);
          if (a) {
            links = a.links;
            title = `${a.from} → ${a.to}`;
          }
          const s = f.stubs.find((x) => x.id === sel.edge);
          if (s) {
            links = s.links;
            title = `Any state → ${s.to}`;
          }
        }
      }
      const first = links.find((l) => 'trigger' in l && l.trigger !== undefined);
      const t =
        first && 'trigger' in first && first.trigger ? map.triggers.get(first.trigger) : undefined;
      // An arrow the map wrote (one trigger, one set-state) is edited right here.
      const items = arrowItems(map, links);
      const one = items.length === 1 ? items[0]! : null;
      const group = one ? map.groups.get(one.link.group) : undefined;
      if (scene?.scope === 'doc' && one?.spec && group && editor())
        return (
          <div className="inspector sm-ins">
            <section>
              <h3>Arrow</h3>
              <div className="sm-big">{title}</div>
              <div className="sm-muted">
                Group {group.name} · {docName(group.docId)}
              </div>
            </section>
            <ArrowEdit key={one.link.id} item={one} g={group} map={map} />
          </div>
        );
      return (
        <div className="inspector sm-ins">
          <section>
            <h3>Arrow</h3>
            <div className="sm-big">{title}</div>
          </section>
          <section>
            <h3>What makes it happen</h3>
            {links.length === 0 && <div className="sm-muted">Nothing any more.</div>}
            {links.map((l) => linkItem(l))}
            {editor() && links.length > 0 && links.every((l) => l.kind !== 'read') && (
              <div className="sm-muted">
                Made in the Triggers panel: change it there, or delete it here.
              </div>
            )}
          </section>
          {t && (
            <section>
              <div className="sm-btns">
                <button type="button" onClick={() => showTrigger(t)}>
                  Show in Triggers panel
                </button>
                {editor() && links.every((l) => l.kind !== 'read') && (
                  <button
                    type="button"
                    onClick={() => {
                      const ok = editor()?.runMapEdit(() =>
                        removeMapActions(
                          links.map((l) => ({ docId: l.site, at: l.at })),
                          links.length > 1 ? 'Delete arrows' : 'Delete arrow',
                        ),
                      );
                      if (ok) select(null);
                    }}
                  >
                    Delete
                  </button>
                )}
              </div>
            </section>
          )}
        </div>
      );
    }
  }
}

/** The group's current states while the prototype plays. */
function NowLine({ counts }: { counts: ReadonlyMap<string, number> | undefined }) {
  const list = counts ? [...counts].filter(([, n]) => n > 0) : [];
  return (
    <div className="sm-row2">
      <span className="sm-lab">Now</span>
      {list.length === 0 ? (
        <span className="sm-muted">not on screen</span>
      ) : (
        <span>
          {list.map(([s, n]) => (list.length > 1 || n > 1 ? `${s} (${n})` : s)).join(', ')}
        </span>
      )}
    </div>
  );
}
