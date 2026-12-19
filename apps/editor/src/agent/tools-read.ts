/** Tools that read the project and the guide (11 § 11.3). */
import {
  findNode,
  isJsonObject,
  quickFixes,
  toPointer,
  walkNodes,
  type Doc,
  type JsonObject,
  type JsonValue,
  type Problem,
} from '@hmicraft/model';
import {
  NODE_TYPES,
  getBehaviorDef,
  getBehaviorsFor,
  getNodeProps,
  getNodeTypeDef,
  type ResolvedPropDef,
} from '@hmicraft/schema';

import { resolveDoc, resolveNode } from './edits';
import { GUIDE_TOPICS, compactJson, sectionOf, tableOfContents } from './guide';
import {
  MAX_TEXT,
  ToolError,
  nameOf,
  problemLine,
  textResult,
  type AgentHost,
  type Tool,
} from './tool-types';

const compact = (v: unknown): string => JSON.stringify(v);

/** Longer texts, such as path data, are cut in what the agent reads. */
const LONG_TEXT = 400;

/** Like `compact`, with long texts cut. A cut text says so and is no valid path any more. */
const brief = (v: unknown): string =>
  JSON.stringify(v, (_key, x: unknown) =>
    typeof x === 'string' && x.length > LONG_TEXT
      ? `${x.slice(0, 40)}… [cut, ${x.length} characters]`
      : x,
  );

function nodeCount(doc: Doc): number {
  let n = 0;
  walkNodes(doc.data as JsonObject, () => void n++);
  return n;
}

function paramsLine(params: unknown): string {
  if (!isJsonObject(params) || Object.keys(params).length === 0) return '';
  const list = Object.entries(params).map(([name, d]) => {
    if (!isJsonObject(d)) return name;
    const type = Array.isArray(d['values']) ? d['values'].join('|') : String(d['type']);
    return `${name}: ${type}${d['default'] === undefined ? '' : ` = ${brief(d['default'])}`}`;
  });
  return `; params ${list.join(', ')}`;
}

function eventsLine(events: unknown): string {
  const names = (Array.isArray(events) ? events : []).filter(isJsonObject).map((e) => {
    const args = isJsonObject(e['args']) ? Object.keys(e['args']) : [];
    return `${nameOf(e)}${args.length === 0 ? '' : `(${args.join(', ')})`}`;
  });
  return names.length === 0 ? '' : `; events ${names.join(', ')}`;
}

function fieldLines(prefix: string, fields: unknown, out: string[]): void {
  if (!isJsonObject(fields)) return;
  for (const [name, f] of Object.entries(fields)) {
    if (!isJsonObject(f)) continue;
    const path = `${prefix}.${name}`;
    if (f['kind'] === 'object') {
      fieldLines(path, f['fields'], out);
      continue;
    }
    const value = compact(f['value'] ?? null);
    const detail =
      f['kind'] === 'signal'
        ? `signal ${String(f['wave'])} ${compact(f['min'] ?? 0)}…${compact(f['max'] ?? 1)}`
        : f['kind'] === 'sequence'
          ? `sequence from ${String(f['source'])} "${String(f['column'])}"`
          : `${String(f['type'])} = ${value.length > 120 ? `${value.slice(0, 120)}…` : value}`;
    out.push(
      `  ${path}: ${detail}${f['designValue'] === undefined ? '' : `, design value ${compact(f['designValue'])}`}`,
    );
  }
}

function counts(problems: readonly Problem[]): string {
  const n = (s: Problem['severity']) => problems.filter((p) => p.severity === s).length;
  return `${n('error')} errors, ${n('warning')} warnings, ${n('info')} notes`;
}

function overview(host: AgentHost): string {
  const { store } = host;
  const project = store.listDocs('project')[0];
  const p = (project?.data ?? {}) as JsonObject;
  const view = host.view();
  const device = host.device();
  const out: string[] = [
    `# ${nameOf(p) || 'Project'}`,
    `Folder: ${host.root}`,
    `Project document: ${project?.id ?? 'missing'}; start screen ${String(p['startScreen'])}`,
    `Display: ${device.name} (${device.id}), ${device.width}×${device.height}, ${device.class}`,
    `Themes: ${compact(p['themes'])}, default ${String(p['defaultTheme'])}. Locales: ${compact(p['locales'])}, default ${String(p['defaultLocale'])}.`,
    `Problems: ${counts(store.validate())}. Unsaved documents: ${store.dirtyDocs().length}.`,
  ];
  if (store.readOnly)
    out.push('The project is READ-ONLY: a newer version of HmiCraft saved it. Edits will fail.');
  const active = view.activeDocId === null ? undefined : store.getDoc(view.activeDocId);
  if (active !== undefined) {
    const selected = view.selection.map((id) => {
      const node = findNode(active.data as JsonObject, id)?.node;
      return node === undefined ? id : `${nameOf(node)} (${id}, ${String(node['type'])})`;
    });
    out.push(
      `The user has ${nameOf(active.data as JsonObject) || active.path} (${active.id}) open; selected: ${selected.length > 0 ? selected.join(', ') : 'nothing'}`,
    );
  }
  for (const [kind, title] of [
    ['screen', 'Screens'],
    ['component', 'Components'],
    ['scene3d', '3D scenes'],
  ] as const) {
    const docs = store.listDocs(kind);
    out.push('', `## ${title} (${docs.length})`);
    for (const d of docs)
      out.push(
        `  ${d.id} ${nameOf(d.data as JsonObject)} · ${d.path} · ${nodeCount(d)} nodes${paramsLine(d.data['params'])}${eventsLine(d.data['events'])}`,
      );
  }
  out.push('', '## Data');
  for (const d of store.listDocs('data')) {
    out.push(`${d.id} · ${d.path}`);
    fieldLines(`data.${nameOf(d.data as JsonObject)}`, d.data['fields'], out);
  }
  const tokens = store.getDoc('tokens')?.data['tokens'];
  out.push('', '## Tokens');
  for (const [name, t] of Object.entries(isJsonObject(tokens) ? tokens : {}))
    if (isJsonObject(t))
      out.push(`  ${name} (${String(t['type'])}): ${compact(t['values'] ?? t['value'])}`);
  out.push('', '## Texts');
  for (const d of store.listDocs('strings')) {
    const s = d.data['strings'];
    out.push(`  ${d.id}: ${isJsonObject(s) ? Object.keys(s).length : 0} keys`);
  }
  const assets = store.listDocs('asset');
  out.push('', `## Assets (${assets.length})`);
  for (const a of assets) {
    const s = a.data['stats'];
    const size =
      isJsonObject(s) && typeof s['width'] === 'number'
        ? ` ${s['width']}×${String(s['height'])}`
        : '';
    out.push(
      `  ${a.id} ${String(a.data['kind'])} ${a.path.replace(/\.meta\.json$/, '')}${size}${a.data['kind'] === 'font' ? ` family ${String(a.data['family'])}` : ''}`,
    );
  }
  return out.join('\n');
}

/** The reference pictures and the brief of the `design/` folder (11 § 11.8, § 11.9). */
async function designLines(host: AgentHost): Promise<string[]> {
  const pictures = await host.design.references();
  const brief = (await host.design.brief()).trim();
  return [
    '',
    `## Reference pictures (${pictures.length})`,
    ...pictures.map((r) => `  ${r.name} ${r.width}×${r.height}`),
    '',
    '## Design brief (design/brief.md)',
    brief === '' ? '  None yet.' : brief,
  ];
}

/** A node tree as one line per node, for documents too large to read whole. */
function outline(root: JsonObject, depth: number): string {
  const out: string[] = [];
  const visit = (n: JsonObject, level: number): void => {
    const props = isJsonObject(n['props']) ? n['props'] : {};
    const box = ['x', 'y', 'width', 'height']
      .filter((k) => props[k] !== undefined)
      .map((k) => `${k} ${compact(props[k])}`)
      .join(', ');
    const source = n['component'] ?? n['template'] ?? n['scene'];
    const children = (Array.isArray(n['children']) ? n['children'] : []).filter(isJsonObject);
    const more = level >= depth && children.length > 0 ? ` (+${children.length} children)` : '';
    out.push(
      `${'  '.repeat(level)}${String(n['id'])} ${String(n['type'])} ${nameOf(n)}${typeof source === 'string' ? ` → ${source}` : ''}${box === '' ? '' : ` [${box}]`}${more}`,
    );
    if (level < depth) for (const c of children) visit(c, level + 1);
  };
  visit(root, 0);
  return out.join('\n');
}

function propLine(p: ResolvedPropDef): string {
  const bits = [
    p.values !== undefined ? p.values.join(' | ') : p.type,
    `default ${compact(p.default)}`,
  ];
  if (p.min !== undefined) bits.push(`min ${p.min}`);
  if (p.max !== undefined) bits.push(`max ${p.max}`);
  if (p.assetKind !== undefined) bits.push(`${p.assetKind} asset id`);
  if (p.docKind !== undefined) bits.push(`${p.docKind} id`);
  if (p.notes !== undefined) bits.push(p.notes);
  return `  ${p.name}: ${bits.join('; ')}`;
}

function describeType(type: string): string {
  const def = getNodeTypeDef(type);
  if (def === undefined)
    throw new ToolError(`No node type "${type}". Types: ${NODE_TYPES.join(', ')}`);
  const out = [
    `# ${type} (${def.dimension}${def.container ? ', has children' : ''})`,
    ...(def.description !== undefined ? [def.description] : []),
  ];
  const fields = Object.entries(def.fields ?? {});
  if (fields.length > 0) {
    out.push('', 'Node fields (next to "props"):');
    for (const [name, f] of fields)
      out.push(
        `  ${name}${f.required === true ? ' (required)' : ''}: ${f.docKind !== undefined ? `${f.docKind} id` : f.type}${f.notes !== undefined ? `; ${f.notes}` : ''}`,
      );
  }
  const props = getNodeProps(type);
  const origins = [...new Set(props.map((p) => p.origin ?? ''))];
  for (const origin of origins) {
    const list = props.filter((p) => (p.origin ?? '') === origin);
    if (origin === '') out.push('', 'Props:', ...list.map(propLine));
    // Shared by many types: names and defaults are enough, they repeat with every type.
    else
      out.push(
        '',
        `Also from ${origin}, with defaults: ${list.map((p) => `${p.name} ${compact(p.default)}`).join(', ')}`,
      );
  }
  const behaviors = getBehaviorsFor(type);
  if (behaviors.length > 0) {
    out.push('', 'Behaviors:');
    for (const b of behaviors) {
      const d = getBehaviorDef(b);
      const list = Object.entries(d?.fields ?? {}).map(([n, f]) => `${n} = ${compact(f.default)}`);
      out.push(`  ${b}${list.length > 0 ? `: ${list.join(', ')}` : ''}`);
    }
  }
  return out.join('\n');
}

const SEVERITIES = ['error', 'warning', 'info'] as const;
const MAX_HITS = 200;
const MAX_PROBLEMS = 150;

/** Where `needle` (lower case) occurs in a document's keys and texts. */
function findIn(doc: Doc, needle: string, hit: (line: string) => void): void {
  const visit = (v: JsonValue, path: (string | number)[], node: string): void => {
    const found = (shown: string): void =>
      hit(
        `${doc.id}${node === '' ? '' : ` ${node}`} ${toPointer(path)}: ${shown.length > 160 ? `${shown.slice(0, 160)}…` : shown}`,
      );
    if (typeof v === 'string') {
      if (v.toLowerCase().includes(needle)) found(v);
    } else if (Array.isArray(v)) v.forEach((x, i) => visit(x, [...path, i], node));
    else if (isJsonObject(v)) {
      const id = v['id'];
      const own =
        typeof id === 'string' && typeof v['type'] === 'string' && id.startsWith('n_')
          ? `${id} (${nameOf(v)})`
          : node;
      for (const [k, x] of Object.entries(v)) {
        if (k.toLowerCase().includes(needle)) {
          found(`${k} = ${compact(x)}`);
          if (typeof x === 'string') continue;
        }
        visit(x, [...path, k], own);
      }
    }
  };
  visit(doc.data as JsonObject, [], '');
}

export const readTools: readonly Tool[] = [
  {
    name: 'get_project',
    title: 'Project overview',
    description:
      'The project the user has open in HmiCraft: display size, screens, components with their params and events, data fields, design tokens, assets, problem counts, reference pictures, the design brief, and what the user has open and selected. Call it first, and again when the user may have changed something.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: async (host) => textResult([overview(host), ...(await designLines(host))].join('\n')),
  },
  {
    name: 'get_guide',
    title: 'Guide',
    description: `How HmiCraft documents work. Read topic "start" once before editing. Other topics are long: without "section" you get their table of contents, then ask for a section by number or heading (e.g. topic "data-model", section "2.6.6"). Topics: ${GUIDE_TOPICS.map((t) => `${t.id} (${t.title})`).join('; ')}.`,
    inputSchema: {
      type: 'object',
      properties: {
        topic: { type: 'string', enum: GUIDE_TOPICS.map((t) => t.id) },
        section: { type: 'string', description: 'Section number or heading; "all" for everything' },
      },
      required: ['topic'],
      additionalProperties: false,
    },
    run: async (_host, args) => {
      const topic = GUIDE_TOPICS.find((t) => t.id === args['topic'])!;
      const page = compactJson((await topic.load()).default);
      const section = args['section'] as string | undefined;
      if (section === 'all' || (section === undefined && page.length < 12_000))
        return textResult(page);
      if (section === undefined)
        return textResult(`${topic.title}\n\nSections:\n${tableOfContents(page)}`);
      const part = sectionOf(page, section);
      if (part === null)
        throw new ToolError(`No section "${section}". Sections:\n${tableOfContents(page)}`);
      return textResult(part);
    },
  },
  {
    name: 'describe_node',
    title: 'Node type reference',
    description:
      'Every prop of a node type with its type, allowed values, default and limits, plus the behaviors it can have. Use it instead of guessing prop names.',
    inputSchema: {
      type: 'object',
      properties: { type: { type: 'string', enum: [...NODE_TYPES] } },
      required: ['type'],
      additionalProperties: false,
    },
    run: (_host, args) => textResult(describeType(args['type'] as string)),
  },
  {
    name: 'read_document',
    title: 'Read a document',
    description:
      'The JSON of a document, or of one node with everything in it. A large document comes as an outline of its nodes instead; then read the nodes you need. "doc" and "node" take an id or a unique name.',
    inputSchema: {
      type: 'object',
      properties: {
        doc: { type: 'string', description: 'Document id, name or path, e.g. "Home", "tokens"' },
        node: { type: 'string', description: 'Only this node' },
        outline: { type: 'boolean', description: 'One line per node instead of JSON' },
        depth: { type: 'integer', minimum: 0, description: 'Levels of the outline. Default all.' },
        full: {
          type: 'boolean',
          description: 'Long texts such as path data in full; they are cut otherwise',
        },
      },
      required: ['doc'],
      additionalProperties: false,
    },
    run: (host, args) => {
      const doc = resolveDoc(host.store, args['doc'] as string);
      const data = doc.data as JsonObject;
      const node =
        args['node'] === undefined
          ? undefined
          : findNode(data, resolveNode(doc, args['node'] as string))!;
      const head = `${doc.id} · ${doc.path}${node === undefined ? '' : ` · ${node.pointer}`}`;
      const root = node?.node ?? (isJsonObject(data['root']) ? data['root'] : undefined);
      const wantOutline = args['outline'] === true;
      if (!wantOutline) {
        const json = (args['full'] === true ? compact : brief)(node?.node ?? data);
        if (json.length <= MAX_TEXT - 200) return textResult(`${head}\n${json}`);
      }
      if (root === undefined)
        throw new ToolError(
          wantOutline
            ? `${doc.id} has no nodes`
            : `${doc.id} is too large to read whole; use find_in_project`,
        );
      const note = wantOutline
        ? ''
        : '\nToo large to show as JSON; this is the outline. Read single nodes with "node".';
      const rest: JsonObject = node === undefined ? { ...data } : {};
      delete rest['root'];
      const extra = compact(rest);
      return textResult(
        `${head}${note}\n${outline(root, (args['depth'] as number | undefined) ?? Infinity)}${
          node === undefined && extra.length < 12_000 ? `\n\nOther fields: ${extra}` : ''
        }`,
      );
    },
  },
  {
    name: 'find_in_project',
    title: 'Find in project',
    description:
      'Finds text (names, ids, props, expressions, token names, string keys) in every document. Use it to see where something is used before you change or remove it.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        kind: {
          type: 'string',
          enum: ['screen', 'component', 'scene3d', 'data', 'tokens', 'strings', 'project', 'asset'],
        },
      },
      required: ['text'],
      additionalProperties: false,
    },
    run: (host, args) => {
      const wanted = args['text'] as string;
      if (wanted === '') throw new ToolError('"text" is empty');
      const hits: string[] = [];
      let total = 0;
      for (const doc of host.store.listDocs(args['kind'] as Doc['kind'] | undefined))
        findIn(doc, wanted.toLowerCase(), (line) => {
          if (++total <= MAX_HITS) hits.push(line);
        });
      return textResult(
        total === 0
          ? `Nothing contains "${wanted}"`
          : `${hits.join('\n')}${total > MAX_HITS ? `\n… and ${total - MAX_HITS} more` : ''}`,
      );
    },
  },
  {
    name: 'get_problems',
    title: 'Problems',
    description:
      'Errors, warnings and notes HmiCraft finds in the project (broken references, bad expressions, missing translations, contrast, display limits), each with a number and the fixes HmiCraft can make itself. Run a fix with fix_problem; solve the others with edit_project.',
    inputSchema: {
      type: 'object',
      properties: {
        doc: { type: 'string', description: 'Only this document' },
        severity: {
          type: 'string',
          enum: [...SEVERITIES],
          description: 'This severity and worse. Default: all.',
        },
      },
      additionalProperties: false,
    },
    run: (host, args) => {
      const all = host.store.validate();
      const only = args['doc'] === undefined ? null : resolveDoc(host.store, args['doc'] as string);
      const level = SEVERITIES.indexOf((args['severity'] ?? 'info') as (typeof SEVERITIES)[number]);
      const lines: string[] = [];
      all.forEach((p, i) => {
        if (only !== null && p.docId !== only.id && p.file !== only.path) return;
        if (SEVERITIES.indexOf(p.severity) > level) return;
        const fixes = quickFixes(host.store, p)
          .filter((f) => f.command !== undefined)
          .map((f) => `"${f.title}"`);
        lines.push(
          `#${i + 1} ${problemLine(p)}${fixes.length > 0 ? ` · fixes: ${fixes.join(', ')}` : ''}`,
        );
      });
      if (lines.length === 0) return textResult('No problems');
      const more = lines.length - MAX_PROBLEMS;
      return textResult(
        `${counts(all)} in the project\n${lines.slice(0, MAX_PROBLEMS).join('\n')}${more > 0 ? `\n… and ${more} more; ask by document or severity` : ''}`,
      );
    },
  },
];
