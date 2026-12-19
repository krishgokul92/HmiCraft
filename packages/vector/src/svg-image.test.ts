import { describe, expect, it } from 'vitest';
import {
  SVG_DEFAULT_SIZE,
  looksLikeSvg,
  normalizeSvg,
  sanitizeSvg,
  svgIntrinsicSize,
  svgLength,
  svgRasterScale,
  svgRoot,
  svgViewBox,
} from './svg-image';

describe('02.12 SVG images (P1)', () => {
  it('sniffs SVG markup', () => {
    expect(looksLikeSvg('<svg xmlns="http://www.w3.org/2000/svg"/>')).toBe(true);
    expect(looksLikeSvg('﻿  <?xml version="1.0"?>\n<!-- x --><svg width="1">')).toBe(true);
    expect(looksLikeSvg('\x89PNG\r\n')).toBe(false);
    expect(looksLikeSvg('<html><body>')).toBe(false);
  });

  it('finds the root element past the prolog', () => {
    const text =
      '<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "b">]><!-- c --><svg a="1" b=\'x > y\'><g/></svg>';
    const root = svgRoot(text)!;
    expect(root.attrs.get('a')).toBe('1');
    expect(root.attrs.get('b')).toBe('x > y');
    expect(text.slice(root.end)).toBe('<g/></svg>');
    expect(svgRoot('<html/>')).toBeNull();
  });

  it('reads the intrinsic size', () => {
    expect(svgLength('24')).toBe(24);
    expect(svgLength('12pt')).toBe(16);
    expect(svgLength('1in')).toBe(96);
    expect(svgLength('50%')).toBeNull();
    expect(svgLength('2em')).toBeNull();
    expect(svgViewBox('0 0 24 12')).toEqual([0, 0, 24, 12]);
    expect(svgViewBox('0,0,0,12')).toBeNull();
    const svg = (attrs: string): string =>
      `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}></svg>`;
    expect(svgIntrinsicSize(svg('width="40" height="20"'))).toEqual({ width: 40, height: 20 });
    expect(svgIntrinsicSize(svg('viewBox="0 0 24 12"'))).toEqual({ width: 24, height: 12 });
    expect(svgIntrinsicSize(svg('width="48" viewBox="0 0 24 12"'))).toEqual({
      width: 48,
      height: 24,
    });
    expect(svgIntrinsicSize(svg('width="100%" height="100%" viewBox="0 0 10 5"'))).toEqual({
      width: 10,
      height: 5,
    });
    expect(svgIntrinsicSize(svg(''))).toEqual({
      width: SVG_DEFAULT_SIZE[0],
      height: SVG_DEFAULT_SIZE[1],
    });
  });

  it('normalizes the root so the vector scales', () => {
    const n = normalizeSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect/></svg>',
    )!;
    expect(n.text).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10" viewBox="0 0 20 10"><rect/></svg>',
    );
    const m = normalizeSvg('<svg viewBox="0 0 24 24" fill="a&amp;b"/>')!;
    expect(m.text).toBe('<svg viewBox="0 0 24 24" fill="a&amp;b" width="24" height="24"></svg>');
    expect(normalizeSvg('<g/>')).toBeNull();
  });

  it('09.7 strips scripts, handlers and external references', () => {
    const dirty =
      '<svg onload="x()"><script>alert(1)</script><script src="a.js"/><foreignObject><p>x</p></foreignObject>' +
      '<image href="https://e.test/a.png"/><use xlink:href="#ok"/><image href="data:image/png;base64,AA"/>' +
      '<style>@import url(https://e.test/s.css); rect { fill: url(#g) }</style>' +
      '<rect fill="url(https://e.test/p.svg#g)" style="fill:url( \'http://e.test\' )"/></svg>';
    expect(sanitizeSvg(dirty)).toBe(
      '<svg><image/><use xlink:href="#ok"/><image href="data:image/png;base64,AA"/>' +
        '<style> rect { fill: url(#g) }</style><rect fill="none" style="fill:none"/></svg>',
    );
  });

  it('picks power-of-two raster scales, capped', () => {
    expect(svgRasterScale(1, 24, 24)).toBe(1);
    expect(svgRasterScale(1.1, 24, 24)).toBe(2);
    expect(svgRasterScale(4, 24, 24)).toBe(4);
    expect(svgRasterScale(0.3, 24, 24)).toBe(0.5);
    expect(svgRasterScale(16, 1000, 500, 4096)).toBe(4.096);
  });
});
