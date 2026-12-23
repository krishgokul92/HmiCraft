/**
 * The Learn panel's tutorial (07 § 7.21, P1): ten steps that build a mini version of the golden
 * demo (10 § 10.2) in a project made from the Center display template. Each step lists the exact
 * editor actions and has a check that reads the project, so progress is detected as the user
 * works. Docs/tutorial/drive-demo.md builds the full demo.
 *
 * To keep the mini demo short, the speed comes from an expression on `time.ms` (the same
 * 0–180 km/h, 20 s sweep as the demo's sine signal) instead of a data source; the full tutorial
 * builds the demo's data sources in the Data panel.
 */
import { stdTokens } from '@hmicraft/std-library';

/** What a check reads: the project documents (a `ProjectStore` fits). */
export interface LearnProject {
  listDocs(): readonly { id: string; kind: string; data: Readonly<Record<string, unknown>> }[];
}

/** Session facts a check may need besides the documents. */
export interface LearnContext {
  /** Play has run at least once since the tutorial started. */
  played: boolean;
  /** Error count in Problems. */
  errors: number;
}

/** A button under a step's instructions. */
export type LearnLink =
  | 'openStart'
  | 'showProject'
  | 'showData'
  | 'showStates'
  | 'showTriggers'
  | 'showTimeline'
  | 'showProblems'
  | 'openTokens'
  | 'openStrings'
  | 'play';

export interface LearnStep {
  id: string;
  title: string;
  /** One sentence: what the step adds and why. */
  goal: string;
  /**
   * The actions, in order. Inline markup: `**UI label**` and `` `code` ``.
   */
  instructions: readonly string[];
  links: readonly LearnLink[];
  /** True once the project (or session) shows the step is done. */
  check(project: LearnProject, ctx: LearnContext): boolean;
}

/** The speed expression the mini demo uses in place of `data.vehicle.speed`. */
export const MINI_SPEED = '90 - 90 * cos(time.ms * 0.018)';

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Nodes of a host document, root first, depth first. */
export function nodesOf(data: Readonly<Obj>): Obj[] {
  const out: Obj[] = [];
  const walk = (n: unknown): void => {
    if (!isObj(n)) return;
    out.push(n);
    for (const c of list(n['children'])) walk(c);
  };
  walk(data['root']);
  return out;
}

/** Whether a track changes its prop, and does not leave the node invisible in the end. */
export function animates(track: Readonly<Obj>): boolean {
  const keys = list(track['keys'])
    .filter(isObj)
    .sort((a, b) => Number(a['t']) - Number(b['t']));
  const values = keys.map((k) => JSON.stringify(k['v']));
  return new Set(values).size > 1 && !(track['prop'] === 'opacity' && values.at(-1) === '0');
}

/** Every action of a document: doc-level and node triggers, inside `if` lists too. */
export function actionsOf(data: Readonly<Obj>): Obj[] {
  const out: Obj[] = [];
  const addList = (actions: unknown): void => {
    for (const a of list(actions)) {
      if (!isObj(a)) continue;
      out.push(a);
      addList(a['then']);
      addList(a['else']);
    }
  };
  const addTriggers = (triggers: unknown): void => {
    for (const t of list(triggers)) if (isObj(t)) addList(t['do']);
  };
  addTriggers(data['triggers']);
  for (const n of nodesOf(data)) addTriggers(n['triggers']);
  return out;
}

export const screens = (p: LearnProject) => p.listDocs().filter((d) => d.kind === 'screen');
export const props = (n: Obj): Obj => (isObj(n['props']) ? n['props'] : {});
export const bindsTo = (v: unknown, needle: string): boolean =>
  isObj(v) && typeof v['$bind'] === 'string' && v['$bind'].includes(needle);
export const anyScreenNode = (p: LearnProject, test: (n: Obj) => boolean): boolean =>
  screens(p).some((d) => nodesOf(d.data).some(test));
export const anyScreenAction = (
  p: LearnProject,
  test: (a: Obj, screenIds: Set<string>) => boolean,
) => {
  const ids = new Set(screens(p).map((d) => d.id));
  return screens(p).some((d) => actionsOf(d.data).some((a) => test(a, ids)));
};

/** The night value of `color.accent` in the standard tokens (what a new project starts with). */
function stdAccentNight(): unknown {
  const t = stdTokens()['color.accent'] as unknown;
  return isObj(t) && isObj(t['values']) ? t['values']['night'] : undefined;
}

export const LEARN_STEPS: readonly LearnStep[] = [
  {
    id: 'project',
    title: 'Start from the Center display template',
    goal: 'A project with the standard components, day and night tokens, en-US strings and the Inter font.',
    instructions: [
      'On the start page, click the **Center display** tile and type a **Name**.',
      'Click **Create project**. The **Home** screen opens.',
      'The Project panel lists the standard library under **Components**: Button, RadialGauge, TabBar and the others.',
    ],
    links: ['openStart', 'showProject'],
    check: (p) => screens(p).length > 0 && p.listDocs().some((d) => d.id === 'cmp_stdRadialGauge'),
  },
  {
    id: 'clock',
    title: 'A clock bound to the time',
    goal: 'A text whose content is an expression, updated once a second.',
    instructions: [
      'Press **T** (Text tool) and click near the top left of the Home canvas.',
      "In the Inspector’s **Text** section, click the **•** badge beside `text`, choose **ƒ Binding…**, type `formatTime(time.now, 'HH:mm')` and press **Enter**.",
      'Click the badge beside `fontSize`, choose **◆ Token…** and pick `font.size.display`.',
    ],
    links: ['openStart'],
    check: (p) =>
      anyScreenNode(p, (n) => n['type'] === 'text' && bindsTo(props(n)['text'], 'formatTime(')),
  },
  {
    id: 'gauge',
    title: 'A speed gauge',
    goal: 'An instance of the standard RadialGauge whose value follows a simulated speed.',
    instructions: [
      'In the Project panel, drag **RadialGauge** from **Components** onto the canvas.',
      `In the Inspector’s **Params**, click the badge beside \`value\`, choose **ƒ Binding…** and type \`${MINI_SPEED}\`: 0 to 180 km/h and back every 20 s, like the demo’s sine signal.`,
      'Set `warnAt` to `120`.',
    ],
    links: ['showProject'],
    check: (p) =>
      anyScreenNode(
        p,
        (n) =>
          n['type'] === 'instance' &&
          n['component'] === 'cmp_stdRadialGauge' &&
          isObj(n['params']) &&
          bindsTo(n['params']['value'], ''),
      ),
  },
  {
    id: 'states',
    title: 'An automatic state group',
    goal: 'A speedMode group that switches to warning above 120 km/h and recolors the clock in 250 ms.',
    instructions: [
      'Open the **States** panel and click **+ Group**. Double-click the name `group` and rename it `speedMode`; double-click the chip `active` and rename it `warning`.',
      `Click **Automatic rules…**, then **+ Rule**. Type \`${MINI_SPEED} > 120\` and choose **warning**.`,
      'Type `250` in the group’s **ms** field: the transition between the states.',
      'Click the **warning** chip to pin it (the canvas shows **● Recording**), select the clock and set its `color` to the token `color.danger`. Click the chip again to stop recording.',
    ],
    links: ['showStates'],
    check: (p) =>
      screens(p).some((d) =>
        list(d.data['stateGroups']).some(
          (g) =>
            isObj(g) &&
            list(g['auto']).length > 0 &&
            list(g['states']).some((s) => isObj(s) && list(s['overrides']).length > 0),
        ),
      ),
  },
  {
    id: 'translate',
    title: 'Translatable text',
    goal: 'A label that comes from the string table, so it can be translated.',
    instructions: [
      'Draw a text under the gauge (**T**), double-click it, type `Speed` and press **Enter**.',
      'Click the badge beside `text`, choose **文 Translated…**, click **New key…** and enter `home.speed`. The text becomes the en-US string of that key.',
      'Run **Open string table** from the command palette (**Ctrl+Shift+P**) to see the key.',
    ],
    links: ['openStrings'],
    check: (p) =>
      anyScreenNode(
        p,
        (n) => n['type'] === 'text' && isObj(props(n)['text']) && '$t' in (props(n)['text'] as Obj),
      ),
  },
  {
    id: 'tokens',
    title: 'Restyle with a token',
    goal: 'One change in the token editor restyles every component that uses the token.',
    instructions: [
      'Run **Open token editor** from the command palette (or open **Themes** › `themes/tokens.json` in the Project panel).',
      'In the `color.accent` row, change the **night** cell, for example to `#FF9F0AFF`, and press **Enter**.',
      'The gauge’s value arc follows: the standard components take every color from tokens. On disk this is a one-line change in `themes/tokens.json`.',
    ],
    links: ['openTokens'],
    check: (p) => {
      const doc = p.listDocs().find((d) => d.kind === 'tokens');
      const t = isObj(doc?.data['tokens']) ? doc.data['tokens']['color.accent'] : undefined;
      const night = isObj(t) && isObj(t['values']) ? t['values']['night'] : undefined;
      return night !== undefined && night !== stdAccentNight();
    },
  },
  {
    id: 'theme',
    title: 'A day/night button',
    goal: 'A trigger with a condition that switches the theme.',
    instructions: [
      'Drag **Button** onto the canvas and set its `label` param to `Day / Night`.',
      'With the button selected, open **Triggers**, click **+ Trigger** and choose the event `activated`.',
      "Click **+ Add action…** › **Flow** › **If** and type `theme == 'night'` as its `when`.",
      'In the `then` list add **Theme & locale** › **Set theme** › `day`; in the `else` list, **Set theme** › `night`. Tokens change over 300 ms.',
    ],
    links: ['showTriggers'],
    check: (p) => anyScreenAction(p, (a) => a['action'] === 'setTheme'),
  },
  {
    id: 'navigate',
    title: 'A second screen',
    goal: 'Navigation between screens, and back.',
    instructions: [
      'Click **+ Screen** in the Project panel and name it `Settings`.',
      'On Settings, add a Button with the label `Back` and the trigger `activated` › **Navigation** › **Back**.',
      'On Home, add a Button with the label `Settings` and the trigger `activated` › **Navigation** › **Navigate**, `to` = **Settings**.',
    ],
    links: ['showProject', 'showTriggers'],
    check: (p) =>
      anyScreenAction(p, (a, ids) => a['action'] === 'navigate' && ids.has(String(a['to']))) &&
      anyScreenAction(p, (a) => a['action'] === 'back'),
  },
  {
    id: 'animation',
    title: 'An intro animation',
    goal: 'A keyframe animation that fades the gauge in when the screen opens.',
    instructions: [
      'On Home, select the gauge. In the **Timeline**, click **+** (New animation) and rename `animation1` to `intro` with **✎**.',
      'Press **⏮**, choose **+ Track** › `opacity`, and set the key’s **Value** to `0`, on the right of the Timeline.',
      'Move the playhead to 500 ms and click **◇** on the track. The new key has the value shown there, 0: set its **Value** to `1`.',
      'Tick **Autoplay** in the **Animation** settings. (The demo uses a Document trigger `created` › **Animation** › **Play animation** instead.)',
    ],
    links: ['showTimeline'],
    check: (p) =>
      screens(p).some((d) => {
        const played = new Set(
          actionsOf(d.data)
            .filter((a) => a['action'] === 'playAnimation')
            .map((a) => a['animation']),
        );
        return list(d.data['animations']).some(
          (an) =>
            isObj(an) &&
            (an['autoplay'] === true || played.has(an['name'])) &&
            list(an['tracks']).some((t) => isObj(t) && animates(t)),
        );
      }),
  },
  {
    id: 'play',
    title: 'Play it',
    goal: 'Run the prototype: the gauge sweeps, the clock turns red above 120 km/h.',
    instructions: [
      'Press **F5** (or **▶ Play**). Watch the gauge, then try the Day / Night and Settings buttons.',
      'Open **Problems**: it should list no errors. Press **F5** again to stop.',
    ],
    links: ['play', 'showProblems'],
    check: (_p, ctx) => ctx.played && ctx.errors === 0,
  },
];

/** Index of the first step that is not done, or the step count when all are. */
export function firstOpenStep(done: readonly boolean[]): number {
  const i = done.indexOf(false);
  return i === -1 ? done.length : i;
}

/** Splits instruction markup into plain, `**label**` and `` `code` `` parts. */
export function parseMarkup(text: string): { kind: 'text' | 'label' | 'code'; text: string }[] {
  const out: { kind: 'text' | 'label' | 'code'; text: string }[] = [];
  const re = /\*\*(.+?)\*\*|`([^`]+)`/g;
  let last = 0;
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    if (m.index > last) out.push({ kind: 'text', text: text.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ kind: 'label', text: m[1] });
    else out.push({ kind: 'code', text: m[2] ?? '' });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) });
  return out;
}
