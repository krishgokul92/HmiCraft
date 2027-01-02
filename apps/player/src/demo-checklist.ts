/**
 * The checklist of a client demo (07 § 7.25): beside each use case the client marks it as OK or not OK
 * and can write a comment; the result is saved as one file (`demo-result.ts`), which the client sends
 * back. Nothing leaves the page by itself. What was marked is kept in the browser until then.
 *
 * The marks belong to the page, the elements to one document: `begin` makes them anew when the panel
 * goes into another window.
 */
import type { DemoCase } from './demo-cases';
import { make, pressButton } from './demo-dom';
import type { DemoHost, DemoList } from './demo-panel';
import { logoOf } from './demo-logo';
import {
  MARK_TEXT,
  resultFileName,
  resultPage,
  type DemoMark,
  type DemoResult,
} from './demo-result';

export const CHECKLIST_CSS = `
.check { container-type: inline-size; grid-column: 1 / -1; display: flex; gap: 1px; border: 1px solid var(--line); border-radius: 7px; overflow: hidden; background: var(--line); }
.check > .key, .check > .case { flex: 1; min-width: 0; border: 0; border-radius: 0; }
@container (max-width: 320px) {
  .case { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 1px 10px; }
  .case .now { grid-column: 2; margin: 0; padding: 0; font-size: 12px; text-align: left; }
}
.check.is-ok { border-color: #8f9a62; }
.check.is-notOk { border-color: #b4594d; }
.vote { flex: none; min-width: 42px; padding: 6px 9px; border: 0; background: var(--key); color: var(--muted); line-height: 1.2; }
.vote:hover { background: var(--key-hover); color: var(--text); }
.vote.ok[aria-pressed='true'] { background: var(--on); color: var(--ink); font-weight: 600; }
.vote.notOk[aria-pressed='true'] { background: var(--bad); color: var(--ink); font-weight: 600; }
.check :focus-visible { outline-offset: -3px; }
.vote[aria-pressed='true']:focus-visible { outline-color: var(--ink); }
.foot { flex: none; border-top: 1px solid var(--line); background: #1f191a; }
.sum { display: flex; align-items: center; gap: 8px 14px; min-height: 46px; padding: 6px 12px 6px 20px; color: var(--muted); }
.sum span { flex: 1; min-width: 0; }
.plain, .main { flex: none; min-height: 34px; padding: 6px 13px; border: 1px solid var(--line); border-radius: 7px; background: var(--key); line-height: 1.2; }
.plain:hover { background: var(--key-hover); }
.main { border-color: var(--on); background: var(--on); color: var(--ink); font-weight: 600; }
.main:hover { background: #e9f5ab; }
.main:disabled { border-color: var(--line); background: var(--key); color: var(--muted); font-weight: 400; cursor: default; }
.quiet { flex: none; padding: 6px 2px; border: 0; background: none; color: var(--muted); }
.quiet:hover { color: var(--text); text-decoration: underline; }
.comment { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 6px 12px; padding: 10px 12px 10px 20px; }
.comment img { align-self: center; max-width: 136px; max-height: 60px; border-radius: 4px; }
.comment.bare { grid-template-columns: minmax(0, 1fr); }
.comment .head { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: 2px 12px; min-height: 34px; }
.comment strong { flex: 1 1 84px; min-width: 0; font-weight: 600; }
.comment .head .plain { min-height: 32px; }
textarea, input[type='text'] {
  display: block; width: 100%; padding: 8px 10px; border: 1px solid #5b4b4c; border-radius: 6px; background: #120e0f;
  color: var(--text); font: inherit; resize: none; user-select: text; -webkit-user-select: text;
}
textarea { min-height: 60px; field-sizing: content; max-height: 160px; }
::placeholder { color: #95857f; opacity: 1; }
.tag { display: inline-block; min-width: 56px; padding: 1px 7px; border-radius: 4px; background: #342b2c; color: var(--muted); text-align: center; font-size: 12px; white-space: nowrap; }
.tag.ok { background: var(--on); color: var(--ink); }
.tag.notOk { background: var(--bad); color: var(--ink); }
.sheet { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(280px, 100%), 1fr)); gap: 20px 40px; align-content: start; padding: 16px 20px 20px; }
.sheet ul { margin: 0; padding: 0; list-style: none; }
.sheet li button {
  display: grid; grid-template-columns: 84px minmax(0, 1fr); gap: 2px 8px; align-items: baseline; width: 100%; padding: 7px 8px; margin-left: -8px;
  border: 0; border-radius: 6px; background: none; text-align: left; overflow-wrap: anywhere;
}
.sheet li button:hover { background: var(--key); }
.sheet li .said { grid-column: 2; color: var(--muted); white-space: pre-wrap; }
.sheet li .tag { align-self: start; }
.sheet label { display: block; margin-bottom: 12px; }
.sheet label span { display: block; margin-bottom: 5px; color: var(--muted); }
.sheet p { margin: 0 0 12px; max-width: 60ch; color: var(--muted); }
.sheet p.saved { color: var(--text); }
.ends { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; }
`;

/** What was said of one use case, and when: of two tabs with the same demo the later one counts. */
interface Entry {
  /** Null: the mark was taken away. */
  mark: DemoMark | null;
  comment: string;
  /** When it was marked, which is when the picture was taken, and when anything of it changed last. */
  marked: number;
  at: number;
  /** How the prototype was then, as a data URL. */
  picture?: string;
}

interface Words {
  text: string;
  at: number;
}

/** What the browser keeps. */
interface Kept {
  marks: Record<string, Entry>;
  comment: Words;
  by: Words;
}

/** Typing is kept when it rests, ms. */
const KEEP_AFTER_MS = 400;
/** The second click of a double click does not undo what the first one did, ms. */
const UNDO_AFTER_MS = 500;

const NO_WORDS: Words = { text: '', at: 0 };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const numberOf = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const wordsOf = (v: unknown): Words =>
  isRecord(v) && typeof v['text'] === 'string'
    ? { text: v['text'], at: numberOf(v['at']) }
    : NO_WORDS;

function entryOf(v: unknown): Entry | null {
  if (!isRecord(v)) return null;
  const { mark, comment, picture } = v;
  if (mark !== 'ok' && mark !== 'notOk' && mark !== null) return null;
  return {
    mark,
    comment: typeof comment === 'string' ? comment : '',
    marked: numberOf(v['marked']),
    at: numberOf(v['at']),
    ...(typeof picture === 'string' && picture.startsWith('data:image/') ? { picture } : {}),
  };
}

/** What the browser keeps, without the pictures; null if it is nothing of a checklist. */
export function withoutPictures(text: string): string | null {
  let kept: unknown;
  try {
    kept = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(kept) || !isRecord(kept['marks'])) return null;
  const marks = Object.fromEntries(
    Object.entries(kept['marks']).map(([id, m]) => {
      if (!isRecord(m)) return [id, m];
      const { picture: _, ...rest } = m;
      return [id, rest];
    }),
  );
  return JSON.stringify({ ...kept, marks });
}

type Marked = Entry & { mark: DemoMark };

interface Before {
  entries: ReadonlyMap<string, Entry>;
  comment: Words;
  by: Words;
  at: number;
}

export class DemoChecklist {
  /** True while something is marked that is in no file, and that the browser cannot keep. */
  atRisk = false;
  private entries: ReadonlyMap<string, Entry> = new Map();
  private comment = NO_WORDS;
  private by = NO_WORDS;
  /** What was there before **Remove** or **Clear all**, until something else changes. */
  private before: Before | null = null;
  /** The use case whose comment is open, or the result with everything. */
  private open: DemoCase | 'result' | null = null;
  /** The name of the file that was saved last, until something changes. */
  private saved: string | null = null;
  private keeping: ReturnType<typeof setTimeout> | null = null;
  private doc: Document;
  /** Under the buttons: how much is checked, or the comment on one use case. */
  foot: HTMLElement;
  /** In place of the buttons: the result. */
  sheet: HTMLElement;
  private buttons: HTMLElement | null = null;
  private rows = new Map<string, { box: HTMLElement; show: () => void }>();

  constructor(
    private readonly list: DemoList,
    private readonly cases: readonly DemoCase[],
    private readonly host: DemoHost,
    doc: Document,
  ) {
    this.doc = doc;
    this.foot = make(doc, 'div', 'foot');
    this.sheet = make(doc, 'div', 'sheet');
    this.take();
  }

  /** Elements for `doc`; `buttons` is what the result takes the place of. The rows come after it. */
  begin(doc: Document, buttons: HTMLElement): void {
    this.doc = doc;
    this.buttons = buttons;
    this.rows = new Map();
    this.foot = make(doc, 'div', 'foot');
    this.sheet = make(doc, 'div', 'sheet');
    this.show();
  }

  /** The button of a use case with its two marks. */
  row(c: DemoCase, button: HTMLElement): HTMLElement {
    const box = make(this.doc, 'div', 'check');
    const marks = (['ok', 'notOk'] as const).map((mark) => {
      const b = pressButton(this.doc, `vote ${mark}`, MARK_TEXT[mark], () => this.press(c, mark));
      b.setAttribute('aria-label', `${c.name}: ${MARK_TEXT[mark]}`);
      return [mark, b] as const;
    });
    box.append(button, ...marks.map(([, b]) => b));
    const show = (): void => {
      const now = this.marked(c)?.mark;
      box.className = now === undefined ? 'check' : `check is-${now}`;
      for (const [mark, b] of marks) b.setAttribute('aria-pressed', String(mark === now));
    };
    this.rows.set(c.id, { box, show });
    show();
    return box;
  }

  private marked(c: DemoCase): Marked | null {
    const entry = this.entries.get(c.id);
    return entry === undefined || entry.mark === null ? null : { ...entry, mark: entry.mark };
  }

  private put(c: DemoCase, entry: Entry): void {
    this.entries = new Map(this.entries).set(c.id, entry);
    this.changed();
  }

  private press(c: DemoCase, mark: DemoMark): void {
    const before = this.marked(c);
    // The chosen one once more: only its comment, and a picture if the browser had no room for it.
    if (before?.mark !== mark) {
      const now = Date.now();
      this.put(c, { mark, comment: before?.comment ?? '', marked: now, at: now });
    }
    if (before?.mark !== mark || before.picture === undefined) this.photograph(c);
    this.open = c;
    this.show();
    // The comment takes room from the buttons: what was pressed stays in sight.
    this.rows.get(c.id)?.box.scrollIntoView({ block: 'nearest' });
    if (mark === 'notOk') this.foot.querySelector('textarea')?.focus();
  }

  private photograph(c: DemoCase): void {
    const of = this.marked(c);
    void this.host.picture?.().then(
      (picture) => {
        const entry = this.marked(c);
        // Marked anew in between: that one has a picture of its own.
        if (picture === null || entry === null) return;
        if (entry.mark !== of?.mark || entry.marked !== of.marked) return;
        this.put(c, { ...entry, picture });
        if (this.open === c) this.showPicture(picture);
      },
      () => undefined,
    );
  }

  /** Shows something else. `to`: after the press of a key, what has the focus then. */
  private go(
    open: DemoCase | 'result' | null,
    to: (() => HTMLElement | null | undefined) | null,
  ): void {
    this.open = open;
    this.show();
    to?.()?.focus();
  }

  private readonly toResult = (): HTMLElement | null => this.foot.querySelector('.result');

  // ---- what it shows

  private show(): void {
    for (const row of this.rows.values()) row.show();
    const { open } = this;
    const result = open === 'result';
    if (this.buttons !== null) this.buttons.hidden = result;
    this.sheet.hidden = !result;
    this.foot.hidden = result;
    if (open === 'result') this.showResult();
    else {
      const marked = open === null ? null : this.marked(open);
      if (open !== null && marked !== null) this.showComment(open, marked);
      else this.showCount();
    }
  }

  /** Another tab changed something: everything but a text that is being written. */
  private refresh(): void {
    const at = (this.foot.getRootNode() as Partial<ShadowRoot>).activeElement;
    const writing = at?.tagName === 'TEXTAREA' || at?.tagName === 'INPUT';
    if (!writing) this.show();
    else for (const row of this.rows.values()) row.show();
  }

  private showCount(): void {
    const marks = this.cases.map((c) => this.marked(c)?.mark ?? null);
    const done = marks.filter((m) => m !== null).length;
    const bad = marks.filter((m) => m === 'notOk').length;
    const all = this.cases.length;
    const text =
      done === 0
        ? 'Mark each use case: is it OK?'
        : `${done === all ? `All ${all}` : `${done} of ${all}`} checked${bad > 0 ? `, ${bad} not OK` : ''}`;
    const sum = make(this.doc, 'div', 'sum');
    sum.append(make(this.doc, 'span', '', text));
    if (this.before !== null) sum.append(this.undoButton('Bring the mark back'));
    sum.append(
      pressButton(this.doc, `result ${done === all ? 'main' : 'plain'}`, 'Your result', (byKey) =>
        this.go('result', byKey ? () => this.sheet.querySelector('textarea') : null),
      ),
    );
    this.foot.replaceChildren(sum);
  }

  private showComment(c: DemoCase, marked: Marked): void {
    const { doc } = this;
    const box = make(doc, 'div', 'comment bare');
    const head = make(doc, 'div', 'head');
    const toMark = (): HTMLElement | null | undefined =>
      this.rows.get(c.id)?.box.querySelector<HTMLElement>(`.vote.${marked.mark}`);
    const remove = pressButton(doc, 'quiet', 'Remove', (byKey) => {
      const before = { entries: this.entries, comment: this.comment, by: this.by, at: Date.now() };
      this.put(c, { mark: null, comment: '', marked: 0, at: Date.now() });
      this.before = before;
      this.go(null, byKey ? toMark : null);
    });
    remove.setAttribute('aria-label', `Remove the mark of ${c.name}`);
    head.append(
      make(doc, 'span', `tag ${marked.mark}`, MARK_TEXT[marked.mark]),
      make(doc, 'strong', '', c.name),
      remove,
      pressButton(doc, 'plain', 'Done', (byKey) => this.go(null, byKey ? toMark : null)),
    );
    box.append(
      head,
      this.field(
        marked.mark === 'ok' ? 'Comment, if you have one' : 'What should be different?',
        `Comment on ${c.name}`,
        marked.comment,
        (comment) => {
          const entry = this.marked(c) ?? marked;
          this.put(c, { ...entry, comment, at: Date.now() });
        },
      ),
    );
    this.foot.replaceChildren(box);
    if (marked.picture !== undefined) this.showPicture(marked.picture);
  }

  private showPicture(picture: string): void {
    const box = this.foot.querySelector('.comment');
    if (box === null) return;
    box.querySelector('img')?.remove();
    const img = make(this.doc, 'img', '');
    img.src = picture;
    img.alt = 'The prototype as it is in your result';
    img.title = img.alt;
    box.classList.remove('bare');
    // Before the text: both are under the name.
    box.querySelector('textarea')?.before(img);
  }

  private field(
    placeholder: string,
    label: string,
    value: string,
    set: (text: string) => void,
  ): HTMLTextAreaElement {
    const area = make(this.doc, 'textarea', '');
    area.rows = 2;
    area.placeholder = placeholder;
    area.setAttribute('aria-label', label);
    area.value = value;
    area.addEventListener('input', () => set(area.value));
    return area;
  }

  /** Brings back what **Remove** or **Clear all** took away. */
  private undoButton(text: string): HTMLButtonElement {
    return pressButton(this.doc, 'quiet undo', text, (byKey) => {
      const { before } = this;
      const now = Date.now();
      if (before === null || now - before.at < UNDO_AFTER_MS) return;
      this.entries = new Map([...before.entries].map(([id, e]) => [id, { ...e, at: now }]));
      this.comment = { ...before.comment, at: now };
      this.by = { ...before.by, at: now };
      this.changed();
      const result = this.open === 'result';
      this.go(
        this.open,
        byKey ? () => (result ? this.sheet.querySelector('textarea') : this.toResult()) : null,
      );
    });
  }

  private clearAll(byKey: boolean): void {
    const { entries, comment, by } = this;
    const at = Date.now();
    this.entries = new Map(
      this.cases.map(({ id }) => [id, { mark: null, comment: '', marked: 0, at }]),
    );
    this.comment = { text: '', at };
    this.by = { text: '', at };
    this.changed();
    this.before = { entries, comment, by, at };
    this.go('result', byKey ? () => this.sheet.querySelector<HTMLElement>('.undo') : null);
  }

  private showResult(): void {
    const { doc } = this;
    const list = make(doc, 'section', '');
    const ul = make(doc, 'ul', '');
    for (const c of this.cases) {
      const marked = this.marked(c);
      const b = pressButton(doc, '', '', (byKey) => {
        const box = this.rows.get(c.id)?.box;
        this.go(
          c,
          byKey
            ? () => this.foot.querySelector('textarea') ?? box?.querySelector<HTMLElement>('.vote')
            : null,
        );
        box?.scrollIntoView({ block: 'nearest' });
      });
      b.append(
        make(
          doc,
          'span',
          `tag ${marked?.mark ?? ''}`.trim(),
          marked === null ? 'Not checked' : MARK_TEXT[marked.mark],
        ),
        make(doc, 'span', '', c.name),
      );
      const said = marked?.comment.trim() ?? '';
      if (said !== '') b.append(make(doc, 'span', 'said', said));
      const li = make(doc, 'li', '');
      li.append(b);
      ul.append(li);
    }
    list.append(make(doc, 'h2', '', 'Your result'), ul);

    const send = make(doc, 'section', '');
    const labelled = (text: string, field: HTMLElement): HTMLElement => {
      const label = make(doc, 'label', '');
      label.append(make(doc, 'span', '', text), field);
      return label;
    };
    const name = make(doc, 'input', '');
    name.type = 'text';
    name.autocomplete = 'name';
    name.value = this.by.text;
    name.addEventListener('input', () => {
      this.by = { text: name.value, at: Date.now() };
      this.changed();
    });
    const note = make(doc, 'p', '');
    note.setAttribute('role', 'status');
    const save = pressButton(doc, 'main', 'Save result', () => this.save());
    const back = pressButton(doc, 'plain', 'Back to the buttons', (byKey) =>
      this.go(null, byKey ? this.toResult : null),
    );
    const ends = make(doc, 'div', 'ends');
    const tell = (): void => {
      const empty = this.empty();
      save.disabled = empty || this.host.saveFile === undefined;
      note.className = this.saved === null ? '' : 'saved';
      note.textContent = this.note(empty);
      // What ends the row now: typing after **Clear all** takes the way back away.
      const kind = this.before !== null ? 'undo' : empty ? 'none' : 'clear';
      if (ends.dataset['end'] === kind) return;
      ends.dataset['end'] = kind;
      ends.replaceChildren(
        save,
        back,
        ...(kind === 'undo'
          ? [this.undoButton('Bring everything back')]
          : kind === 'clear'
            ? [pressButton(doc, 'quiet', 'Clear all', (byKey) => this.clearAll(byKey))]
            : []),
      );
    };
    this.told = tell;
    send.append(
      labelled(
        'Anything else?',
        this.field('', 'Anything else?', this.comment.text, (text) => {
          this.comment = { text, at: Date.now() };
          this.changed();
        }),
      ),
      labelled('Your name', name),
      note,
      ends,
    );
    tell();
    this.sheet.replaceChildren(list, send);
  }

  /** Nothing is marked or written. */
  private empty(): boolean {
    return this.cases.every((c) => this.marked(c) === null) && this.comment.text.trim() === '';
  }

  /** The words above the save button. */
  private note(empty: boolean): string {
    if (this.saved !== null)
      return `Saved as ${this.saved} in the downloads of this browser. Please send this file back.`;
    if (this.host.saveFile === undefined)
      return 'In the saved demo, this writes a file that your client sends back to you.';
    if (empty) return 'Mark the use cases first. Then save your result here and send it back.';
    const marked = this.cases.flatMap((c) => this.marked(c) ?? []);
    const pictures = marked.filter((m) => m.picture !== undefined).length;
    const which =
      pictures === marked.length
        ? 'a picture of each use case you marked'
        : `pictures of ${pictures} of the ${marked.length} use cases you marked`;
    const has = pictures > 0 ? `, with ${which}` : '';
    return `Saves one file on this device${has}. Please send it back: nothing is sent by itself.`;
  }

  /** Brings the words above the save button up to date. */
  private told: () => void = () => {};

  // ---- the result

  result(at: Date): DemoResult {
    const { list, comment, by } = this;
    const { made, project = '' } = list.checklist ?? {};
    const given = (key: string, text: string): Record<string, string> =>
      text.trim() === '' ? {} : { [key]: text.trim() };
    return {
      format: 'hmicraft.demo-result',
      version: 1,
      demo: {
        project,
        title: list.title,
        ...(list.client === undefined ? {} : { client: list.client }),
        ...(made === undefined ? {} : { made }),
      },
      ...given('by', by.text),
      at: at.toISOString(),
      ...given('comment', comment.text),
      cases: this.cases.map((c) => {
        const marked = this.marked(c);
        return {
          id: c.id,
          name: c.name,
          mark: marked?.mark ?? null,
          ...given('comment', marked?.comment ?? ''),
        };
      }),
    };
  }

  private save(): void {
    const at = new Date();
    const pictures = new Map<string, string>();
    for (const c of this.cases) {
      const picture = this.marked(c)?.picture;
      if (picture !== undefined) pictures.set(c.id, picture);
    }
    const logo = logoOf(this.list);
    const name = resultFileName(this.list.title, at);
    this.host.saveFile?.(
      name,
      resultPage(this.result(at), { pictures, ...(logo === null ? {} : { logo }) }),
      this.doc,
    );
    this.saved = name;
    this.atRisk = false;
    this.told();
  }

  // ---- kept in the browser

  private changed(): void {
    this.saved = null;
    this.before = null;
    if (this.open === 'result') this.told();
    if (this.keeping !== null) clearTimeout(this.keeping);
    this.keeping = setTimeout(() => this.keep(), KEEP_AFTER_MS);
  }

  /** Keeps it now: the page may be closing. */
  flush(): void {
    if (this.keeping !== null) this.keep();
  }

  /** The page is looked at again: another tab may have the same demo. */
  sync(): void {
    if (this.keeping !== null) this.keep();
    else if (this.take()) this.refresh();
  }

  private keep(): void {
    if (this.keeping !== null) clearTimeout(this.keeping);
    this.keeping = null;
    const { keep } = this.host;
    if (keep === undefined) return;
    if (this.take()) this.refresh();
    // The oldest pictures go first when there is no room for all.
    const withPicture = [...this.entries]
      .filter(([, e]) => e.picture !== undefined)
      .sort(([, a], [, b]) => a.marked - b.marked)
      .map(([id]) => id);
    let kept = false;
    for (let drop = 0; !kept && drop <= withPicture.length; drop++) {
      const without = new Set(withPicture.slice(0, drop));
      const marks = Object.fromEntries(
        [...this.entries].map(([id, { picture, ...e }]) => [
          id,
          picture === undefined || without.has(id) ? e : { ...e, picture },
        ]),
      );
      const { comment, by } = this;
      kept = keep.write(JSON.stringify({ marks, comment, by } satisfies Kept));
    }
    this.atRisk = !kept && this.saved === null && !this.empty();
  }

  /** Takes over what the browser keeps and is newer than what is here. True if something was. */
  private take(): boolean {
    let kept: unknown;
    try {
      kept = JSON.parse(this.host.keep?.read() ?? '');
    } catch {
      return false;
    }
    if (!isRecord(kept)) return false;
    const marks = isRecord(kept['marks']) ? kept['marks'] : {};
    const entries = new Map(this.entries);
    let news = false;
    for (const { id } of this.cases) {
      const theirs = entryOf(marks[id]);
      const ours = entries.get(id);
      if (theirs === null || (ours !== undefined && theirs.at < ours.at)) continue;
      // The same, but for a picture that came later than the mark.
      if (theirs.at === ours?.at && (theirs.picture === undefined || ours.picture !== undefined))
        continue;
      const picture = theirs.picture ?? (ours?.marked === theirs.marked ? ours.picture : undefined);
      entries.set(id, { ...theirs, ...(picture === undefined ? {} : { picture }) });
      news = true;
    }
    this.entries = entries;
    for (const key of ['comment', 'by'] as const) {
      const theirs = wordsOf(kept[key]);
      if (theirs.at <= this[key].at) continue;
      this[key] = theirs;
      news = true;
    }
    if (news) this.saved = null;
    return news;
  }
}
