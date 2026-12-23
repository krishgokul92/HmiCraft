/**
 * The lessons of the Learn panel (07 § 7.21). The first builds a mini Drive Demo from an empty
 * Center display project (`steps.ts`); the others each start from a small working project of the
 * standard library (`lesson-*` templates) and change it, one idea at a time. Every step has a
 * check that reads the project, so it is ticked as soon as the project shows it.
 *
 * The checks know the lesson projects: their ids, names and starting values
 * (packages/std-library/src/starters/lessons.ts).
 */
import { STD_THEMES, stdTokens, type TemplateId } from '@hmicraft/std-library';

import {
  LEARN_STEPS,
  animates,
  anyScreenAction,
  anyScreenNode,
  bindsTo,
  isObj,
  list,
  nodesOf,
  props,
  screens,
  type LearnProject,
  type LearnStep,
  type Obj,
} from './steps';

export interface Lesson {
  id: string;
  title: string;
  /** One line under the title: what it builds and how long it takes. */
  intro: string;
  /** The template its project is made from. */
  template: TemplateId;
  steps: readonly LearnStep[];
}

const doc = (p: LearnProject, id: string) => p.listDocs().find((d) => d.id === id);
const kind = (p: LearnProject, k: string) => p.listDocs().filter((d) => d.kind === k);
/** A state group of a document, by name. */
const groupOf = (data: Readonly<Obj> | undefined, name: string): Obj | undefined =>
  list(data?.['stateGroups']).find((g): g is Obj => isObj(g) && g['name'] === name);
/** Every trigger of a document: its own and its nodes'. */
const triggersOf = (data: Readonly<Obj>): Obj[] => [
  ...list(data['triggers']).filter(isObj),
  ...nodesOf(data).flatMap((n) => list(n['triggers']).filter(isObj)),
];
/** Actions of the triggers that `test` picks. */
const actionsIn = (t: Obj): Obj[] => {
  const out: Obj[] = [];
  const walk = (actions: unknown): void => {
    for (const a of list(actions)) {
      if (!isObj(a)) continue;
      out.push(a);
      walk(a['then']);
      walk(a['else']);
    }
  };
  walk(t['do']);
  return out;
};

const played: LearnStep['check'] = (_p, ctx) => ctx.played;

// ---- 1. States and triggers -------------------------------------------------------------------

const STATES: readonly LearnStep[] = [
  {
    id: 'play',
    title: 'Play with it',
    goal: 'See what the screen does before you look inside.',
    instructions: [
      'Press **F5**. Tap **Left**, **Signal off** and **Right**, and switch the lights to **High**.',
      'The arrows blink: a timer switches the `blink` state group every 500 ms. Press **F5** again to stop.',
    ],
    links: ['play'],
    check: played,
  },
  {
    id: 'hazard',
    title: 'A state for the hazard lights',
    goal: 'A state group holds exclusive states; each state changes some props of some nodes.',
    instructions: [
      'Open **States**. The `signal` group has three states: `off`, `left` and `right`.',
      'Add a state to `signal` and name it `hazard`. It needs no change: both arrows show by default.',
      'Click a state chip to see the canvas in that state; click it again to leave it.',
    ],
    links: ['showStates'],
    check: (p) =>
      list(groupOf(doc(p, 'scr_lights')?.data, 'signal')?.['states']).some(
        (s) => isObj(s) && s['name'] === 'hazard',
      ),
  },
  {
    id: 'button',
    title: 'A button that sets it',
    goal: 'A trigger runs actions when an event happens; Set state switches a group.',
    instructions: [
      'Drag **Button** from **Components** onto the canvas and set its `label` to `Hazard`.',
      'In **Triggers**, click **+ Trigger** and choose `activated`.',
      'Click **+ Add action…** › **State** › **Set state**, group `signal`, state `hazard`. Try it in Play.',
    ],
    links: ['showTriggers'],
    check: (p) =>
      anyScreenAction(
        p,
        (a) => a['action'] === 'setState' && a['group'] === 'signal' && a['state'] === 'hazard',
      ),
  },
  {
    id: 'faster',
    title: 'Blink faster',
    goal: 'Timers fire the document’s timer event, once or again and again.',
    instructions: [
      'Click an empty part of the canvas, so **Triggers** shows the screen’s own triggers.',
      'In the `created` trigger, change **Start timer** `blink` from `500` to `300` ms.',
    ],
    links: ['showTriggers'],
    check: (p) =>
      anyScreenAction(
        p,
        (a) =>
          a['action'] === 'startTimer' &&
          a['name'] === 'blink' &&
          typeof a['delayMs'] === 'number' &&
          a['delayMs'] < 500,
      ),
  },
  {
    id: 'key',
    title: 'A key for the lights',
    goal: 'A screen can answer keys too: here H steps through the light states.',
    instructions: [
      'With nothing selected, click **+ Trigger** in **Triggers** and choose `keyDown`; type `h` as its key.',
      'Add **State** › **Cycle state** with the group `lights`.',
      'Press **F5** and then **H** a few times.',
    ],
    links: ['showTriggers', 'play'],
    check: (p) =>
      screens(p).some((d) =>
        triggersOf(d.data).some(
          (t) =>
            t['on'] === 'keyDown' &&
            actionsIn(t).some(
              (a) =>
                (a['action'] === 'cycleState' || a['action'] === 'setState') &&
                a['group'] === 'lights',
            ),
        ),
      ),
  },
];

// ---- 2. Live data -----------------------------------------------------------------------------

const DATA: readonly LearnStep[] = [
  {
    id: 'play',
    title: 'Watch the data move',
    goal: 'The speed comes from a signal: a number that moves by itself in Play.',
    instructions: [
      'Press **F5**: the arc and the number follow `data.car.speed`.',
      'Open **Data**. The source `car` has the signal `speed` and the plain value `battery`.',
    ],
    links: ['play', 'showData'],
    check: played,
  },
  {
    id: 'signal',
    title: 'Change the signal',
    goal: 'A signal has a wave, a range and a period. The arc maps 0 to 200 km/h.',
    instructions: [
      'In **Data**, click `speed` under `car`.',
      'Change its **max** from `140` to `200`. Play again: the arc now reaches its end.',
    ],
    links: ['showData'],
    check: (p) => {
      const car = kind(p, 'data').find((d) => d.data['name'] === 'car');
      const speed = isObj(car?.data['fields']) ? car.data['fields']['speed'] : undefined;
      return isObj(speed) && typeof speed['max'] === 'number' && speed['max'] !== 140;
    },
  },
  {
    id: 'bind',
    title: 'A text bound to data',
    goal: 'A binding is an expression; the text changes whenever what it reads changes.',
    instructions: [
      'Press **T** and click on the canvas under the battery bar.',
      "Click the **•** badge beside `text`, choose **ƒ Binding…** and type `fixed(data.car.battery, 0) + ' %'`.",
    ],
    links: ['openStart'],
    check: (p) =>
      anyScreenNode(
        p,
        (n) =>
          n['type'] === 'text' &&
          n['id'] !== 'n_range' &&
          bindsTo(props(n)['text'], 'data.car.battery'),
      ),
  },
  {
    id: 'warn',
    title: 'Warn when it is fast',
    goal: 'An automatic state group follows an expression instead of taps.',
    instructions: [
      'In **States**, click **+ Group**, name it `speedMode` and rename its state `active` to `fast`.',
      'Click **Automatic rules…** › **+ Rule**, type `data.car.speed > 120` and choose `fast`.',
      'Pin `fast`, select the number and set its `color` to the token `color.danger`. Unpin and play.',
    ],
    links: ['showStates', 'play'],
    check: (p) =>
      screens(p).some((d) =>
        list(d.data['stateGroups']).some(
          (g) =>
            isObj(g) &&
            list(g['auto']).some((r) => isObj(r) && String(r['when']).includes('data.car.speed')),
        ),
      ),
  },
  {
    id: 'write',
    title: 'Write data',
    goal: 'Actions can change values; everything bound to them follows.',
    instructions: [
      'Drag a **Button** onto the canvas, label it `Charge`.',
      'Add the trigger `activated` › **+ Add action…** › **Data** › **Set data**, path `data.car.battery`, value `100`.',
      'Play and tap it: the bar, the range and your text all change.',
    ],
    links: ['showTriggers', 'play'],
    check: (p) =>
      anyScreenAction(p, (a) => a['action'] === 'setData' && a['path'] === 'data.car.battery'),
  },
];

// ---- 3. Pages and navigation ------------------------------------------------------------------

const PAGE_IDS = new Set(['scr_shell', 'scr_home', 'scr_music', 'scr_car']);

const PAGES: readonly LearnStep[] = [
  {
    id: 'play',
    title: 'Switch pages',
    goal: 'The shell stays; the navigator `n_pages` in it shows one page after another.',
    instructions: [
      'Press **F5** and tap **Home**, **Music** and **Car** at the bottom.',
      'In the **Project** panel, the four screens are the shell and its three pages.',
    ],
    links: ['play', 'showProject'],
    check: played,
  },
  {
    id: 'transition',
    title: 'Another transition',
    goal: 'A navigation can fade, slide or push the new page in.',
    instructions: [
      'Open **Shell**, select the **Music** tab (`tab1`) and open **Triggers**.',
      'In its **Navigate** action, change the transition from **fade** to **slideLeft**. Play it.',
    ],
    links: ['openStart', 'showTriggers'],
    check: (p) =>
      anyScreenAction(
        p,
        (a) =>
          a['action'] === 'navigate' &&
          a['to'] === 'scr_music' &&
          isObj(a['transition']) &&
          a['transition']['kind'] !== 'fade',
      ),
  },
  {
    id: 'screen',
    title: 'A fourth page',
    goal: 'A page is just a screen; any navigator can show it.',
    instructions: [
      'Click **+ Screen** in the Project panel and name it `Phone`.',
      'Give it a title text. Its size: 1280 × 608, the size of the navigator.',
    ],
    links: ['showProject'],
    check: (p) => screens(p).some((d) => !PAGE_IDS.has(d.id)),
  },
  {
    id: 'tab',
    title: 'A way to get there',
    goal: 'Navigate with the host `n_pages` shows the page inside the shell.',
    instructions: [
      'On **Shell**, copy the **Car** tab (**Ctrl+C**, **Ctrl+V**) and move the copy to the right.',
      'Change its label to `Phone`, and its **Navigate** action’s **to** to **Phone**.',
    ],
    links: ['openStart', 'showTriggers'],
    check: (p) =>
      anyScreenAction(
        p,
        (a, ids) =>
          a['action'] === 'navigate' &&
          a['host'] === 'n_pages' &&
          ids.has(String(a['to'])) &&
          !PAGE_IDS.has(String(a['to'])),
      ),
  },
  {
    id: 'back',
    title: 'Back again',
    goal: 'Push adds a page on top; Back returns to the one below.',
    instructions: [
      'On **Phone**, add a **Button** labelled `Back` with the trigger `activated` › **Navigation** › **Back**, host `n_pages`.',
      'In the Phone tab’s **Navigate** action, choose the mode **push**, so there is a page to go back to.',
    ],
    links: ['showTriggers', 'play'],
    check: (p) => anyScreenAction(p, (a) => a['action'] === 'back'),
  },
];

// ---- 4. Animation -----------------------------------------------------------------------------

const intro = (p: LearnProject): Obj | undefined =>
  list(doc(p, 'scr_welcome')?.data['animations']).find(
    (a): a is Obj => isObj(a) && a['name'] === 'intro',
  );
const tracksOf = (a: Obj | undefined): Obj[] => list(a?.['tracks']).filter(isObj);

const ANIMATION: readonly LearnStep[] = [
  {
    id: 'play',
    title: 'Watch the intro',
    goal: 'The screen’s `created` trigger plays the animation `intro`.',
    instructions: [
      'Press **F5** and watch the ring, the logo, the title and the greeting come in.',
      'Open **Timeline**: each row is a track, each diamond a key.',
    ],
    links: ['play', 'showTimeline'],
    check: played,
  },
  {
    id: 'duration',
    title: 'Make it longer',
    goal: 'An animation has its own length; keys sit at times within it.',
    instructions: [
      'In the Timeline’s **Animation** settings, change the length of `intro` from `1600` to `2400` ms.',
    ],
    links: ['showTimeline'],
    check: (p) => {
      const a = intro(p);
      return a !== undefined && a['durationMs'] !== 1600;
    },
  },
  {
    id: 'easing',
    title: 'A bouncy title',
    goal: 'Easing sets how a value moves between two keys.',
    instructions: [
      'On the `title` › `y` track, click the key at 500 ms.',
      'On the right of the Timeline, click **Easing**, choose **Back** / **Out** and click **Apply**. Play: the title overshoots a little.',
    ],
    links: ['showTimeline', 'play'],
    check: (p) =>
      tracksOf(intro(p)).some(
        (t) =>
          t['target'] === 'n_title' &&
          t['prop'] === 'y' &&
          list(t['keys']).some((k) => isObj(k) && k['easing'] === 'easeOutBack'),
      ),
  },
  {
    id: 'track',
    title: 'Animate one more',
    goal: 'Any number prop of any node can get a track.',
    instructions: [
      'Select the green `battery` text. In the Timeline, press **⏮**, **+ Track** › `opacity`, and set the key’s **Value** to `0`.',
      'Move the playhead to `1500` ms and click **◇** on the track. The new key has the value shown there, 0: set its **Value** to `1`.',
    ],
    links: ['showTimeline'],
    check: (p) => tracksOf(intro(p)).some((t) => t['target'] === 'n_battery' && animates(t)),
  },
  {
    id: 'tap',
    title: 'Play it on a tap',
    goal: 'Animations can start from any trigger, not only when the screen opens.',
    instructions: [
      'Select the ring. In **Inspector** › **Behaviors**, add **pressable**.',
      'In **Triggers**, add `click` › **Animation** › **Play animation** `intro`. Play and tap the ring.',
    ],
    links: ['showTriggers', 'play'],
    check: (p) =>
      screens(p).some((d) =>
        nodesOf(d.data).some((n) =>
          list(n['triggers']).some(
            (t) =>
              isObj(t) &&
              t['on'] === 'click' &&
              actionsIn(t).some((a) => a['action'] === 'playAnimation'),
          ),
        ),
      ),
  },
];

// ---- 5. Lists and components ------------------------------------------------------------------

const ROW_PARAMS = new Set(['title', 'artist', 'length', 'playing']);
const rowParams = (p: LearnProject): string[] => {
  const params = doc(p, 'cmp_songRow')?.data['params'];
  return isObj(params) ? Object.keys(params) : [];
};
const newParams = (p: LearnProject) => rowParams(p).filter((k) => !ROW_PARAMS.has(k));

const LISTS: readonly LearnStep[] = [
  {
    id: 'play',
    title: 'Tap a song',
    goal: 'A repeater makes one Song row per item of `data.music.songs`.',
    instructions: [
      'Press **F5** and tap a few songs. The row emits `chosen`; the repeater’s trigger sets `data.music.current`.',
      'In **Layers**, the repeater `songs` shows no rows: they exist only while the screen runs.',
    ],
    links: ['play'],
    check: played,
  },
  {
    id: 'song',
    title: 'Add a song',
    goal: 'The list is data: one more item, one more row.',
    instructions: [
      'Open **Data** › `music` › `songs` › **Edit items…**.',
      'Click **+ Item**, fill in a title, an artist and a length, and click **Apply**.',
    ],
    links: ['showData'],
    check: (p) => {
      const music = kind(p, 'data').find((d) => d.data['name'] === 'music');
      const songs = isObj(music?.data['fields']) ? music.data['fields']['songs'] : undefined;
      return isObj(songs) && list(songs['value']).length > 6;
    },
  },
  {
    id: 'param',
    title: 'A new parameter',
    goal: 'Parameters are what a component lets each use of it change.',
    instructions: [
      'In the Project panel, open **Song row** under **Components**.',
      'In the Inspector’s **Component** section, under **Params**, type `liked`, choose **boolean** and click **Add param**.',
    ],
    links: ['showProject'],
    check: (p) => newParams(p).length > 0,
  },
  {
    id: 'show',
    title: 'Show it in the row',
    goal: 'Inside the component, `param.liked` is the value each row gets.',
    instructions: [
      'Still in Song row, add a small shape or text on the right, for example a ♥ text.',
      'Bind its `visible` to `param.liked` with **ƒ Binding…**.',
    ],
    links: [],
    check: (p) => {
      const added = newParams(p);
      const row = doc(p, 'cmp_songRow');
      return (
        row !== undefined &&
        nodesOf(row.data).some((n) =>
          Object.values(props(n)).some((v) => added.some((k) => bindsTo(v, `param.${k}`))),
        )
      );
    },
  },
  {
    id: 'pass',
    title: 'Give it a value per song',
    goal: 'The repeater passes item values to each row through its item params.',
    instructions: [
      'Open **Playlist** and select the repeater `songs`.',
      'Under **Item params**, give `liked` the binding `index % 2 == 0`. Every second song is liked now.',
    ],
    links: ['openStart'],
    check: (p) =>
      anyScreenNode(
        p,
        (n) =>
          n['type'] === 'repeater' &&
          isObj(n['itemParams']) &&
          Object.keys(n['itemParams']).some((k) => !ROW_PARAMS.has(k)),
      ),
  },
];

// ---- 6. Day, night and languages --------------------------------------------------------------

const tokensDoc = (p: LearnProject) => kind(p, 'tokens')[0]?.data['tokens'];
const STD_TOKEN_NAMES = new Set(Object.keys(stdTokens()));
const STRING_KEYS = new Set([
  'app.title',
  'home.title',
  'home.inside',
  'home.battery',
  'home.theme',
  'home.language',
]);
const stringsOf = (p: LearnProject, locale: string): Obj => {
  const d = kind(p, 'strings').find((s) => s.data['locale'] === locale);
  return isObj(d?.data['strings']) ? d.data['strings'] : {};
};
const stdAccentDay = (): unknown => {
  const t = stdTokens()['color.accent'] as unknown;
  return isObj(t) && isObj(t['values']) ? t['values']['day'] : undefined;
};

const THEMES: readonly LearnStep[] = [
  {
    id: 'play',
    title: 'Switch theme and language',
    goal: 'Colors come from tokens with a value per theme; words from the string table.',
    instructions: [
      'Press **F5** and tap **Day or night** and **Deutsch**.',
      `Every color changes, because every color is a token with ${STD_THEMES.length} values.`,
    ],
    links: ['play'],
    check: played,
  },
  {
    id: 'accent',
    title: 'Change a color everywhere',
    goal: 'One token value restyles every node and component that uses it.',
    instructions: [
      'Run **Open token editor** from the command palette (**Ctrl+Shift+P**).',
      'In the `color.accent` row, change the **day** value, for example to `#C2410CFF`.',
    ],
    links: ['openTokens'],
    check: (p) => {
      const t = tokensDoc(p);
      const accent = isObj(t) ? t['color.accent'] : undefined;
      const day = isObj(accent) && isObj(accent['values']) ? accent['values']['day'] : undefined;
      return day !== undefined && day !== stdAccentDay();
    },
  },
  {
    id: 'token',
    title: 'A token of your own',
    goal: 'Your own tokens work like the standard ones.',
    instructions: [
      'In the token editor, type `color.header` in **New token name**, choose **color** and click **Add**. Give it a day and a night value.',
      'Select the bar at the top of the screen and set its `fill` to the token `color.header` (**◆ Token…**).',
    ],
    links: ['openTokens'],
    check: (p) => {
      const t = tokensDoc(p);
      const own = isObj(t) ? Object.keys(t).filter((k) => !STD_TOKEN_NAMES.has(k)) : [];
      return anyScreenNode(p, (n) =>
        Object.values(props(n)).some((v) => isObj(v) && own.includes(String(v['$token']))),
      );
    },
  },
  {
    id: 'string',
    title: 'Translate a new text',
    goal: 'A key has a text per language; the screen shows the one of the current locale.',
    instructions: [
      'Draw a text, click the badge beside `text`, choose **文 Translated…** and **New key…** `home.welcome`.',
      'Run **Open string table** and fill in the **de-DE** column for `home.welcome`.',
    ],
    links: ['openStrings'],
    check: (p) => {
      const en = Object.keys(stringsOf(p, 'en-US')).filter((k) => !STRING_KEYS.has(k));
      const de = stringsOf(p, 'de-DE');
      return en.some((k) => typeof de[k] === 'string' && de[k] !== '');
    },
  },
  {
    id: 'locale',
    title: 'A third language',
    goal: 'Languages are a project setting; missing texts fall back to the default language.',
    instructions: [
      'In the string table, click **Locales…** (or open the project settings) and add `fr-FR`.',
      'Fill in a few French texts, and change the language button to cycle through all three.',
    ],
    links: ['openStrings'],
    check: (p) => list(kind(p, 'project')[0]?.data['locales']).length >= 3,
  },
];

export const LESSONS: readonly Lesson[] = [
  {
    id: 'first-screens',
    title: 'Build a mini Drive Demo',
    intro: 'Ten steps, about 30 minutes, in a project made from the Center display template.',
    template: 'center',
    steps: LEARN_STEPS,
  },
  {
    id: 'states',
    title: 'States and triggers',
    intro: 'Five steps with turn signals and a light switch.',
    template: 'lesson-states',
    steps: STATES,
  },
  {
    id: 'data',
    title: 'Live data',
    intro: 'Five steps with a speedometer and a battery.',
    template: 'lesson-data',
    steps: DATA,
  },
  {
    id: 'pages',
    title: 'Pages and navigation',
    intro: 'Five steps with a shell and three pages.',
    template: 'lesson-pages',
    steps: PAGES,
  },
  {
    id: 'animation',
    title: 'Animation',
    intro: 'Five steps with a welcome screen.',
    template: 'lesson-animation',
    steps: ANIMATION,
  },
  {
    id: 'lists',
    title: 'Lists and components',
    intro: 'Five steps with a playlist.',
    template: 'lesson-lists',
    steps: LISTS,
  },
  {
    id: 'themes',
    title: 'Day, night and languages',
    intro: 'Five steps with one screen in two themes and two languages.',
    template: 'lesson-themes',
    steps: THEMES,
  },
];

/** The lesson with this id, or the first one. */
export function lessonOf(id: string): Lesson {
  return LESSONS.find((l) => l.id === id) ?? (LESSONS[0] as Lesson);
}
