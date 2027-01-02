/**
 * The page of a client demo (07 § 7.25): the prototype and its panel, one below or beside the
 * other, whichever shows the prototype larger. The bar above the panel starts the demo over, goes
 * to full screen, puts the panel into a window of its own (the prototype on a projector, the buttons
 * on the laptop) and hides it.
 */
import type { EditorEndpoint } from '@hmicraft/protocol';

import { withoutPictures } from './demo-checklist';
import { useSheet } from './demo-dom';
import { logoImage } from './demo-logo';
import { DemoPanel, demoPaths, type DemoHost, type DemoList, type DemoState } from './demo-panel';

/** How often the panel asks the prototype what it shows, ms. */
const ASK_MS = 120;
/** The least room for the panel: below, and beside. */
const PANEL_HEIGHT = 250;
const PANEL_WIDTH = 330;
const BAR_HEIGHT = 46;
/** The longer side of the pictures in the result of the checklist, px. */
const PICTURE_SIDE = 960;

/** The screen of an entry of a navigator: `root/scr_main@0` shows `scr_main`. */
export const screenOf = (entry: string | undefined): string | undefined =>
  /(?:^|\/)([^/@]+)(?:@\d+)?$/.exec(entry ?? '')?.[1];

export interface DemoPlace {
  /** The panel is beside the prototype, else below it. */
  beside: boolean;
  stage: { width: number; height: number };
}

/** Where the panel goes in a window, for a prototype of `aspect` (width / height). */
export function demoPlace(
  width: number,
  height: number,
  aspect: number,
  panel: boolean,
): DemoPlace {
  if (!panel) return { beside: false, stage: { width, height } };
  const shown = (w: number, h: number): number => Math.min(w, h * aspect);
  const room = Math.max(120, height - PANEL_HEIGHT - BAR_HEIGHT);
  const below = shown(width, room);
  const next = shown(width - PANEL_WIDTH, height);
  if (width >= 2 * PANEL_WIDTH && next > below)
    return { beside: true, stage: { width: width - PANEL_WIDTH, height } };
  // No empty bands above and below the prototype: the panel gets that room.
  return {
    beside: false,
    stage: { width, height: Math.min(room, Math.ceil(width / aspect)) },
  };
}

export interface DemoShellOptions {
  root: HTMLElement;
  list: DemoList;
  /** Size of the device, design px. */
  device: { width: number; height: number };
  theme: string;
  locale: string;
  startScreen: string;
  /** License texts of the software inside, when the page has them. */
  notices?: string | null;
}

const BAR_CSS = `
:host { all: initial; display: block; flex: none; }
* { box-sizing: border-box; }
.bar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 0 4px; min-height: ${BAR_HEIGHT}px; padding: 0 12px 0 20px;
  background: #191415; border-bottom: 1px solid #342b2c; color: #f4ebe2;
  font: 13px/1.2 'HmiCraft Demo', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
}
.who { flex: 1 1 140px; display: flex; align-items: center; gap: 12px; min-width: 0; }
.who div { min-width: 0; }
.who img { flex: none; display: block; height: 30px; max-width: 132px; object-fit: contain; border-radius: 4px; }
.who .plate { height: 34px; padding: 5px 8px; background: #f4ebe2; }
.who p { margin: 2px 0 0; color: #b3a4a0; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
h1 { margin: 0; font-size: 15px; font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
button {
  font: inherit; color: #d9ccc4; background: none; border: 0; border-radius: 6px; padding: 9px 10px;
  cursor: pointer; white-space: nowrap; touch-action: manipulation;
}
button:hover { background: #322829; color: #f4ebe2; }
button:focus-visible { outline: 2px solid #dded93; outline-offset: -2px; }
.narrow { gap: 0; padding: 12px 12px 6px 13px; }
.narrow .who { flex-basis: 100%; padding: 0 7px 6px; }
.narrow button { padding: 9px 7px; }
`;

const OVER_CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.corner {
  position: fixed; right: max(14px, env(safe-area-inset-right)); bottom: max(14px, env(safe-area-inset-bottom));
  z-index: 30; display: flex; gap: 8px;
}
.show {
  padding: 10px 14px; border: 1px solid #5b4b4c; border-radius: 8px; background: #191415e6;
  color: #f4ebe2; font: 13px/1.2 system-ui, sans-serif; cursor: pointer; opacity: 0.35; transition: opacity 0.15s;
}
.show:hover, .show:focus-visible { opacity: 1; }
.show:focus-visible { outline: 2px solid #dded93; }
dialog {
  width: min(780px, calc(100vw - 32px)); max-height: calc(100vh - 48px); padding: 0; border: 1px solid #5b4b4c;
  border-radius: 10px; background: #191415; color: #f4ebe2; font: 13px/1.4 system-ui, sans-serif;
}
dialog::backdrop { background: #000a; }
pre { margin: 0; padding: 18px 20px; white-space: pre-wrap; font: 12px/1.45 ui-monospace, Consolas, monospace; }
form { position: sticky; bottom: 0; padding: 10px 14px; background: #261f20; text-align: right; }
form button { font: inherit; padding: 8px 16px; border: 0; border-radius: 6px; background: #dded93; color: #2b0b12; cursor: pointer; }
`;

function shadowOf(host: HTMLElement, css: string): ShadowRoot {
  const shadow = host.attachShadow({ mode: 'open' });
  useSheet(shadow, host.ownerDocument, css);
  return shadow;
}

function part(doc: Document, css: string): HTMLDivElement {
  const e = doc.createElement('div');
  e.style.cssText = css;
  return e;
}

function button(doc: Document, text: string, run: () => void): HTMLButtonElement {
  const b = doc.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.addEventListener('click', () => {
    run();
    b.blur();
  });
  return b;
}

/** Keys that are pressed in `e` are not for the prototype, which listens on the whole page. */
function keepKeys(e: HTMLElement): void {
  for (const type of ['keydown', 'keyup']) e.addEventListener(type, (ev) => ev.stopPropagation());
}

/** Above the panel: the client's logo, the title and the buttons. */
export function demoBar(
  doc: Document,
  { title, client, logo }: Pick<DemoList, 'title' | 'client' | 'logo'>,
  buttons: readonly HTMLButtonElement[] = [],
): { element: HTMLElement; row: HTMLElement } {
  const element = part(doc, '');
  const row = doc.createElement('div');
  row.className = 'bar';
  const who = doc.createElement('div');
  who.className = 'who';
  const names = doc.createElement('div');
  const h1 = doc.createElement('h1');
  h1.textContent = title;
  names.append(h1);
  if (client !== undefined) {
    const p = doc.createElement('p');
    p.textContent = `for ${client}`;
    names.append(p);
  }
  if (logo !== undefined) who.append(logoImage(doc, logo));
  who.append(names);
  row.append(who, ...buttons);
  shadowOf(element, BAR_CSS).append(row);
  keepKeys(element);
  return { element, row };
}

/** The license texts, in the window where they were asked for. */
function showNotices(doc: Document, notices: string): void {
  const host = part(doc, '');
  const dialog = doc.createElement('dialog');
  const text = doc.createElement('pre');
  text.textContent = notices;
  const form = doc.createElement('form');
  form.method = 'dialog';
  const close = doc.createElement('button');
  close.textContent = 'Close';
  form.append(close);
  dialog.append(text, form);
  shadowOf(host, OVER_CSS).append(dialog);
  keepKeys(host);
  dialog.addEventListener('close', () => host.remove());
  doc.body.append(host);
  dialog.showModal();
}

/** Before the names under which the browser keeps what was marked. */
const KEPT = 'hmicraft.demo.';

/** What this browser keeps of one demo. A page may be allowed no storage, or have no room left. */
function storeOf(win: Window | null, { project, made }: NonNullable<DemoList['checklist']>) {
  const key = `${KEPT}${project}.${made ?? ''}`;
  const put = (text: string): boolean => {
    try {
      win?.localStorage.setItem(key, text);
      return win !== null;
    } catch {
      return false;
    }
  };
  /** Other demos that were opened here share the room: their marks stay, their pictures go. */
  const makeRoom = (): boolean => {
    try {
      const store = win!.localStorage;
      let freed = false;
      for (const other of Object.keys(store)) {
        const text = store.getItem(other) ?? '';
        if (other === key || !other.startsWith(KEPT) || !text.includes('data:image/')) continue;
        const rest = withoutPictures(text);
        if (rest === null) continue;
        store.setItem(other, rest);
        freed = true;
      }
      return freed;
    } catch {
      return false;
    }
  };
  return {
    read: (): string | null => {
      try {
        return win?.localStorage.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    write: (text: string): boolean => put(text) || (makeRoom() && put(text)),
  };
}

export class DemoShell implements DemoHost {
  readonly keep: DemoHost['keep'];
  /** Where the player draws. */
  readonly stage: HTMLDivElement;
  readonly panel: DemoPanel;
  private readonly side: HTMLDivElement;
  private readonly barRow: HTMLElement;
  /** In the corner of the prototype while the panel is not beside it. */
  private readonly corner: HTMLDivElement;
  private readonly showButton: HTMLButtonElement;
  private endpoint: EditorEndpoint | null = null;
  private press: (key: string) => void = () => {};
  private shown = true;
  /** The window of the panel, while it has one of its own. */
  private away: Window | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly options: DemoShellOptions) {
    const { root, list } = options;
    const doc = root.ownerDocument;
    root.style.cssText = 'margin:0;height:100dvh;display:flex;overflow:hidden;background:#000';
    this.stage = part(doc, 'position:relative;flex:none;overflow:hidden;background:#000');
    this.side = part(doc, 'flex:1;min-width:0;min-height:0;display:flex;flex-direction:column');
    if (list.checklist !== undefined) this.keep = storeOf(doc.defaultView, list.checklist);
    this.panel = new DemoPanel(list, this, doc);

    const page = doc.documentElement;
    const fullScreen = (): HTMLButtonElement[] =>
      typeof page.requestFullscreen !== 'function'
        ? []
        : [
            button(doc, 'Full screen', () => {
              if (doc.fullscreenElement) void doc.exitFullscreen().catch(() => {});
              else void page.requestFullscreen().catch(() => {});
            }),
          ];
    const hide = button(doc, 'Hide', () => this.setShown(false));
    hide.setAttribute('aria-label', 'Hide buttons');
    // A phone has no second window beside the first one.
    const mouse = doc.defaultView?.matchMedia('(pointer: fine)').matches === true;
    const bar = demoBar(doc, list, [
      button(doc, 'Start over', () => this.startOver()),
      ...fullScreen(),
      ...(mouse ? [button(doc, 'Own window', () => this.popOut())] : []),
      hide,
    ]);
    this.barRow = bar.row;

    const over = part(doc, '');
    this.corner = doc.createElement('div');
    this.corner.className = 'corner';
    this.showButton = button(doc, 'Show buttons', () => {
      if (this.away === null) this.setShown(true);
      else this.comeBack();
    });
    this.corner.append(...fullScreen(), this.showButton);
    for (const b of this.corner.children) b.className = 'show';
    shadowOf(over, OVER_CSS).append(this.corner);
    keepKeys(over);
    if (options.notices)
      this.panel.addNote('Open-source licenses', (where) => showNotices(where, options.notices!));

    this.side.append(bar.element, this.panel.element);
    root.append(this.stage, this.side, over);
    // A press on the prototype does not take the focus from a comment by itself.
    this.stage.addEventListener(
      'pointerdown',
      () => {
        const at = this.panel.element.shadowRoot?.activeElement as HTMLElement | null | undefined;
        at?.blur();
      },
      true,
    );
    const sync = (): void => {
      if (doc.visibilityState === 'visible') this.panel.checklist?.sync();
    };
    doc.addEventListener('visibilitychange', sync);
    doc.defaultView?.addEventListener('focus', sync);
    doc.defaultView?.addEventListener('storage', sync);
    doc.defaultView?.addEventListener('resize', this.fit);
    doc.defaultView?.addEventListener('pagehide', () => {
      this.panel.checklist?.flush();
      this.away?.close();
    });
    doc.defaultView?.addEventListener('beforeunload', (e) => {
      this.panel.checklist?.flush();
      // Marks that the browser cannot keep and that are in no file yet: it asks before it closes.
      if (this.panel.checklist?.atRisk === true) e.preventDefault();
    });
    this.fit();
  }

  /** The prototype runs: the buttons reach it, and show what it has. */
  connect(endpoint: EditorEndpoint, press: (key: string) => void): void {
    this.endpoint = endpoint;
    this.press = press;
    this.ask();
  }

  /** The panel in a window of its own. Without one (a browser that allows none) it stays here. */
  private popOut(): void {
    const { root, list } = this.options;
    const from = root.ownerDocument;
    const away = from.defaultView?.open('', '', 'popup,width=440,height=860') ?? null;
    if (away === null) return;
    const to = away.document;
    to.title = `${list.title}: buttons`;
    to.documentElement.lang = 'en';
    to.body.style.cssText =
      'margin:0;height:100vh;display:flex;flex-direction:column;background:#191415';
    for (const font of from.fonts) to.fonts.add(font);
    const bar = demoBar(to, list, [
      button(to, 'Start over', () => this.startOver()),
      button(to, 'Back', () => this.comeBack()),
    ]);
    to.body.append(bar.element, this.panel.moveTo(to));
    this.away = away;
    away.addEventListener('pagehide', this.comeBack);
    this.setShown(false);
  }

  private readonly comeBack = (): void => {
    const { away } = this;
    if (away === null) return;
    this.away = null;
    away.removeEventListener('pagehide', this.comeBack);
    this.side.append(this.panel.moveTo(this.options.root.ownerDocument));
    away.close();
    this.setShown(true);
  };

  setShown(shown: boolean): void {
    this.shown = shown;
    this.fit();
    this.showButton.textContent = this.away === null ? 'Show buttons' : 'Buttons back here';
    this.ask();
  }

  // ---- DemoHost

  write(path: string, value: unknown): void {
    this.endpoint?.dataWrite(path, value);
  }

  hold(path: string, value: unknown): void {
    this.endpoint?.dataOverride(path, value);
  }

  look(look: { theme?: string; locale?: string }): void {
    this.endpoint?.setOptions(look);
  }

  show(screen: string | null): void {
    this.endpoint?.navigate(screen ?? this.options.startScreen);
  }

  key(key: string): void {
    this.press(key);
  }

  async picture(): Promise<string | null> {
    const { root, device } = this.options;
    const size = Math.min(1, PICTURE_SIDE / Math.max(device.width, device.height));
    const at = { width: Math.round(device.width * size), height: Math.round(device.height * size) };
    const picture = await this.endpoint?.getPicture({ display: 0, ...at });
    if (picture === undefined || picture.width === 0) return null;
    const canvas = root.ownerDocument.createElement('canvas');
    canvas.width = picture.width;
    canvas.height = picture.height;
    const pixels = new Uint8ClampedArray(picture.pixels);
    canvas
      .getContext('2d')
      ?.putImageData(new ImageData(pixels, picture.width, picture.height), 0, 0);
    return canvas.toDataURL('image/jpeg', 0.85);
  }

  saveFile(name: string, text: string, doc: Document): void {
    const win = doc.defaultView ?? window;
    const url = win.URL.createObjectURL(new win.Blob([text], { type: 'text/html' }));
    const link = doc.createElement('a');
    link.href = url;
    link.download = name;
    doc.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => win.URL.revokeObjectURL(url), 60_000);
  }

  /** As the demo was when it was opened. */
  startOver(): void {
    this.panel.reset();
    this.look({ theme: this.options.theme, locale: this.options.locale });
    this.restart();
  }

  restart(): void {
    this.endpoint?.control('restart');
  }

  private readonly fit = (): void => {
    const { root, device, list } = this.options;
    const win = root.ownerDocument.defaultView;
    if (win === null) return;
    const { beside, stage } = demoPlace(
      win.innerWidth,
      win.innerHeight,
      device.width / device.height,
      this.shown,
    );
    root.style.flexDirection = beside ? 'row' : 'column';
    // The title above the three buttons, where they do not fit beside it.
    const least = list.logo === undefined ? 480 : 640;
    this.barRow.className = beside || win.innerWidth < least ? 'bar narrow' : 'bar';
    this.stage.style.width = `${stage.width}px`;
    this.stage.style.height = `${stage.height}px`;
    this.side.style.display = this.shown ? 'flex' : 'none';
    this.side.style.borderLeft = beside ? '1px solid #342b2c' : '';
    this.corner.style.display = this.shown ? 'none' : '';
  };

  /** Asks the prototype what it shows, again and again while the panel is there. */
  private ask(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    const endpoint = this.endpoint;
    if (endpoint === null || (!this.shown && this.away === null)) return;
    const again = (): void => {
      this.timer ??= setTimeout(() => this.ask(), ASK_MS);
    };
    endpoint
      .getSnapshot({ includeData: demoPaths(this.options.list) })
      .then((s) => {
        const state: DemoState = {
          theme: s.theme,
          locale: s.locale,
          screen: screenOf(s.navigators[0]?.stack.at(-1)),
          data: s.data ?? {},
        };
        this.panel.update(state);
      })
      .catch(() => {})
      .finally(again);
  }
}
