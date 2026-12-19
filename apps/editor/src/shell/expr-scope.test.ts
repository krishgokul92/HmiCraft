import { describe, expect, it } from 'vitest';

import { DRIVE_DEMO_FILES, DRIVE_DEMO_ROOT } from '../platform/drive-demo';
import { exprServices, scopeEnv, typeOfValue } from './expr-scope';
import * as M from './model-commands';

function demoStore() {
  const files = Object.entries(DRIVE_DEMO_FILES).map(([path, text]) => ({
    path: path.slice(DRIVE_DEMO_ROOT.length + 1),
    text,
  }));
  return M.modelApi.loadProject(files).store;
}

describe('06.8 editor expression scope', () => {
  it('types the data tree, params, states, themes and the event payload', () => {
    const store = demoStore();
    const env = scopeEnv(store, { docId: 'scr_home', event: 'stateEntered' });
    const data = env.roots['data'] as {
      kind: 'object';
      fields: Record<string, { kind: string; fields?: Record<string, { kind: string }> }>;
    };
    expect(data.fields['vehicle']!.fields!['speed']).toEqual({ kind: 'number' });
    expect(data.fields['media']!.fields!['tracks']).toMatchObject({
      kind: 'list',
      of: { kind: 'object' },
    });
    expect(env.roots['state']).toEqual({
      kind: 'object',
      fields: {
        gear: { kind: 'string', values: ['none', 'P', 'R', 'N', 'D'] },
        speedMode: { kind: 'string', values: ['normal', 'warning'] },
      },
    });
    expect(env.roots['theme']).toMatchObject({
      kind: 'string',
      values: expect.arrayContaining(['day', 'night']),
    });
    expect(env.roots['event']).toMatchObject({ kind: 'object' });
    expect(env.strings?.['home.speed']).toBe('Speed');
    const np = scopeEnv(store, { docId: 'scr_nowPlaying' });
    expect((np.roots['param'] as { fields: Record<string, unknown> }).fields['index']).toEqual({
      kind: 'number',
    });
  });

  it('completes and checks at a site', () => {
    const s = exprServices(demoStore(), { docId: 'scr_home' });
    const fields = s.complete('data.veh', 8)!;
    expect(fields.items.map((i) => i.label)).toContain('vehicle');
    const states = s.complete("state.speedMode == '", 20)!;
    expect(states.items.map((i) => i.label)).toEqual(expect.arrayContaining(['normal', 'warning']));
    expect(s.diagnostics!('data.vehicle.sped')[0]?.message).toMatch(/sped/);
    expect(s.diagnostics!('data.vehicle.speed > 120')).toEqual([]);
  });

  it('infers types from sample values', () => {
    expect(typeOfValue([{ id: 'a', n: 1 }])).toEqual({
      kind: 'list',
      of: { kind: 'object', fields: { id: { kind: 'string' }, n: { kind: 'number' } } },
    });
  });
});
