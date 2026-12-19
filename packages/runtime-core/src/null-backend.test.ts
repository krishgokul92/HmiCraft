import { describe, expect, it } from 'vitest';

import type { TextStyle } from './backend';
import { NullRenderBackend, measureNullText } from './null-backend';

const style = (over: Partial<TextStyle> = {}): TextStyle => ({
  fontFamily: 'Inter',
  fontSize: 20,
  fontWeight: 400,
  fontStyle: 'normal',
  lineHeight: 1.2,
  letterSpacing: 0,
  tabularNumbers: false,
  ...over,
});

describe('NullRenderBackend metrics (09.3)', () => {
  it('05.4.4 advance is 0.55 × fontSize + letterSpacing per character', () => {
    expect(measureNullText(style(), 'Hello', null)).toEqual({
      lineCount: 1,
      lineWidths: [55],
      width: 55,
      height: 24,
    });
    expect(measureNullText(style({ letterSpacing: 1 }), 'Hello', null).width).toBe(60);
  });

  it('05.4.4 maxWidth null never wraps', () => {
    const m = measureNullText(style(), 'one two three four', null);
    expect(m.lineCount).toBe(1);
    expect(m.width).toBe(198);
  });

  it('05.4.4 wraps greedily at spaces and drops the space at the break', () => {
    const m = measureNullText(style(), 'one two three four', 120);
    expect(m.lineWidths).toEqual([77, 110]);
    expect(m.height).toBe(48);
  });

  it('05.4.4 breaks a word wider than maxWidth between characters', () => {
    expect(measureNullText(style(), 'abcdefghij', 50).lineWidths).toEqual([44, 44, 22]);
    // the rest of a broken word continues the line
    expect(measureNullText(style(), 'go abcdefghij x', 50).lineWidths).toEqual([22, 44, 44, 44]);
  });

  it('puts at least one character on a line', () => {
    expect(measureNullText(style(), 'abc', 1).lineCount).toBe(3);
  });

  it('starts a new line at every \\n, with or without maxWidth', () => {
    expect(measureNullText(style(), 'ab\ncde', null).lineWidths).toEqual([22, 33]);
    expect(measureNullText(style(), 'ab\n\ncd', 1000).lineCount).toBe(3);
  });

  it('measures the empty string as one empty line', () => {
    expect(measureNullText(style(), '', null)).toEqual({
      lineCount: 1,
      lineWidths: [0],
      width: 0,
      height: 24,
    });
  });

  it('counts code points, not UTF-16 units', () => {
    expect(measureNullText(style(), '😀a', null).width).toBe(22);
  });
});

describe('NullRenderBackend recording', () => {
  it('mirrors the retained tree and records calls', () => {
    const b = new NullRenderBackend();
    b.createNode(1, 'group');
    b.createNode(2, 'rect');
    b.setChildren(1, [2]);
    b.setRoot(1);
    b.updateNode(2, { props: { fill: '#FF0000FF' }, size: { width: 10, height: 20 } });
    b.updateNode(2, { props: { opacity: 0.5 }, visible: false });
    expect(b.getNode(2)).toMatchObject({
      props: { fill: '#FF0000FF', opacity: 0.5 },
      size: { width: 10, height: 20 },
      visible: false,
      parent: 1,
    });
    expect(b.root).toBe(1);
    expect(b.callsOf('updateNode')).toHaveLength(2);
    expect(b.render()).toEqual({ nodes: 2, updates: 2 });
    expect(b.render().updates).toBe(0);
    expect(b.violations).toEqual([]);
  });

  it('reports contract violations instead of throwing', () => {
    const b = new NullRenderBackend();
    b.createNode(1, 'group');
    b.createNode(1, 'group');
    b.createNode(2, 'rect');
    b.setChildren(1, [2]);
    b.removeNode(1);
    b.updateNode(9, {});
    b.setRoot(9);
    expect(b.violations).toEqual([
      'createNode: id 1 already exists',
      'removeNode: 1 still has children 2',
      'updateNode: unknown id 9',
      'setRoot: unknown id 9',
    ]);
  });

  it('re-parents a child moved by setChildren', () => {
    const b = new NullRenderBackend();
    for (const id of [1, 2, 3]) b.createNode(id, 'group');
    b.setChildren(1, [3]);
    b.setChildren(2, [3]);
    expect(b.getNode(1)?.children).toEqual([]);
    expect(b.getNode(3)?.parent).toBe(2);
  });

  it('loads assets: image sizes, font families and simulated failures', async () => {
    const b = new NullRenderBackend({ failAssets: ['ast_bad'], imageSizes: { ast_img: [64, 32] } });
    const img = await b.loadAsset({ id: 'ast_img', kind: 'image', url: 'a.png', meta: {} });
    const font = await b.loadAsset({
      id: 'ast_font',
      kind: 'font',
      url: 'a.ttf',
      meta: { family: 'Roboto' },
    });
    const bad = await b.loadAsset({ id: 'ast_bad', kind: 'image', url: 'b.png', meta: {} });
    expect(img).toEqual({ id: 'ast_img', ok: true, width: 64, height: 32 });
    expect(font).toEqual({ id: 'ast_font', ok: true, family: 'Roboto' });
    expect(bad.ok).toBe(false);
  });
});
