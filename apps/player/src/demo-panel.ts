/**
 * The panel of a client demo (07 § 7.25): the buttons beside the running prototype. It knows
 * nothing of the player; a `DemoHost` carries out what a button asks for, and `update` shows what
 * the prototype has now, so a button follows when the screen itself changes a value.
 *
 * It lives in a shadow root with a constructed style sheet: its look does not depend on the page,
 * and no page policy has to allow inline styles. The editor's window shows the same panel.
 */
import type { ClientDemoCase, ClientDemoControl } from '@hmicraft/schema';

import { CaseRunner, caseTimes, isInstantCase, type DemoCase, type DemoStep } from './demo-cases';
import { CHECKLIST_CSS, DemoChecklist } from './demo-checklist';
import { make, pressButton, typing, useSheet } from './demo-dom';

/** A control as the panel gets it. */
type SetStep = Extract<DemoStep, { do: 'set' }>;

export type DemoControl = DemoCase | (Exclude<ClientDemoControl, ClientDemoCase> & Held);

interface Held {
  /**
   * The field is not one that a write changes (simulated, from a CAN signal, read-only): the value is
   * held from outside until it is let go.
   */
  hold?: boolean;
}

export interface DemoGroup {
  name: string;
  controls: readonly DemoControl[];
}

export interface DemoList {
  title: string;
  /** Who the demo is for, and their logo as a data URL. */
  client?: string;
  logo?: string;
  /**
   * The client marks the use cases: of which project (its id) they are, and when the demo was made
   * (ISO), which tells its marks from those of another demo.
   */
  checklist?: { project: string; made?: string };
  groups: readonly DemoGroup[];
}

export interface DemoHost {
  write(path: string, value: unknown): void;
  /** Holds a value from outside; null lets it go. */
  hold(path: string, value: unknown): void;
  look(look: { theme?: string; locale?: string }): void;
  /** Shows a screen from its beginning; null: the start screen. */
  show(screen: string | null): void;
  key(key: string): void;
  /** The prototype starts over as at the beginning. */
  restart(): void;
  // ---- for the checklist; without one of them it does without
  /** The prototype as it is now, as a data URL. */
  picture?(): Promise<string | null>;
  /** Puts a file into the downloads, from the window of `doc`. */
  saveFile?(name: string, text: string, doc: Document): void;
  /** What the browser keeps of this demo. `write` is false if it has no room for it. */
  keep?: { read(): string | null; write(text: string): boolean } | undefined;
}

/** What the prototype shows now. */
export interface DemoState {
  theme?: string | undefined;
  locale?: string | undefined;
  screen?: string | undefined;
  data: Readonly<Record<string, unknown>>;
}

/** Time in which a control keeps what was just chosen, until the prototype has followed, ms. */
const SETTLE_MS = 400;

const COLOR = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;

export const DEMO_CSS = `
:host {
  --panel: #191415; --line: #342b2c; --key: #261f20; --key-hover: #322829;
  --text: #f4ebe2; --muted: #b3a4a0; --on: #dded93; --bad: #ff9a84; --ink: #2b0b12;
  display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--panel);
  color: var(--text); font: 13px/1.35 'HmiCraft Demo', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  -webkit-tap-highlight-color: transparent;
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.buttons, .sheet { flex: 1; min-height: 0; overflow: auto; scrollbar-width: thin; scrollbar-color: #5b4b4c transparent; }
.groups { columns: 250px auto; column-gap: 32px; padding: 16px 20px 20px; }
.group { break-inside: avoid; margin: 0 0 22px; }
h2 { margin: 0 0 9px; font-size: 13px; font-weight: 650; }
.controls { display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 7px; }
.wide { grid-column: 1 / -1; }
.wide + .wide { margin-top: 5px; }
button { font: inherit; color: inherit; cursor: pointer; touch-action: manipulation; user-select: none; -webkit-user-select: none; }
.key {
  display: flex; align-items: center; gap: 9px; min-height: 40px; padding: 6px 11px; text-align: left;
  border: 1px solid var(--line); border-radius: 7px; background: var(--key); line-height: 1.2;
  overflow-wrap: anywhere;
}
.key:hover, .option:hover { background: var(--key-hover); }
.key:active { transform: translateY(1px); }
.lamp { flex: none; width: 9px; height: 9px; border-radius: 50%; background: #4a3d3e; }
.key[aria-checked='true'] { border-color: #8f9a62; background: #33321f; }
.key[aria-checked='true'] .lamp { background: var(--on); box-shadow: 0 0 9px #dded93aa; }
.press { justify-content: center; text-align: center; }
.start { grid-column: 1 / -1; }
.press.hit { background: var(--on); color: var(--ink); border-color: var(--on); }
.case {
  grid-column: 1 / -1; position: relative; overflow: hidden; display: flex; align-items: center; gap: 10px;
  min-height: 40px; padding: 6px 11px; border: 1px solid var(--line); border-radius: 7px; background: var(--key);
  text-align: left; line-height: 1.2;
}
.case:hover { background: var(--key-hover); }
.case .mark { flex: none; width: 11px; height: 12px; background: var(--on); clip-path: polygon(0 0, 100% 50%, 0 100%); }
.case .now { margin-left: auto; padding-left: 8px; color: var(--muted); text-align: right; font-variant-numeric: tabular-nums; }
.case .done { position: absolute; left: 0; bottom: 0; height: 3px; width: var(--done, 0%); background: var(--on); }
.case.playing { border-color: #8f9a62; background: #33321f; }
.case.playing .mark { clip-path: inset(1px 0.5px); }
.case.playing .now { color: var(--text); }
.label { display: flex; align-items: baseline; gap: 8px; margin-bottom: 6px; color: var(--muted); }
.options { display: flex; flex-wrap: wrap; gap: 1px; border: 1px solid var(--line); border-radius: 7px; overflow: hidden; background: var(--line); }
.option {
  flex: 1 1 auto; min-width: 40px; min-height: 38px; padding: 6px 10px; border: 0; background: var(--key);
  line-height: 1.2;
}
.option[aria-checked='true'] { background: var(--on); color: var(--ink); font-weight: 600; }
.swatch { display: flex; align-items: center; justify-content: center; }
.swatch i { width: 20px; height: 20px; border-radius: 50%; border: 1px solid #ffffff40; }
.swatch[aria-checked='true'] i { border-color: #2b0b12; }
.value { margin-left: auto; color: var(--text); font-variant-numeric: tabular-nums; font-weight: 600; }
.auto {
  border: 1px solid var(--line); border-radius: 9px; background: none; color: var(--muted); font-size: 11px;
  line-height: 1; padding: 3px 7px; align-self: center;
}
.auto[aria-pressed='true'] { border-color: #8f9a62; color: var(--on); cursor: default; }
input[type='range'] {
  appearance: none; -webkit-appearance: none; display: block; width: 100%; height: 26px; margin: 0;
  background: none; cursor: pointer; touch-action: pan-y; --at: 0%;
}
input::-webkit-slider-runnable-track {
  height: 6px; border-radius: 3px; background: linear-gradient(90deg, var(--on) var(--at), #443839 var(--at));
}
input::-moz-range-track { height: 6px; border-radius: 3px; background: #443839; }
input::-moz-range-progress { height: 6px; border-radius: 3px; background: var(--on); }
input::-webkit-slider-thumb {
  -webkit-appearance: none; width: 20px; height: 20px; margin-top: -7px; border-radius: 50%;
  background: var(--text); border: 4px solid #191415; box-shadow: 0 0 0 1px var(--muted);
}
input::-moz-range-thumb {
  width: 12px; height: 12px; border-radius: 50%; background: var(--text); border: 4px solid #191415;
  box-shadow: 0 0 0 1px var(--muted);
}
:focus { outline: none; }
:focus-visible { outline: 2px solid var(--on); outline-offset: 2px; }
.options :focus-visible { outline-offset: -3px; }
.option[aria-checked='true']:focus-visible { outline-color: var(--ink); }
.empty { padding: 20px; color: var(--muted); }
.note { display: block; margin: -8px 0 12px 12px; padding: 6px 8px; border: 0; background: none; color: var(--muted); font-size: 12px; }
.note:hover { color: var(--text); text-decoration: underline; }
@media (prefers-reduced-motion: no-preference) {
  .key, .option, .lamp { transition: background-color 0.12s, border-color 0.12s; }
}
`;

/** What a field was before a use case set it. */
interface Before {
  value: unknown;
  held: boolean;
}

interface Row {
  /** Shows what the prototype has. */
  show(state: DemoState): void;
}

const digitsOf = (step: number): number =>
  Math.min(4, Math.max(0, Math.ceil(-Math.log10(step) - 1e-9)));

/** A number as the panel writes it: a share from 0 to 1 in percent. */
export function numberText(
  value: number,
  control: { min: number; max: number; step?: number; unit?: string },
): string {
  const { min, max, unit } = control;
  if (min === 0 && max === 1 && unit === undefined) return `${Math.round(value * 100)} %`;
  const text = value.toFixed(digitsOf(control.step ?? 1));
  return unit === undefined || unit === '' ? text : `${text} ${unit}`;
}

/** Data paths the panel shows. */
export function demoPaths(list: DemoList): string[] {
  const paths = new Set<string>();
  for (const g of list.groups)
    for (const c of g.controls) {
      const at = c.kind === 'case' ? c.steps : [c];
      for (const x of at) if ('path' in x && /^data\./.test(x.path)) paths.add(x.path);
    }
  return [...paths];
}

export class DemoPanel {
  element: HTMLDivElement;
  private doc: Document;
  private rows: Row[] = [];
  private readonly notes: [text: string, run: (doc: Document) => void][] = [];
  /** Fields that the panel holds now. */
  private readonly held = new Set<string>();
  private last: DemoState = { data: {} };
  /** The use cases that are switched on, each with what its fields were before, by path. */
  private readonly on = new Map<DemoCase, ReadonlyMap<string, Before>>();
  private readonly runner: CaseRunner;
  /** The client marks the use cases. */
  readonly checklist: DemoChecklist | null;
  /** The buttons, without what is under them. */
  private buttons: HTMLElement | null = null;

  constructor(
    private readonly list: DemoList,
    private readonly host: DemoHost,
    doc: Document = document,
  ) {
    this.doc = doc;
    this.runner = new CaseRunner({
      set: (step, value) => {
        this.taken(step.path);
        this.apply(step, value);
      },
      show: () => this.host.show(null),
      press: (key) => this.host.key(key),
      restart: () => {
        // A start brings the theme and the language of the beginning; it is still day.
        const { theme, locale } = this.last;
        this.forget();
        this.host.restart();
        this.host.look({
          ...(theme === undefined ? {} : { theme }),
          ...(locale === undefined ? {} : { locale }),
        });
      },
      value: (path) => this.valueOf(path),
    });
    const cases = list.groups.flatMap((g) => g.controls.filter((c) => c.kind === 'case'));
    this.checklist =
      list.checklist === undefined || cases.length === 0
        ? null
        : new DemoChecklist(list, cases, host, doc);
    this.element = this.build();
  }

  /**
   * Makes the panel anew for another window (a style sheet belongs to one document). It keeps what it
   * holds and what use cases have set; one that is being played ends.
   */
  moveTo(doc: Document): HTMLDivElement {
    this.runner.stop();
    this.element.remove();
    this.doc = doc;
    this.rows = [];
    this.element = this.build();
    this.update(this.last);
    return this.element;
  }

  private build(): HTMLDivElement {
    const { doc, list } = this;
    const element = doc.createElement('div');
    element.style.cssText = 'flex:1;height:100%;min-height:0';
    const shadow = element.attachShadow({ mode: 'open' });
    useSheet(shadow, doc, this.checklist === null ? DEMO_CSS : DEMO_CSS + CHECKLIST_CSS);
    const buttons = this.make('div', 'buttons');
    this.buttons = buttons;
    this.checklist?.begin(doc, buttons);
    const groups = this.make('div', 'groups');
    for (const g of list.groups) {
      if (g.controls.length === 0) continue;
      const section = this.make('section', 'group');
      section.setAttribute('aria-label', g.name);
      const controls = this.make('div', 'controls');
      for (const c of g.controls) controls.append(this.control(c));
      section.append(this.make('h2', '', g.name), controls);
      groups.append(section);
    }
    buttons.append(
      groups.childElementCount > 0
        ? groups
        : this.make('p', 'empty', 'There are no buttons in this demo.'),
    );
    shadow.append(buttons);
    if (this.checklist !== null) shadow.append(this.checklist.sheet, this.checklist.foot);
    // What is typed here is not for the prototype, which listens on the whole page.
    for (const type of ['keydown', 'keyup'])
      element.addEventListener(type, (e) => {
        if ((e as KeyboardEvent).key !== 'Escape' || typing(e)) e.stopPropagation();
      });
    for (const [text, run] of this.notes) buttons.append(this.button('note', text, () => run(doc)));
    return element;
  }

  /** Shows what the prototype has now. */
  update(state: DemoState): void {
    this.last = state;
    for (const row of this.rows) row.show(state);
  }

  /** A quiet button after the last group; `run` gets the document that the panel is in. */
  addNote(text: string, run: (doc: Document) => void): void {
    this.notes.push([text, run]);
    this.buttons?.append(this.button('note', text, () => run(this.doc)));
  }

  /** The prototype starts anew: nothing is held or played any more. */
  reset(): void {
    this.runner.stop();
    this.forget();
  }

  private forget(): void {
    this.held.clear();
    this.on.clear();
  }

  /** What the prototype has now at a path of a control or a step. */
  private valueOf(path: string): unknown {
    return path === 'theme' || path === 'locale' || path === 'screen'
      ? this.last[path]
      : this.last.data[path];
  }

  /** `path` has another value than a use case gave it: that one is over, what it set stays. */
  private taken(path: string): void {
    for (const [c, before] of this.on) if (before.has(path)) this.on.delete(c);
  }

  /** Sets a value; null lets a held one go. */
  private apply(c: { path: string; hold?: boolean }, value: unknown): void {
    // Known at once, also before the prototype says so.
    if (value !== null && c.path.startsWith('data.'))
      this.last = { ...this.last, data: { ...this.last.data, [c.path]: value } };
    if (c.path === 'theme' || c.path === 'locale') {
      const look = { [c.path]: String(value) };
      this.last = { ...this.last, ...look };
      this.host.look(look);
    } else if (c.path === 'screen') this.host.show(String(value));
    else if (c.hold !== true) this.host.write(c.path, value);
    else {
      if (value === null) this.held.delete(c.path);
      else this.held.add(c.path);
      this.host.hold(c.path, value);
    }
  }

  private make<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls: string,
    text?: string,
  ): HTMLElementTagNameMap[K] {
    return make(this.doc, tag, cls, text);
  }

  private button(cls: string, text: string, press: () => void): HTMLButtonElement {
    return pressButton(this.doc, cls, text, press);
  }

  /** The client sets a value with its own control. */
  private set(c: { path: string; hold?: boolean }, value: unknown): void {
    this.runner.touched(c.path);
    this.taken(c.path);
    this.apply(c, value);
  }

  private control(c: DemoControl): HTMLElement {
    switch (c.kind) {
      case 'switch':
        return this.toggle(c);
      case 'choice':
        return this.choice(c);
      case 'number':
        return this.number(c);
      case 'key':
        return this.press(c.name, () => this.host.key(c.key));
      case 'start':
        return this.press(c.name, () => this.host.show(null), ' start');
      case 'case': {
        const button = isInstantCase(c) ? this.instant(c) : this.sequence(c);
        return this.checklist?.row(c, button) ?? button;
      }
    }
  }

  /** A push button: it lights up shortly. */
  private press(name: string, run: () => void, cls = ''): HTMLElement {
    const b = this.button(`key press${cls}`, name, () => {
      run();
      b.classList.add('hit');
      setTimeout(() => b.classList.remove('hit'), 180);
    });
    return b;
  }

  private toggle(c: Extract<DemoControl, { kind: 'switch' }>): HTMLElement {
    let on = false;
    let chosenAt = -Infinity;
    const show = (next: boolean): void => {
      on = next;
      b.setAttribute('aria-checked', String(on));
    };
    const b = this.button('key', '', () => {
      show(!on);
      chosenAt = performance.now();
      this.set(c, on);
    });
    b.setAttribute('role', 'switch');
    b.append(this.make('span', 'lamp'), this.make('span', '', c.name));
    show(false);
    this.rows.push({
      show: ({ data }) => {
        if (performance.now() - chosenAt > SETTLE_MS) show(data[c.path] === true);
      },
    });
    return b;
  }

  /** Puts back what was there before a use case, but for the fields in `but`. */
  private switchOff(c: DemoCase, but: ReadonlySet<string> = new Set()): void {
    const before = this.on.get(c);
    this.on.delete(c);
    for (const s of c.steps) {
      const was = s.do === 'set' ? before?.get(s.path) : undefined;
      if (s.do === 'set' && was !== undefined && !but.has(s.path))
        this.apply(s, s.hold === true && !was.held ? null : was.value);
    }
  }

  private switchOn(c: DemoCase, steps: readonly SetStep[]): void {
    const paths = new Set<string>(steps.map((s) => s.path));
    const before = new Map<string, Before>();
    // Another one for the same value goes off, and knows what it was before both.
    for (const [other, was] of [...this.on]) {
      const shared = [...was].filter(([path]) => paths.has(path));
      if (shared.length === 0) continue;
      for (const [path, b] of shared) before.set(path, b);
      this.switchOff(other, paths);
    }
    for (const { path } of steps)
      if (!before.has(path))
        before.set(path, { value: this.valueOf(path), held: this.held.has(path) });
    this.on.set(c, before);
    for (const s of steps) this.apply(s, s.value);
  }

  /** A use case that sets values: pressed again, it puts back what was there before. */
  private instant(c: DemoCase): HTMLElement {
    let chosenAt = -Infinity;
    const steps = c.steps.filter((s) => s.do === 'set');
    const b = this.button('key', '', () => {
      chosenAt = performance.now();
      for (const s of steps) this.runner.touched(s.path);
      if (this.on.has(c)) this.switchOff(c);
      else this.switchOn(c, steps);
      b.setAttribute('aria-checked', String(this.on.has(c)));
    });
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-checked', 'false');
    b.append(this.make('span', 'lamp'), this.make('span', '', c.name));
    this.rows.push({
      show: () => {
        const settled = performance.now() - chosenAt > SETTLE_MS;
        // The prototype changed a value itself: that is no longer this use case.
        if (settled && this.on.has(c) && steps.some((s) => this.valueOf(s.path) !== s.value))
          this.on.delete(c);
        b.setAttribute('aria-checked', String(this.on.has(c)));
      },
    });
    return b;
  }

  /** A use case that is played: its button shows how far it is, and stops it. */
  private sequence(c: DemoCase): HTMLElement {
    const now = this.make('span', 'now');
    const done = this.make('span', 'done');
    const seconds = Math.max(1, Math.round(caseTimes(c.steps).total / 1000));
    const b = this.button('case', '', () => {
      if (this.runner.running === c) this.runner.stop();
      else this.runner.play(c, show);
    });
    const show = (p: { share: number; label: string } | null): void => {
      b.classList.toggle('playing', p !== null);
      b.setAttribute('aria-label', `${p === null ? 'Play' : 'Stop'} ${c.name}`);
      now.textContent = p === null ? `${seconds}\u00a0s` : p.label;
      done.style.setProperty('--done', `${((p?.share ?? 0) * 100).toFixed(1)}%`);
    };
    b.append(this.make('span', 'mark'), this.make('span', '', c.name), now, done);
    show(null);
    return b;
  }

  private choice(c: Extract<DemoControl, { kind: 'choice' }>): HTMLElement {
    let chosenAt = -Infinity;
    const box = this.make('div', 'wide');
    const row = this.make('div', 'options');
    row.setAttribute('role', 'radiogroup');
    row.setAttribute('aria-label', c.name);
    const buttons = c.options.map((o) => {
      const color = typeof o.value === 'string' && COLOR.test(o.value) ? o.value : null;
      const b = this.button(color === null ? 'option' : 'option swatch', '', () => {
        mark(o.value);
        chosenAt = performance.now();
        this.set(c, o.value);
      });
      b.setAttribute('role', 'radio');
      if (color === null) b.textContent = o.name;
      else {
        const dot = this.make('i', '');
        dot.style.background = color;
        b.append(dot);
        b.setAttribute('aria-label', o.name);
        b.title = COLOR.test(o.name) ? '' : o.name;
      }
      return [o.value, b] as const;
    });
    const mark = (value: unknown): void => {
      for (const [v, b] of buttons) b.setAttribute('aria-checked', String(v === value));
    };
    mark(undefined);
    row.append(...buttons.map(([, b]) => b));
    box.append(this.make('div', 'label', c.name), row);
    this.rows.push({
      show: (state) => {
        if (performance.now() - chosenAt <= SETTLE_MS) return;
        mark(
          c.path === 'theme' || c.path === 'locale' || c.path === 'screen'
            ? state[c.path]
            : state.data[c.path],
        );
      },
    });
    return box;
  }

  private number(c: Extract<DemoControl, { kind: 'number' }>): HTMLElement {
    let chosenAt = -Infinity;
    let dragging = false;
    const box = this.make('div', 'wide');
    const label = this.make('div', 'label');
    const value = this.make('span', 'value', '–');
    const input = this.make('input', '');
    input.type = 'range';
    input.min = String(c.min);
    input.max = String(c.max);
    input.step = String(c.step ?? 1);
    input.setAttribute('aria-label', c.name);
    const show = (v: unknown): void => {
      const n = typeof v === 'number' && Number.isFinite(v) ? v : null;
      const at = n === null ? c.min : Math.min(c.max, Math.max(c.min, n));
      if (!dragging) input.value = String(at);
      const share = c.max > c.min ? (at - c.min) / (c.max - c.min) : 0;
      // The thumb's middle is half its width away from the ends.
      input.style.setProperty('--at', `calc(10px + ${share.toFixed(4)} * (100% - 20px))`);
      value.textContent = n === null ? '–' : numberText(n, c);
      input.setAttribute('aria-valuetext', value.textContent);
    };
    label.append(this.make('span', '', c.name));
    let auto: HTMLButtonElement | null = null;
    const showAuto = (): void => auto?.setAttribute('aria-pressed', String(!this.held.has(c.path)));
    if (c.hold === true) {
      auto = this.button('auto', 'auto', () => {
        this.set(c, null);
        chosenAt = -Infinity;
        showAuto();
      });
      auto.title =
        'The value runs by itself. Move the slider to set it, press here to let it run again.';
      auto.setAttribute('aria-label', `${c.name}: runs by itself`);
      label.append(auto);
      showAuto();
    }
    label.append(value);
    input.addEventListener('input', () => {
      const v = Number(input.value);
      chosenAt = performance.now();
      this.set(c, v);
      show(v);
      showAuto();
    });
    input.addEventListener('pointerdown', () => (dragging = true));
    const done = (): void => {
      if (!dragging) return;
      dragging = false;
      input.blur();
    };
    input.addEventListener('pointerup', done);
    input.addEventListener('pointercancel', done);
    box.append(label, input);
    this.rows.push({
      show: ({ data }) => {
        showAuto();
        if (!dragging && performance.now() - chosenAt > SETTLE_MS) show(data[c.path]);
      },
    });
    show(undefined);
    return box;
  }

  /** What was shown last (tests). */
  get state(): DemoState {
    return this.last;
  }
}
