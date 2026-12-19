/**
 * Styles of an SVG file: colors, lengths, `style` attributes and the simple style sheets drawing
 * programs write (`.cls-1 { fill: #e6007e }`). Pure apart from the DOM elements it reads.
 */

/** The named colors of CSS, as `name` + six hex digits. */
const NAMED = new Map(
  (
    'aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc ' +
    'bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a ' +
    'burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 ' +
    'cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b ' +
    'darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 ' +
    'darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc ' +
    'darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b ' +
    'darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 ' +
    'deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff ' +
    'firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ' +
    'ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f ' +
    'grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 ' +
    'khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd ' +
    'lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 ' +
    'lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a ' +
    'lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 ' +
    'lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 ' +
    'magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 ' +
    'mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a ' +
    'mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa ' +
    'mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 ' +
    'olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa ' +
    'palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 ' +
    'peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 ' +
    'red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 ' +
    'sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb ' +
    'slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f ' +
    'steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 ' +
    'violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32'
  )
    .split(' ')
    .reduce<[string, string][]>((out, word, i, all) => {
      if (i % 2 === 0) out.push([word, all[i + 1] as string]);
      return out;
    }, []),
);

/** A color as red, green, blue (0–255) and alpha (0–1). */
export type Rgba = readonly [number, number, number, number];

const clamp = (v: number, max: number): number => Math.min(max, Math.max(0, v));

/** Reads an SVG color; null for `none` and `transparent`, undefined if it cannot be read. */
export function readColor(value: string): Rgba | null | undefined {
  const v = value.trim().toLowerCase();
  if (v === 'none' || v === 'transparent') return null;
  const hex = /^#([0-9a-f]{3,8})$/.exec(v)?.[1];
  if (hex !== undefined) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
    if (full.length !== 6 && full.length !== 8) return undefined;
    const at = (i: number): number => parseInt(full.slice(i, i + 2), 16);
    return [at(0), at(2), at(4), full.length === 8 ? at(6) / 255 : 1];
  }
  const fn = /^(rgb|hsl)a?\(([^)]*)\)$/.exec(v);
  if (fn) {
    const parts = (fn[2] as string).split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return undefined;
    const n = parts.map(parseFloat);
    if (n.slice(0, 3).some((x) => !Number.isFinite(x))) return undefined;
    const pa = parts[3];
    const a = pa === undefined ? 1 : clamp((n[3] as number) / (pa.endsWith('%') ? 100 : 1), 1);
    if (fn[1] === 'rgb') {
      const ch = (i: number): number =>
        clamp(parts[i]?.endsWith('%') ? ((n[i] as number) * 255) / 100 : (n[i] as number), 255);
      return [ch(0), ch(1), ch(2), a];
    }
    const h = (((n[0] as number) % 360) + 360) % 360;
    const s = clamp(n[1] as number, 100) / 100;
    const l = clamp(n[2] as number, 100) / 100;
    const f = (k0: number): number => {
      const k = (k0 + h / 30) % 12;
      return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
    };
    return [f(0), f(8), f(4), a];
  }
  const named = NAMED.get(v);
  return named === undefined ? undefined : readColor(`#${named}`);
}

const hex2 = (n: number): string =>
  Math.round(clamp(n, 255)).toString(16).padStart(2, '0').toUpperCase();

/** `#RRGGBBAA`, with `alpha` multiplied in. */
export const hexOf = (c: Rgba, alpha = 1): string =>
  `#${hex2(c[0])}${hex2(c[1])}${hex2(c[2])}${hex2(clamp(c[3] * alpha, 1) * 255)}`;

/** The link of an element: `href`, or the older XLink one under any prefix. */
export const hrefOf = (el: Element): string =>
  (
    el.getAttribute('href') ??
    el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ??
    el.getAttribute('xlink:href') ??
    ''
  ).trim();

/** A rule of a style sheet: one selector and its declarations. */
interface Rule {
  tag: string | null;
  cls: readonly string[];
  id: string | null;
  decl: ReadonlyMap<string, string>;
}

export function declarationsOf(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of text.split(';')) {
    const i = d.indexOf(':');
    if (i < 0) continue;
    const value = d
      .slice(i + 1)
      .replace(/!important/i, '')
      .trim();
    if (value !== '') out.set(d.slice(0, i).trim().toLowerCase(), value);
  }
  return out;
}

/** Style sheets of an SVG file: rules whose selector is a tag, classes and an id, or any of them. */
export class StyleSheet {
  private readonly rules: Rule[] = [];
  /** Selectors that are not understood, so their rules do not count. */
  readonly skipped: string[] = [];

  add(css: string): void {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--|-->/g, '');
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf('{', i);
      if (open < 0) return;
      const selectors = text.slice(i, open).trim();
      // The matching brace: `@media` holds rules of its own.
      let depth = 1;
      let close = open + 1;
      while (close < text.length && depth > 0) {
        const c = text[close++];
        if (c === '{') depth++;
        else if (c === '}') depth--;
      }
      const body = text.slice(open + 1, depth === 0 ? close - 1 : close);
      i = close;
      const last = selectors.slice(selectors.lastIndexOf(';') + 1).trim();
      if (last.startsWith('@')) {
        if (!/^@(font-face|keyframes|-webkit)/.test(last)) this.skipped.push(last);
        continue;
      }
      const decl = declarationsOf(body);
      for (const s of last.split(',')) this.rule(s.trim(), decl);
    }
  }

  private rule(selector: string, decl: ReadonlyMap<string, string>): void {
    const m = /^(\*|[a-zA-Z][\w-]*)?((?:[.#][\w-]+)*)$/.exec(selector);
    if (selector === '' || !m) {
      if (selector !== '') this.skipped.push(selector);
      return;
    }
    const parts = (m[2] ?? '').match(/[.#][\w-]+/g) ?? [];
    const id = parts.find((p) => p.startsWith('#'));
    this.rules.push({
      tag: m[1] === undefined || m[1] === '*' ? null : m[1].toLowerCase(),
      cls: parts.filter((p) => p.startsWith('.')).map((p) => p.slice(1)),
      id: id === undefined ? null : id.slice(1),
      decl,
    });
  }

  /** Declarations for an element, the stronger ones last (id, then classes, then tag). */
  match(el: Element): ReadonlyMap<string, string>[] {
    if (this.rules.length === 0) return [];
    const classes = new Set((el.getAttribute('class') ?? '').split(/\s+/));
    const id = el.getAttribute('id');
    const tag = el.localName.toLowerCase();
    return this.rules
      .filter(
        (r) =>
          (r.tag === null || r.tag === tag) &&
          (r.id === null || r.id === id) &&
          r.cls.every((c) => classes.has(c)),
      )
      .map((r, i) => ({
        r,
        i,
        weight: (r.id === null ? 0 : 10_000) + r.cls.length * 100 + (r.tag === null ? 0 : 1),
      }))
      .sort((a, b) => a.weight - b.weight || a.i - b.i)
      .map((x) => x.r.decl);
  }
}

/** `var(--name, fallback)` as its value or fallback. */
export function resolveVar(value: string, vars: ReadonlyMap<string, string>): string {
  const m = /^var\(\s*(--[\w-]+)\s*(?:,\s*(.*))?\)$/s.exec(value);
  if (!m) return value;
  return vars.get((m[1] as string).toLowerCase()) ?? (m[2] ?? '').trim();
}

/** A CSS length in px; `%` of `whole`, `em` of `size`. */
export function lengthOf(
  value: string | null | undefined,
  whole: number,
  size = 16,
): number | null {
  const m =
    /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(px|pt|pc|in|cm|mm|em|rem|%)?\s*$/i.exec(
      value ?? '',
    );
  if (!m) return null;
  const n = Number(m[1]);
  const unit = { px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, rem: 16 };
  const u = (m[2] ?? 'px').toLowerCase();
  if (u === '%') return (n / 100) * whole;
  if (u === 'em') return n * size;
  return n * unit[u as keyof typeof unit];
}
