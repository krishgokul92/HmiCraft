/** Node-rename refactoring (01 § 1.6 P1, 06 § 6.4 `nodes.<name>`). */
import { describe, expect, it } from 'vitest';

import { renameNode } from './commands';
import { renameNodeInExpression } from './expr-rewrite';
import { previewNodeRename } from './node-rename';
import { renameDuplicateFix } from './quick-fixes';
import { loadProject } from './store';
import { baseProjectFiles, screenFile } from './test-utils';
import type { JsonObject, ProjectFile } from './types';

const component = (data: JsonObject): ProjectFile => ({
  path: 'components/knob.component.json',
  text: JSON.stringify(data),
});

/** A screen reading its nodes by name from every kind of expression site. */
function project() {
  const screen: JsonObject = {
    format: 'hmicraft.screen',
    formatVersion: 1,
    id: 'scr_home',
    name: 'Home',
    designSize: [1920, 1080],
    root: {
      id: 'n_root',
      type: 'group',
      name: 'root',
      children: [
        {
          id: 'n_track',
          type: 'rect',
          name: 'track',
          props: { width: 400, opacity: { $bind: 'nodes.knob.pressed ? 1 : 0.5' } },
        },
        {
          id: 'n_knob',
          type: 'ellipse',
          name: 'knob',
          props: { x: { $bind: "mapRange(nodes.knob.x, 0, 1, 0, nodes['track'].layoutWidth)" } },
          behaviors: { pressable: {} },
          triggers: [
            {
              on: 'click',
              when: 'nodes.knob.enabled && nodes.knobby.enabled',
              do: [
                {
                  action: 'setProperty',
                  target: 'n_track',
                  prop: 'opacity',
                  value: { $bind: 'nodes["knob"].opacity + nodes.knob[\'x\']' },
                },
                {
                  action: 'if',
                  when: 'nodes.knob.visible',
                  then: [{ action: 'log', message: { $bind: "'knob ' + str(nodes.knob.x)" } }],
                },
              ],
            },
          ],
        },
        {
          id: 'n_inst',
          type: 'instance',
          name: 'inst',
          component: 'cmp_knob',
          params: { label: { $bind: "str(nodes.knob.x) + ' knob'" } },
        },
        { id: 'n_knobby', type: 'rect', name: 'knobby' },
      ],
    },
    stateGroups: [
      {
        id: 'sg_mode',
        name: 'mode',
        initial: 'idle',
        states: [
          { name: 'idle' },
          {
            name: 'busy',
            overrides: [{ target: 'n_knob', prop: 'opacity', value: { $bind: 'nodes.knob.y' } }],
          },
        ],
        auto: [{ when: 'nodes.knob.pressed', state: 'busy' }],
        autoElse: 'idle',
      },
    ],
    animations: [
      {
        name: 'pulse',
        durationMs: 200,
        tracks: [
          {
            target: 'n_knob',
            prop: 'x',
            keys: [
              { t: 0, value: 0 },
              { t: 200, value: { $bind: 'nodes.knob.layoutWidth' } },
            ],
          },
        ],
      },
    ],
  };
  const cmp: JsonObject = {
    format: 'hmicraft.component',
    formatVersion: 1,
    id: 'cmp_knob',
    name: 'Knob',
    params: { label: { type: 'text', default: '' } },
    root: {
      id: 'n_root',
      type: 'group',
      name: 'root',
      props: { width: 100, height: 100 },
      children: [
        { id: 'n_knob', type: 'text', name: 'knob', props: { text: { $bind: 'param.label' } } },
        {
          id: 'n_echo',
          type: 'text',
          name: 'echo',
          props: { text: { $bind: 'nodes.knob.text' } },
        },
      ],
    },
  };
  return loadProject(baseProjectFiles([screenFile(screen), component(cmp)])).store;
}

/** The same project with `knobby` renamed to a second `knob` in the file. */
function duplicateKnobProject() {
  const screen = JSON.stringify(project().getDoc('scr_home')!.data).replace(
    '"name":"knobby"',
    '"name":"knob"',
  );
  return loadProject(baseProjectFiles([screenFile(JSON.parse(screen) as JsonObject)])).store;
}

describe('renameNodeInExpression (06 § 6.4)', () => {
  it('rewrites nodes.<name> and nodes[<name>] and keeps the rest of the source', () => {
    expect(renameNodeInExpression("nodes.a.x + nodes['a'].y  +nodes.ab.x", 'a', 'b')).toBe(
      "nodes.b.x + nodes['b'].y  +nodes.ab.x",
    );
    expect(renameNodeInExpression('nodes["a"]', 'a', 'it"s')).toBe('nodes["it\\"s"]');
  });

  it('leaves other roots, other names and unparseable sources alone', () => {
    expect(renameNodeInExpression('data.nodes.a + item.nodes.a + self.a', 'a', 'b')).toBe(
      undefined,
    );
    expect(renameNodeInExpression('nodes.a +', 'a', 'b')).toBeUndefined();
    expect(renameNodeInExpression("t('nodes.a')", 'a', 'b')).toBeUndefined();
  });
});

describe('renameNode refactoring (01 § 1.6)', () => {
  it('rewrites every expression of the document in one undo entry', () => {
    const store = project();
    const before = store.serialize('cmp_knob');
    expect(store.apply(renameNode('scr_home', 'n_knob', 'dial'))).not.toBeNull();
    const data = store.getDoc('scr_home')!.data as Record<string, unknown>;
    const text = JSON.stringify(data);
    expect(text).not.toMatch(/nodes\.knob\b|nodes\[.knob.\]/);
    expect(text).toContain("mapRange(nodes.dial.x, 0, 1, 0, nodes['track'].layoutWidth)");
    expect(text).toContain('nodes.dial.enabled && nodes.knobby.enabled');
    expect(text).toContain('nodes[\\"dial\\"].opacity + nodes.dial[\'x\']');
    expect(text).toContain("str(nodes.dial.x) + ' knob'"); // instance params: placing scope
    expect(text).toContain('"when":"nodes.dial.pressed"'); // auto rule
    expect(text).toContain('"value":{"$bind":"nodes.dial.y"}'); // state override
    expect(text).toContain('nodes.dial.layoutWidth'); // animation key
    expect(text).toContain('nodes.dial.visible'); // if action
    // Ids are untouched, and so is the component (its own `knob` is another node).
    expect(text).toContain('"target":"n_knob"');
    expect(store.serialize('cmp_knob')).toBe(before);
    expect(store.history().entries.at(-1)?.label).toBe('Rename to dial');
    expect(store.validate(['scr_home']).filter((p) => p.code.startsWith('expr.'))).toEqual([]);
    store.undo();
    expect(JSON.stringify(store.getDoc('scr_home')!.data)).toBe(
      JSON.stringify(project().getDoc('scr_home')!.data),
    );
  });

  it('rewrites to the auto-suffixed name', () => {
    const store = project();
    store.apply(renameNode('scr_home', 'n_knob', 'track'));
    const text = JSON.stringify(store.getDoc('scr_home')!.data);
    expect(text).toContain('"name":"track_2"');
    expect(text).toContain('nodes.track_2.pressed');
    expect(text).toContain("nodes['track'].layoutWidth");
  });

  it('keeps references when another node keeps the old name, or when asked to', () => {
    const store = project();
    store.apply(renameNode('scr_home', 'n_knob', 'dial', { updateReferences: false }));
    expect(JSON.stringify(store.getDoc('scr_home')!.data)).toContain('nodes.knob.pressed');
    // Two nodes named `knob` (only a hand-edited file can have that): the duplicate fix renames
    // the later one, and the reads keep resolving to the node that kept the name.
    const dupStore = duplicateKnobProject();
    const problem = dupStore
      .validate(['scr_home'])
      .find((p) => p.code === 'semantic.duplicateNodeName');
    expect(problem).toBeDefined();
    const fix = renameDuplicateFix(dupStore, problem!, 'other');
    expect(fix).not.toBeNull();
    dupStore.apply(fix!);
    const text = JSON.stringify(dupStore.getDoc('scr_home')!.data);
    expect(text).toContain('"name":"other"');
    expect(text).toContain('nodes.knob.pressed');
    expect(text).not.toContain('nodes.other');
  });

  it('renames inside components without touching documents that place them', () => {
    const store = project();
    const screen = store.serialize('scr_home');
    store.apply(renameNode('cmp_knob', 'n_knob', 'caption'));
    expect(JSON.stringify(store.getDoc('cmp_knob')!.data)).toContain('nodes.caption.text');
    expect(store.serialize('scr_home')).toBe(screen);
  });
});

describe('previewNodeRename', () => {
  it('lists the expressions that change, with where they are', () => {
    const store = project();
    const p = previewNodeRename(store, 'scr_home', 'n_knob', 'dial');
    expect(p.from).toBe('knob');
    expect(p.name).toBe('dial');
    expect(p.shared).toBe(false);
    expect(p.references.map((r) => r.where)).toEqual([
      'track › props.opacity.$bind',
      'knob › props.x.$bind',
      'knob › triggers[0].when',
      'knob › triggers[0].do[0].value.$bind',
      'knob › triggers[0].do[1].when',
      'knob › triggers[0].do[1].then[0].message.$bind',
      'inst › params.label.$bind',
      'state group mode › states[1].overrides[0].value.$bind',
      'state group mode › auto[0].when',
      'animation pulse › tracks[0].keys[1].value.$bind',
    ]);
    const first = p.references[0]!;
    expect(first).toMatchObject({
      docId: 'scr_home',
      pointer: '/root/children/0/props/opacity/$bind',
      before: 'nodes.knob.pressed ? 1 : 0.5',
      after: 'nodes.dial.pressed ? 1 : 0.5',
    });
  });

  it('reports the auto-suffixed name and shared names', () => {
    const store = project();
    expect(previewNodeRename(store, 'scr_home', 'n_knob', 'track').name).toBe('track_2');
    const dup = duplicateKnobProject();
    const p = previewNodeRename(dup, 'scr_home', 'n_knob', 'dial');
    expect(p.shared).toBe(true);
    expect(p.references).toEqual([]);
    expect(() => previewNodeRename(store, 'scr_home', 'n_nope', 'x')).toThrow();
  });
});
