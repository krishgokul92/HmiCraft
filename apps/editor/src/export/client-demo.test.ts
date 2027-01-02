// @vitest-environment node
/** 07 § 7.25: the client demo as one HTML file. */
import { gunzipSync } from 'node:zlib';

import { FILE_ATTRIBUTE, parseConfig } from '@hmicraft/player';
import type { ClientDemoList } from '@hmicraft/model';
import { describe, expect, it } from 'vitest';

import { DRIVE_DEMO_ROOT } from '../platform/drive-demo';
import { buildClientDemo, demoList, inlineScript } from './client-demo';
import { demoPlatform, demoStore, fakePlayerWeb } from './test-fixtures';
import { defaultExportOptions } from './web-export';

const DEMO: ClientDemoList = {
  groups: [
    {
      name: 'Car',
      controls: [
        { kind: 'number', name: 'Speed', path: 'data.vehicle.speed', min: 0, max: 240 },
        { kind: 'switch', name: 'Doors', path: 'data.vehicle.doorsOpen' },
        { kind: 'switch', name: 'Left out', off: true, path: 'data.vehicle.doorsOpen' },
        { kind: 'switch', name: 'Gone', path: 'data.vehicle.nothing' },
        {
          kind: 'case',
          id: 'case1',
          name: 'Go',
          steps: [
            { do: 'set', path: 'data.vehicle.speed', value: 80, overMs: 2000 },
            { do: 'wait', ms: 500 },
            { do: 'set', path: 'data.vehicle.doorsOpen', value: true },
            { do: 'set', path: 'theme', value: 'day' },
          ],
        },
      ],
    },
    { name: 'Empty', controls: [{ kind: 'start', off: true, name: 'Again' }] },
  ],
};

async function page(script = 'export {};\n'): Promise<string> {
  const store = demoStore();
  const platform = demoPlatform();
  return buildClientDemo({
    store,
    projectRoot: DRIVE_DEMO_ROOT,
    options: { ...defaultExportOptions(store), startScreen: 'scr_shell', dataFeeds: true },
    playerWeb: fakePlayerWeb().map((f) =>
      f.path.endsWith('.js') ? { ...f, bytes: new TextEncoder().encode(script) } : f,
    ),
    readFile: (p) => platform.fs.readBinary(p),
    demo: demoList(store, DEMO),
  });
}

const config = (html: string) =>
  parseConfig(/<script id="hmicraft-config"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1]);

describe('07.25 client demo file', () => {
  it('the list: what is ticked and works, and which values are held', () => {
    const list = demoList(demoStore(), DEMO);
    expect(list.title).toBe('Drive Demo');
    expect(list.groups).toEqual([
      {
        name: 'Car',
        controls: [
          // A wave: only a held value stays.
          {
            kind: 'number',
            name: 'Speed',
            path: 'data.vehicle.speed',
            min: 0,
            max: 240,
            hold: true,
          },
          { kind: 'switch', name: 'Doors', path: 'data.vehicle.doorsOpen' },
          {
            kind: 'case',
            id: 'case1',
            name: 'Go',
            // What the client reads while it runs, in the words of the list.
            steps: [
              {
                do: 'set',
                path: 'data.vehicle.speed',
                value: 80,
                overMs: 2000,
                hold: true,
                label: 'Speed 80',
              },
              { do: 'wait', ms: 500 },
              { do: 'set', path: 'data.vehicle.doorsOpen', value: true, label: 'Doors on' },
              { do: 'set', path: 'theme', value: 'day', label: 'Theme day' },
            ],
          },
        ],
      },
    ]);
  });

  it('the client, the logo, and the checklist with the day it was made', () => {
    const store = demoStore();
    const made = new Date('2027-01-02T10:00:00Z');
    const project = store.listDocs('project')[0]!.id;
    const logo = 'data:image/png;base64,AA';
    expect(demoList(store, { ...DEMO, client: 'Northfield' }, { logo, made })).toMatchObject({
      client: 'Northfield',
      logo,
      checklist: { project, made: '2027-01-02T10:00:00.000Z' },
    });
    expect(demoList(store, { ...DEMO, checklist: false })).not.toHaveProperty('checklist');
    // Nothing to check.
    const plain = { groups: [{ name: 'Car', controls: [DEMO.groups[0]!.controls[0]!] }] };
    expect(demoList(store, plain)).not.toHaveProperty('checklist');
  });

  it('holds every file, refers to none, and may not reach the network', async () => {
    const html = await page();
    const files = new Map(
      [...html.matchAll(new RegExp(`${FILE_ATTRIBUTE}="([^"]+)">([^<]*)<`, 'g'))].map((m) => [
        m[1]!,
        gunzipSync(Buffer.from(m[2]!, 'base64')),
      ]),
    );
    expect([...files.keys()].filter((p) => !p.startsWith('assets/'))).toEqual([
      'THIRD_PARTY_NOTICES.txt',
      'bundle.json',
      'player/InterVariable-Ff1.woff2',
      'player/artz_editor-Ee1.wasm',
      'player/artz_logic-Ll1.wasm',
    ]);
    const bundle = JSON.parse(files.get('bundle.json')!.toString()) as {
      format: string;
      assets: { url: string }[];
    };
    expect(bundle.format).toBe('hmicraft.bundle');
    for (const a of bundle.assets) expect(files.has(a.url)).toBe(true);
    expect(html).not.toMatch(/\b(src|href)=/);
    const policy = /Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? '';
    expect(policy).toContain("default-src 'none'");
    expect(policy).not.toMatch(/https?:|\*|'unsafe-eval'/);
    // No feed either, whatever the options say.
    expect(config(html)).toMatchObject({
      mode: 'static',
      startScreen: 'scr_shell',
      dataFeeds: false,
      badge: false,
      demo: { title: 'Drive Demo' },
    });
  });

  it('is the same file again for the same project', async () => {
    expect(await page()).toBe(await page());
  });

  it('a script with the end of an element in a text does not end the page’s script', async () => {
    const script = 'const a = "</script><!-- $& ";\n';
    const html = await page(script);
    const code = /<script type="module">([\s\S]*?)<\/script>/.exec(html)?.[1];
    expect(code).toBe(inlineScript(script));
    expect(code).toContain('$&');
    expect(new Function(`${code}; return a;`)()).toBe('</script><!-- $& ');
  });
});
