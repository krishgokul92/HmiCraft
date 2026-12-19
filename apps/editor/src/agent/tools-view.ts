/** Tools that show the project: pictures, Play runs, pointing the user at something (11 § 11.5). */
import { isJsonObject, type JsonObject, type JsonValue } from '@hmicraft/model';
import type { DeviceProfile } from '@hmicraft/schema';

import { resolveDoc, resolveNode } from './edits';
import type { ArgSchema } from './json-args';
import {
  MAX_PLAY_MS,
  PLAY_STEPS,
  describeStates,
  runPlay,
  takeShot,
  type AgentImage,
  type PlayStep,
} from './render';
import {
  ToolError,
  nameOf,
  textResult,
  type AgentHost,
  type Tool,
  type ToolContent,
} from './tool-types';

/** Pictures one Play run may take. */
const MAX_PICTURES = 6;

/** Arguments that choose how a picture looks. */
export const LOOK: Record<string, ArgSchema> = {
  theme: { type: 'string', description: 'Default: the project default' },
  locale: { type: 'string', description: 'Default: the project default' },
  device: { type: 'string', description: 'Device profile id or name. Default: the active one.' },
};

function deviceOf(host: AgentHost, ref: unknown): { device?: DeviceProfile } {
  if (ref === undefined) return {};
  const list = host.store.listDocs('project')[0]?.data['deviceProfiles'];
  const all = (Array.isArray(list) ? list : []) as unknown as DeviceProfile[];
  const device = all.find((d) => d.id === ref || d.name === ref);
  if (device === undefined)
    throw new ToolError(
      `No device profile "${String(ref)}". Profiles: ${all.map((d) => `${d.id} (${d.name})`).join(', ')}`,
    );
  return { device };
}

/** Theme, locale and device, checked: the player would silently fall back for unknown ones. */
export function lookOf(
  host: AgentHost,
  args: Record<string, unknown>,
): { theme?: string; locale?: string; device?: DeviceProfile } {
  const project = (host.store.listDocs('project')[0]?.data ?? {}) as JsonObject;
  const pick = (key: 'theme' | 'locale', listKey: 'themes' | 'locales'): string | undefined => {
    const v = args[key];
    if (v === undefined) return undefined;
    const list = project[listKey];
    if (!Array.isArray(list) || !list.includes(v as string))
      throw new ToolError(
        `No ${key} "${String(v)}". The project has ${JSON.stringify(list ?? [])}`,
      );
    return v as string;
  };
  const theme = pick('theme', 'themes');
  const locale = pick('locale', 'locales');
  return {
    ...(theme !== undefined ? { theme } : {}),
    ...(locale !== undefined ? { locale } : {}),
    ...deviceOf(host, args['device']),
  };
}

export const imageContent = (i: AgentImage): ToolContent => ({
  type: 'image',
  data: i.base64,
  mimeType: i.mime,
});

const POINT = 'a node (name, id, "instance/inner", "list[2]/title") or [x, y] in px';

const NEEDS: Record<PlayStep['do'], readonly string[]> = {
  wait: ['ms'],
  tap: ['at'],
  drag: ['from', 'to'],
  key: ['key'],
  set_data: ['path', 'value'],
  theme: ['theme'],
  locale: ['locale'],
  read: [],
  screenshot: [],
};

function checkStep(s: Record<string, unknown>, i: number): void {
  const kind = s['do'] as PlayStep['do'];
  for (const key of NEEDS[kind])
    if (s[key] === undefined) throw new ToolError(`steps[${i}]: "${kind}" needs "${key}"`);
  for (const key of ['at', 'from', 'to']) {
    const v = s[key];
    const point =
      Array.isArray(v) &&
      v.length === 2 &&
      v.every((n) => typeof n === 'number' && Number.isFinite(n));
    if (v !== undefined && typeof v !== 'string' && !point)
      throw new ToolError(`steps[${i}].${key}: expected ${POINT}`);
  }
}

export const viewTools: readonly Tool[] = [
  {
    name: 'screenshot',
    title: 'Screenshot',
    description:
      'A picture of a screen, component or 3D scene as designed, drawn by the same engine as the editor. Choose the theme, locale, states and data values to show, without changing the project. Give "node" to see one part enlarged.',
    inputSchema: {
      type: 'object',
      properties: {
        doc: { type: 'string', description: 'Screen, component or scene. Default: the open one.' },
        node: { type: 'string', description: 'Zoom in on this node' },
        region: {
          type: 'array',
          items: { type: 'number' },
          minItems: 4,
          maxItems: 4,
          description: 'Zoom in on [x, y, width, height], design px',
        },
        states: {
          type: 'object',
          additionalProperties: { type: 'string' },
          description: 'State group → state, e.g. {"speedMode": "warning"}',
        },
        data: {
          type: 'object',
          description: 'Values to show, e.g. {"data.vehicle.speed": 180}',
        },
        animation: {
          type: 'object',
          properties: { name: { type: 'string' }, atMs: { type: 'number', minimum: 0 } },
          required: ['name', 'atMs'],
          additionalProperties: false,
          description: 'Show an animation at this time',
        },
        ...LOOK,
        more: {
          type: 'array',
          maxItems: 3,
          description:
            'More pictures of the same place with other values, e.g. every drive mode in one call: [{"data": {"data.ui.mode": "sport"}}]. What is not given is as in the first picture.',
          items: {
            type: 'object',
            properties: { states: { type: 'object' }, data: { type: 'object' }, ...LOOK },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
    run: async (host, args) => {
      const ref = (args['doc'] as string | undefined) ?? host.view().activeDocId;
      if (ref === null) throw new ToolError('No document is open; give "doc"');
      const doc = resolveDoc(host.store, ref);
      const region = args['region'] as [number, number, number, number] | undefined;
      if (region !== undefined && !(region[2] > 0 && region[3] > 0))
        throw new ToolError('"region" needs a width and a height above 0');
      const r = (n: number) => Math.round(n * 10) / 10;
      const content: ToolContent[] = [];
      const more = (args['more'] as Record<string, unknown>[] | undefined) ?? [];
      for (const look of [{}, ...more]) {
        const a: Record<string, unknown> = { ...args, ...look };
        for (const key of ['states', 'data'])
          if (args[key] !== undefined || (look as Record<string, unknown>)[key] !== undefined)
            a[key] = {
              ...(args[key] as object),
              ...((look as Record<string, unknown>)[key] as object),
            };
        const { area, image, warnings } = await takeShot(host, {
          docId: doc.id,
          ...lookOf(host, a),
          ...(a['node'] !== undefined ? { nodeId: resolveNode(doc, a['node'] as string) } : {}),
          ...(region !== undefined
            ? { region: { x: region[0], y: region[1], width: region[2], height: region[3] } }
            : {}),
          ...(a['states'] !== undefined ? { states: a['states'] as Record<string, string> } : {}),
          ...(a['data'] !== undefined ? { data: a['data'] as Record<string, JsonValue> } : {}),
          ...(a['animation'] !== undefined
            ? { animation: a['animation'] as { name: string; atMs: number } }
            : {}),
        });
        const lines = [
          `${nameOf(doc.data as JsonObject) || doc.id}${more.length > 0 ? ` ${JSON.stringify(look)}` : ''}: shows x ${r(area.x)}, y ${r(area.y)}, width ${r(area.width)}, height ${r(area.height)} (design px) as ${image.width}×${image.height}`,
          ...warnings.slice(0, 20),
        ];
        content.push(imageContent(image), { type: 'text', text: lines.join('\n') });
      }
      return { content };
    },
  },
  {
    name: 'play',
    title: 'Play',
    description: `Runs the prototype from a screen on its own, follows the steps and reports the screens, states, overlays, values and console at the end. Time is virtual: waiting costs almost nothing, at most ${MAX_PLAY_MS / 1000} s per run. Every run starts fresh. The user's own Play tab is not touched.`,
    inputSchema: {
      type: 'object',
      properties: {
        screen: { type: 'string', description: 'Default: the start screen' },
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: 100,
          items: {
            type: 'object',
            properties: {
              do: { type: 'string', enum: [...PLAY_STEPS] },
              ms: { type: 'number', minimum: 0, description: 'wait, drag: duration' },
              at: { description: `tap: ${POINT}` },
              holdMs: { type: 'number', minimum: 0, description: 'tap: how long to press' },
              from: { description: 'drag: start, like "at"' },
              to: { description: 'drag: end, like "at"' },
              key: { type: 'string', description: 'key: e.g. Enter, Escape, ArrowDown' },
              path: { type: 'string', description: 'set_data: e.g. data.vehicle.speed' },
              value: { description: 'set_data: the value; null releases the data again' },
              theme: { type: 'string' },
              locale: { type: 'string' },
              nodes: {
                type: 'array',
                items: { type: 'string' },
                description:
                  'read: displayed props, e.g. "speed.text", or "speed" for its place and states',
              },
              data: { type: 'array', items: { type: 'string' }, description: 'read: data paths' },
              caption: { type: 'string', description: 'screenshot: a label' },
            },
            required: ['do'],
            additionalProperties: false,
          },
        },
        ...LOOK,
      },
      required: ['steps'],
      additionalProperties: false,
    },
    run: async (host, args) => {
      const steps = args['steps'] as Record<string, unknown>[];
      steps.forEach(checkStep);
      if (steps.filter((s) => s['do'] === 'screenshot').length > MAX_PICTURES)
        throw new ToolError(`At most ${MAX_PICTURES} screenshots per run`);
      let screenId: string | undefined;
      if (args['screen'] !== undefined) {
        const doc = resolveDoc(host.store, args['screen'] as string);
        if (doc.kind !== 'screen') throw new ToolError(`${doc.id} is not a screen`);
        screenId = doc.id;
      }
      const report = await runPlay(host, {
        steps: steps as unknown as PlayStep[],
        ...lookOf(host, args),
        ...(screenId !== undefined ? { screenId } : {}),
      });
      const s = report.snapshot;
      const lines = [
        `Ran ${report.t} ms.`,
        ...report.notes,
        ...(report.failed !== undefined
          ? [`Stopped at steps[${report.failed.step}]: ${report.failed.message}`]
          : []),
        `Screens: ${s.navigators.map((n) => `${n.host}: ${n.stack.join(' > ')}`).join('; ')}`,
      ];
      if (s.overlays.length > 0)
        lines.push(`Overlays: ${s.overlays.map((o) => `${o.id} (${o.component})`).join(', ')}`);
      lines.push(...describeStates(host.store, s));
      lines.push(
        report.logs.length === 0
          ? 'Console: empty'
          : `Console:\n${report.logs.slice(-60).join('\n')}`,
      );
      return {
        ...(report.failed !== undefined ? { isError: true } : {}),
        content: [
          ...report.images.flatMap((i): ToolContent[] => [
            { type: 'text', text: i.caption ?? 'Picture' },
            imageContent(i),
          ]),
          ...textResult(lines.join('\n')).content,
        ],
      };
    },
  },
  {
    name: 'show_to_user',
    title: 'Show to the user',
    description:
      "Opens a document in the user's editor and selects nodes in it, to point at something you made or ask about.",
    inputSchema: {
      type: 'object',
      properties: {
        doc: { type: 'string' },
        nodes: { type: 'array', items: { type: 'string' } },
      },
      required: ['doc'],
      additionalProperties: false,
    },
    run: (host, args) => {
      const doc = resolveDoc(host.store, args['doc'] as string);
      if (!isJsonObject(doc.data['root']))
        throw new ToolError(`${doc.id} cannot be opened; give a screen, component or 3D scene`);
      const nodes = ((args['nodes'] as string[] | undefined) ?? []).map((n) => resolveNode(doc, n));
      host.show(doc.id, nodes);
      return textResult(
        `The user now sees ${nameOf(doc.data as JsonObject) || doc.id}${nodes.length > 0 ? ` with ${nodes.join(', ')} selected` : ''}`,
      );
    },
  },
];
