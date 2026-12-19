/**
 * The agent's guide (11 § 11.3 `get_guide`): two pages written for it, and the chapters of the
 * specification the editor is built from, so the rules it reads are the ones the validator and
 * the runtime follow. Loaded on demand; nothing here is in the editor's start-up bundle.
 */
export interface GuideTopic {
  id: string;
  title: string;
  load(): Promise<{ default: string }>;
}

export const GUIDE_TOPICS: readonly GuideTopic[] = [
  {
    id: 'start',
    title: 'How to work in a project, with examples. Read this first.',
    load: () => import('./guide/start.md?raw'),
  },
  {
    id: 'design',
    title: 'Design rules for clusters and center displays',
    load: () => import('./guide/design.md?raw'),
  },
  {
    id: 'architecture',
    title:
      'How a production HMI is built: layers, data interface, modes and priorities, order of work',
    load: () => import('./guide/architecture.md?raw'),
  },
  {
    id: 'from-picture',
    title: 'From a finished design, photo or sketch to a working screen',
    load: () => import('./guide/from-picture.md?raw'),
  },
  {
    id: 'concept',
    title: 'From a wish in words to a concept: idea, signature, colors, composition, critique',
    load: () => import('./guide/concept.md?raw'),
  },
  {
    id: 'light',
    title: 'Light, glass and depth: tested blocks for rings, horizons, segments, cards, moods',
    load: () => import('./guide/light.md?raw'),
  },
  {
    id: 'motion',
    title: 'Movement along a line and animations that blend: guides, layers, fades, tested blocks',
    load: () => import('./guide/motion.md?raw'),
  },
  {
    id: 'cars',
    title: '3D cars and the driver assistance view: what to add, what each param is for',
    load: () => import('./guide/cars.md?raw'),
  },
  {
    id: 'quick',
    title: 'Expressions, triggers, actions and data on one page',
    load: () => import('./guide/quick.md?raw'),
  },
  {
    id: 'symbols',
    title: 'Path data of 71 symbols in one style',
    load: () => import('./guide/symbols.md?raw'),
  },
  {
    id: 'cluster',
    title: 'Instrument clusters: zones, telltales, alerts, driver assistance, check list',
    load: () => import('./guide/cluster.md?raw'),
  },
  {
    id: 'displays',
    title: 'Center, head-up, passenger, motorcycle, truck, industrial, charging, phone',
    load: () => import('./guide/displays.md?raw'),
  },
  {
    id: 'recipes',
    title:
      'Tested building blocks as edit_project operations: gauge, telltales, alerts, pages and more',
    load: () => import('./guide/recipes.md?raw'),
  },
  {
    id: 'data-model',
    title: 'Node types and props, components, tokens, strings, assets, data, 3D',
    load: () => import('../../../../Docs/spec/02-data-model.md?raw'),
  },
  {
    id: 'behavior',
    title: 'Events, triggers, actions, states, animations, navigation, overlays',
    load: () => import('../../../../Docs/spec/03-behavior-model.md?raw'),
  },
  {
    id: 'expressions',
    title: 'The expression language and its functions',
    load: () => import('../../../../Docs/spec/06-expressions.md?raw'),
  },
  {
    id: 'semantics',
    title: 'Exact layout, input, timing and transition rules',
    load: () => import('../../../../Docs/spec/05-runtime-semantics.md?raw'),
  },
  {
    id: 'format',
    title: 'Files, ids and validation',
    load: () => import('../../../../Docs/spec/04-project-format.md?raw'),
  },
];

/** JSON examples without the line breaks and spaces they have for people: one line per entry. */
export function compactJson(page: string): string {
  return page.replace(/```json\n([\s\S]*?)```/g, (block, json: string) => {
    try {
      const v = JSON.parse(json) as unknown;
      const text = Array.isArray(v)
        ? `[\n${v.map((x) => JSON.stringify(x)).join(',\n')}\n]`
        : JSON.stringify(v);
      return `\`\`\`json\n${text}\n\`\`\``;
    } catch {
      return block;
    }
  });
}

interface Heading {
  level: number;
  text: string;
  line: number;
}

function headings(text: string): Heading[] {
  const out: Heading[] = [];
  let fenced = false;
  text.split('\n').forEach((l, line) => {
    if (l.startsWith('```')) fenced = !fenced;
    const m = fenced ? null : /^(#{1,4}) (.+)$/.exec(l.trimEnd());
    if (m !== null) out.push({ level: m[1]!.length, text: m[2]!.replace(/`/g, ''), line });
  });
  return out;
}

/** The headings of a page, indented by level. */
export function tableOfContents(text: string): string {
  return headings(text)
    .filter((h) => h.level > 1)
    .map((h) => `${'  '.repeat(h.level - 2)}- ${h.text}`)
    .join('\n');
}

/**
 * One section with its subsections. `section` is a number (`2.6.4`), a whole heading or the start
 * or a part of one, ignoring case. Null if there is none.
 */
export function sectionOf(text: string, section: string): string | null {
  const all = headings(text);
  const want = section.replace(/[`§]/g, '').trim().toLowerCase();
  if (want === '') return null;
  const lower = all.map((h) => h.text.toLowerCase());
  let i = lower.findIndex((t) => t === want || t.startsWith(`${want} `));
  if (i < 0) i = lower.findIndex((t) => t.startsWith(want));
  if (i < 0) i = lower.findIndex((t) => t.includes(want));
  if (i < 0) return null;
  const start = all[i]!;
  const end = all.slice(i + 1).find((h) => h.level <= start.level);
  return text.split('\n').slice(start.line, end?.line).join('\n').trimEnd();
}
