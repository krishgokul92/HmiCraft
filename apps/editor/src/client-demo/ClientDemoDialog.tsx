/**
 * **File → Client demo…** (07 § 7.25): which buttons a client gets beside the running prototype.
 * On the left the list, in groups: what is ticked is in the demo; each button has a name of its
 * own, and its range or its options. On the right the panel as the client sees it. The list is
 * saved in the project; **Save as one file…** writes the demo.
 */
import { demoProblem, demoTarget, suggestClientDemo, type ClientDemoList } from '@hmicraft/model';
import { demoBar, DemoPanel, type DemoState } from '@hmicraft/player';
import type { ClientDemo, ClientDemoControl, ClientDemoStep } from '@hmicraft/schema';
import { useEffect, useMemo, useRef, useState } from 'react';

import { demoList } from '../export/client-demo';
import type { WebExporter } from '../export/exporter';
import { useEditor } from '../state/editor-store';
import { NumInput } from '../ui/fields';
import { useTyped } from '../ui/typed-text';
import { CaseDetails, type StepChoices } from './CaseDetails';
import './client-demo.css';
import { useClientDemo, type ClientDemoExporter } from './demo-exporter';
import {
  addControls,
  changeControl,
  changeSetup,
  demoCount,
  demoOptions,
  demoView,
  demoWhat,
  freeGroupName,
  moveControl,
  moveGroup,
  regroup,
  renameGroup,
  setOn,
  startState,
} from './demo-list';
import { Movers } from './Movers';
import { Results, SaidList, saidOf, type Said } from './Results';
import { caseText, newCase, runsByItself, stepTargets, wholeOnly, type StepValue } from './steps';

interface Props {
  exporter: ClientDemoExporter;
  /** The screens, devices, themes and languages of the project. */
  choices: WebExporter;
}

export function ClientDemoDialog(props: Props) {
  const open = useClientDemo((s) => s.open);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && useClientDemo.getState().status.state !== 'saving')
        useClientDemo.getState().setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  return open ? <DemoForm {...props} /> : null;
}

function DemoForm({ exporter, choices }: Props) {
  useEditor((s) => s.revision);
  const status = useClientDemo((s) => s.status);
  const results = useClientDemo((s) => s.results);
  const store = exporter.store;
  const view = demoView(store);
  const { demo, saved, unread, more, others } = view;
  const options = demoOptions(store, demo);
  /** The use case that was just made: its steps are open. */
  const [made, setMade] = useState<string | null>(null);
  /** What was tried in the preview and is not as at the start. */
  const [tried, setTried] = useState<readonly ClientDemoStep[]>([]);
  // The names of the list come first, then those of the suggestions.
  const named = demo.groups.flatMap((g) => g.controls);
  const targets = stepTargets([
    ...named,
    ...[...more.flat(), ...others.flatMap((g) => g.suggestions)].map((x) => x.control),
  ]);
  const stepChoices = (): StepChoices => {
    const start = startState(store, options);
    const pick = (list: readonly ClientDemoControl[]) => [...stepTargets(list).values()];
    const groups = [
      ...demo.groups.map((g, i) => ({
        name: g.name,
        targets: pick([...g.controls, ...more[i]!.map((x) => x.control)]),
      })),
      ...others.map((g) => ({ name: g.name, targets: pick(g.suggestions.map((x) => x.control)) })),
    ].filter((g) => g.targets.length > 0);
    return {
      groups,
      keys: [...named, ...more.flat().map((x) => x.control)].flatMap((c) =>
        c.kind === 'key' ? [{ key: c.key, name: c.name }] : [],
      ),
      start: (path) =>
        path === 'theme' || path === 'locale' || path === 'screen' ? start[path] : start.data[path],
      simulated: (path) => runsByItself(store, path),
      whole: (path) => wholeOnly(store, path),
    };
  };
  /** The group of the use cases: the first one that has some. */
  const caseGroup = demo.groups.findIndex((g) => g.controls.some((c) => c.kind === 'case'));
  const readOnly = store.readOnly;
  const busy = status.state === 'saving';
  const { on, broken } = demoCount(store, demo);
  const change = (next: ClientDemo | undefined, label?: string): void => {
    exporter.change(next, label);
    if (status.state !== 'idle') useClientDemo.getState().setStatus({ state: 'idle' });
  };
  const all = suggestClientDemo(store, options.startScreen ?? '').flatMap((g) => g.suggestions);
  /** As the project suggests it; null for one of one's own. */
  const suggestedOf = (c: ClientDemoControl): ClientDemoControl | null => {
    const same = all.find((s) => demoTarget(s.control) === demoTarget(c));
    return same === undefined ? null : setOn(same.control, c.off !== true);
  };
  const makeCase = (steps: readonly ClientDemoStep[]): void => {
    const control = newCase(named, steps);
    setMade(control.id);
    setTried([]);
    change(
      addControls(demo, caseGroup >= 0 ? caseGroup : 'Use cases', [control]),
      `Add ${control.name}`,
    );
  };
  const project = store.listDocs('project')[0];
  const projectName = project?.data['name'];
  const title = typeof projectName === 'string' ? projectName : 'Prototype';
  const said = saidOf(results, project?.id ?? '');
  const logo = useLogo(exporter, demo.logo);
  const hasCase = named.some(
    (c) => c.kind === 'case' && c.off !== true && demoProblem(store, c) === null,
  );

  return (
    <div className="modal-backdrop">
      <div
        className="modal client-demo"
        role="dialog"
        aria-modal="true"
        aria-labelledby="client-demo-title"
      >
        <header className="cd-head">
          <h2 id="client-demo-title">Client demo</h2>
          <p className="muted">
            One HTML file with the running prototype and these buttons. Your client opens it in a
            browser, without an installation and without the internet.
          </p>
        </header>
        <div className="cd-body">
          <div className="cd-list">
            <Results
              results={results}
              project={project?.id ?? ''}
              listed={new Set(named.flatMap((c) => (c.kind === 'case' ? [c.id] : [])))}
              close={(r) => exporter.closeResult(r)}
            />
            <fieldset className="cd-start" disabled={readOnly}>
              <label>
                <span>Title</span>
                <NameInput
                  label="Title"
                  value={demo.title ?? title}
                  onChange={(t) =>
                    change(changeSetup(view, { title: t === title ? undefined : t }))
                  }
                />
              </label>
              <Pick
                label="Starts with"
                value={options.startScreen ?? ''}
                from={choices.screens()}
                // The size of the screen says the display again.
                onChange={(startScreen) =>
                  change(changeSetup(view, { startScreen, deviceProfile: undefined }))
                }
              />
              <Pick
                label="Display"
                value={options.deviceProfile}
                from={choices.devices()}
                onChange={(deviceProfile) => change(changeSetup(view, { deviceProfile }))}
              />
              {choices.themes().length > 1 && (
                <Pick
                  label="Theme"
                  value={options.theme}
                  from={choices.themes().map((id) => ({ id, name: id }))}
                  onChange={(theme) => change(changeSetup(view, { theme }))}
                />
              )}
              {choices.locales().length > 1 && (
                <Pick
                  label="Language"
                  value={options.locale}
                  from={choices.locales().map((id) => ({ id, name: id }))}
                  onChange={(locale) => change(changeSetup(view, { locale }))}
                />
              )}
              <label>
                <span>Client</span>
                <FreeInput
                  label="Client"
                  placeholder="Name, shown under the title"
                  value={demo.client ?? ''}
                  onChange={(t) => change(changeSetup(view, { client: t === '' ? undefined : t }))}
                />
              </label>
              <div className="cd-logo" role="group" aria-label="Logo of the client">
                <span>Logo</span>
                <div>
                  {logo.src !== null && <img src={logo.src} alt="Logo of the client" />}
                  {logo.missing && <span className="error">The file is gone.</span>}
                  <button
                    type="button"
                    className="secondary"
                    onClick={() =>
                      void exporter.chooseLogo().then((file) => {
                        if (file !== null)
                          change(
                            changeSetup(demoView(store), { logo: file }),
                            'Choose client logo',
                          );
                      })
                    }
                  >
                    {demo.logo === undefined ? 'Choose…' : 'Change…'}
                  </button>
                  {demo.logo !== undefined && (
                    <button
                      type="button"
                      className="link"
                      onClick={() => change(changeSetup(view, { logo: undefined }))}
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
              <label className="cd-checklist">
                <input
                  type="checkbox"
                  checked={demo.checklist !== false}
                  onChange={(e) =>
                    change(changeSetup(view, { checklist: e.target.checked ? undefined : false }))
                  }
                />
                Your client marks each use case as OK or not OK, and sends you the result as a file
                {demo.checklist !== false && !hasCase && (
                  <span className="muted">There is no use case in this demo yet.</span>
                )}
              </label>
            </fieldset>

            {demo.groups.map((g, gi) => (
              <section key={gi} className="cd-group" aria-label={g.name}>
                <div className="cd-group-head">
                  <NameInput
                    label={`Name of group ${g.name}`}
                    className="cd-group-name"
                    value={g.name}
                    disabled={readOnly}
                    onChange={(name) => change(renameGroup(demo, gi, name))}
                  />
                  <Movers
                    what={`group ${g.name}`}
                    first={gi === 0}
                    last={gi === demo.groups.length - 1}
                    disabled={readOnly}
                    move={(by) => change(moveGroup(demo, gi, by))}
                  />
                </div>
                <ul>
                  {g.controls.map((c, ci) => (
                    <ControlRow
                      key={demoTarget(c)}
                      control={c}
                      problem={demoProblem(store, c)}
                      unread={unread.has(demoTarget(c))}
                      what={c.kind === 'case' ? caseText(c, targets) : demoWhat(c)}
                      steps={stepChoices}
                      said={c.kind === 'case' ? (said.get(c.id) ?? []) : []}
                      startOpen={c.kind === 'case' && c.id === made}
                      readOnly={readOnly}
                      groups={demo.groups.map((x) => x.name)}
                      group={gi}
                      first={ci === 0}
                      last={ci === g.controls.length - 1}
                      change={(next) => change(changeControl(demo, gi, ci, next))}
                      move={(by) => change(moveControl(demo, gi, ci, by))}
                      regroup={(to) =>
                        change(regroup(demo, gi, ci, to === null ? freeGroupName(demo) : to))
                      }
                      suggested={suggestedOf(c)}
                    />
                  ))}
                </ul>
                <More
                  items={more[gi]!.map((s) => s.control)}
                  name={g.name}
                  readOnly={readOnly}
                  what={(c) => (c.kind === 'case' ? caseText(c, targets) : demoWhat(c))}
                  add={(c) => change(addControls(demo, gi, [c]))}
                />
                {gi === caseGroup && <NewCase disabled={readOnly} make={() => makeCase([])} />}
              </section>
            ))}
            {caseGroup < 0 && !others.some((g) => g.name === 'Use cases') && (
              <section className="cd-group" aria-label="Use cases">
                <div className="cd-group-head">
                  <span className="cd-group-name muted">Use cases</span>
                </div>
                <NewCase disabled={readOnly} make={() => makeCase([])} />
              </section>
            )}
            {others.map((g) => (
              <section key={`other ${g.name}`} className="cd-group" aria-label={g.name}>
                <div className="cd-group-head">
                  <span className="cd-group-name muted">{g.name}</span>
                </div>
                <More
                  items={g.suggestions.map((s) => s.control)}
                  name={g.name}
                  readOnly={readOnly}
                  what={(c) => (c.kind === 'case' ? caseText(c, targets) : demoWhat(c))}
                  add={(c) => change(addControls(demo, g.name, [c]))}
                />
                {caseGroup < 0 && g.name === 'Use cases' && (
                  <NewCase disabled={readOnly} make={() => makeCase([])} />
                )}
              </section>
            ))}
          </div>
          <div className="cd-preview">
            <p className="muted">What your client sees beside the prototype</p>
            <PanelPreview exporter={exporter} demo={demo} logo={logo.src} tried={setTried} />
            <button
              type="button"
              className="secondary"
              disabled={readOnly || tried.length === 0}
              title="Set values in the panel above, then press here"
              onClick={() => makeCase(tried)}
            >
              Make a use case of these values
            </button>
          </div>
        </div>
        <footer className="cd-foot">
          <div className="cd-status">
            {status.state === 'idle' && (
              <span className="muted">
                {on === 1 ? '1 button' : `${on} buttons`}
                {broken > 0 && `, ${broken} left out because they no longer fit the project`}
                {saved ? '' : ' suggested from your project'}
                {saved && !readOnly && (
                  <>
                    {' · '}
                    <button
                      type="button"
                      className="link"
                      onClick={() =>
                        change(
                          changeSetup({ demo, saved: false }, {}),
                          'Suggest the client demo again',
                        )
                      }
                    >
                      Suggest again
                    </button>
                  </>
                )}
              </span>
            )}
            {status.state === 'saving' && <span role="status">Saving the demo…</span>}
            {status.state === 'error' && (
              <span className="error" role="alert">
                {status.what}: {status.message}
              </span>
            )}
            {status.state === 'done' && (
              <span role="status">
                Saved <code>{status.file.path}</code> ({size(status.file.bytes)}).{' '}
                <button
                  type="button"
                  className="link"
                  onClick={() => exporter.reveal(status.file.path)}
                >
                  Show in folder
                </button>
              </span>
            )}
            {!exporter.available && (
              <span className="muted"> Saving needs the HmiCraft desktop app.</span>
            )}
          </div>
          <div className="modal-actions">
            <button
              type="button"
              className="secondary"
              disabled={busy}
              title="Files that your clients saved in the demo and sent back"
              onClick={() => void exporter.openResults()}
            >
              Open results…
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => useClientDemo.getState().setOpen(false)}
            >
              Close
            </button>
            <button
              type="button"
              disabled={busy || !exporter.available}
              onClick={() => void exporter.save(demo)}
            >
              Save as one file…
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

const size = (bytes: number): string => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

/** A name: it cannot be empty. */
function NameInput({
  label,
  value,
  onChange,
  disabled,
  className,
}: {
  label: string;
  value: string;
  onChange(name: string): void;
  disabled?: boolean;
  className?: string;
}) {
  const typed = useTyped(value, (text) => {
    const name = text.trim();
    if (name !== '' && name !== value) onChange(name);
  });
  return <input aria-label={label} className={className} disabled={disabled} {...typed} />;
}

function Pick({
  label,
  value,
  from,
  onChange,
}: {
  label: string;
  value: string;
  from: readonly { id: string; name: string }[];
  onChange(id: string): void;
}) {
  return (
    <label>
      <span>{label}</span>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {from.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The suggestions that are not in the list. */
function More({
  items,
  name,
  readOnly,
  what,
  add,
}: {
  items: readonly ClientDemoControl[];
  name: string;
  readOnly: boolean;
  what(control: ClientDemoControl): string;
  add(control: ClientDemoControl): void;
}) {
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;
  return (
    <div className="cd-more">
      <button
        type="button"
        className="link"
        aria-expanded={open}
        aria-label={`${items.length} more for ${name}`}
        onClick={() => setOpen(!open)}
      >
        {open ? '▾' : '▸'} {items.length} more
      </button>
      {open && (
        <ul>
          {items.map((c) => (
            <li key={demoTarget(c)} className="cd-row off">
              <div className="cd-line">
                <input
                  type="checkbox"
                  aria-label={`Add ${c.name}`}
                  checked={false}
                  disabled={readOnly}
                  onChange={() => add(c)}
                />
                <span className="cd-name">{c.name}</span>
                <span className="cd-what muted">{what(c)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Under the use cases. */
const NewCase = ({ disabled, make }: { disabled: boolean; make(): void }) => (
  <div className="cd-more">
    <button type="button" className="link" disabled={disabled} onClick={make}>
      + New use case
    </button>
  </div>
);

function ControlRow({
  control: c,
  problem,
  unread,
  what,
  steps,
  said,
  startOpen,
  readOnly,
  groups,
  group,
  first,
  last,
  change,
  move,
  regroup: toGroup,
  suggested,
}: {
  control: ClientDemoControl;
  problem: string | null;
  /** Nothing on the screens of this demo reads its field. */
  unread: boolean;
  what: string;
  steps(): StepChoices;
  /** What clients said of it. */
  said: readonly Said[];
  startOpen: boolean;
  readOnly: boolean;
  groups: readonly string[];
  group: number;
  first: boolean;
  last: boolean;
  change(next: ClientDemoControl | null): void;
  move(by: -1 | 1): void;
  /** null: a new group. */
  regroup(to: number | null): void;
  /** What the project suggests for it; null: it is one of one's own. */
  suggested: ClientDemoControl | null;
}) {
  const [open, setOpen] = useState(startOpen);
  return (
    <li className={`cd-row${c.off === true ? ' off' : ''}`}>
      <div className="cd-line">
        <input
          type="checkbox"
          aria-label={`${c.name} in the demo`}
          checked={c.off !== true && problem === null}
          disabled={readOnly || problem !== null}
          onChange={(e) => change(setOn(c, e.target.checked))}
        />
        <NameInput
          label={`Name of ${c.name}`}
          className="cd-name"
          value={c.name}
          disabled={readOnly}
          onChange={(name) => change({ ...c, name })}
        />
        {problem === null ? (
          <span className="cd-what muted" title={what}>
            {unread ? 'not used on the screens of this demo' : what}
          </span>
        ) : (
          <span className="cd-what error">
            {problem}{' '}
            <button type="button" className="link" disabled={readOnly} onClick={() => change(null)}>
              Remove
            </button>
          </span>
        )}
        <Movers what={c.name} first={first} last={last} disabled={readOnly} move={move} />
        <button
          type="button"
          className="icon-btn"
          aria-expanded={open}
          aria-label={`Details of ${c.name}`}
          title="Details"
          onClick={() => setOpen(!open)}
        >
          {open ? '▾' : '▸'}
        </button>
      </div>
      {said.length > 0 && <SaidList said={said} at={c.name} />}
      {open && (
        <fieldset className="cd-details" disabled={readOnly}>
          {c.kind === 'number' && (
            <div className="cd-fields">
              <label>
                From{' '}
                <NumInput
                  label={`Lowest ${c.name}`}
                  value={c.min}
                  min={null}
                  step={c.step ?? 1}
                  onCommit={(min) => min !== undefined && min < c.max && change({ ...c, min })}
                />
              </label>
              <label>
                to{' '}
                <NumInput
                  label={`Highest ${c.name}`}
                  value={c.max}
                  min={null}
                  step={c.step ?? 1}
                  onCommit={(max) => max !== undefined && max > c.min && change({ ...c, max })}
                />
              </label>
              <label>
                Step{' '}
                <NumInput
                  label={`Step of ${c.name}`}
                  value={c.step ?? 1}
                  min={0}
                  step={0.1}
                  onCommit={(step) => step !== undefined && step > 0 && change({ ...c, step })}
                />
              </label>
              <label>
                Unit{' '}
                <FreeInput
                  className="ms-input"
                  label={`Unit of ${c.name}`}
                  value={c.unit ?? ''}
                  onChange={(unit) => {
                    const { unit: _, ...rest } = c;
                    change(unit === '' ? rest : { ...rest, unit });
                  }}
                />
              </label>
            </div>
          )}
          {c.kind === 'choice' && (
            <ul className="cd-options">
              {c.options.map((o, i) => (
                <li key={String(o.value)}>
                  <NameInput
                    label={`Name of option ${o.name}`}
                    value={o.name}
                    onChange={(name) =>
                      change({
                        ...c,
                        options: c.options.map((x, j) => (j === i ? { ...x, name } : x)),
                      })
                    }
                  />
                  {String(o.value) !== o.name && (
                    <span className="muted cd-value">{String(o.value)}</span>
                  )}
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Leave out option ${o.name}`}
                    title="Leave out"
                    disabled={c.options.length < 2}
                    onClick={() => change({ ...c, options: c.options.filter((_, j) => j !== i) })}
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
          {c.kind === 'case' && <CaseDetails control={c} choices={steps()} change={change} />}
          <div className="cd-fields">
            <label>
              Group{' '}
              <select
                aria-label={`Group of ${c.name}`}
                value={group}
                onChange={(e) => toGroup(e.target.value === 'new' ? null : Number(e.target.value))}
              >
                {groups.map((name, i) => (
                  <option key={i} value={i}>
                    {name}
                  </option>
                ))}
                <option value="new">New group</option>
              </select>
            </label>
            <button type="button" className="link" onClick={() => change(suggested)}>
              {suggested === null ? 'Remove' : 'As suggested'}
            </button>
          </div>
        </fieldset>
      )}
    </li>
  );
}

/** A text that may be empty. */
function FreeInput({
  label,
  value,
  onChange,
  className,
  placeholder,
}: {
  label: string;
  value: string;
  onChange(text: string): void;
  className?: string;
  placeholder?: string;
}) {
  const typed = useTyped(value, (text) => {
    if (text.trim() !== value) onChange(text.trim());
  });
  return <input aria-label={label} className={className} placeholder={placeholder} {...typed} />;
}

/** The client's logo from the project folder. */
function useLogo(
  exporter: ClientDemoExporter,
  file: string | undefined,
): { src: string | null; missing: boolean } {
  const [read, setRead] = useState<{ file: string; src: string | null } | null>(null);
  useEffect(() => {
    if (file === undefined) return;
    let gone = false;
    void exporter.logo(file).then((src) => {
      if (!gone) setRead({ file, src });
    });
    return () => {
      gone = true;
    };
  }, [exporter, file]);
  const src = file !== undefined && read?.file === file ? read.src : null;
  return { src, missing: file !== undefined && read?.file === file && read.src === null };
}

/** The panel itself, with values that only live here. */
function PanelPreview({
  exporter,
  demo,
  logo,
  tried,
}: {
  exporter: ClientDemoExporter;
  demo: ClientDemoList;
  logo: string | null;
  /** What is not as at the start any more, in the order it was set. */
  tried(steps: readonly ClientDemoStep[]): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const store = exporter.store;
  // The same text while nothing in it changed: the panel keeps what was pressed in it.
  const list = JSON.stringify(demoList(store, demo, { logo }));
  const start = JSON.stringify(startState(store, demoOptions(store, demo)));
  const key = useMemo(() => ({ list, start }), [list, start]);
  useEffect(() => {
    const box = ref.current;
    if (box === null) return;
    const first = JSON.parse(key.start) as DemoState;
    let state = first;
    const order = new Map<string, StepValue>();
    // Not for each of the small steps of a number on its way.
    let telling: ReturnType<typeof setTimeout> | null = null;
    const tell = (): void => {
      telling ??= setTimeout(() => {
        telling = null;
        tried([...order].map(([path, value]) => ({ do: 'set', path, value })));
      }, 120);
    };
    const set = (path: string, value: unknown, next: Partial<DemoState>, before: unknown): void => {
      state = { ...state, ...next };
      order.delete(path);
      if (value !== before) order.set(path, value as StepValue);
      panel.update(state);
      tell();
    };
    const write = (path: string, value: unknown): void => {
      const before = first.data[path];
      set(path, value ?? before, { data: { ...state.data, [path]: value ?? before } }, before);
    };
    const shown = JSON.parse(key.list) as ConstructorParameters<typeof DemoPanel>[0];
    const panel = new DemoPanel(shown, {
      write,
      hold: write,
      look: ({ theme, locale }) => {
        if (theme !== undefined) set('theme', theme, { theme }, first.theme);
        if (locale !== undefined) set('locale', locale, { locale }, first.locale);
      },
      show: (screen) => {
        if (screen !== null) set('screen', screen, { screen }, first.screen);
      },
      key: () => {},
      restart: () => {
        state = { ...state, screen: first.screen, data: first.data };
        for (const path of [...order.keys()])
          if (path !== 'theme' && path !== 'locale') order.delete(path);
        panel.update(state);
        tell();
      },
    });
    box.replaceChildren(demoBar(document, shown).element, panel.element);
    panel.update(state);
    return () => {
      // A use case that is being played ends with its panel.
      panel.reset();
      if (telling !== null) clearTimeout(telling);
      tried([]);
      box.replaceChildren();
    };
  }, [key, tried]);
  return <div className="cd-panel" ref={ref} />;
}
