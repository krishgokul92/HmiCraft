/**
 * The quicker way for plain prop edits (`patchDoc` of the C++ logic): a patch that only puts plain
 * values into node props changes the logic's document in place, without a package. These tests
 * play each change both ways, side by side: as that patch, and as the whole changed document in a
 * package. The drawing calls, layout, displayed values and trace must be the same.
 */
import { applyPatch, type DocPatchOp, type Player } from '@hmicraft/runtime-core';
import { describe, expect, it } from 'vitest';

import { bundle, component, loadPlayer, node, screen, type TestPlayer } from './test-utils';

type Doc = Record<string, unknown>;

const MAIN = 'root/scr_main@0';
const CARD = `${MAIN}/n_card`;
const PATHS = [
  `${MAIN}/n_root`,
  `${MAIN}/n_stack`,
  `${MAIN}/n_title`,
  `${MAIN}/n_box`,
  `${MAIN}/n_card`,
  `${CARD}/n_card_root`,
  `${CARD}/n_label`,
];

function fixture() {
  return bundle([
    component(
      'cmp_card',
      node('n_card_root', 'group', { layout: 'stack', padding: [4, 4, 4, 4] }, [
        node('n_label', 'text', { text: { $bind: 'param.label' }, fontSize: 14 }),
      ]),
      { params: { label: { type: 'string', default: 'Card' } } },
    ),
    screen(
      'scr_main',
      node('n_root', 'group', {}, [
        node(
          'n_stack',
          'group',
          { layout: 'stack', direction: 'row', gap: 8, padding: [8, 16, 8, 16], x: 10, y: 10 },
          [
            node('n_title', 'text', { text: 'Title', fontSize: 24, fill: '#FFFFFFFF' }),
            node('n_box', 'rect', { width: 40, height: 20, fill: '#FF0000FF', cornerRadius: 2 }),
          ],
        ),
        node('n_card', 'instance', { x: 10, y: 100 }, undefined, {
          component: 'cmp_card',
          params: { label: 'First' },
        }),
      ]),
    ),
  ]);
}

/** One player of a pair, with its own copy of the documents. */
interface Side extends TestPlayer {
  docs: Map<string, Doc>;
}

function side(mode: 'design' | 'play'): Side {
  const b = fixture();
  const t = loadPlayer(b, mode === 'play' ? { mode: 'play', rootDocId: 'scr_main' } : {});
  const docs = new Map<string, Doc>();
  for (const d of (b as unknown as { documents: Doc[] }).documents) docs.set(d['id'] as string, d);
  return { ...t, docs };
}

/** What a player shows: values, boxes and the trace so far. */
function look(p: Player, t: TestPlayer) {
  return {
    values: PATHS.map((path) =>
      ['text', 'fill', 'opacity', 'x', 'width', 'padding', 'gap', 'cornerRadius'].map((prop) =>
        p.getDisplayedValue(path, prop),
      ),
    ),
    boxes: PATHS.map((path) => p.getLayoutBox(path)),
    trace: t.traces.map((e) => ({ kind: e.kind, path: e.path, detail: e.detail })),
  };
}

/** Counts the packages a player's logic is sent. */
function countPacks(p: Player): { count: number } {
  const packer = (p as unknown as { packer: { pack: (...a: unknown[]) => unknown } }).packer;
  const counter = { count: 0 };
  const pack = packer.pack.bind(packer);
  packer.pack = (...a: unknown[]) => {
    counter.count++;
    return pack(...a);
  };
  return counter;
}

/**
 * Plays `steps` on a fast and a packaged player and compares them after each. `packed`: whether
 * the fast one should take the package way for that step.
 */
function sideBySide(
  mode: 'design' | 'play',
  steps: { doc: string; ops: DocPatchOp[]; packed?: boolean }[],
) {
  const fast = side(mode);
  const full = side(mode);
  const packs = countPacks(fast.player);
  fast.player.step(16);
  full.player.step(16);
  // The paths find the nodes (else the comparisons below would prove nothing).
  for (const path of PATHS) expect(fast.player.getLayoutBox(path)).not.toBeNull();
  expect(fast.player.getDisplayedValue(`${CARD}/n_label`, 'text')?.value).toBe('First');
  for (const { doc, ops, packed } of steps) {
    fast.backend.clearCalls();
    full.backend.clearCalls();
    const before = packs.count;
    const a = fast.player.applyDocChange({ type: 'docPatch', docId: doc, ops });
    expect(packs.count > before).toBe(packed ?? false);
    const next = applyPatch(full.docs.get(doc), ops) as Doc;
    full.docs.set(doc, next);
    const b = full.player.applyDocChange({ type: 'docSet', doc: next });
    expect(a).toEqual(b);
    const sa = fast.player.step(16);
    const sb = full.player.step(16);
    expect(sa).toEqual(sb);
    expect(fast.backend.calls).toEqual(full.backend.calls);
    expect(look(fast.player, fast)).toEqual(look(full.player, full));
  }
  return { fast, full };
}

const STACK = '/root/children/0';
const TITLE = `${STACK}/children/0`;
const BOX = `${STACK}/children/1`;

for (const mode of ['design', 'play'] as const) {
  describe(`09.4 plain prop edits without a package (${mode} mode)`, () => {
    it('replaces, adds and removes props, also inside lists, and several at once', () => {
      sideBySide(mode, [
        { doc: 'scr_main', ops: [{ op: 'replace', path: `${TITLE}/props/text`, value: 'New' }] },
        { doc: 'scr_main', ops: [{ op: 'add', path: `${BOX}/props/opacity`, value: 0.5 }] },
        { doc: 'scr_main', ops: [{ op: 'remove', path: `${BOX}/props/fill` }] },
        { doc: 'scr_main', ops: [{ op: 'replace', path: `${STACK}/props/padding/1`, value: 40 }] },
        { doc: 'scr_main', ops: [{ op: 'add', path: `${STACK}/props/padding/-`, value: 3 }] },
        { doc: 'scr_main', ops: [{ op: 'remove', path: `${STACK}/props/padding/4` }] },
        {
          doc: 'scr_main',
          ops: [
            { op: 'replace', path: `${STACK}/props/gap`, value: 2.5 },
            { op: 'replace', path: `${BOX}/props/width`, value: 80 },
            { op: 'add', path: `${TITLE}/props/fill`, value: '#00FF00FF' },
          ],
        },
        {
          doc: 'scr_main',
          ops: [{ op: 'replace', path: `${BOX}/props`, value: { width: 10, height: 10 } }],
        },
        // An unknown prop (`a/b`, written `a~1b`) warns the same way.
        { doc: 'scr_main', ops: [{ op: 'add', path: `${BOX}/props/a~1b`, value: 1 }] },
      ]);
    });

    it('edits a component: its instances follow', () => {
      sideBySide(mode, [
        { doc: 'cmp_card', ops: [{ op: 'replace', path: '/root/props/padding', value: 12 }] },
        {
          doc: 'cmp_card',
          ops: [{ op: 'replace', path: '/root/children/0/props/fontSize', value: 30 }],
        },
      ]);
    });

    it('takes the package way for bindings, tokens and other places, with the same result', () => {
      sideBySide(mode, [
        {
          doc: 'scr_main',
          ops: [{ op: 'replace', path: `${TITLE}/props/text`, value: { $bind: "'bound'" } }],
          packed: true,
        },
        {
          doc: 'scr_main',
          ops: [{ op: 'replace', path: '/root/children/1/params/label', value: 'X' }],
          packed: true,
        },
        {
          doc: 'scr_main',
          ops: [{ op: 'add', path: `${BOX}/props/fill`, value: { $token: 'nope' } }],
          packed: true,
        },
        // As the store's patches change such a value: by its keys. First another expression.
        {
          doc: 'scr_main',
          ops: [{ op: 'replace', path: `${TITLE}/props/text/$bind`, value: "'other' + 1" }],
          packed: true,
        },
        {
          doc: 'scr_main',
          ops: [
            { op: 'remove', path: `${BOX}/props/fill/$token` },
            { op: 'add', path: `${BOX}/props/fill/$bind`, value: "'#00FF00FF'" },
          ],
          packed: true,
        },
        {
          doc: 'scr_main',
          ops: [
            { op: 'remove', path: `${TITLE}/props/text/$bind` },
            { op: 'add', path: `${TITLE}/props/text/$t`, value: 'home.none' },
          ],
          packed: true,
        },
        {
          doc: 'scr_main',
          ops: [
            { op: 'remove', path: `${TITLE}/props/text/$t` },
            { op: 'add', path: `${TITLE}/props/text/$bind`, value: "'back'" },
          ],
          packed: true,
        },
        // A plain field beside the expression is a plain edit.
        {
          doc: 'scr_main',
          ops: [{ op: 'add', path: `${TITLE}/props/text/fallback`, value: '--' }],
        },
        // After package changes, plain edits still meet the document the logic has.
        { doc: 'scr_main', ops: [{ op: 'replace', path: `${BOX}/props/height`, value: 33 }] },
        { doc: 'scr_main', ops: [{ op: 'replace', path: `${TITLE}/props/text`, value: 'Plain' }] },
      ]);
    });
  });
}

describe('09.4 plain prop edits: what does not fit', () => {
  it('a path that is not there fails as before, and the document stays', () => {
    const fast = side('design');
    fast.player.step(16);
    const r = fast.player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [{ op: 'replace', path: `${BOX}/props/nothing`, value: 1 }],
    });
    expect(r.ok).toBe(false);
    expect(fast.player.getDisplayedValue(`${MAIN}/n_box`, 'width')).toEqual({
      value: 40,
      layer: 'authored',
    });
  });
});
