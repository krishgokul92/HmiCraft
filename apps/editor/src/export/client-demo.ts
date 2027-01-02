/**
 * The client demo as one HTML file (07 § 7.25): the web export (08 § 8.6) with the panel of
 * buttons, every file inside the page. It opens with a double click, asks the network for
 * nothing (its content policy does not even allow it) and needs no installation.
 */
import { demoField, demoProblem, type ClientDemoList, type ProjectStore } from '@hmicraft/model';
import { escapeHtml, FILE_ATTRIBUTE, type DemoControl, type DemoList } from '@hmicraft/player';

import { pageSteps, stepTargets } from '../client-demo/steps';
import { buildWebExport, type ExportFile, type ExportInput } from './web-export';

/** What the page may do: run itself. Blobs are the files it holds. */
const POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'unsafe-inline'",
  'img-src blob: data:',
  'font-src blob: data:',
  'connect-src blob: data:',
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/** What the list does not say: the client's logo as a data URL, and when the demo is made. */
export interface DemoExtras {
  logo?: string | null;
  made?: Date;
}

/** The list as the page gets it, without controls that do not work in the project any more. */
export function demoList(
  store: ProjectStore,
  demo: ClientDemoList,
  { logo, made }: DemoExtras = {},
): DemoList {
  const project = store.listDocs('project')[0];
  const name = project?.data['name'];
  const all = demo.groups.flatMap((g) => g.controls);
  const targets = stepTargets(all);
  const keys = new Map(all.flatMap((c) => (c.kind === 'key' ? [[c.key, c.name] as const] : [])));
  const groups = demo.groups
    .map((g) => ({
      name: g.name,
      controls: g.controls
        .filter((c) => c.off !== true && demoProblem(store, c) === null)
        .map(({ off: _, ...c }): DemoControl => {
          if (c.kind === 'case') return { ...c, steps: pageSteps(store, c.steps, targets, keys) };
          const field = 'path' in c ? demoField(store, c.path) : null;
          return field === null || field.writable ? c : { ...c, hold: true };
        }),
    }))
    .filter((g) => g.controls.length > 0);
  const cases = groups.some((g) => g.controls.some((c) => c.kind === 'case'));
  return {
    title: demo.title ?? (typeof name === 'string' ? name : 'Prototype'),
    ...(demo.client === undefined ? {} : { client: demo.client }),
    ...(logo ? { logo } : {}),
    ...(demo.checklist === false || !cases
      ? {}
      : {
          checklist: {
            project: project?.id ?? '',
            ...(made === undefined ? {} : { made: made.toISOString() }),
          },
        }),
    groups,
  };
}

const CHUNK = 0x8000;

function base64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK)
    parts.push(String.fromCharCode(...bytes.subarray(i, i + CHUNK)));
  return btoa(parts.join(''));
}

async function packed(bytes: Uint8Array): Promise<string> {
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new CompressionStream('gzip'));
  return base64(new Uint8Array(await new Response(stream).arrayBuffer()));
}

/** A script that can stand inside `<script>`: no text in it ends the element or hides its end. */
export const inlineScript = (code: string): string => code.replace(/<(?=\/script|!--)/gi, '\\x3C');

/** The script element of the player's page. */
const PLAYER_SCRIPT = /<script\b[^>]*\bsrc="(?:\.\/)?(player\/[^"]+\.js)"[^>]*>\s*<\/script>/;

/** The page. `input.demo` is the list. */
export async function buildClientDemo(input: ExportInput & { demo: DemoList }): Promise<string> {
  const files = await buildWebExport({
    ...input,
    options: { ...input.options, badge: false, dataFeeds: false },
  });
  const bytesOf = async (f: ExportFile): Promise<Uint8Array> =>
    f.kind === 'text'
      ? new TextEncoder().encode(f.text)
      : f.kind === 'bytes'
        ? f.bytes
        : input.readFile(f.from);
  const index = files.find((f) => f.path === 'index.html');
  const html = index?.kind === 'text' ? index.text : '';
  const src = PLAYER_SCRIPT.exec(html)?.[1];
  const script = files.find((f) => f.path === src);
  if (script === undefined) throw new Error('The player script is missing from this editor build');

  const parts: string[] = [];
  for (const f of files) {
    if (f === index || f === script || f.path === 'README.txt') continue;
    parts.push(
      `<script type="text/plain" ${FILE_ATTRIBUTE}="${escapeHtml(f.path)}">${await packed(await bytesOf(f))}</script>`,
    );
  }
  const code = inlineScript(new TextDecoder().decode(await bytesOf(script)));
  const policy = `<meta http-equiv="Content-Security-Policy" content="${POLICY}" />`;
  return html
    .replace(/<head>(\s*<meta charset="[^"]*"\s*\/?>)?/i, (m) => `${m}\n    ${policy}`)
    .replace(
      /<head>([\s\S]*?)<\/head>/,
      (_m, head: string) => `<head>${head.replace(PLAYER_SCRIPT, '').trimEnd()}\n  </head>`,
    )
    .replace(
      /<body[^>]*>[\s\S]*<\/body>/,
      () =>
        `<body style="margin: 0; background: #000">\n${parts.join('\n')}\n<script type="module">${code}</script>\n  </body>`,
    );
}
