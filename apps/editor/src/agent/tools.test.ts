/** 11 § 11.3 and § 11.5: the agent's tools: arguments, access, results and Play runs. */
import type { JsonObject } from '@hmicraft/model';
import { describe, expect, it } from 'vitest';

import { INSTRUCTIONS } from './mcp';
import { withDesignValues } from './render';
import { fakeCanvas, setupTools as setup, templateStore, testHost } from './test-host';
import { TOOLS } from './tools';

const cluster = () => testHost(templateStore('cluster'));

describe('11.3 tools', () => {
  it('have names, titles and schemas the protocol accepts', () => {
    for (const t of TOOLS) {
      expect(t.name).toMatch(/^[a-z_]{1,64}$/);
      expect(t.inputSchema.type).toBe('object');
      expect(t.inputSchema.additionalProperties).toBe(false);
      // Claude Code cuts longer ones.
      expect(t.description.length).toBeLessThan(4096);
    }
    expect(INSTRUCTIONS.length).toBeLessThan(4096);
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
  });

  it('get_project lists documents, data, tokens, assets and the selection', async () => {
    const { host, call } = setup();
    const home = host.store.listDocs('screen').find((d) => d.data['name'] === 'Home')!;
    host.current = { activeDocId: home.id, selection: [] };
    const { text } = await call('get_project');
    expect(text).toContain('1920×1080');
    expect(text).toContain(`${home.id} Home · screens/home.screen.json`);
    expect(text).toContain('data.vehicle.speed');
    expect(text).toContain('color.accent (color)');
    expect(text).toContain('selected: nothing');
    expect(text).toContain('assets/models/car.glb');
  });

  it('read_document gives JSON, a node, or an outline', async () => {
    const { call } = setup();
    expect((await call('read_document', { doc: 'Home' })).text).toContain('"stateGroups"');
    const node = await call('read_document', { doc: 'Home', node: 'gauge' });
    expect(JSON.parse(node.text.split('\n').slice(1).join('\n'))).toMatchObject({ name: 'gauge' });
    const outline = await call('read_document', { doc: 'Home', outline: true, depth: 1 });
    expect(outline.text).toMatch(/\n {2}n_\w+ \w+ gauge/);
    expect((await call('read_document', { doc: 'Nope' })).text).toBe('No document "Nope"');
  });

  it('describe_node lists props with defaults and allowed values', async () => {
    const { call } = setup();
    const { text } = await call('describe_node', { type: 'arc' });
    expect(text).toContain('endAngle: number');
    expect(text).toContain('cap: ');
    expect(text).toContain('pressable');
  });

  it('find_in_project finds uses', async () => {
    const { call } = setup();
    const { text } = await call('find_in_project', { text: 'data.vehicle.speed', kind: 'screen' });
    expect(text).toContain('/root/children/');
    expect((await call('find_in_project', { text: 'zzz-nothing' })).text).toContain('Nothing');
  });

  it('checks arguments before running', async () => {
    const { call, host } = setup();
    const op = (o: object) => ({ label: 'x', operations: [o] });
    for (const [args, message] of [
      [{}, 'label: required'],
      [{ label: 'x', operations: [] }, 'at least 1 item'],
      [op({ op: 'explode' }), 'expected one of'],
      [op({ op: 'set_props', doc: 'Home' }), 'needs "node"'],
      [op({ op: 'add_locale', locale: 'fr-FR', doc: 'a' }), 'does not take'],
      [op({ op: 'add_nodes', doc: 'Home', nodes: ['a'] }), 'node objects'],
      [{ ...op({ op: 'delete_document', doc: 'Home' }), more: 1 }, 'unknown argument'],
    ] as const) {
      const r = await call('edit_project', args);
      expect(r.ok).toBe(false);
      expect(r.text).toContain(message);
    }
    expect(host.store.canUndo()).toBe(false);
  });

  it('edits, reports new problems, fixes them, and undoes only its own edits', async () => {
    const { call, host } = setup(cluster());
    const screen = host.store.listDocs('screen')[0]!.id;
    const title = { type: 'text', name: 'title', props: { text: { $t: 'a.b' } } };
    const r = await call('edit_project', {
      label: 'Add a title',
      operations: [{ op: 'add_nodes', doc: screen, nodes: [title] }],
    });
    expect(r.text).toContain('title = n_');
    expect(r.text).toContain('New problems');
    const problems = await call('get_problems', { severity: 'warning' });
    const line = problems.text
      .split('\n')
      .find((l) => l.includes('Create missing translation key'))!;
    const [, number, code] = /^#(\d+) \w+ (\S+)/.exec(line)!;
    const fix = { number: Number(number), code };
    expect((await call('fix_problem', { ...fix, code: 'other' })).ok).toBe(false);
    expect((await call('fix_problem', fix)).ok).toBe(true);
    expect(host.store.undoLabel()).toBe('Claude: Create missing translation key');
    expect((await call('undo')).ok).toBe(true);
    host.store.apply({
      label: 'Mine',
      run: (d) => void ((d.doc(screen)!['root'] as JsonObject)['props'] = { opacity: 0.5 }),
    });
    const refused = await call('undo');
    expect(refused.ok).toBe(false);
    expect(refused.text).toContain('not yours');
  });

  it('with "Look only", edit tools are refused', async () => {
    const { call, host } = setup(testHost(), 'look');
    expect((await call('get_project')).ok).toBe(true);
    for (const t of TOOLS.filter((x) => x.edits === true)) {
      const r = await call(t.name, {});
      expect(r.ok).toBe(false);
      expect(r.text).toContain('look only');
    }
    expect(host.store.canUndo()).toBe(false);
    expect(host.saved).toBe(0);
  });

  it('without a project, says so', async () => {
    const { call } = setup(null);
    expect((await call('get_project')).text).toContain('No project is open');
  });

  it('runs calls in order and records them', async () => {
    const { call, activity, host } = setup(cluster());
    const doc = host.store.listDocs('screen')[0]!.id;
    const edit = (label: string, op: object) =>
      call('edit_project', { label, operations: [{ doc, ...op }] });
    await Promise.all([
      edit('One', { op: 'add_nodes', nodes: [{ type: 'rect', id: 'n_one' }] }),
      edit('Two', { op: 'set_props', node: 'n_one', props: { width: 5 } }),
      call('read_document', { doc: 'Missing' }),
    ]);
    expect(activity.map((a) => [a.detail, a.ok, a.changed])).toEqual([
      ['One', true, true],
      ['Two', true, true],
      ['No document "Missing"', false, false],
    ]);
  });

  it('imports text and project files, and nothing outside the project', async () => {
    const { call, host } = setup();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"/>';
    const imported = async (args: object) => await call('import_asset', args);
    expect((await imported({ name: 'bolt.svg', text: svg })).text).toContain('ast_imported');
    host.files.set('import/car.glb', new Uint8Array([1]));
    expect((await imported({ name: 'car.glb', file: './import/car.glb' })).ok).toBe(true);
    expect(host.imported.map((i) => i.name)).toEqual(['bolt.svg', 'car.glb']);
    for (const file of ['../a.png', 'C:/a.png', '/etc/a.png', 'a\\..\\..\\b.png', ''])
      expect((await imported({ name: 'x.png', file })).text).toContain('inside the project folder');
    for (const name of ['../x.svg', 'a/b.svg', 'noextension'])
      expect((await imported({ name, text: svg })).ok).toBe(false);
    expect((await imported({ name: 'x.png', text: 'no' })).ok).toBe(false);
    expect(host.imported).toHaveLength(2);
  });

  it('shows documents to the user', async () => {
    const { call, host } = setup();
    await call('show_to_user', { doc: 'Home', nodes: ['gauge'] });
    expect(host.shown).toHaveLength(1);
    expect(host.shown[0]!.nodeIds[0]).toMatch(/^n_/);
    expect((await call('show_to_user', { doc: 'tokens' })).ok).toBe(false);
  });
});

describe('11.5 Play runs', () => {
  it('sets data, waits, reads values and reports states', async () => {
    const { call } = setup();
    const r = await call('play', {
      screen: 'Home',
      steps: [
        { do: 'set_data', path: 'data.vehicle.speed', value: 200 },
        { do: 'wait', ms: 1000 },
        { do: 'read', nodes: ['gauge.opacity', 'gauge'], data: ['data.vehicle.speed'] },
      ],
    });
    expect(r.text).toContain('speedMode = warning');
    expect(r.text).toContain('data.vehicle.speed = 200');
    expect(r.text).toContain('gauge.opacity = 1');
    expect(r.text).toMatch(/gauge: x \d+, y \d+, width \d+/);
  });

  it('lists the states of component instances by name, and only the first dozen', async () => {
    const { call } = setup();
    const created = await call('edit_project', {
      operations: [
        {
          op: 'create_document',
          kind: 'component',
          id: 'cmp_lamp',
          name: 'Lamp',
          data: {
            stateGroups: [
              {
                name: 'tone',
                initial: 'off',
                states: [
                  { name: 'off', overrides: [] },
                  { name: 'on', overrides: [] },
                ],
                auto: [{ when: 'data.vehicle.speed > 100', state: 'on' }],
                autoElse: 'off',
              },
            ],
          },
        },
        {
          op: 'create_document',
          kind: 'screen',
          id: 'scr_lamps',
          name: 'Lamps',
          data: {
            root: {
              children: Array.from({ length: 15 }, () => ({
                type: 'instance',
                name: 'lamp',
                component: 'cmp_lamp',
              })),
            },
          },
        },
      ],
      label: 'Lamps',
    });
    expect(created.ok, created.text).toBe(true);
    const r = await call('play', {
      screen: 'Lamps',
      steps: [
        { do: 'set_data', path: 'data.vehicle.speed', value: 120 },
        { do: 'wait', ms: 200 },
        { do: 'read', nodes: ['lamp_15'] },
      ],
    });
    expect(r.text).toContain('States of component instances: lamp: tone = on; lamp_2: tone = on');
    expect(r.text).toContain('lamp_12: tone = on; and 3 more');
    expect(r.text).toMatch(/lamp_15: x .* on screen; states: tone = on/);
    expect(r.text).not.toMatch(/n_[A-Za-z0-9]{10}/);
  });

  it('taps by name, by point and by a path into an instance', async () => {
    const { call } = setup();
    const tap = (at: unknown) =>
      call('play', {
        screen: 'Home',
        steps: [
          { do: 'wait', ms: 1500 },
          { do: 'tap', at },
          { do: 'wait', ms: 500 },
        ],
      });
    const pressed = await tap('themeButton');
    expect(pressed.ok).toBe(true);
    expect(pressed.text).toMatch(
      /tap at \d+[\d.]*, \d+[\d.]*: on .*themeButton.*; ran "click" of /,
    );
    expect((await tap('themeButton/root')).ok).toBe(true);
    expect((await tap([1, 1])).text).toContain('Screens: root: ');
    // A step that cannot run ends the run; what was seen before it is kept.
    const missed = await call('play', {
      screen: 'Home',
      steps: [
        { do: 'read', nodes: ['themeButton'] },
        { do: 'tap', at: 'nobody' },
        { do: 'read', data: ['data.vehicle.speed'] },
      ],
    });
    expect(missed.ok).toBe(false);
    expect(missed.text).toMatch(/themeButton: x .* on screen/);
    expect(missed.text).toMatch(/Stopped at steps\[1\]: No node "nobody".*Nodes there: .*gauge/);
    expect(missed.text).not.toContain('data.vehicle.speed =');
  });

  it('draws only what is looked at', async () => {
    fakeCanvas();
    const { host, call } = setup();
    let drawn = 0;
    const { createBackend } = host!.deps;
    host!.deps.createBackend = async (options) => {
      const backend = await createBackend(options);
      const render = backend.render.bind(backend);
      backend.render = (frame) => {
        drawn++;
        return render(frame);
      };
      return backend;
    };
    const steps = [{ do: 'wait', ms: 3000 }, { do: 'screenshot' }];
    expect((await call('play', { screen: 'Home', steps })).ok).toBe(true);
    // 180 frames passed.
    expect(drawn).toBeLessThan(12);
  });

  it('takes several pictures of one place in one call', async () => {
    fakeCanvas();
    const { call } = setup();
    const r = await call('screenshot', {
      doc: 'Home',
      region: [100, 50, 300, 200],
      data: { 'data.vehicle.speed': 10 },
      more: [{ data: { 'data.vehicle.speed': 120 } }, { theme: 'night' }],
    });
    expect(r.ok, r.text).toBe(true);
    expect(r.text.match(/shows x 100, y 50, width 300, height 200/g)).toHaveLength(3);
    expect(r.text).toContain('{"theme":"night"}');
    expect((await call('screenshot', { doc: 'Home', region: [0, 0, 0, 5] })).text).toContain(
      'above 0',
    );
  });

  it('checks steps and limits', async () => {
    const { call } = setup();
    const play = async (steps: unknown, more: object = {}) =>
      (await call('play', { steps, ...more })).text;
    const wait = [{ do: 'wait', ms: 1 }];
    expect(await play([{ do: 'tap' }])).toContain('needs "at"');
    expect(await play([{ do: 'tap', at: [1] }])).toContain('steps[0].at');
    expect(await play([{ do: 'wait', ms: 1e9 }])).toContain('one run can take');
    expect(await play(Array.from({ length: 7 }, () => ({ do: 'screenshot' })))).toContain(
      'At most 6',
    );
    expect(await play(wait, { theme: 'pink' })).toContain('No theme');
    expect(await play(wait, { device: 'watch' })).toContain('No device profile');
    expect(await play(wait, { screen: 'Button' })).toContain('not a screen');
  });

  it('design values for pictures change a copy of the data', () => {
    const inner = { kind: 'object', fields: { a: { kind: 'value' } } };
    const bundle = { documents: [{ format: 'hmicraft.data', name: 'v', fields: { o: inner } }] };
    const next = withDesignValues(bundle, { 'data.v.o.a': 3 });
    expect(next.documents[0]).toMatchObject({
      fields: { o: { fields: { a: { designValue: 3 } } } },
    });
    expect(JSON.stringify(bundle)).not.toContain('designValue');
    expect(() => withDesignValues(bundle, { 'data.v.x': 1 })).toThrow('not a data field');
    expect(() => withDesignValues(bundle, { 'data.v': 1 })).toThrow('not a data field');
  });
});
