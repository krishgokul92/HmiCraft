import { describe, expect, it } from 'vitest';
import { setDocField, setProps } from './commands';
import { renameToken, setToken } from './resource-commands';
import { loadProject, type Store } from './store';
import { goldenDemoFiles } from './test-utils';
import { tokenUsages } from './usages';

const DANGER = { $token: 'color.danger' };

/** The golden demo with `color.danger` used in every kind of place. */
function project(): Store {
  const store = loadProject(goldenDemoFiles()).store;
  store.apply(setToken('color.error', { type: 'color', value: DANGER }));
  store.apply(
    setToken('color.alert', { type: 'color', values: { day: DANGER, night: '#FF0000FF' } }),
  );
  store.apply(setDocField('cmp_button', '/params/tint', { type: 'color', default: DANGER }));
  store.apply(
    setProps('cmp_trackRow', [
      {
        nodeId: 'n_highlight',
        prop: 'fill',
        value: {
          type: 'linear',
          stops: [
            { at: 0, color: DANGER },
            { at: 1, color: '#00000000' },
          ],
        },
      },
    ]),
  );
  store.apply(
    setDocField('scr_home', '/animations/0/tracks/-', {
      target: 'n_valueArc',
      prop: 'color',
      keys: [
        { t: 0, v: DANGER },
        { t: 900, v: { $token: 'color.accent' } },
      ],
    }),
  );
  store.apply(
    setDocField('scr_home', '/root/children/5/triggers/0/do/-', {
      action: 'if',
      when: "theme == 'day'",
      then: [{ action: 'setProperty', target: 'n_gear', prop: 'color', value: DANGER }],
    }),
  );
  store.apply(
    setDocField('scr_home', '/triggers/0/do/0/params/message', {
      $t: 'toast.speeding',
      args: { c: DANGER },
    }),
  );
  store.apply(
    setProps('scr_media', [
      {
        nodeId: 'n_count',
        prop: 'text',
        value: { $t: 'media.trackCount', args: { n: DANGER } },
      },
    ]),
  );
  store.apply(setDocField('scr_vehicle', '/root/children/0/params/paint', DANGER));
  return store;
}

describe('07.16 token usages', () => {
  it('07.16 lists every $token reference to a token, sorted by document path and pointer', () => {
    expect(tokenUsages(project(), 'color.danger')).toEqual([
      {
        docId: 'cmp_button',
        path: '/params/tint/default/$token',
        kind: 'param',
        label: 'params.tint.default',
      },
      {
        docId: 'cmp_toast',
        path: '/root/children/0/props/fill/$token',
        kind: 'prop',
        nodeId: 'n_bg',
        label: 'bg.fill',
      },
      {
        docId: 'cmp_trackRow',
        path: '/root/children/0/props/fill/stops/0/color/$token',
        kind: 'prop',
        nodeId: 'n_highlight',
        label: 'highlight.fill',
      },
      {
        docId: 'scr_home',
        path: '/animations/0/tracks/1/keys/0/v/$token',
        kind: 'keyframe',
        nodeId: 'n_valueArc',
        label: 'intro: valueArc.color at 0 ms',
      },
      {
        docId: 'scr_home',
        path: '/root/children/5/triggers/0/do/1/then/0/value/$token',
        kind: 'action',
        nodeId: 'n_themeBtn',
        label: 'themeButton on activated: setProperty.value',
      },
      {
        docId: 'scr_home',
        path: '/stateGroups/0/states/1/overrides/0/value/$token',
        kind: 'override',
        nodeId: 'n_valueArc',
        label: 'speedMode.warning: valueArc.color',
      },
      {
        docId: 'scr_home',
        path: '/triggers/0/do/0/params/message/args/c/$token',
        kind: 'action',
        label: 'on stateEntered: openOverlay.params.message ($t arg c)',
      },
      {
        docId: 'scr_media',
        path: '/root/children/0/props/text/args/n/$token',
        kind: 'prop',
        nodeId: 'n_count',
        label: 'count.text ($t arg n)',
      },
      {
        docId: 'scr_vehicle',
        path: '/root/children/0/params/paint/$token',
        kind: 'param',
        nodeId: 'n_vp',
        label: 'viewport.params.paint',
      },
      {
        docId: 'tokens',
        path: '/tokens/color.alert/values/day/$token',
        kind: 'token',
        label: 'color.alert (day)',
      },
      {
        docId: 'tokens',
        path: '/tokens/color.error/value/$token',
        kind: 'token',
        label: 'color.error',
      },
    ]);
  });

  it('07.16 alias tokens count as usages; unknown, unused and prefix names have none', () => {
    const store = project();
    expect(tokenUsages(store, 'palette.blue.500')).toEqual([
      {
        docId: 'tokens',
        path: '/tokens/color.accent/value/$token',
        kind: 'token',
        label: 'color.accent',
      },
    ]);
    expect(tokenUsages(store, 'color')).toEqual([]);
    expect(tokenUsages(store, 'color.nope')).toEqual([]);
    expect(tokenUsages(store, 'color.error')).toEqual([]);
  });

  it('07.16 is deterministic and covers exactly what renameToken rewrites', () => {
    const store = project();
    const before = tokenUsages(store, 'color.danger');
    expect(tokenUsages(store, 'color.danger')).toEqual(before);
    store.apply(renameToken('color.danger', 'color.warn'));
    expect(tokenUsages(store, 'color.danger')).toEqual([]);
    expect(tokenUsages(store, 'color.warn')).toEqual(before);
  });
});
