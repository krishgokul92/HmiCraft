/**
 * The list of everything HmiCraft can do and whether the native engine has it
 * (Docs/plans/native-engine.md § 2, "No silent gaps").
 *
 *   corepack pnpm --filter @hmicraft/schema exec tsx <this file> [--check]
 *
 * Node types, properties, behaviors, actions, functions and test fixtures come from the schema, the
 * expression language and the conformance folder; what is done stands in native/parity.json. Writes
 * Docs/plans/native-parity.md; with `--check` it only fails when that file is out of date.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { FUNCTION_SIGNATURES } from '../../packages/expr/src/index';

const REPO = resolve(import.meta.dirname, '../..');
const OUT = join(REPO, 'Docs/plans/native-parity.md');

type Json = { readonly [k: string]: unknown };
const read = (path: string): Json => JSON.parse(readFileSync(join(REPO, path), 'utf8')) as Json;
const object = (v: unknown): Json => (typeof v === 'object' && v !== null ? (v as Json) : {});

/** Category → names that are done. `*` stands for all of them. */
const done = read('native/parity.json') as Readonly<Record<string, readonly string[]>>;

/** The stage of the plan a fixture belongs to, by what it tests. */
const STAGES = {
  '5a': 'Expressions, number and text formats, languages',
  '5b': 'Nodes, properties, components, lists, layout',
  '5c': 'States, triggers, actions, timers, themes',
  '5d': 'Data, signals, recordings, live feed',
  '5e': 'Touch, drag, scroll, focus',
  '5f': 'Animations, layers, guides',
  '5g': 'Pages, overlays, transitions',
  '5h': '3D scene logic, model clips, picking',
  '7a': 'Changes while a project runs',
  '7b': 'Functions of the editor',
} as const;
type Stage = keyof typeof STAGES;

const EDITOR_CALLS = [
  'pinState',
  'scrubAnimation',
  'setEditorCamera',
  'setEditorAids',
  'previewClip',
  'setEditorLook',
];

function stageOf(name: string): Stage {
  const fixture = read(`conformance/${name}/fixture.json`);
  const script = read(`conformance/${name}/script.json`);
  const calls = new Set(
    ((script['calls'] as Json[] | undefined) ?? []).map((c) => String(c['call'])),
  );
  const first = name.split('-')[0] as string;
  if (
    EDITOR_CALLS.some((c) => calls.has(c)) ||
    /^(3d-design|design-state|anim-design)/.test(name)
  ) {
    return '7b';
  }
  if (script['changes'] !== undefined || calls.has('reloadAsset')) return '7a';
  if (first === '3d') return '5h';
  if (['anim', 'guide'].includes(first) || name.includes('easing')) return '5f';
  if (['nav', 'overlay', 'transition', 'navigator', 'await'].includes(first)) return '5g';
  if (['gesture', 'scroll', 'hit', 'drag', 'bubble', 'focus', 'hover', 'pick'].includes(first)) {
    return '5e';
  }
  if (['feed', 'sequence', 'signal', 'data', 'setdata'].includes(first)) return '5d';
  if (['expr', 't', 'determinism'].includes(first)) return '5a';
  return fixture['mode'] === 'design' ? '5b' : '5c';
}

const props = read('packages/schema/props.json');
const nodeTypes = object(props['nodeTypes']);
const ownProps = (group: unknown): string[] => Object.keys(object(object(group)['props']));
const shared = Object.entries(object(props['groups'] ?? props['propGroups'] ?? props['common']));

const logic = JSON.stringify(read('packages/schema/schemas/logic.schema.json'));
const actions = [...logic.matchAll(/"action":\{"const":"(\w+)"/g)].map((m) => m[1] as string);

const fixtures = readdirSync(join(REPO, 'conformance')).filter((n) =>
  existsSync(join(REPO, 'conformance', n, 'script.json')),
);
const pictures = readdirSync(join(REPO, 'conformance/golden')).filter((n) =>
  existsSync(join(REPO, 'conformance/golden', n, 'expected.png')),
);

interface Category {
  key: string;
  title: string;
  names: string[];
}
const categories: Category[] = [
  { key: 'nodeTypes', title: 'Node types', names: Object.keys(nodeTypes) },
  {
    key: 'properties',
    title: 'Properties',
    names: [
      ...shared.flatMap(([group, def]) => ownProps(def).map((p) => `${group}.${p}`)),
      ...Object.entries(nodeTypes).flatMap(([type, def]) =>
        ownProps(def).map((p) => `${type}.${p}`),
      ),
    ],
  },
  { key: 'behaviors', title: 'Behaviors', names: Object.keys(object(props['behaviors'])) },
  { key: 'actions', title: 'Actions', names: [...new Set(actions)] },
  {
    key: 'functions',
    title: 'Expression functions',
    names: FUNCTION_SIGNATURES.map((f) => f.name),
  },
  { key: 'fixtures', title: 'Behavior tests', names: fixtures },
  { key: 'pictures', title: 'Reference pictures', names: pictures },
];

const isDone = (c: Category, name: string): boolean =>
  (done[c.key] ?? []).includes('*') || (done[c.key] ?? []).includes(name);
for (const c of categories) {
  const wrong = (done[c.key] ?? []).filter((n) => n !== '*' && !c.names.includes(n));
  if (wrong.length > 0)
    throw new Error(`native/parity.json: unknown ${c.key}: ${wrong.join(', ')}`);
  if (c.names.length === 0) throw new Error(`No ${c.key} found: did the schema change?`);
}

const lines = [
  '# What the native engine can do',
  '',
  'Made by `native/tools/parity.mts`; do not edit. What is done stands in `native/parity.json`. ' +
    'The plan: [native-engine.md](native-engine.md).',
  '',
  '| | Done | Of |',
  '|---|---|---|',
  ...categories.map(
    (c) => `| ${c.title} | ${c.names.filter((n) => isDone(c, n)).length} | ${c.names.length} |`,
  ),
  '',
];
for (const c of categories) {
  lines.push(`## ${c.title}`, '');
  if (c.key === 'fixtures') {
    const byStage = new Map<Stage, string[]>();
    for (const n of c.names) {
      const stage = stageOf(n);
      byStage.set(stage, [...(byStage.get(stage) ?? []), n]);
    }
    for (const stage of Object.keys(STAGES) as Stage[]) {
      const names = byStage.get(stage) ?? [];
      const open = names.filter((n) => !isDone(c, n));
      lines.push(
        `### ${stage}: ${STAGES[stage]} (${names.length - open.length} of ${names.length})`,
        '',
        open.length === 0 ? 'Done.' : `Not yet: ${open.map((n) => `\`${n}\``).join(', ')}`,
        '',
      );
    }
    continue;
  }
  const have = c.names.filter((n) => isDone(c, n));
  const open = c.names.filter((n) => !isDone(c, n));
  const list = (names: readonly string[]): string => names.map((n) => `\`${n}\``).join(', ');
  if (have.length > 0) lines.push(`Done: ${list(have)}`, '');
  if (open.length > 0) lines.push(`Not yet: ${list(open)}`, '');
}
const result = lines.join('\n');
if (process.argv.includes('--check')) {
  if (!existsSync(OUT) || readFileSync(OUT, 'utf8').replaceAll('\r\n', '\n') !== result) {
    console.error('Docs/plans/native-parity.md is out of date: run native/tools/parity.mts');
    process.exit(1);
  }
} else {
  writeFileSync(OUT, result);
}
for (const c of categories) {
  console.log(`${c.title}: ${c.names.filter((n) => isDone(c, n)).length} of ${c.names.length}`);
}
