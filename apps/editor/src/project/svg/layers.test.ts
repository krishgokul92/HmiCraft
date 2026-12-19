/** 01 § 1.6, 07 § 7.11 Import SVG as layers: groups, names, gradients, styles, texts, pictures. */
import { insertNode, loadProject, type JsonObject } from '@hmicraft/model';
import { linearGradientLine, radialGradientEllipse } from '@hmicraft/vector';
import { parsePathData } from '@hmicraft/schema';
import { describe, expect, it } from 'vitest';

import { hexOf, lengthOf, readColor } from './css';
import { layerName, readSvgLayers, walkLayers, type SvgLayer, type SvgLayers } from './layers';
import { missingFonts, summary, svgNodes } from './nodes';
import { dashed, evenOddToNonzero, parseTransform, rectOf, reverseSubpath } from './shapes';

const svg = (body: string, attrs = 'width="100" height="50"'): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
  `xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" ${attrs}>${body}</svg>`;

/** `group car (…)` per layer, children indented. */
function outline(layers: readonly SvgLayer[], depth = 0): string[] {
  return layers.flatMap((l) => [
    `${'  '.repeat(depth)}${l.type} ${l.name}`,
    ...outline(l.children ?? [], depth + 1),
  ]);
}
const find = (d: SvgLayers, name: string): SvgLayer => {
  const l = [...walkLayers(d.layers)].find((x) => x.name === name);
  if (!l) throw new Error(`no layer ${name}: ${outline(d.layers).join(' | ')}`);
  return l;
};
const props = (d: SvgLayers, name: string): Record<string, unknown> => find(d, name).props;

/** 1 × 1 px PNG. */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('01.6 SVG layers: groups and names', () => {
  it('keeps the groups and names of the drawing', () => {
    const d = readSvgLayers(
      svg(
        '<g id="Cluster"><g id="Left dial" transform="translate(10 5)">' +
          '<circle id="face" cx="10" cy="10" r="10" fill="#112233"/>' +
          '<path id="needle" d="M10 10 L20 2" stroke="#FF3B30" stroke-width="2"/></g>' +
          '<g id="Labels"><rect id="badge" x="60" y="10" width="20" height="10" rx="3"/></g></g>',
      ),
    );
    expect(outline(d.layers)).toEqual([
      'group cluster',
      '  group leftDial',
      '    ellipse face',
      '    path needle',
      '  group labels',
      '    rect badge',
    ]);
    // Each group is boxed around what is in it; children are relative to it.
    expect(props(d, 'cluster')).toEqual({ x: 10, y: 5, width: 70, height: 20 });
    expect(props(d, 'leftDial')).toEqual({ x: 0, y: 0, width: 20, height: 20 });
    expect(props(d, 'labels')).toEqual({ x: 50, y: 5, width: 20, height: 10 });
    expect(props(d, 'badge')).toEqual({
      x: 0,
      y: 0,
      width: 20,
      height: 10,
      cornerRadius: 3,
      fill: '#000000FF',
    });
    expect(d.warnings).toEqual([]);
    expect([d.width, d.height, d.count]).toEqual([100, 50, 6]);
    expect(summary(d)).toBe('3 groups, 1 ellipse, 1 path, 1 rect');
  });

  it('reads layer names as drawing programs write them', () => {
    expect(layerName('Left needle 2')).toBe('leftNeedle2');
    expect(layerName('Speed_x20_dial_00000123456_')).toBe('speedDial');
    expect(layerName('3D view')).toBe('layer3DView');
    expect(layerName('—')).toBe('');
    const d = readSvgLayers(
      svg(
        '<g id="Layer_1" data-name="Layer 1"><rect width="5" height="5"/><rect width="5" height="5"/></g>' +
          '<g id="g12" inkscape:label="Warning lights" style="display:none"><rect id="path44" width="9" height="9"/></g>',
      ),
    );
    expect(outline(d.layers)).toEqual([
      'group layer1',
      '  rect rect',
      '  rect rect',
      'rect warningLights',
    ]);
    // Hidden layers stay, hidden.
    expect(props(d, 'warningLights')).toMatchObject({ visible: false, width: 9 });
  });

  it('a nameless group around one thing or everything is left out', () => {
    const d = readSvgLayers(
      svg('<g><g><rect id="a" width="5" height="5"/></g><circle id="b" cx="9" cy="9" r="3"/></g>'),
    );
    expect(outline(d.layers)).toEqual(['rect a', 'ellipse b']);
    expect(props(d, 'b')).toMatchObject({ x: 6, y: 6, width: 6, height: 6 });
  });

  it('repeats use and symbol, and stops at a loop', () => {
    const d = readSvgLayers(
      svg(
        '<defs><rect id="tick" width="2" height="6"/></defs>' +
          '<symbol id="icon" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5"/></symbol>' +
          '<use id="t1" href="#tick" x="10" y="1"/><use id="t2" xlink:href="#tick" x="20"/>' +
          '<use id="lamp" href="#icon" x="50" y="10" width="20" height="20" fill="red"/>' +
          '<g id="loop"><use href="#loop"/><rect width="1" height="1"/></g>',
      ),
    );
    expect(props(d, 'lamp')).toMatchObject({ x: 50, y: 10, width: 20, height: 20 });
    expect(props(d, 'lamp')['fill']).toBe('#FF0000FF');
    const ticks = d.layers.slice(0, 2).map((l) => [l.props['x'], l.props['y'], l.props['width']]);
    expect(ticks).toEqual([
      [10, 1, 2],
      [20, 0, 2],
    ]);
  });
});

describe('01.6 SVG layers: paint', () => {
  it('reads colors', () => {
    const hex = (v: string): string | null | undefined => {
      const c = readColor(v);
      return c ? hexOf(c) : c;
    };
    expect(hex('#f00')).toBe('#FF0000FF');
    expect(hex('#11223380')).toBe('#11223380');
    expect(hex('rgb(255, 128, 0)')).toBe('#FF8000FF');
    expect(hex('rgba(100%,0%,0%,0.25)')).toBe('#FF000040');
    expect(hex('rgb(10 20 30 / 50%)')).toBe('#0A141E80');
    expect(hex('hsl(120, 100%, 25%)')).toBe('#008000FF');
    expect(hex('RebeccaPurple')).toBe('#663399FF');
    expect(hex('navy')).toBe('#000080FF');
    expect(hex('none')).toBeNull();
    expect(hex('chartreuse-ish')).toBeUndefined();
    expect(lengthOf('1in', 0)).toBe(96);
    expect(lengthOf('50%', 80)).toBe(40);
    expect(lengthOf('auto', 80)).toBeNull();
  });

  it('applies style sheets, also inside defs, as Illustrator writes them', () => {
    const d = readSvgLayers(
      svg(
        '<defs><style>.cls-1{fill:#e6007e;}.cls-1, .cls-2 { stroke: #123456 }\n/* x */ #b.cls-2{fill:lime}' +
          ' rect.cls-3{fill:var(--main, #00f)} .a .b{fill:red}</style></defs>' +
          '<path id="a" class="cls-1" d="M0 0H5V5Z"/><path id="b" class="cls-2 x" d="M0 0H5V5Z" fill="red"/>' +
          '<rect id="c" class="cls-3" width="5" height="5"/>' +
          '<path id="e" class="cls-1" style="fill:#010203" d="M0 0H5V5Z"/>',
      ),
    );
    expect(props(d, 'a')).toMatchObject({ fill: '#E6007EFF', stroke: '#123456FF' });
    expect(props(d, 'b')['fill']).toBe('#00FF00FF');
    expect(props(d, 'c')['fill']).toBe('#0000FFFF');
    expect(props(d, 'e')['fill']).toBe('#010203FF');
    expect(d.warnings).toEqual(['Some style rules are too complex and were left out (.a .b)']);
  });

  /** The color a paint of ours shows at a point of the drawing. */
  function colorAt(d: SvgLayers, name: string, x: number, y: number): number[] {
    const p = props(d, name) as {
      x: number;
      y: number;
      width: number;
      height: number;
      fill: never;
    };
    const g = p.fill as {
      type: string;
      angle: number;
      center: [number, number];
      radius: number;
      stops: { at: number; color: string }[];
    };
    const [px, py] = [x - p.x, y - p.y];
    let t: number;
    if (g.type === 'linear') {
      const l = linearGradientLine(g.angle, p.width, p.height);
      const [dx, dy] = [l.x1 - l.x0, l.y1 - l.y0];
      t = ((px - l.x0) * dx + (py - l.y0) * dy) / (dx * dx + dy * dy);
    } else {
      const e = radialGradientEllipse(g.center, g.radius, p.width, p.height);
      t = Math.hypot((px - e.cx) / e.rx, (py - e.cy) / e.ry);
    }
    const rgba = (c: string): number[] => [1, 3, 5, 7].map((i) => parseInt(c.slice(i, i + 2), 16));
    const i = g.stops.findIndex((s) => s.at >= t);
    if (i === 0) return rgba(g.stops[0]!.color);
    if (i < 0) return rgba(g.stops.at(-1)!.color);
    const [a, b] = [g.stops[i - 1]!, g.stops[i]!];
    const k = (t - a.at) / (b.at - a.at || 1);
    return rgba(a.color).map((v, j) => v + (rgba(b.color)[j]! - v) * k);
  }
  const near = (got: number[], want: number[]): void =>
    got.forEach((v, i) => expect(Math.abs(v - want[i]!)).toBeLessThan(2.5));

  it('a linear gradient shows the same color at every point, also beyond its ends', () => {
    const d = readSvgLayers(
      svg(
        '<defs><linearGradient id="g" x1="20" y1="10" x2="60" y2="40" gradientUnits="userSpaceOnUse">' +
          '<stop stop-color="#000"/><stop offset="1" stop-color="#fff" stop-opacity="0.5"/></linearGradient></defs>' +
          '<rect id="r" x="10" y="0" width="80" height="50" fill="url(#g)"/>',
      ),
    );
    // SVG's own rule: the share of the way from (20, 10) to (60, 40), across the line.
    for (const [x, y] of [
      [20, 10],
      [40, 25],
      [60, 40],
      [10, 0],
      [89, 49],
      [70, 5],
    ] as const) {
      const t = Math.min(1, Math.max(0, ((x - 20) * 40 + (y - 10) * 30) / 2500));
      near(colorAt(d, 'r', x, y), [255 * t, 255 * t, 255 * t, 255 - 127.5 * t]);
    }
  });

  it('a gradient in the units of a wide box slants with the box', () => {
    const d = readSvgLayers(
      svg(
        '<defs><linearGradient id="base"><stop stop-color="#000"/><stop offset="100%" stop-color="#fff"/></linearGradient>' +
          '<linearGradient id="g" xlink:href="#base" x1="0" y1="0" x2="1" y2="1"/></defs>' +
          '<path id="p" transform="translate(5 5)" d="M0 0H80V20H0Z" fill="url(#g)"/>',
      ),
    );
    for (const [u, v] of [
      [0, 0],
      [0.5, 0.5],
      [1, 0],
      [0.2, 0.9],
    ] as const) {
      const t = (u + v) / 2;
      near(colorAt(d, 'p', 5 + 80 * u, 5 + 20 * v), [255 * t, 255 * t, 255 * t, 255]);
    }
  });

  it('a radial gradient stays round on a shape that is not square, as Figma writes it', () => {
    const d = readSvgLayers(
      svg(
        '<defs><radialGradient id="g" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" ' +
          'gradientTransform="translate(50 25) rotate(90) scale(40)">' +
          '<stop stop-color="#f00"/><stop offset="1" stop-color="#00f"/></radialGradient></defs>' +
          '<rect id="r" width="100" height="50" fill="url(#g)"/>',
      ),
    );
    // A path with a square box can draw it; a 100 × 50 rectangle cannot.
    expect(find(d, 'r').type).toBe('path');
    expect(d.warnings).toEqual([]);
    for (const [x, y] of [
      [50, 25],
      [70, 25],
      [50, 45],
      [0, 0],
    ] as const) {
      const t = Math.min(1, Math.hypot(x - 50, y - 25) / 40);
      near(colorAt(d, 'r', x, y), [255 * (1 - t), 0, 255 * t, 255]);
    }
  });

  it('strokes: centered on rectangles, inside a wider ellipse, scaled with the drawing', () => {
    const d = readSvgLayers(
      svg(
        '<rect id="r" x="2" y="2" width="10" height="6" fill="none" stroke="#fff" stroke-width="2"/>' +
          '<circle id="c" cx="30" cy="10" r="5" fill="red" stroke="#fff" stroke-width="2"/>' +
          '<circle id="thin" cx="30" cy="10" r="5" stroke="#fff" stroke-opacity="0.5"/>' +
          '<line id="l" x1="0" y1="45" x2="100" y2="45" stroke="black" stroke-linecap="round"/>',
        'width="200" height="100" viewBox="0 0 100 50"',
      ),
    );
    expect(props(d, 'r')).toMatchObject({
      x: 4,
      width: 20,
      fill: null,
      strokeWidth: 4,
      strokeAlign: 'center',
    });
    expect(props(d, 'c')).toMatchObject({ x: 48, y: 8, width: 24, height: 24, strokeWidth: 4 });
    // Half transparent: the fill would show through, so it is a path with a centered stroke.
    expect(find(d, 'thin').type).toBe('path');
    expect(props(d, 'l')).toMatchObject({ y: 89.5, width: 200, height: 1, lineCap: 'round' });
    expect(props(d, 'l')['d']).toBe('M0 0.5L200 0.5');
  });

  it('dashed lines become separate strokes: the marks of a dial', () => {
    const line = parsePathData('M0 0H100').commands;
    expect(dashed(line, [10], 0)!.filter((c) => c.op === 'M')).toHaveLength(5);
    expect(dashed(line, [10, 5], 5)!.slice(0, 2)).toEqual([
      { op: 'M', x: 0, y: 0 },
      { op: 'L', x: 5, y: 0 },
    ]);
    expect(dashed(line, [0, 0], 0)).toBeNull();
    expect(dashed(line, [0.001, 0.001], 0)).toBeNull();
    const d = readSvgLayers(
      svg(
        '<circle id="marks" cx="25" cy="25" r="20" fill="none" stroke="#fff" stroke-dasharray="1 4"/>' +
          '<rect id="box" width="20" height="10" fill="#333" stroke="#fff" stroke-dasharray="2"/>',
      ),
    );
    const marks = (props(d, 'marks')['d'] as string).match(/M/g)!.length;
    // 2π · 20 px around, a mark every 5 px.
    expect(marks).toBe(26);
    expect(outline([find(d, 'box')])).toEqual(['group box', '  rect area', '  path line']);
  });

  it('turns even-odd subpaths for the nonzero rule', () => {
    const cmds = parsePathData('M0 0H10V10H0Z M2 2H8V8H2Z').commands;
    const fixed = evenOddToNonzero(cmds);
    expect(fixed.slice(0, 5)).toEqual(cmds.slice(0, 5));
    expect(fixed.slice(5)).toEqual(reverseSubpath(cmds.slice(5)));
    const d = readSvgLayers(svg('<path fill-rule="evenodd" d="M0 0H10V10H0Z M2 2H8V8H2Z"/>'));
    expect(d.layers[0]!.props['d']).toBe('M0 0L10 0L10 10L0 10ZM2 2L2 8L8 8L8 2L2 2Z');
  });

  it('opacity, blending, blur, glow and shadows', () => {
    const shadow = (dx: number, dy: number): string =>
      `<feFlood flood-opacity="0"/><feColorMatrix in="SourceAlpha" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0"/>` +
      `<feOffset dx="${dx}" dy="${dy}"/><feGaussianBlur stdDeviation="3"/>` +
      `<feColorMatrix values="0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0.5 0"/><feBlend/>`;
    const d = readSvgLayers(
      svg(
        `<defs><filter id="s">${shadow(2, 4)}</filter><filter id="g">${shadow(0, 0)}</filter>` +
          '<filter id="b"><feGaussianBlur stdDeviation="2"/></filter></defs>' +
          '<g id="faded" opacity="0.5"><rect width="5" height="5" opacity="0.5"/><circle r="2"/></g>' +
          '<rect id="card" width="30" height="20" filter="url(#s)"/>' +
          '<path id="lamp" d="M0 0H9V9Z" filter="url(#g)" style="mix-blend-mode:screen"/>' +
          '<path id="soft" d="M0 0H9V9Z" filter="url(#b)"/>' +
          '<path id="none" d="M0 0H9V9Z" filter="url(#s)" style="mix-blend-mode:overlay"/>',
      ),
    );
    expect(props(d, 'faded')).toMatchObject({ opacity: 0.5, isolate: true });
    expect(find(d, 'faded').children![0]!.props['opacity']).toBe(0.5);
    expect(props(d, 'card')['shadow']).toEqual({
      color: '#FF000080',
      offsetX: 2,
      offsetY: 4,
      blur: 6,
    });
    expect(props(d, 'lamp')).toMatchObject({
      glow: 6,
      glowColor: '#FF0000FF',
      glowStrength: 0.5,
      blendMode: 'screen',
    });
    expect(props(d, 'soft')['blur']).toBe(4);
    expect(d.warnings).toEqual([
      'The blend mode "overlay" is imported as normal',
      'Shadows are only imported on rectangles',
    ]);
  });

  it('clips and masks that are a rectangle or a circle cut their group', () => {
    const d = readSvgLayers(
      svg(
        '<defs><clipPath id="all"><rect width="100" height="50" fill="white"/></clipPath>' +
          '<clipPath id="round"><circle cx="20" cy="20" r="10"/></clipPath>' +
          '<mask id="m"><path d="M40 5H70V45H40V5Z" fill="white"/></mask>' +
          '<clipPath id="star"><path d="M0 0L9 9L3 9Z"/></clipPath></defs>' +
          '<g clip-path="url(#all)"><rect id="photo" width="40" height="40" clip-path="url(#round)"/>' +
          '<g id="panel" mask="url(#m)"><rect x="30" width="60" height="60"/></g>' +
          '<rect id="cut" width="9" height="9" clip-path="url(#star)"/></g>',
      ),
    );
    // Cutting to the whole drawing changes nothing.
    expect(outline(d.layers)).toEqual([
      'group photo',
      '  rect photo',
      'group panel',
      '  rect rect',
      'rect cut',
    ]);
    expect(d.layers[0]!.props).toEqual({
      x: 10,
      y: 10,
      width: 20,
      height: 20,
      clip: true,
      cornerRadius: 10,
    });
    expect(d.layers[0]!.children![0]!.props).toMatchObject({ x: -10, y: -10, width: 40 });
    expect(props(d, 'panel')).toEqual({ x: 40, y: 5, width: 30, height: 40, clip: true });
    expect(d.warnings).toEqual(['Only clip paths that are one rectangle or circle are imported']);
  });
});

describe('01.6 SVG layers: how Figma and others write frames', () => {
  it('a path that is a rounded rectangle clips like one', () => {
    const frame =
      'M0 12C0 5.373 5.373 0 12 0H88C94.627 0 100 5.373 100 12V38C100 44.627 94.627 50 88 50H12C5.373 50 0 44.627 0 38V12Z';
    const d = readSvgLayers(
      svg(
        `<defs><clipPath id="f"><path d="${frame}"/></clipPath>` +
          '<clipPath id="top"><path d="M0 8C0 3.582 3.582 0 8 0H32C36.418 0 40 3.582 40 8V30H0V8Z"/></clipPath>' +
          '<clipPath id="blob"><path d="M0 12C0 5 5 0 12 0H88L100 50H0Z"/></clipPath></defs>' +
          '<g id="card" clip-path="url(#f)"><rect width="120" height="60"/></g>' +
          '<g id="tab" clip-path="url(#top)"><rect width="120" height="60"/></g>' +
          '<rect id="free" width="9" height="9" clip-path="url(#blob)"/>',
      ),
    );
    expect(props(d, 'card')).toMatchObject({ width: 100, height: 50, cornerRadius: 12 });
    expect(props(d, 'tab')).toMatchObject({ width: 40, height: 30, cornerRadius: [8, 8, 0, 0] });
    expect(find(d, 'free').type).toBe('rect');
    expect(d.warnings).toEqual(['Only clip paths that are one rectangle or circle are imported']);
  });

  it('a white mask with black shapes cuts holes', () => {
    const d = readSvgLayers(
      svg(
        '<mask id="m"><rect width="100" height="50" fill="white"/><rect x="10" y="10" width="20" height="10" fill="black"/></mask>' +
          '<rect id="bezel" x="5" y="5" width="60" height="30" rx="4" fill="#234" mask="url(#m)"/>',
      ),
    );
    expect(find(d, 'bezel').type).toBe('path');
    const [outer, hole] = (props(d, 'bezel')['d'] as string).split(/(?=M)/);
    expect(outer).toMatch(/^M4 0/);
    // The other way round, so the nonzero rule leaves it open.
    expect(hole).toBe('M5 5L5 15L25 15L25 5L5 5Z');
    expect(d.warnings).toEqual([]);
  });

  it('links under another prefix', () => {
    const d = readSvgLayers(
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:x="http://www.w3.org/1999/xlink" viewBox="0 0 10 10">' +
        '<defs><path id="a" d="M0 0H5V5Z"/></defs><use fill="red" x:href="#a"/></svg>',
    );
    expect(props(d, 'a')['fill']).toBe('#FF0000FF');
  });
});

describe('01.6 SVG layers: texts and pictures', () => {
  it('texts stay texts: size, weight, side, lines and turn', () => {
    const d = readSvgLayers(
      svg(
        '<text id="speed" fill="white" font-family="Inter, sans-serif" font-size="24" font-weight="bold" ' +
          'letter-spacing="0.5em"><tspan x="56" y="30">88</tspan></text>' +
          '<text id="unit" x="50" y="40" text-anchor="middle" style="font-family:\'DIN Next\';font-size:10px">km/h</text>' +
          '<text id="two"><tspan x="5" y="10">one</tspan><tspan x="5" dy="12">two <tspan fill="red">!</tspan></tspan></text>' +
          '<text id="side" transform="translate(90 40) rotate(-90)">up</text>',
      ),
    );
    expect(props(d, 'speed')).toEqual({
      x: 56,
      y: 6.864,
      width: 'hug',
      height: 'hug',
      text: '88',
      fontSize: 24,
      color: '#FFFFFFFF',
      wrap: 'none',
      fontWeight: 700,
      fontFamily: 'Inter',
      letterSpacing: 12,
    });
    const unit = props(d, 'unit') as { x: number; width: number };
    expect(unit).toMatchObject({ alignH: 'center', fontFamily: 'DIN Next' });
    expect(unit.x + unit.width / 2).toBe(50);
    expect(find(d, 'two').children!.map((c) => [c.props['text'], c.props['y']])).toEqual([
      ['one', 0],
      ['two !', 12],
    ]);
    expect(props(d, 'side')).toMatchObject({ rotation: -90, pivotX: 0, text: 'up' });
    expect(d.warnings).toEqual(['A line of text with several styles gets its first one']);
    expect(missingFonts(d, new Set(['inter']))).toEqual(['DIN Next']);
  });

  it('embedded pictures come along once, also as the fill of a shape', () => {
    const d = readSvgLayers(
      svg(
        '<defs><pattern id="p" patternContentUnits="objectBoundingBox" width="1" height="1">' +
          '<use xlink:href="#cover" transform="scale(0.002)"/></pattern>' +
          `<image id="cover" width="500" height="500" xlink:href="data:image/png;base64,${PNG}"/></defs>` +
          '<rect id="art" x="10" y="10" width="30" height="30" rx="6" fill="url(#p)"/>' +
          `<image id="logo" x="50" width="20" height="10" href="data:image/png;base64,${PNG}"/>` +
          '<image width="5" height="5" href="https://example.com/track.png"/>',
      ),
    );
    expect(outline(d.layers)).toEqual(['group art', '  image picture', 'image logo']);
    expect(props(d, 'art')).toMatchObject({ clip: true, cornerRadius: 6 });
    expect(d.images.map((i) => [i.name, i.bytes.length > 50])).toEqual([['cover.png', true]]);
    expect([find(d, 'picture').image, find(d, 'logo').image]).toEqual([0, 0]);
    expect(d.warnings).toEqual(['Pictures that are not inside the file are left out']);
  });
});

describe('09.7 SVG layers: untrusted files', () => {
  it('refuses what is not SVG and skips what it does not know', () => {
    expect(() => readSvgLayers('<html/>')).toThrow(/SVG/);
    expect(() => readSvgLayers('<svg')).toThrow(/SVG/);
    const d = readSvgLayers(
      svg('<script>alert(1)</script><foreignObject/><rect width="1" height="1"/>'),
    );
    expect(d.layers).toHaveLength(1);
    expect(d.warnings).toEqual([
      '<script> elements are not imported',
      '<foreignObject> elements are not imported',
    ]);
  });

  it('a file that repeats itself over and over stops at the limit', () => {
    const level = (i: number): string =>
      `<g id="l${i}">${`<use href="#l${i - 1}"/>`.repeat(10)}</g>`;
    const d = readSvgLayers(
      svg(
        `<defs><rect id="l0" width="1" height="1"/>${[1, 2, 3, 4, 5, 6].map(level).join('')}</defs><use href="#l6"/>`,
      ),
    );
    expect(d.count).toBeLessThan(12_000);
    expect(d.warnings).toContain('Stopped after 10000 elements');
  });
});

describe('07.11 SVG layers as nodes', () => {
  it('unique names and ids, pictures, fonts; the result is a valid document', () => {
    const d = readSvgLayers(
      svg(
        '<g id="root"><rect width="5" height="5"/><rect x="200" width="5" height="5"/></g>' +
          '<text font-family="Arial">a</text>' +
          `<image id="logo" width="20" height="10" href="data:image/png;base64,${PNG}"/>` +
          '<path id="arc" d="M0 0A5 5 0 0 1 9 9" fill="none" stroke="#fff"/>',
      ),
    );
    let n = 0;
    const node = svgNodes(d, 'logo', {
      newId: () => `n_svg${++n}`,
      taken: new Set(['root']),
      images: ['ast_logo'],
      fonts: new Set(['inter']),
    });
    const names: string[] = [];
    const visit = (x: typeof node): void => {
      names.push(x.name);
      x.children?.forEach(visit);
    };
    visit(node);
    expect(names).toEqual(['logoDrawing', 'root2', 'rect', 'rect2', 'text', 'logo', 'arc']);
    // Something lies outside the drawing, where a browser does not show it.
    expect(node.props).toEqual({ width: 100, height: 50, clip: true });
    expect(node.children![1]!.props).not.toHaveProperty('fontFamily');
    expect(node.children![2]!.props).toMatchObject({ source: 'ast_logo' });

    const { store } = loadProject([
      {
        path: 'project.hmc.json',
        text: JSON.stringify({
          format: 'hmicraft.project',
          formatVersion: 1,
          id: 'prj_a',
          name: 'A',
          startScreen: 'scr_a',
          locales: ['en-US'],
          defaultLocale: 'en-US',
          themes: ['day'],
          defaultTheme: 'day',
          deviceProfiles: [{ id: 'dev', name: 'D', width: 100, height: 50, class: 'desktop' }],
        }),
      },
      {
        path: 'screens/a.screen.json',
        text: JSON.stringify({
          format: 'hmicraft.screen',
          formatVersion: 1,
          id: 'scr_a',
          name: 'a',
          root: { id: 'n_root', type: 'group', name: 'root' },
        }),
      },
    ]);
    store.apply(insertNode('scr_a', 'n_root', node as unknown as JsonObject));
    const problems = store.validate(['scr_a']).filter((p) => p.severity === 'error');
    // Only the picture, which this project does not have.
    expect(problems.map((p) => p.code)).toEqual(['ref.unknownAsset']);
  });

  it('reads transform lists and straight rectangles', () => {
    expect(parseTransform('translate(10 20) scale(2)')).toEqual([2, 0, 0, 2, 10, 20]);
    expect(rectOf(parsePathData('M0 0H400V200H0V0Z').commands)).toEqual([0, 0, 400, 200]);
    expect(rectOf(parsePathData('M0 0H400V200L9 9Z').commands)).toBeNull();
  });
});
