/** Tools that change the project (11 § 11.4). They run only while access is "Look and edit". */
import { quickFixes, type Command, type JsonObject, type ProjectStore } from '@hmicraft/model';

import {
  AGENT_LABEL,
  EDIT_OPS,
  EditError,
  RENAME_WHAT,
  editProject,
  effectsOfCommand,
  effectsOfEdit,
  type EditEffects,
  type EditOp,
} from './edits';
import {
  ToolError,
  problemLine,
  textResult,
  type AgentHost,
  type Tool,
  type ToolResult,
} from './tool-types';

/** Required and optional arguments of each operation, beyond what the shared schema can say. */
const OP_ARGS: Record<EditOp['op'], { need: readonly string[]; may?: readonly string[] }> = {
  add_nodes: { need: ['doc', 'nodes'], may: ['parent', 'index'] },
  set_props: { need: ['doc', 'node'], may: ['props', 'params', 'unset'] },
  shift_nodes: { need: ['doc', 'nodes'], may: ['dx', 'dy'] },
  set: { need: ['doc', 'path', 'value'], may: ['node'] },
  remove: { need: ['doc', 'path'], may: ['node'] },
  move_nodes: { need: ['doc', 'nodes', 'parent'], may: ['index'] },
  remove_nodes: { need: ['doc', 'nodes'] },
  rename: { need: ['what', 'from', 'to'], may: ['doc', 'group'] },
  create_document: { need: ['kind', 'name'], may: ['id', 'folder', 'data'] },
  delete_document: { need: ['doc'] },
  add_locale: { need: ['locale'] },
  add_theme: { need: ['theme'], may: ['copyFrom'] },
};

function checkOp(o: Record<string, unknown>, i: number): void {
  const op = o['op'] as EditOp['op'];
  const { need, may = [] } = OP_ARGS[op];
  for (const key of need)
    if (o[key] === undefined) throw new ToolError(`operations[${i}]: "${op}" needs "${key}"`);
  for (const key of Object.keys(o))
    if (key !== 'op' && !need.includes(key) && !may.includes(key))
      throw new ToolError(
        `operations[${i}]: "${op}" does not take "${key}" (it takes ${[...need, ...may].join(', ')})`,
      );
  const nodes = o['nodes'] as unknown[] | undefined;
  if (nodes === undefined) return;
  const want = op === 'add_nodes' ? 'object' : 'string';
  if (!nodes.every((n) => typeof n === want && n !== null && !Array.isArray(n)))
    throw new ToolError(
      `operations[${i}].nodes: ${op === 'add_nodes' ? 'node objects' : 'node ids or names'} expected`,
    );
}

/** Runs operations as one edit and says what they did, as `edit_project` does. */
export function runEdit(
  host: AgentHost,
  ops: readonly EditOp[],
  label: string,
  dryRun: boolean,
): ToolResult {
  try {
    const r = editProject(host.store, ops, { label, dryRun, device: host.device() });
    const lines = [
      !r.changed
        ? 'Nothing changed: the project already was like that.'
        : dryRun
          ? 'Dry run: this would work. Nothing was changed.'
          : 'Done (one Undo step; not saved yet).',
    ];
    if (r.changed)
      lines.push(
        `Documents: ${r.changedDocs.map((d) => `${d.name} (${d.id}, ${d.path})`).join('; ')}`,
      );
    if (r.nodes.length > 0) {
      // Nodes are found by name, so a long list of ids only costs the reader.
      lines.push(
        r.nodes.length <= 12
          ? `Added nodes: ${r.nodes.map((n) => `${n.name} = ${n.id}`).join(', ')}`
          : `Added ${r.nodes.length} nodes. Address them by name.`,
      );
      const renamed = r.nodes.filter((n) => n.asked !== undefined);
      if (renamed.length > 0)
        lines.push(
          `Names that were taken: ${renamed
            .slice(0, 40)
            .map((n) => `${n.asked} → ${n.name}`)
            .join(', ')}${renamed.length > 40 ? ` … and ${renamed.length - 40} more` : ''}`,
        );
    }
    // Notes (unused documents) come and go while a design grows; get_problems lists them.
    const problems = r.newProblems.filter((p) => p.severity !== 'info');
    const notes = r.newProblems.length - problems.length;
    if (problems.length > 0)
      lines.push(
        `New problems (${problems.length}); solve them:`,
        ...problems.slice(0, 40).map(problemLine),
      );
    if (notes > 0) lines.push(`${notes} new note${notes === 1 ? '' : 's'}, e.g. unused documents.`);
    lines.push(
      `Project now: ${r.errors} errors, ${r.warnings} warnings${r.solved > 0 ? `; ${r.solved} problems solved` : ''}.`,
    );
    return textResult(lines.join('\n'));
  } catch (e) {
    if (!(e instanceof EditError)) throw e;
    const where =
      e.opIndex === null ? '' : `operations[${e.opIndex}] (${ops[e.opIndex]?.op ?? ''}): `;
    throw new ToolError(
      [
        `Refused, nothing was changed. ${where}${e.message}`,
        ...e.problems.slice(0, 40).map(problemLine),
      ].join('\n'),
    );
  }
}

/** A relative path that stays in the project folder; the platform checks it again. */
export function projectPath(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/');
  if (/^[A-Za-z]:/.test(path) || parts.some((p) => p === '..' || p === ''))
    throw new ToolError('"file" is a path inside the project folder, like import/car.glb');
  return parts.filter((p) => p !== '.').join('/');
}

/** The operations and the label of `edit_project`; throws when an operation is wrong in itself. */
function editOf(args: Record<string, unknown>): { ops: readonly EditOp[]; label: string } {
  const ops = args['operations'] as Record<string, unknown>[];
  ops.forEach(checkOp);
  const label = (args['label'] as string).replace(/\s+/g, ' ').trim().slice(0, 80) || 'Edit';
  return { ops: ops as unknown as EditOp[], label };
}

/** The fix that the arguments of `fix_problem` name; throws when there is none. */
function fixOf(
  store: ProjectStore,
  args: Record<string, unknown>,
): { title: string; command: Command } {
  const problem = store.validate()[(args['number'] as number) - 1];
  if (problem === undefined || problem.code !== args['code'])
    throw new ToolError('The problem list has changed; call get_problems again');
  const fixes = quickFixes(store, problem).flatMap(({ title, command }) =>
    command === undefined ? [] : [{ title, command }],
  );
  const fix = args['fix'] === undefined ? fixes[0] : fixes.find((f) => f.title === args['fix']);
  if (fix === undefined)
    throw new ToolError(
      fixes.length === 0
        ? 'HmiCraft has no automatic fix for this problem; use edit_project'
        : `No such fix. Fixes: ${fixes.map((f) => f.title).join(', ')}`,
    );
  return fix;
}

/** What a call would do to the project, and its label in the history. Throws where the call would. */
export function effectsOfCall(
  host: AgentHost,
  tool: 'edit_project' | 'fix_problem',
  args: Record<string, unknown>,
): { label: string; effects: EditEffects } {
  if (tool === 'fix_problem') {
    const { title, command } = fixOf(host.store, args);
    return { label: title, effects: effectsOfCommand(host.store, command) };
  }
  const { ops, label } = editOf(args);
  return { label, effects: effectsOfEdit(host.store, ops, { label, device: host.device() }) };
}

export const editTools: readonly Tool[] = [
  {
    name: 'edit_project',
    title: 'Edit the project',
    edits: true,
    description: `Changes the project with a list of operations, run in order as one edit: all of them apply or none does, and the user can take the whole edit back with one Undo. The edit is tried on a copy first and refused if the result would not be a valid project. The user sees it at once; it is not saved to disk.

Operations (doc, node and parent take an id or a unique name):
- add_nodes {doc, parent?, index?, nodes}: node trees with type, name, props, children, behaviors, triggers. Default parent: the root. Later children are on top.
- set_props {doc, node, props?, params?, unset?}: change props, or params of an instance; unset removes props (back to the default).
- shift_nodes {doc, nodes, dx?, dy?}: move nodes by px.
- set {doc, node?, path, value} / remove {doc, node?, path}: any other field by JSON Pointer, e.g. /stateGroups/-, /animations/0, /animationLayers, /tokens/color.accent in doc "tokens", /strings/home.title in doc "strings:en-US", or /behaviors and /triggers/- with node.
- move_nodes {doc, nodes, parent, index?}, remove_nodes {doc, nodes}.
- rename {what, doc?, group?, from, to}: follows references.
- create_document {kind, name, id?, folder?, data?}: data holds the other fields (root, params, events, stateGroups, animations, triggers, fields). delete_document {doc}.
- add_locale {locale}, add_theme {theme, copyFrom?}.

Path data with many points: write {"$path": shape} instead of the text, anywhere a string is expected, and it becomes SVG path data. Shapes (a list joins several; angles clockwise from 12 o'clock):
- marks {count, center, radius: [inner, outer], from, to, width?: [inner, outer], twist?, bend?, squash?, skip?}: ticks (stroke) or, with width, blades (fill) on a circle; skip 5 leaves out every fifth. With start, end, height, lean instead of center and radius: on a straight line, standing up from it when it runs to the right (a negative height hangs down).
- dots {count, center, radius, from, to, size}. ring {center, radius: [x, y], width: [sides, top], offset?}: closed ring or crescent. arc {center, radius: [x, y], from, to}: an open curve.
- line {points: [[x, y], …], smooth?, round?, base?}: a chart line, a route with round corners, or with base an area.
Trimming (trimEnd) runs over marks from first to last.`,
    inputSchema: {
      type: 'object',
      properties: {
        label: {
          type: 'string',
          description:
            "What the edit does, in a few words, for the user's history: Add speed gauge",
        },
        operations: {
          type: 'array',
          minItems: 1,
          maxItems: 500,
          items: {
            type: 'object',
            properties: {
              op: { type: 'string', enum: [...EDIT_OPS] },
              doc: { type: 'string' },
              node: { type: 'string' },
              nodes: { type: 'array', description: 'add_nodes: node objects; else ids or names' },
              parent: { type: 'string' },
              index: { type: 'integer', minimum: 0 },
              props: { type: 'object' },
              params: { type: 'object' },
              unset: { type: 'array', items: { type: 'string' } },
              dx: { type: 'number' },
              dy: { type: 'number' },
              path: { type: 'string' },
              value: { description: 'Any JSON value' },
              what: { type: 'string', enum: [...RENAME_WHAT] },
              group: { type: 'string', description: 'rename state: its state group' },
              from: { type: 'string' },
              to: { type: 'string' },
              kind: { type: 'string', enum: ['screen', 'component', 'data', 'scene3d'] },
              name: { type: 'string' },
              id: { type: 'string' },
              folder: { type: 'string' },
              data: { type: 'object' },
              locale: { type: 'string' },
              theme: { type: 'string' },
              copyFrom: { type: 'string' },
            },
            required: ['op'],
            additionalProperties: false,
          },
        },
        dryRun: { type: 'boolean', description: 'Only check the edit' },
      },
      required: ['label', 'operations'],
      additionalProperties: false,
    },
    run: (host, args) => {
      const { ops, label } = editOf(args);
      return runEdit(host, ops, label, args['dryRun'] === true);
    },
  },
  {
    name: 'fix_problem',
    title: 'Fix a problem',
    edits: true,
    description:
      'Runs one of the fixes get_problems lists for a problem. Numbers change after every edit, so use the latest list; "code" makes sure it is still the same problem.',
    inputSchema: {
      type: 'object',
      properties: {
        number: { type: 'integer', minimum: 1, description: 'The # in get_problems' },
        code: { type: 'string', description: 'The code shown with it' },
        fix: { type: 'string', description: 'The fix title. Default: the first.' },
      },
      required: ['number', 'code'],
      additionalProperties: false,
    },
    run: (host, args) => {
      const { store } = host;
      if (store.readOnly) throw new ToolError('The project is read-only');
      const { title, command } = fixOf(store, args);
      store.breakCoalescing();
      store.apply({ label: AGENT_LABEL + title, run: (draft) => command.run(draft) });
      store.breakCoalescing();
      const left = store.validate();
      const n = (s: string) => left.filter((p) => p.severity === s).length;
      return textResult(
        `${title}: done. Project now: ${n('error')} errors, ${n('warning')} warnings.`,
      );
    },
  },
  {
    name: 'undo',
    title: 'Undo',
    edits: true,
    description:
      'Takes back your last edit. Works only while it is the newest change: edits of the user are never undone.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: ({ store }) => {
      const label = store.undoLabel();
      if (label === null) throw new ToolError('There is nothing to undo');
      if (!label.startsWith(AGENT_LABEL))
        throw new ToolError(`The newest change is not yours ("${label}"), so it was left alone`);
      store.undo();
      return textResult(`Undone: ${label.slice(AGENT_LABEL.length)}`);
    },
  },
  {
    name: 'import_asset',
    title: 'Import an asset',
    edits: true,
    description:
      'Adds an image (SVG, PNG, JPEG, WebP), font, 3D model (GLB), environment (HDR) or CSV to the project and returns its asset id. Give "text" for an SVG or CSV you write yourself, or "file" for a file inside the project folder. The file is written to disk at once.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'File name with extension, e.g. battery.svg' },
        text: { type: 'string', description: 'The content of an SVG or CSV file' },
        file: { type: 'string', description: 'Path in the project folder, e.g. import/car.glb' },
      },
      required: ['name'],
      additionalProperties: false,
    },
    run: async (host, args) => {
      if (host.store.readOnly) throw new ToolError('The project is read-only');
      const name = args['name'] as string;
      const { text, file } = args as { text?: string; file?: string };
      if (!/^[^\\/:*?"<>|]+\.[A-Za-z0-9]+$/.test(name))
        throw new ToolError('"name" is a file name with an extension, without folders');
      if ((text === undefined) === (file === undefined))
        throw new ToolError('Give either "text" or "file"');
      if (text !== undefined && !/\.(svg|csv)$/i.test(name))
        throw new ToolError('"text" works for .svg and .csv; use "file" for other formats');
      const bytes =
        text !== undefined
          ? new TextEncoder().encode(text)
          : await host.readProjectFile(projectPath(file!));
      const id = await host.importAsset(name, bytes);
      const doc = host.store.getDoc(id);
      const unread =
        doc?.data['kind'] === 'image' && doc.data['stats'] === undefined
          ? ' Its size could not be read: the file is probably not a valid image. Check it with a screenshot, or undo.'
          : '';
      return textResult(
        `Imported as ${id} (${doc?.path.replace(/\.meta\.json$/, '') ?? name}): ${JSON.stringify((doc?.data as JsonObject | undefined) ?? {})}${unread}`,
      );
    },
  },
  {
    name: 'save_project',
    title: 'Save',
    edits: true,
    description:
      'Writes all unsaved changes to disk, also those the user made. Use it only when the user asks to save.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: async (host) => {
      const n = await host.save();
      return textResult(n === 0 ? 'Nothing to save' : `Saved ${n} file${n === 1 ? '' : 's'}`);
    },
  },
];
