/**
 * The engine against references from outside HmiCraft. Every other check compares the engine with
 * pictures and answers the engine itself once gave; this one asks programs that were written by
 * other people what the right answer is:
 *
 * - `layout`: stack layout against a browser's flexbox (05 § 5.4.2).
 * - `text`: line widths and line breaks against a browser with the same font (05 § 5.4.4).
 * - `pictures`: shapes, gradients, opacity, blend modes, clips and image fits against a browser's
 *   drawing of the same thing in CSS and Canvas (05 § 5.11).
 * - `numbers`: `str`, `fixed`, `formatNumber`, the math functions, plural forms, month and weekday
 *   names and letter cases against JavaScript and its language data (ICU/CLDR) (06 § 6.5).
 * - `colors`: `mix`, `lighten` and `darken` against a browser's OKLab (06 § 6.5).
 * - `png`: the player's PNG files read by, and written again with, another PNG library.
 *
 *   corepack pnpm --filter @hmicraft/schema exec tsx D:/HmiCraft/native/tools/outside-check.mts
 *     [layout] [text] [pictures] [numbers] [colors] [png] [--show <n>]
 *
 * Without a part, all of them. Exit 0: everything agrees within the limits below; 1: something
 * differs; 2: could not run. Where HmiCraft's rule differs from the reference on purpose, the case
 * says so next to it and the reference is asked for HmiCraft's rule, never the other way round.
 * A difference that is known and not decided yet is printed as `open` and does not fail the check.
 *
 * Needs: node native/tools/build.mjs windows (artz_conformance, proof_engine, HmiCraft Player) and
 * Edge or Chrome. Output (git-ignored): native/out/outside/, with report.json and, for pictures
 * that differ, <case>.engine.png, .browser.png and .diff.png.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join, resolve } from 'node:path';

import { nodeHost, readProjectFiles } from '../../packages/deploy/node/host.ts';
import { packProject } from '../../packages/deploy/src/pack.ts';
import { loadPrepare } from '../../packages/deploy/src/prepare.ts';
import { FORMAT_LOCALES, PLURAL_LANGUAGES } from '../../packages/expr/src/index.ts';
import * as model from '../../packages/model/src/index.ts';
import { launchBrowser, Page, type Browser } from '../../tools/golden/lib/browser.ts';
import { decodePng, encodePng, PNG, type Rgba } from '../../tools/golden/lib/images.ts';

const REPO = resolve(import.meta.dirname, '../..');
const OUT = join(REPO, 'native/out/outside');
const BUILD = join(REPO, 'native/build/windows-release');
const CONFORMANCE = join(BUILD, 'artz_conformance.exe');
const ENGINE = join(BUILD, 'proof_engine.exe');
const PLAYER = join(BUILD, 'HmiCraftPlayer.exe');
const FONT = join(REPO, 'packages/std-library/assets/fonts/InterVariable.woff2');
const PHOTO = join(REPO, 'conformance/golden/image-fit/assets/images/photo.png');

type Obj = Record<string, unknown>;
const PARTS = ['layout', 'text', 'pictures', 'numbers', 'colors', 'png'] as const;
type Part = (typeof PARTS)[number];
const args = process.argv.slice(2);
const show = args.includes('--show') ? Number(args[args.indexOf('--show') + 1]) : 8;
const chosen = PARTS.filter((p) => args.includes(p));
const parts: readonly Part[] = chosen.length > 0 ? chosen : PARTS;

for (const program of [CONFORMANCE, ENGINE, PLAYER]) {
  if (!existsSync(program)) {
    console.error(`${program} is missing: node native/tools/build.mjs windows`);
    process.exit(2);
  }
}
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------------------------------------
// Results

interface PartResult {
  part: Part;
  reference: string;
  cases: number;
  differences: string[];
  /**
   * Differences that are known and not decided yet. They do not fail the check, so that a new
   * difference still shows; one that has gone is reported, so that the list stays true.
   */
  open?: string[];
  notes: string[];
}
const results: PartResult[] = [];
function report(r: PartResult): void {
  results.push(r);
  const ok = r.differences.length === 0;
  console.log(
    `${r.part}: ${ok ? 'agrees' : 'DIFFERS'} with ${r.reference}: ${r.cases} cases` +
      (ok ? '' : `, ${r.differences.length} differ`),
  );
  for (const n of r.notes) console.log(`  ${n}`);
  for (const o of r.open ?? []) console.log(`  open: ${o}`);
  for (const d of r.differences.slice(0, show)) console.log(`  - ${d}`);
  if (r.differences.length > show) console.log(`  … ${r.differences.length - show} more`);
}

/** The same numbers on every run (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------------------------
// Projects, and the engine's answers

interface Project {
  name: string;
  width: number;
  height: number;
  children: Obj[];
  /** Fields of the data source `m`. */
  data?: Record<string, unknown>;
  locales?: string[];
  /** Strings of every locale. */
  strings?: Record<string, string>;
  photo?: boolean;
}

const prepare = await loadPrepare();
const writeJson = (path: string, value: unknown): void =>
  writeFileSync(path, JSON.stringify(value, null, 1));

async function pack(p: Project): Promise<string> {
  const folder = join(OUT, 'projects', p.name);
  mkdirSync(join(folder, 'screens'), { recursive: true });
  const locales = p.locales ?? ['en-US'];
  writeJson(join(folder, 'project.hmc.json'), {
    format: 'hmicraft.project',
    formatVersion: 1,
    id: 'prj_outside',
    name: 'Outside',
    startScreen: 'scr_main',
    locales,
    defaultLocale: locales[0],
    themes: ['day'],
    defaultTheme: 'day',
    deviceProfiles: [
      { id: 'dev', name: 'Target', width: p.width, height: p.height, class: 'desktop' },
    ],
  });
  writeJson(join(folder, 'screens/main.screen.json'), {
    format: 'hmicraft.screen',
    formatVersion: 1,
    id: 'scr_main',
    name: 'Main',
    designSize: [p.width, p.height],
    root: { id: 'n_root', type: 'group', name: 'root', children: p.children },
  });
  if (p.data !== undefined) {
    mkdirSync(join(folder, 'data'), { recursive: true });
    writeJson(join(folder, 'data/m.data.json'), {
      format: 'hmicraft.data',
      formatVersion: 1,
      id: 'ds_m',
      name: 'm',
      fields: Object.fromEntries(
        Object.entries(p.data).map(([k, v]) => [
          k,
          { kind: 'value', type: typeof v === 'number' ? 'number' : 'string', value: v },
        ]),
      ),
    });
  }
  if (p.strings !== undefined) {
    mkdirSync(join(folder, 'locales'), { recursive: true });
    for (const locale of locales) {
      writeJson(join(folder, `locales/${locale}.strings.json`), {
        format: 'hmicraft.strings',
        formatVersion: 1,
        locale,
        strings: p.strings,
      });
    }
  }
  if (p.photo === true) {
    mkdirSync(join(folder, 'assets/images'), { recursive: true });
    writeFileSync(join(folder, 'assets/images/photo.png'), readFileSync(PHOTO));
    writeFileSync(
      join(folder, 'assets/images/photo.png.meta.json'),
      readFileSync(`${PHOTO}.meta.json`),
    );
  }
  const { store } = model.loadProject(readProjectFiles(folder));
  const packed = await packProject(store, nodeHost(folder, prepare, {}));
  if (!packed.ok) {
    console.error(`${p.name} does not pack: ${JSON.stringify(packed.problems).slice(0, 600)}`);
    process.exit(2);
  }
  const pkg = join(OUT, `${p.name}.hcpkg`);
  writeFileSync(pkg, packed.bytes);
  return pkg;
}

const pathOf = (id: string): string => `root/scr_main@0/${id}`;

interface Answers {
  layout: Record<string, { x: number; y: number; width: number; height: number }>;
  values: Record<string, Record<string, { value: unknown } | undefined>>;
}

/** What the engine's logic says after its first step: boxes and shown values, by node id. */
async function ask(
  p: Project,
  want: { layout?: string[]; text?: string[] },
  locale = '',
): Promise<Answers> {
  const pkg = await pack(p);
  const key = `${p.name}${locale === '' ? '' : `.${locale}`}`;
  const task = join(OUT, `${key}.task.json`);
  const result = join(OUT, `${key}.result.json`);
  writeJson(task, {
    package: pkg,
    mode: 'design',
    deviceProfile: { id: 'dev', name: 'Target', width: p.width, height: p.height },
    locale,
    theme: '',
    seed: 0,
    rootDocId: '',
    steps: [16],
    inputs: [],
    changes: [],
    calls: [],
    checkpoints: [
      {
        afterStep: 1,
        layout: Object.fromEntries((want.layout ?? []).map((id) => [pathOf(id), {}])),
        values: Object.fromEntries((want.text ?? []).map((id) => [pathOf(id), { text: {} }])),
      },
    ],
    backend: {},
    assets: {},
  });
  const list = join(OUT, `${key}.list.txt`);
  writeFileSync(list, `${task}\t${result}\n`);
  const run = spawnSync(CONFORMANCE, [list], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (!existsSync(result)) {
    console.error(`${key}: the engine gave no answer. ${run.stdout}${run.stderr}`);
    process.exit(2);
  }
  const actual = JSON.parse(readFileSync(result, 'utf8')) as Obj;
  if (typeof actual['error'] === 'string') {
    console.error(`${key}: ${actual['error']}`);
    process.exit(2);
  }
  const first = (actual['checkpoints'] as Obj[])[0] ?? {};
  return { layout: {}, values: {}, ...first } as Answers;
}

/** The whole engine's picture of a project, drawn off the screen with the real fonts. */
async function draw(p: Project, background: string): Promise<Rgba> {
  const pkg = await pack(p);
  const out = join(OUT, `${p.name}.rgba`);
  const task = join(OUT, `${p.name}.draw.json`);
  writeJson(task, {
    package: pkg,
    out,
    mode: 'design',
    deviceProfile: 'dev',
    locale: '',
    theme: '',
    seed: 0,
    rootDocId: '',
    steps: [16],
    calls: [],
    inputs: [],
    background,
    resolution: 1,
    missingImage: 'checkerboard',
    clock: Date.UTC(2026, 0, 15, 9, 41, 0),
  });
  const run = spawnSync(ENGINE, [task], { encoding: 'utf8' });
  if (!existsSync(out)) {
    console.error(`${p.name}: the engine drew nothing. ${run.stdout}${run.stderr}`);
    process.exit(2);
  }
  const raw = readFileSync(out);
  return { width: raw.readInt32LE(0), height: raw.readInt32LE(4), data: raw.subarray(8) };
}

// ---------------------------------------------------------------------------------------------
// The browser

let server: Server | undefined;
let browser: Browser | undefined;
let page: Page | undefined;
const VIEW = { width: 1600, height: 1200 };

async function openPage(): Promise<Page> {
  if (page !== undefined) return page;
  const html = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: "Inter"; src: url(/font.woff2); font-weight: 100 900; font-style: normal; }
html, body { margin: 0; background: #000; }
* { box-sizing: border-box; }
body { font-family: "Inter"; font-optical-sizing: auto; font-kerning: normal; }
</style><body></body>`;
  server = createServer((req, res) => {
    if (req.url === '/font.woff2') {
      res.writeHead(200, { 'content-type': 'font/woff2' }).end(readFileSync(FONT));
    } else if (req.url === '/photo.png') {
      res.writeHead(200, { 'content-type': 'image/png' }).end(readFileSync(PHOTO));
    } else res.writeHead(200, { 'content-type': 'text/html' }).end(html);
  });
  const srv = server;
  await new Promise<void>((done) => srv.listen(0, '127.0.0.1', done));
  const address = srv.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  // `desktop` text: letters at their true places, not moved to whole pixels.
  browser = await launchBrowser(VIEW.width, VIEW.height, undefined, { text: 'desktop' });
  page = await Page.open(browser.cdp, VIEW.width, VIEW.height);
  await page.navigate(`http://127.0.0.1:${port}/`);
  await page.evaluate(
    `Promise.all([300, 400, 500, 600, 700].map((w) => document.fonts.load(w + ' 16px Inter')))
       .then(() => document.fonts.ready).then(() => true)`,
  );
  return page;
}

async function closeBrowser(): Promise<void> {
  await page?.close();
  await browser?.close();
  server?.close();
}

/** Shows `html` in the page and returns the picture of its top left corner. */
async function shoot(html: string, width: number, height: number, script = ''): Promise<Rgba> {
  const p = await openPage();
  await p.evaluate(
    `(async () => { document.body.innerHTML = ${JSON.stringify(html)}; ${script};
       await Promise.all([...document.images].map((i) => i.decode()));
       await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
       return true; })()`,
  );
  return decodePng(await p.screenshot(width, height));
}

// ---------------------------------------------------------------------------------------------
// layout: stacks against flexbox

interface Box {
  id: string;
  props: Obj;
  children: Box[];
}

const ALIGN = { start: 'flex-start', center: 'center', end: 'flex-end', stretch: 'stretch' };
const JUSTIFY = {
  start: 'flex-start',
  center: 'center',
  end: 'flex-end',
  spaceBetween: 'space-between',
  spaceAround: 'space-around',
  spaceEvenly: 'space-evenly',
};

/**
 * A stack as CSS. The mapping is the table of 05 § 5.4.2 read as flexbox, with the three starting
 * values that Yoga has and CSS has not: nothing shrinks unless `shrink` says so, the smallest size
 * is 0, and wrapped lines are packed at the start.
 */
function flexHtml(box: Box, parent: Box | null, top: number): string {
  const p = box.props;
  const css: string[] = [];
  const isStack = p['layout'] === 'stack';
  const row = parent !== null && (parent.props['direction'] ?? 'column') === 'row';
  if (parent === null) css.push(`position:absolute;left:0;top:${top}px`);
  if (isStack) {
    css.push(
      'display:flex',
      `flex-direction:${String(p['direction'] ?? 'column')}`,
      `gap:${Number(p['gap'] ?? 0)}px`,
      `padding:${Number(p['padding'] ?? 0)}px`,
      `align-items:${ALIGN[(p['alignItems'] ?? 'start') as keyof typeof ALIGN]}`,
      `justify-content:${JUSTIFY[(p['justifyContent'] ?? 'start') as keyof typeof JUSTIFY]}`,
      `flex-wrap:${p['wrap'] === true ? 'wrap' : 'nowrap'}`,
      'align-content:flex-start',
    );
  }
  let grow = Number(p['grow'] ?? 0);
  let basis = 'auto';
  for (const [axis, key] of [
    ['width', 'width'],
    ['height', 'height'],
  ] as const) {
    const size = p[key];
    const main = parent !== null && (axis === 'width') === row;
    if (typeof size === 'number') css.push(`${axis}:${size}px`);
    else if (size === 'fill' && parent !== null) {
      if (main) {
        grow = Math.max(grow, 1);
        basis = '0px';
      } else css.push('align-self:stretch');
    } else css.push(`${axis}:${parent === null ? 'max-content' : 'auto'}`);
  }
  if (parent !== null) {
    css.push(`flex:${grow} ${Number(p['shrink'] ?? 0)} ${basis}`);
    const self = p['alignSelf'];
    if (typeof self === 'string' && self !== 'auto') {
      css.push(`align-self:${ALIGN[self as keyof typeof ALIGN]}`);
    }
  }
  css.push(
    `min-width:${Number(p['minWidth'] ?? 0)}px`,
    `min-height:${Number(p['minHeight'] ?? 0)}px`,
  );
  if (typeof p['maxWidth'] === 'number') css.push(`max-width:${p['maxWidth']}px`);
  if (typeof p['maxHeight'] === 'number') css.push(`max-height:${p['maxHeight']}px`);
  const inner = box.children.map((c) => flexHtml(c, box, 0)).join('');
  return `<div id="${box.id}" style="${css.join(';')}">${inner}</div>`;
}

function toNode(box: Box, top: number | null): Obj {
  return {
    id: box.id,
    type: box.children.length > 0 || box.props['layout'] === 'stack' ? 'group' : 'rect',
    name: box.id,
    props: top === null ? box.props : { ...box.props, y: top },
    ...(box.children.length > 0 ? { children: box.children.map((c) => toNode(c, null)) } : {}),
  };
}

/**
 * A random stack. Two things are left out, because they have no outside answer:
 * - a child that fills, or grows along, an axis on which its stack hugs: there is no size to
 *   fill, and HmiCraft then gives the child the size of its content;
 * - a smallest or largest size on a child that also grows, shrinks or fills along the stack. The
 *   layout library (Yoga) counts such a limit before it shares out the free space and a browser
 *   after; 05 § 5.4.2 names the difference.
 */
function randomStack(rand: () => number, id: string, depth: number): Box {
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rand() * list.length)] as T;
  const whole = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1));
  const direction = pick(['row', 'column']);
  const wrap = depth === 0 && rand() < 0.25;
  const props: Obj = {
    layout: 'stack',
    direction,
    gap: pick([0, 4, 8, 13.5]),
    padding: pick([0, 6, 10]),
    alignItems: pick(['start', 'center', 'end', 'stretch']),
    justifyContent: pick(['start', 'center', 'end', 'spaceBetween', 'spaceAround', 'spaceEvenly']),
    wrap,
  };
  if (depth === 0) {
    props['width'] = rand() < 0.2 ? 'hug' : whole(260, 620);
    props['height'] = rand() < 0.2 ? 'hug' : whole(120, 260);
  } else {
    props['width'] = pick(['hug', 'hug', whole(60, 160)]);
    props['height'] = pick(['hug', 'hug', whole(30, 90)]);
  }
  const mainKey = direction === 'row' ? 'width' : 'height';
  const sized = typeof props[mainKey] === 'number';
  const children: Box[] = [];
  const count = whole(2, depth === 0 ? 6 : 3);
  for (let i = 0; i < count; i++) {
    if (depth === 0 && rand() < 0.2) {
      children.push(randomStack(rand, `${id}_${i}`, 1));
      continue;
    }
    const size = (key: string, lo: number, hi: number): number | string =>
      rand() < 0.3 && (key !== mainKey || sized) ? 'fill' : whole(lo, hi);
    const c: Obj = { width: size('width', 20, 140), height: size('height', 16, 70) };
    if (sized && rand() < 0.25) c['grow'] = pick([1, 2, 3]);
    if (rand() < 0.25) c['shrink'] = pick([1, 2]);
    // Not with `fill` across the stack: the two would say different things.
    const across = direction === 'row' ? c['height'] : c['width'];
    if (rand() < 0.2 && across !== 'fill') {
      c['alignSelf'] = pick(['start', 'center', 'end', 'stretch']);
    }
    const flexes = c['grow'] !== undefined || c['shrink'] !== undefined || c[mainKey] === 'fill';
    const limits = (min: string, max: string, lo: number, hi: number): void => {
      if (rand() < 0.2) c[min] = whole(lo, hi);
      if (rand() < 0.2) c[max] = Math.max(whole(lo, hi), Number(c[min] ?? 0));
    };
    if (!(flexes && direction === 'row')) limits('minWidth', 'maxWidth', 30, 120);
    if (!(flexes && direction === 'column')) limits('minHeight', 'maxHeight', 20, 60);
    children.push({ id: `${id}_${i}`, props: c, children: [] });
  }
  return { id, props, children };
}

async function layoutPart(): Promise<void> {
  const rand = random(20261219);
  const stacks = Array.from({ length: 240 }, (_, i) => randomStack(rand, `s${i}`, 0));
  const tops = stacks.map((_, i) => i * 700);
  const ids: string[] = [];
  const walk = (b: Box): void => {
    ids.push(b.id);
    b.children.forEach(walk);
  };
  stacks.forEach(walk);
  const answers = await ask(
    {
      name: 'layout',
      width: 1600,
      height: 1200,
      children: stacks.map((s, i) => toNode(s, tops[i] as number)),
    },
    { layout: ids },
  );
  const p = await openPage();
  await p.evaluate(
    `document.body.innerHTML = ${JSON.stringify(stacks.map((s, i) => flexHtml(s, null, tops[i] as number)).join(''))}; true`,
  );
  const boxes = await p.evaluate<Record<string, number[]>>(
    `Object.fromEntries(${JSON.stringify(ids)}.map((id) => {
       const e = document.getElementById(id), r = e.getBoundingClientRect();
       const o = e.parentElement === document.body ? { left: 0, top: 0 } : e.parentElement.getBoundingClientRect();
       return [id, [r.left - o.left, r.top - o.top, r.width, r.height]];
     }))`,
  );
  // A browser keeps places in steps of 1/64 px.
  const LIMIT = 0.05;
  const differences: string[] = [];
  let worst = 0;
  for (const stack of stacks) {
    const inStack: string[] = [];
    const each = (b: Box): void => {
      inStack.push(b.id);
      b.children.forEach(each);
    };
    each(stack);
    for (const id of inStack) {
      const a = answers.layout[pathOf(id)];
      const b = boxes[id] as number[];
      if (a === undefined) {
        differences.push(`${id}: no box from the engine`);
        break;
      }
      const top = id === stack.id ? (tops[stacks.indexOf(stack)] as number) : 0;
      const d = Math.max(
        Math.abs(a.x - (b[0] as number)),
        Math.abs(a.y - top - ((b[1] as number) - top)),
        Math.abs(a.width - (b[2] as number)),
        Math.abs(a.height - (b[3] as number)),
      );
      worst = Math.max(worst, d);
      if (d > LIMIT) {
        differences.push(
          `${id}: engine ${[a.x, a.y, a.width, a.height].map((n) => +n.toFixed(2)).join(', ')}; ` +
            `browser ${b.map((n) => +n.toFixed(2)).join(', ')}; stack ${JSON.stringify(stack.props)}` +
            (id === stack.id ? '' : `; child ${JSON.stringify(findBox(stack, id)?.props)}`),
        );
        break;
      }
    }
  }
  writeJson(
    join(OUT, 'layout-differences.json'),
    differences.map((d) => {
      const stack = stacks.find((s) => d.startsWith(`${s.id}:`) || d.startsWith(`${s.id}_`));
      const list: string[] = [];
      const each = (b: Box): void => {
        list.push(b.id);
        b.children.forEach(each);
      };
      if (stack !== undefined) each(stack);
      return {
        difference: d,
        stack,
        boxes: list.map((id) => ({ id, engine: answers.layout[pathOf(id)], browser: boxes[id] })),
      };
    }),
  );
  report({
    part: 'layout',
    reference: "the browser's flexbox",
    cases: stacks.length,
    differences,
    notes: [`${ids.length} boxes, largest difference ${worst.toFixed(3)} px (limit ${LIMIT})`],
  });
}

function findBox(box: Box, id: string): Box | undefined {
  if (box.id === id) return box;
  for (const c of box.children) {
    const f = findBox(c, id);
    if (f !== undefined) return f;
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// text: widths and line breaks

const WORDS = [
  '0',
  '86',
  '120 km/h',
  '21.5 °C',
  'Navigation',
  'Tire pressure low',
  'AVATAR Type To.',
  'office fluffy affine',
  'Größe Ångström Pâté',
  'Привет, мир',
  'Ελληνικά',
  'WWWW iiii',
  '12:45 PM',
  'Range 412 km',
];
const SENTENCES = [
  'Tire pressure is low. Check all four tires soon.',
  'Take the second exit at the roundabout and keep left',
  'Lane keeping assist is not available right now',
  'Der Reifendruck vorne links ist zu niedrig',
];

interface TextCase {
  id: string;
  text: string;
  size: number;
  weight: number;
  spacing: number;
  /** A fixed width: the text wraps. */
  wrapAt?: number;
  top: number;
  rowHeight: number;
}

/** Where the red marker starts in a band of the picture, to a part of a pixel. */
function markerStart(img: Rgba, top: number, bottom: number, vertical: boolean): number | null {
  const red = (x: number, y: number): number => {
    const i = (y * img.width + x) * 4;
    const [r, g, b] = [img.data[i] ?? 0, img.data[i + 1] ?? 0, img.data[i + 2] ?? 0];
    return g < 8 && b < 8 ? r / 255 : 0;
  };
  if (!vertical) {
    const y = Math.floor((top + bottom) / 2);
    for (let x = 0; x < img.width; x++) {
      const cover = red(x, y);
      if (cover > 0.02) return x + (1 - cover);
    }
    return null;
  }
  for (let y = top; y < bottom; y++) {
    const cover = red(4, y);
    if (cover > 0.02) return y + (1 - cover);
  }
  return null;
}

async function textPart(): Promise<void> {
  const cases: TextCase[] = [];
  let top = 0;
  const add = (c: Omit<TextCase, 'id' | 'top'>): void => {
    cases.push({ ...c, id: `t${cases.length}`, top });
    top += c.rowHeight;
  };
  const rand = random(4711);
  for (const text of WORDS) {
    for (const size of [12, 16, 18.5, 24, 48, 96]) {
      const weight = [300, 400, 500, 600, 700][Math.floor(rand() * 5)] as number;
      add({ text, size, weight, spacing: 0, rowHeight: Math.ceil(size * 1.2) + 4 });
    }
    add({ text, size: 20, weight: 400, spacing: 2.5, rowHeight: 28 });
  }
  for (const text of SENTENCES) {
    for (const size of [16, 22]) {
      for (const wrapAt of [90, 150, 230, 340]) {
        add({
          text,
          size,
          weight: 400,
          spacing: 0,
          wrapAt,
          rowHeight: Math.ceil(9 * size * 1.2) + 16,
        });
      }
    }
  }
  // Pictures of at most 1200 px height.
  const sheets: TextCase[][] = [[]];
  let base = 0;
  for (const c of cases) {
    if (c.top + c.rowHeight - base > VIEW.height) {
      sheets.push([]);
      base = c.top;
    }
    (sheets[sheets.length - 1] as TextCase[]).push({ ...c, top: c.top - base });
  }
  const GAP = 4;
  const differences: string[] = [];
  const measured: Obj[] = [];
  let worstWidth = 0;
  let widths = 0;
  let wraps = 0;
  for (const [n, sheet] of sheets.entries()) {
    const children = sheet.map((c): Obj => {
      const wrapped = c.wrapAt !== undefined;
      const textProps: Obj = {
        text: c.text,
        fontSize: c.size,
        fontWeight: c.weight,
        letterSpacing: c.spacing,
        color: '#FFFFFFFF',
        width: wrapped ? c.wrapAt : 'hug',
        height: 'hug',
        wrap: wrapped ? 'word' : 'none',
      };
      return {
        id: c.id,
        type: 'group',
        name: c.id,
        props: {
          y: c.top,
          width: 'hug',
          height: 'hug',
          layout: 'stack',
          direction: wrapped ? 'column' : 'row',
          gap: GAP,
        },
        children: [
          { id: `${c.id}_t`, type: 'text', name: 'text', props: textProps },
          {
            id: `${c.id}_m`,
            type: 'rect',
            name: 'marker',
            props: { width: 12, height: wrapped ? 6 : c.rowHeight - 4, fill: '#FF0000FF' },
          },
        ],
      };
    });
    const img = await draw(
      { name: `text${n}`, width: VIEW.width, height: VIEW.height, children },
      '#000000',
    );
    writeFileSync(join(OUT, `text${n}.engine.png`), encodePng(img));
    const p = await openPage();
    const html = sheet
      .map((c) => {
        const wrapped = c.wrapAt !== undefined;
        const style =
          `position:absolute;left:0;top:${c.top}px;font-size:${c.size}px;font-weight:${c.weight};` +
          `letter-spacing:${c.spacing}px;line-height:1.2;` +
          (wrapped
            ? `width:${c.wrapAt}px;white-space:normal;overflow-wrap:break-word`
            : 'white-space:pre');
        const text = c.text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
        return `<div id="${c.id}" style="${style}">${text}</div>`;
      })
      .join('');
    await p.evaluate(`document.body.innerHTML = ${JSON.stringify(html)}; true`);
    const sizes = await p.evaluate<Record<string, number[]>>(
      `Object.fromEntries(${JSON.stringify(sheet.map((c) => c.id))}.map((id) => {
         const r = document.getElementById(id).getBoundingClientRect();
         return [id, [r.width, r.height]];
       }))`,
    );
    for (const c of sheet) {
      const size = sizes[c.id] as number[];
      const label = `"${c.text}" ${c.size} px, weight ${c.weight}`;
      if (c.wrapAt === undefined) {
        const at = markerStart(img, c.top, c.top + c.rowHeight - 4, false);
        if (at === null) {
          differences.push(`${label}: no marker in the engine's picture`);
          continue;
        }
        // HmiCraft puts letter spacing between characters; a browser also after the last one.
        const expected = (size[0] as number) - c.spacing;
        const d = at - GAP - expected;
        // Half a pixel in a hundred, and the part of a pixel a picture can show. Wider is right
        // by up to a pixel: HmiCraft makes a line as wide as its ink where the last letter's ink
        // goes past its advance (native/text, `Line::width`), a browser never does.
        const limit = 0.2 + expected * 0.005;
        const wider = Math.max(limit, 1);
        widths++;
        worstWidth = Math.max(worstWidth, Math.abs(d));
        measured.push({
          text: c.text,
          size: c.size,
          weight: c.weight,
          engine: at - GAP,
          browser: expected,
        });
        if (d < -limit || d > wider) {
          differences.push(
            `${label}${c.spacing > 0 ? `, spacing ${c.spacing}` : ''}: engine ${(at - GAP).toFixed(2)} px, ` +
              `browser ${expected.toFixed(2)} px (${d > 0 ? '+' : ''}${d.toFixed(2)})`,
          );
        }
      } else {
        const at = markerStart(img, c.top, Math.min(img.height, c.top + c.rowHeight), true);
        const line = c.size * 1.2;
        const engineLines = at === null ? NaN : (at - c.top - GAP) / line;
        const browserLines = (size[1] as number) / line;
        wraps++;
        if (!(Math.abs(engineLines - browserLines) < 0.1)) {
          differences.push(
            `${label}, ${c.wrapAt} px wide: engine ${engineLines.toFixed(2)} lines, ` +
              `browser ${browserLines.toFixed(2)}`,
          );
        }
      }
    }
  }
  // Where a line sits in its line box: the first and last row of ink of the same text, at many
  // sizes and three line heights, in boxes that start between two pixels.
  const places: { id: string; size: number; lineHeight: number; x: number; y: number }[] = [];
  {
    let x = 0;
    for (const lineHeight of [1, 1.2, 1.6]) {
      let y = 10.4;
      for (const size of [12, 14, 16, 20, 24, 36, 48, 72, 96]) {
        places.push({ id: `p${places.length}`, size, lineHeight, x, y });
        y += Math.ceil(size * lineHeight) + 12.3;
      }
      x += 420;
    }
  }
  const sample = 'Hxg';
  const placed = await draw(
    {
      name: 'text-places',
      width: VIEW.width,
      height: VIEW.height,
      children: places.map((c) =>
        node('text', c.id, {
          x: c.x,
          y: c.y,
          text: sample,
          fontSize: c.size,
          lineHeight: c.lineHeight,
          color: '#FFFFFFFF',
        }),
      ),
    },
    '#000000',
  );
  const wanted = await shoot(
    places
      .map(
        (c) =>
          `<div style="position:absolute;left:${c.x}px;top:${c.y}px;font-size:${c.size}px;` +
          `line-height:${c.lineHeight};color:#fff;white-space:pre">${sample}</div>`,
      )
      .join(''),
    VIEW.width,
    VIEW.height,
  );
  writeFileSync(join(OUT, 'text-places.engine.png'), encodePng(placed));
  writeFileSync(join(OUT, 'text-places.browser.png'), encodePng(wanted));
  const inkRows = (img: Rgba, c: (typeof places)[number]): [number, number] => {
    const from = Math.max(0, Math.floor(c.y - c.size));
    const to = Math.min(img.height, Math.ceil(c.y + c.size * (c.lineHeight + 1)));
    let first = -1;
    let last = -1;
    for (let y = from; y < to; y++) {
      for (let x = c.x; x < c.x + 400; x++) {
        if ((img.data[(y * img.width + x) * 4] ?? 0) > 128) {
          if (first < 0) first = y;
          last = y;
          break;
        }
      }
    }
    return [first, last];
  };
  let worstPlace = 0;
  let sumPlace = 0;
  for (const c of places) {
    const [e0, e1] = inkRows(placed, c);
    const [b0, b1] = inkRows(wanted, c);
    const d = Math.max(Math.abs(e0 - b0), Math.abs(e1 - b1));
    worstPlace = Math.max(worstPlace, d);
    sumPlace += d;
    // Both put a baseline on a whole pixel; one pixel is the rounding of a box between two.
    if (e0 < 0 || d > 1) {
      differences.push(
        `"${sample}" ${c.size} px, line height ${c.lineHeight}: ink from row ${e0} to ${e1} in the engine, ` +
          `${b0} to ${b1} in the browser`,
      );
    }
  }
  if (sumPlace / places.length > 0.5) {
    differences.push(
      `text sits ${(sumPlace / places.length).toFixed(2)} px away from the browser's on average (limit 0.5)`,
    );
  }
  writeJson(join(OUT, 'text-widths.json'), measured);
  report({
    part: 'text',
    reference: 'the browser with the same font file',
    cases: cases.length + places.length,
    differences,
    notes: [
      `${widths} line widths, largest difference ${worstWidth.toFixed(2)} px; ${wraps} wrapped texts by their line count`,
      `${places.length} texts by where they sit in their line: largest difference ${worstPlace} px, mean ${(sumPlace / places.length).toFixed(2)}`,
      'by HmiCraft’s rules: no letter spacing after the last character; a line is at least as wide as its ink',
    ],
  });
}

// ---------------------------------------------------------------------------------------------
// pictures

interface PictureCase {
  name: string;
  nodes: Obj[];
  html: string;
  script?: string;
  photo?: boolean;
  /** Why a case has wider limits. */
  note?: string;
  /** A known difference that is not decided yet. */
  open?: string;
  share?: number;
  mean?: number;
}

const W = 320;
const H = 240;
const BACK = '#20242C';
const stops = (list: [number, string][]): Obj[] => list.map(([at, color]) => ({ at, color }));
const node = (type: string, id: string, props: Obj, children?: Obj[]): Obj => ({
  id,
  type,
  name: id,
  props,
  ...(children === undefined ? {} : { children }),
});
const abs = (x: number, y: number, w: number, h: number, more = ''): string =>
  `position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;${more}`;

function pictureCases(): PictureCase[] {
  const three: [number, string][] = [
    [0, '#FF3B30FF'],
    [0.5, '#FFD60AFF'],
    [1, '#0A84FFFF'],
  ];
  const css3 = '#FF3B30 0%, #FFD60A 50%, #0A84FF 100%';
  const cases: PictureCase[] = [
    {
      name: 'rect-corners',
      nodes: [
        node('rect', 'a', { x: 20, y: 20, width: 120, height: 80, fill: '#3D8BFFFF' }),
        node('rect', 'b', {
          x: 170,
          y: 20,
          width: 120,
          height: 80,
          fill: '#34C759FF',
          cornerRadius: 18,
        }),
        node('rect', 'c', {
          x: 20,
          y: 130,
          width: 120,
          height: 60,
          fill: '#FF9F0AFF',
          cornerRadius: 999,
        }),
        node('ellipse', 'd', { x: 170, y: 120, width: 130, height: 90, fill: '#BF5AF2FF' }),
      ],
      html:
        `<div style="${abs(20, 20, 120, 80, 'background:#3D8BFF')}"></div>` +
        `<div style="${abs(170, 20, 120, 80, 'background:#34C759;border-radius:18px')}"></div>` +
        `<div style="${abs(20, 130, 120, 60, 'background:#FF9F0A;border-radius:30px')}"></div>` +
        `<div style="${abs(170, 120, 130, 90, 'background:#BF5AF2;border-radius:50%')}"></div>`,
    },
    {
      name: 'stroke-inside',
      nodes: [
        node('rect', 'a', {
          x: 20,
          y: 20,
          width: 130,
          height: 90,
          fill: '#1C3D5AFF',
          stroke: '#FFFFFFFF',
          strokeWidth: 6,
          cornerRadius: 20,
        }),
        node('rect', 'b', {
          x: 180,
          y: 20,
          width: 110,
          height: 90,
          fill: null,
          stroke: '#FF453AFF',
          strokeWidth: 3,
        }),
        node('ellipse', 'c', {
          x: 90,
          y: 130,
          width: 140,
          height: 90,
          fill: '#30D158FF',
          stroke: '#000000FF',
          strokeWidth: 8,
        }),
      ],
      html:
        `<div style="${abs(20, 20, 130, 90, 'background:#1C3D5A;border:6px solid #fff;border-radius:20px')}"></div>` +
        `<div style="${abs(180, 20, 110, 90, 'border:3px solid #FF453A')}"></div>` +
        `<div style="${abs(90, 130, 140, 90, 'background:#30D158;border:8px solid #000;border-radius:50%')}"></div>`,
    },
    {
      name: 'arc',
      nodes: [
        node('arc', 'a', {
          x: 20,
          y: 30,
          width: 130,
          height: 130,
          startAngle: -135,
          endAngle: 90,
          thickness: 16,
          color: '#0A84FFFF',
        }),
        node('arc', 'b', {
          x: 170,
          y: 30,
          width: 130,
          height: 130,
          startAngle: 30,
          endAngle: 300,
          thickness: 10,
          color: '#FFD60AFF',
          cap: 'round',
        }),
      ],
      html: `<canvas id="k" width="${W}" height="${H}" style="position:absolute;left:0;top:0"></canvas>`,
      // 0 = 12 o'clock, clockwise; the ring is `thickness` wide, inward from the box.
      script: `{
        const g = document.getElementById('k').getContext('2d');
        const arc = (x, y, d, from, to, thick, color, cap) => {
          g.beginPath(); g.lineWidth = thick; g.strokeStyle = color; g.lineCap = cap;
          g.arc(x + d / 2, y + d / 2, d / 2 - thick / 2, (from - 90) * Math.PI / 180, (to - 90) * Math.PI / 180);
          g.stroke();
        };
        arc(20, 30, 130, -135, 90, 16, '#0A84FF', 'butt');
        arc(170, 30, 130, 30, 300, 10, '#FFD60A', 'round');
      }`,
    },
    {
      name: 'gradient-linear',
      nodes: [0, 90, 180, 270].map((angle, i) =>
        node('rect', `g${i}`, {
          x: 20 + (i % 2) * 150,
          y: 15 + Math.floor(i / 2) * 110,
          width: 130,
          height: 95,
          fill: { type: 'linear', angle, stops: stops(three) },
        }),
      ),
      // HmiCraft: 0 = left to right, 90 = top to bottom. CSS: 90deg = left to right.
      html: [0, 90, 180, 270]
        .map(
          (angle, i) =>
            `<div style="${abs(20 + (i % 2) * 150, 15 + Math.floor(i / 2) * 110, 130, 95, `background:linear-gradient(${angle + 90}deg, ${css3})`)}"></div>`,
        )
        .join(''),
    },
    {
      name: 'gradient-radial-conic',
      nodes: [
        node('rect', 'r', {
          x: 20,
          y: 50,
          width: 130,
          height: 130,
          fill: { type: 'radial', center: [0.5, 0.5], radius: 0.5, stops: stops(three) },
        }),
        node('ellipse', 'c', {
          x: 170,
          y: 50,
          width: 130,
          height: 130,
          fill: { type: 'conic', center: [0.5, 0.5], startAngle: 0, stops: stops(three) },
        }),
      ],
      html:
        `<div style="${abs(20, 50, 130, 130, `background:radial-gradient(circle 65px at 50% 50%, ${css3})`)}"></div>` +
        `<div style="${abs(170, 50, 130, 130, `border-radius:50%;background:conic-gradient(from 0deg at 50% 50%, #FF3B30 0deg, #FFD60A 180deg, #0A84FF 360deg)`)}"></div>`,
      note: 'the conic gradient has a hard line where it starts again',
      share: 0.004,
    },
    {
      name: 'opacity',
      nodes: [
        node('rect', 'a', {
          x: 20,
          y: 20,
          width: 140,
          height: 100,
          fill: '#FF375FFF',
          opacity: 0.5,
        }),
        node('rect', 'b', { x: 100, y: 70, width: 140, height: 100, fill: '#64D2FF80' }),
        node(
          'group',
          'g',
          { x: 170, y: 120, width: 130, height: 100, opacity: 0.6, isolate: true },
          [
            node('rect', 'g1', { x: 0, y: 0, width: 90, height: 70, fill: '#FFFFFFFF' }),
            node('rect', 'g2', { x: 40, y: 30, width: 90, height: 70, fill: '#FFD60AFF' }),
          ],
        ),
      ],
      html:
        `<div style="${abs(20, 20, 140, 100, 'background:#FF375F;opacity:0.5')}"></div>` +
        `<div style="${abs(100, 70, 140, 100, 'background:#64D2FF80')}"></div>` +
        `<div style="${abs(170, 120, 130, 100, 'opacity:0.6')}">` +
        `<div style="${abs(0, 0, 90, 70, 'background:#fff')}"></div>` +
        `<div style="${abs(40, 30, 90, 70, 'background:#FFD60A')}"></div></div>`,
    },
    {
      name: 'blend-modes',
      nodes: [
        node('rect', 'base', {
          x: 10,
          y: 60,
          width: 300,
          height: 120,
          fill: {
            type: 'linear',
            angle: 0,
            stops: stops([
              [0, '#103050FF'],
              [1, '#E0A040FF'],
            ]),
          },
        }),
        node('rect', 'm', {
          x: 20,
          y: 30,
          width: 80,
          height: 180,
          fill: '#C060C0FF',
          blendMode: 'multiply',
        }),
        node('rect', 's', {
          x: 120,
          y: 30,
          width: 80,
          height: 180,
          fill: '#407090FF',
          blendMode: 'screen',
        }),
        node('rect', 'a', {
          x: 220,
          y: 30,
          width: 80,
          height: 180,
          fill: '#303060FF',
          blendMode: 'add',
        }),
      ],
      html:
        `<div style="${abs(10, 60, 300, 120, 'background:linear-gradient(90deg, #103050, #E0A040)')}"></div>` +
        `<div style="${abs(20, 30, 80, 180, 'background:#C060C0;mix-blend-mode:multiply')}"></div>` +
        `<div style="${abs(120, 30, 80, 180, 'background:#407090;mix-blend-mode:screen')}"></div>` +
        `<div style="${abs(220, 30, 80, 180, 'background:#303060;mix-blend-mode:plus-lighter')}"></div>`,
    },
    {
      name: 'transform',
      nodes: [
        node('rect', 'a', {
          x: 40,
          y: 40,
          width: 120,
          height: 60,
          fill: '#0A84FFFF',
          rotation: 30,
        }),
        node('rect', 'b', {
          x: 190,
          y: 40,
          width: 80,
          height: 80,
          fill: '#FF9F0AFF',
          rotation: -20,
          pivotX: 0,
          pivotY: 0,
        }),
        node('rect', 'c', {
          x: 100,
          y: 150,
          width: 80,
          height: 40,
          fill: '#30D158FF',
          scaleX: 1.5,
          scaleY: 0.5,
          cornerRadius: 10,
        }),
      ],
      html:
        `<div style="${abs(40, 40, 120, 60, 'background:#0A84FF;transform:rotate(30deg)')}"></div>` +
        `<div style="${abs(190, 40, 80, 80, 'background:#FF9F0A;transform-origin:0 0;transform:rotate(-20deg)')}"></div>` +
        `<div style="${abs(100, 150, 80, 40, 'background:#30D158;border-radius:10px;transform:scale(1.5,0.5)')}"></div>`,
    },
    {
      name: 'clip',
      nodes: [
        node('group', 'g', { x: 30, y: 30, width: 150, height: 110, clip: true }, [
          node('ellipse', 'e', { x: -40, y: -30, width: 160, height: 120, fill: '#FF375FFF' }),
          node('rect', 'r', { x: 90, y: 60, width: 120, height: 120, fill: '#64D2FFFF' }),
        ]),
        node(
          'group',
          'h',
          {
            x: 190,
            y: 100,
            width: 110,
            height: 110,
            clip: true,
            cornerRadius: 30,
            fill: '#2C2C2EFF',
          },
          [node('rect', 'r2', { x: -20, y: 40, width: 150, height: 40, fill: '#FFD60AFF' })],
        ),
      ],
      html:
        `<div style="${abs(30, 30, 150, 110, 'overflow:hidden')}">` +
        `<div style="${abs(-40, -30, 160, 120, 'background:#FF375F;border-radius:50%')}"></div>` +
        `<div style="${abs(90, 60, 120, 120, 'background:#64D2FF')}"></div></div>` +
        `<div style="${abs(190, 100, 110, 110, 'overflow:hidden;border-radius:30px;background:#2C2C2E')}">` +
        `<div style="${abs(-20, 40, 150, 40, 'background:#FFD60A')}"></div></div>`,
    },
    {
      name: 'image-fit',
      photo: true,
      // Whole multiples of the picture's 64 x 40 px, and its own size: no resampling choices.
      nodes: [
        node('image', 'n', {
          x: 10,
          y: 10,
          width: 64,
          height: 40,
          source: 'ast_photo',
          fit: 'none',
        }),
        node('image', 's', {
          x: 90,
          y: 10,
          width: 128,
          height: 80,
          source: 'ast_photo',
          fit: 'stretch',
          smoothing: false,
        }),
        node('image', 'c', {
          x: 10,
          y: 110,
          width: 128,
          height: 120,
          source: 'ast_photo',
          fit: 'contain',
          smoothing: false,
        }),
        node('image', 'v', {
          x: 160,
          y: 110,
          width: 128,
          height: 120,
          source: 'ast_photo',
          fit: 'cover',
          smoothing: false,
        }),
      ],
      html: (
        [
          [10, 10, 64, 40, 'none'],
          [90, 10, 128, 80, 'fill'],
          [10, 110, 128, 120, 'contain'],
          [160, 110, 128, 120, 'cover'],
        ] as const
      )
        .map(
          ([x, y, w, h, fit]) =>
            `<img src="/photo.png" style="${abs(x, y, w, h, `object-fit:${fit};image-rendering:pixelated`)}">`,
        )
        .join(''),
      note: 'cover scales by 3, so pixel edges fall between pixels',
      share: 0.01,
      mean: 1.5,
    },
    {
      name: 'text-block',
      nodes: [
        node('rect', 'box', { x: 20, y: 20, width: 280, height: 90, fill: '#2C2C2EFF' }),
        node('text', 't', {
          x: 20,
          y: 20,
          width: 280,
          height: 90,
          text: 'Range 412 km',
          fontSize: 36,
          fontWeight: 600,
          color: '#FFFFFFFF',
          alignH: 'center',
          alignV: 'middle',
        }),
        node('text', 'u', {
          x: 20,
          y: 130,
          width: 280,
          height: 80,
          text: 'Lane keeping assist is not available right now',
          fontSize: 20,
          color: '#FFD60AFF',
          alignH: 'right',
        }),
      ],
      html:
        `<div style="${abs(20, 20, 280, 90, 'background:#2C2C2E;display:flex;align-items:center;justify-content:center;font-size:36px;font-weight:600;line-height:1.2;color:#fff')}">Range 412 km</div>` +
        `<div style="${abs(20, 130, 280, 80, 'font-size:20px;line-height:1.2;color:#FFD60A;text-align:right')}">Lane keeping assist is not available right now</div>`,
      // Before 2026-12-19 the engine set lines 2 px lower here: 6.3 % and 6.7.
      note: 'letters: the engine starts a line on a whole pixel, a browser between two, and each fills the outlines its own way',
      share: 0.05,
      mean: 4,
    },
  ];
  return cases;
}

/** Share of the pixels that are clearly different (a channel more than 48 of 255), and the mean. */
function distance(a: Rgba, b: Rgba): { share: number; mean: number } {
  let far = 0;
  let sum = 0;
  const pixels = a.width * a.height;
  for (let i = 0; i < pixels * 4; i += 4) {
    let worst = 0;
    for (let c = 0; c < 3; c++) {
      const d = Math.abs((a.data[i + c] ?? 0) - (b.data[i + c] ?? 0));
      worst = Math.max(worst, d);
      sum += d;
    }
    if (worst > 48) far++;
  }
  return { share: far / pixels, mean: sum / (pixels * 3) };
}

function crop(img: Rgba, width: number, height: number): Rgba {
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    img.data.copy(data, y * width * 4, y * img.width * 4, y * img.width * 4 + width * 4);
  }
  return { width, height, data };
}

function shifted(img: Rgba, dx: number): Rgba {
  const data = Buffer.alloc(img.data.length);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const from = Math.min(img.width - 1, Math.max(0, x - dx));
      img.data.copy(
        data,
        (y * img.width + x) * 4,
        (y * img.width + from) * 4,
        (y * img.width + from) * 4 + 4,
      );
    }
  }
  return { width: img.width, height: img.height, data };
}

async function picturesPart(): Promise<void> {
  // A shape that is 1 px off changes about 0.3 % of a picture clearly; edges drawn by two
  // programs differ by less than that.
  const SHARE = 0.0015;
  const MEAN = 0.6;
  const differences: string[] = [];
  const open: string[] = [];
  const notes: string[] = [];
  const cases = pictureCases();
  let caught = 0;
  for (const c of cases) {
    const engine = await draw(
      {
        name: `picture-${c.name}`,
        width: W,
        height: H,
        children: c.nodes,
        ...(c.photo === true ? { photo: true } : {}),
      },
      BACK,
    );
    const back = `<div style="${abs(0, 0, W, H, `background:${BACK}`)}"></div>`;
    const reference = crop(await shoot(back + c.html, W, H, c.script ?? ''), W, H);
    const d = distance(engine, reference);
    const share = c.share ?? SHARE;
    const mean = c.mean ?? MEAN;
    if (c.note !== undefined)
      notes.push(`${c.name}: limits ${share * 100} % and ${mean} (${c.note})`);
    const differs = engine.width !== W || engine.height !== H || d.share > share || d.mean > mean;
    if (c.open !== undefined) {
      if (differs) open.push(`${c.name}: ${c.open}`);
      else differences.push(`${c.name} agrees now: take its \`open\` mark away`);
    }
    if (differs) {
      if (c.open === undefined) {
        differences.push(
          `${c.name}: ${(d.share * 100).toFixed(2)} % of the pixels clearly differ (limit ${share * 100} %), ` +
            `mean ${d.mean.toFixed(2)} of 255 (limit ${mean})`,
        );
      }
      writeFileSync(join(OUT, `${c.name}.engine.png`), encodePng(engine));
      writeFileSync(join(OUT, `${c.name}.browser.png`), encodePng(reference));
      const diff = Buffer.alloc(engine.data.length);
      for (let i = 0; i < diff.length; i += 4) {
        for (let k = 0; k < 3; k++) {
          diff[i + k] = Math.min(
            255,
            4 * Math.abs((engine.data[i + k] ?? 0) - (reference.data[i + k] ?? 0)),
          );
        }
        diff[i + 3] = 255;
      }
      writeFileSync(
        join(OUT, `${c.name}.diff.png`),
        encodePng({ width: W, height: H, data: diff }),
      );
    }
    // The check must be able to fail: the same picture 2 px to the right is a difference.
    const moved = distance(shifted(engine, 2), reference);
    if (moved.share > share || moved.mean > mean) caught++;
  }
  notes.unshift(
    `limits: ${SHARE * 100} % of the pixels clearly different (a channel more than 48 of 255), mean ${MEAN}`,
    `a picture moved by 2 px fails in ${caught} of ${cases.length} cases`,
  );
  if (caught < cases.length - 1) {
    differences.push(
      `the limits are too wide: a moved picture passes in ${cases.length - caught} cases`,
    );
  }
  report({
    part: 'pictures',
    reference: "the browser's drawing (CSS and Canvas)",
    cases: cases.length,
    differences,
    open,
    notes,
  });
}

// ---------------------------------------------------------------------------------------------
// numbers and languages

/** A number with exactly `digits` decimals, halves away from zero, grouped as the language does. */
function decimals(locale: string, digits: number, grouping: boolean): Intl.NumberFormat {
  // `roundingMode` and `auto` are newer than the library types this folder is checked with.
  const options = {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    useGrouping: grouping ? 'auto' : false,
    roundingMode: 'halfExpand',
  };
  return new Intl.NumberFormat(locale, options as unknown as Intl.NumberFormatOptions);
}

async function numbersPart(): Promise<void> {
  const differences: string[] = [];
  const notes: string[] = [];
  let count = 0;
  const rand = random(31337);
  const bits = new DataView(new ArrayBuffer(8));
  const anyDouble = (): number => {
    for (;;) {
      bits.setUint32(0, Math.floor(rand() * 2 ** 32));
      bits.setUint32(4, Math.floor(rand() * 2 ** 32));
      const x = bits.getFloat64(0);
      if (Number.isFinite(x) && Math.abs(x) >= 1e-6 && Math.abs(x) < 1e21) return x;
    }
  };
  const numbers = [
    0,
    1,
    -1,
    0.1,
    0.2,
    0.1 + 0.2,
    1 / 3,
    2 / 3,
    100,
    1e6,
    123456789,
    1e20,
    0.000001,
    5e-6,
    1.5,
    -2.5,
    0.125,
    3.14159,
    999.995,
    1234.5678,
    -9876.54321,
    2 ** 53,
    255,
    0.07,
    19.99,
    1005 / 1000,
  ];
  for (let i = 0; i < 120; i++) numbers.push(anyDouble());
  for (let i = 0; i < 60; i++) numbers.push(Math.round((rand() - 0.5) * 2e7) / 1000);
  const data: Record<string, number> = {};
  numbers.forEach((x, i) => (data[`v${i}`] = x));

  // One text node per question; the engine answers with the text it would show.
  interface Question {
    expr: string;
    expected: string | ((got: string) => boolean);
    what: string;
  }
  const universal: Question[] = [];
  numbers.forEach((x, i) => {
    universal.push({ expr: `str(data.m.v${i})`, expected: String(x), what: `str(${x})` });
    for (const digits of [0, 1, 2, 3]) {
      universal.push({
        expr: `fixed(data.m.v${i}, ${digits})`,
        // Rounded as a person reads the number (1.005 is 1.01), which is ICU's rule; `toFixed`
        // rounds the binary value behind it (1.00).
        expected: decimals('en-US', digits, false)
          .format(x)
          .replace(/^-(0(\.0+)?)$/, '$1'),
        what: `fixed(${x}, ${digits})`,
      });
    }
  });
  const close = (truth: number) => (got: string) => {
    const g = Number(got);
    return Math.abs(g - truth) <= 1e-12 * Math.max(1, Math.abs(truth));
  };
  const RAD = Math.PI / 180;
  for (let i = 0; i < 40; i++) {
    const x = Math.round((rand() * 720 - 360) * 1000) / 1000;
    const y = Math.round((rand() * 20 + 0.01) * 1000) / 1000;
    data[`a${i}`] = x;
    data[`b${i}`] = y;
    const q = (fn: string, truth: number): void => {
      universal.push({
        expr: `str(${fn})`,
        expected: close(truth),
        what: `${fn} with a = ${x}, b = ${y}: ${truth}`,
      });
    };
    q(`sin(data.m.a${i})`, Math.sin(x * RAD));
    q(`cos(data.m.a${i})`, Math.cos(x * RAD));
    q(`sqrt(data.m.b${i})`, Math.sqrt(y));
    q(`exp(data.m.b${i} / 4)`, Math.exp(y / 4));
    q(`log(data.m.b${i})`, Math.log(y));
    q(`pow(data.m.b${i}, 1.7)`, Math.pow(y, 1.7));
    q(`atan2(data.m.a${i}, data.m.b${i})`, Math.atan2(x, y) / RAD);
    q(
      `floor(data.m.a${i}) + ceil(data.m.b${i}) + trunc(data.m.a${i})`,
      Math.floor(x) + Math.ceil(y) + Math.trunc(x),
    );
  }

  const locales = FORMAT_LOCALES.map((l) => l.tag);
  const pluralNumbers = [
    0, 1, 2, 3, 4, 5, 6, 10, 11, 12, 19, 20, 21, 22, 25, 100, 101, 102, 111, 1000, 1000000, 0.5,
    1.5, 2.5,
  ];
  const pluralLocales = PLURAL_LANGUAGES.filter((l) => {
    try {
      return Intl.PluralRules.supportedLocalesOf([l]).length > 0;
    } catch {
      return false;
    }
  });
  const forms = ['zero', 'one', 'two', 'few', 'many', 'other'];
  const strings = { n: `{n, plural, ${forms.map((f) => `${f} {${f}}`).join(' ')}}` };
  const CASE_WORDS = [
    'Straße',
    'größe',
    'ÉCOLE élan',
    'Привет',
    'Ελλάς ΟΔΟΣ',
    'istanbul IĞDIR',
    'naïve Ærø',
    'ǆ ǅ ǈ',
  ];
  CASE_WORDS.forEach((w, i) => ((data as Record<string, unknown>)[`w${i}`] = w));
  // 2026-01-04 is a Sunday; day d of month m at noon.
  const dayMs = (i: number): number => Date.UTC(2026, 0, 4 + i, 12);
  const monthMs = (i: number): number => Date.UTC(2026, i, 15, 12);

  const perLocale = (locale: string): Question[] => {
    const list: Question[] = [];
    for (const [i, x] of numbers.entries()) {
      if (Math.abs(x) >= 1e15) continue;
      for (const digits of [0, 2]) {
        for (const grouping of [true, false]) {
          const truth = decimals(locale, digits, grouping).format(x);
          list.push({
            expr: `formatNumber(data.m.v${i}, ${digits}, ${grouping})`,
            // A value that rounds to zero shows no minus sign in HmiCraft.
            expected: (got) =>
              got === truth || (/^-0([.,٫]0+)?$/.test(truth) && got === truth.slice(1)),
            what: `formatNumber(${x}, ${digits}, ${grouping}) in ${locale}: "${truth}"`,
          });
        }
      }
    }
    CASE_WORDS.forEach((w, i) => {
      list.push({
        expr: `upper(data.m.w${i})`,
        expected: w.toLocaleUpperCase(locale),
        what: `upper("${w}") in ${locale}`,
      });
      list.push({
        expr: `lower(data.m.w${i})`,
        expected: w.toLocaleLowerCase(locale),
        what: `lower("${w}") in ${locale}`,
      });
    });
    // Names as they stand alone and as they stand in a date: either is a right answer.
    const names = (ms: number, part: 'weekday' | 'month', width: 'long' | 'short'): Set<string> => {
      const alone = new Intl.DateTimeFormat(locale, { [part]: width, timeZone: 'UTC' }).format(ms);
      const inDate = new Intl.DateTimeFormat(locale, {
        weekday: part === 'weekday' ? width : undefined,
        month: part === 'month' ? width : 'long',
        day: 'numeric',
        timeZone: 'UTC',
      })
        .formatToParts(ms)
        .find((p) => p.type === part)?.value;
      return new Set([alone, inDate ?? alone]);
    };
    for (let i = 0; i < 7; i++) {
      for (const [pattern, width] of [
        ['dddd', 'long'],
        ['ddd', 'short'],
      ] as const) {
        const truth = names(dayMs(i), 'weekday', width);
        list.push({
          expr: `formatTime(${dayMs(i)}, '${pattern}')`,
          expected: (got) => truth.has(got),
          what: `weekday ${i} as ${pattern} in ${locale}: ${[...truth].map((t) => `"${t}"`).join(' or ')}`,
        });
      }
    }
    for (let i = 0; i < 12; i++) {
      for (const [pattern, width] of [
        ['MMMM', 'long'],
        ['MMM', 'short'],
      ] as const) {
        const truth = names(monthMs(i), 'month', width);
        list.push({
          expr: `formatTime(${monthMs(i)}, '${pattern}')`,
          expected: (got) => truth.has(got),
          what: `month ${i + 1} as ${pattern} in ${locale}: ${[...truth].map((t) => `"${t}"`).join(' or ')}`,
        });
      }
    }
    return list;
  };
  const plurals = (locale: string): Question[] =>
    pluralNumbers.map((n) => ({
      expr: `t('n', {n: ${n}})`,
      expected: new Intl.PluralRules(locale).select(n),
      what: `plural form of ${n} in ${locale}`,
    }));

  const run = async (
    name: string,
    questions: Question[],
    locale: string,
    all: string[],
  ): Promise<void> => {
    const children = questions.map((q, i) => node('text', `q${i}`, { text: { $bind: q.expr } }));
    const answers = await ask(
      { name, width: 400, height: 300, children, data, locales: all, strings },
      { text: questions.map((_, i) => `q${i}`) },
      locale,
    );
    questions.forEach((q, i) => {
      count++;
      const got = answers.values[pathOf(`q${i}`)]?.['text']?.value;
      const ok =
        typeof got === 'string' &&
        (typeof q.expected === 'string' ? got === q.expected : q.expected(got));
      if (!ok) {
        const want = typeof q.expected === 'string' ? `, reference "${q.expected}"` : '';
        differences.push(`${q.what}: engine ${JSON.stringify(got)}${want}`);
      }
    });
  };

  await run('numbers', universal, 'en-US', ['en-US']);
  for (const locale of locales) await run(`numbers-${locale}`, perLocale(locale), locale, [locale]);
  for (const locale of pluralLocales)
    await run(`plural-${locale}`, plurals(locale), locale, [locale]);
  notes.push(
    `${numbers.length} numbers as text and with 0 to 3 decimals; 8 math functions at 40 points (to 12 digits)`,
    `${locales.length} languages for number formats, names of days and months and letter cases; ${pluralLocales.length} for plural forms`,
    `JavaScript ${process.versions.node}, language data ICU ${process.versions.icu}`,
  );
  report({
    part: 'numbers',
    reference: 'JavaScript and its language data',
    cases: count,
    differences,
    notes,
  });
}

// ---------------------------------------------------------------------------------------------
// colors

async function colorsPart(): Promise<void> {
  const rand = random(8086);
  const hex = (): string =>
    `#${Array.from({ length: 3 }, () =>
      Math.floor(rand() * 256)
        .toString(16)
        .padStart(2, '0'),
    )
      .join('')
      .toUpperCase()}`;
  interface Q {
    expr: string;
    css: string;
    what: string;
  }
  const questions: Q[] = [];
  for (let i = 0; i < 60; i++) {
    const [a, b] = [hex(), hex()];
    const t = Math.round(rand() * 100) / 100;
    questions.push({
      expr: `mix('${a}', '${b}', ${t})`,
      css: `color-mix(in oklab, ${a} ${100 - t * 100}%, ${b} ${t * 100}%)`,
      what: `mix(${a}, ${b}, ${t})`,
    });
  }
  for (let i = 0; i < 40; i++) {
    const a = hex();
    const amount = Math.round(rand() * 30) / 100;
    const fn = i % 2 === 0 ? 'lighten' : 'darken';
    questions.push({
      expr: `${fn}('${a}', ${amount})`,
      css: `oklab(from ${a} calc(l ${fn === 'lighten' ? '+' : '-'} ${amount}) a b)`,
      what: `${fn}(${a}, ${amount})`,
    });
  }
  const answers = await ask(
    {
      name: 'colors',
      width: 400,
      height: 300,
      children: questions.map((q, i) => node('text', `q${i}`, { text: { $bind: q.expr } })),
    },
    { text: questions.map((_, i) => `q${i}`) },
  );
  const p = await openPage();
  const truth = await p.evaluate<(number[] | null)[]>(
    `(() => { const k = document.createElement('canvas'); k.width = k.height = 1;
       const g = k.getContext('2d', { willReadFrequently: true });
       return ${JSON.stringify(questions.map((q) => q.css))}.map((css) => {
         if (!CSS.supports('color', css)) return null;
         g.clearRect(0, 0, 1, 1); g.fillStyle = css; g.fillRect(0, 0, 1, 1);
         return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3);
       }); })()`,
  );
  const differences: string[] = [];
  let unsupported = 0;
  let worst = 0;
  questions.forEach((q, i) => {
    const got = answers.values[pathOf(`q${i}`)]?.['text']?.value;
    const want = truth[i];
    if (want === null || want === undefined) {
      unsupported++;
      return;
    }
    const m =
      typeof got === 'string' ? /^#([0-9A-F]{2})([0-9A-F]{2})([0-9A-F]{2})/i.exec(got) : null;
    if (m === null) {
      differences.push(`${q.what}: engine ${JSON.stringify(got)}`);
      return;
    }
    const rgb = [1, 2, 3].map((k) => parseInt(m[k] as string, 16));
    const d = Math.max(...rgb.map((v, k) => Math.abs(v - (want[k] as number))));
    worst = Math.max(worst, d);
    // One step: both round a color between two steps.
    if (d > 1)
      differences.push(`${q.what}: engine ${String(got)}, browser rgb(${want.join(', ')})`);
  });
  const notes = [`largest difference ${worst} of 255 steps (limit 1)`];
  if (unsupported > 0)
    notes.push(`${unsupported} cases left out: this browser does not know their CSS`);
  if (unsupported === questions.length)
    differences.push('the browser knows none of the CSS colors');
  report({
    part: 'colors',
    reference: "the browser's OKLab (CSS color-mix and relative colors)",
    cases: questions.length - unsupported,
    differences,
    notes,
  });
}

// ---------------------------------------------------------------------------------------------
// png

async function pngPart(): Promise<void> {
  const cases = pictureCases();
  const first = cases[0] as PictureCase;
  const fit = cases.find((c) => c.photo === true) as PictureCase;
  const differences: string[] = [];
  let count = 0;
  const pkg = await pack({
    name: 'png',
    width: W,
    height: H,
    children: [...first.nodes, ...fit.nodes.map((n) => ({ ...n, id: `p_${String(n['id'])}` }))],
    photo: true,
  });
  const folder = join(OUT, 'png-data');
  mkdirSync(join(folder, 'check'), { recursive: true });
  const data = join(folder, 'png.hcpkg');
  writeFileSync(data, readFileSync(pkg));
  writeFileSync(
    join(folder, 'check/frames.txt'),
    `clock 1768470060000\nstep 16.666666666666668\nlimit 4 2\nlimit 16 0.2\nframe main scr_main ${W} ${H} 1 2\n`,
  );
  const player = (...more: string[]): number =>
    spawnSync(PLAYER, [data, ...more], { encoding: 'utf8' }).status ?? -1;
  if (player('--record-check') !== 0) {
    report({
      part: 'png',
      reference: 'another PNG library',
      cases: 0,
      differences: ['the player recorded no frame'],
      notes: [],
    });
    return;
  }
  const frame = join(folder, 'check/main.png');
  const original = readFileSync(frame);
  // 1. The other library reads what the player wrote.
  count++;
  let pixels: Rgba | null = null;
  try {
    pixels = decodePng(original);
    if (pixels.width !== W || pixels.height !== H)
      differences.push(`the player's PNG reads as ${pixels.width} x ${pixels.height}`);
  } catch (e) {
    differences.push(`the other library cannot read the player's PNG: ${String(e)}`);
  }
  // 2. The player reads what the other library wrote, in every way a PNG can be stored.
  if (pixels !== null) {
    const out = join(OUT, 'png-result');
    for (const filterType of [0, 1, 2, 3, 4, -1]) {
      for (const deflateLevel of [0, 1, 9]) {
        for (const colorType of [2, 6] as const) {
          count++;
          const png = new PNG({
            width: W,
            height: H,
            filterType,
            deflateLevel,
            colorType,
            inputColorType: 6,
          });
          pixels.data.copy(png.data);
          writeFileSync(
            frame,
            PNG.sync.write(png, { filterType, deflateLevel, colorType, inputColorType: 6 }),
          );
          const status = player('--check', '--check-out', out);
          const reportText = existsSync(join(out, 'report.txt'))
            ? readFileSync(join(out, 'report.txt'), 'utf8')
            : '';
          const exact = /0(\.0+)? %/.test(reportText) || /same/i.test(reportText);
          if (status !== 0) {
            differences.push(
              `filter ${filterType}, compression ${deflateLevel}, ${colorType === 2 ? 'RGB' : 'RGBA'}: the check ends with ${status}` +
                (exact ? '' : `: ${reportText.split('\n').slice(0, 3).join(' | ')}`),
            );
          }
        }
      }
    }
    // 3. And it must notice a wrong picture written by the other library.
    count++;
    const wrong = shifted(pixels, 6);
    writeFileSync(frame, encodePng(wrong));
    if (player('--check', '--check-out', out) !== 1)
      differences.push('a wrong reference frame passes the check');
  }
  report({
    part: 'png',
    reference: 'another PNG library (pngjs on zlib)',
    cases: count,
    differences,
    notes: ['every row filter, three compression levels, with and without transparency'],
  });
}

// ---------------------------------------------------------------------------------------------

const RUN: Record<Part, () => Promise<void>> = {
  layout: layoutPart,
  text: textPart,
  pictures: picturesPart,
  numbers: numbersPart,
  colors: colorsPart,
  png: pngPart,
};
try {
  for (const part of parts) await RUN[part]();
} finally {
  await closeBrowser();
}
writeJson(join(OUT, 'report.json'), results);
const differing = results.filter((r) => r.differences.length > 0);
const stillOpen = results.reduce((n, r) => n + (r.open?.length ?? 0), 0);
console.log(
  differing.length === 0
    ? `Outside check: all ${results.length} parts agree with their references` +
        (stillOpen === 0
          ? '.'
          : `, but for ${stillOpen} open difference${stillOpen === 1 ? '' : 's'}.`)
    : `Outside check: ${differing.map((r) => r.part).join(', ')} differ${differing.length === 1 ? 's' : ''}.`,
);
process.exit(differing.length === 0 ? 0 : 1);
