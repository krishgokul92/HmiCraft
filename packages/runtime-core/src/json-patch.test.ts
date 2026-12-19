import { describe, expect, it } from 'vitest';

import { PatchError, applyOp, applyPatch, parsePointer } from './json-patch';

describe('08.3 JSON Patch (RFC 6902) for hot reload', () => {
  const doc = {
    id: 'scr_a',
    root: {
      props: { x: 1 },
      children: [
        { id: 'n_a', props: { fill: '#FFFFFFFF' } },
        { id: 'n_b', props: {} },
      ],
    },
    other: { untouched: true },
  };

  it('parses JSON Pointers with ~0 and ~1 escapes', () => {
    expect(parsePointer('')).toEqual([]);
    expect(parsePointer('/a~1b/c~0d/0')).toEqual(['a/b', 'c~d', '0']);
    expect(() => parsePointer('a')).toThrow(PatchError);
  });

  it('replaces, adds and removes without touching the input', () => {
    const next = applyPatch(doc, [
      { op: 'replace', path: '/root/children/0/props/fill', value: '#000000FF' },
      { op: 'add', path: '/root/children/1/props/x', value: 5 },
      { op: 'remove', path: '/root/props/x' },
    ]) as typeof doc;
    expect(next.root.children[0]?.props).toEqual({ fill: '#000000FF' });
    expect(next.root.children[1]?.props).toEqual({ x: 5 });
    expect(next.root.props).toEqual({});
    expect(doc.root.children[0]?.props.fill).toBe('#FFFFFFFF');
    expect(doc.root.props).toEqual({ x: 1 });
  });

  it('copies only along the path: other objects keep their identity', () => {
    const next = applyOp(doc, {
      op: 'replace',
      path: '/root/children/0/props/fill',
      value: '#000000FF',
    }) as typeof doc;
    expect(next).not.toBe(doc);
    expect(next.other).toBe(doc.other);
    expect(next.root.props).toBe(doc.root.props);
    expect(next.root.children).not.toBe(doc.root.children);
    expect(next.root.children[1]).toBe(doc.root.children[1]);
  });

  it('inserts into and removes from arrays, with "-" appending', () => {
    const inserted = applyPatch(doc, [
      { op: 'add', path: '/root/children/0', value: { id: 'n_first' } },
      { op: 'add', path: '/root/children/-', value: { id: 'n_last' } },
      { op: 'remove', path: '/root/children/1' },
    ]) as typeof doc;
    expect(inserted.root.children.map((c) => c.id)).toEqual(['n_first', 'n_b', 'n_last']);
  });

  it('treats the root pointer as the whole document', () => {
    expect(applyOp(doc, { op: 'replace', path: '', value: { id: 'x' } })).toEqual({ id: 'x' });
    expect(applyOp(doc, { op: 'remove', path: '' })).toBeUndefined();
  });

  it('rejects ops on missing paths, bad indexes and missing values', () => {
    expect(() => applyOp(doc, { op: 'replace', path: '/nope', value: 1 })).toThrow(PatchError);
    expect(() => applyOp(doc, { op: 'remove', path: '/root/children/5' })).toThrow(PatchError);
    expect(() => applyOp(doc, { op: 'add', path: '/root/children/01', value: 1 })).toThrow(
      PatchError,
    );
    expect(() => applyOp(doc, { op: 'add', path: '/root/x/y', value: 1 })).toThrow(PatchError);
    expect(() => applyOp(doc, { op: 'replace', path: '/id' })).toThrow(PatchError);
  });
});
