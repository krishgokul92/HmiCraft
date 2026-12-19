/**
 * SVG image assets (02 § 2.12, P1: "SVG, rasterized at the size needed"). Pure helpers: sniffing,
 * the intrinsic size, normalizing the root element so the browser scales the vector, and the
 * raster scale for a display scale. The backend decodes the file once into an `<img>` (SVG as
 * an image runs no scripts and loads no external resources) and draws it into canvases of the
 * sizes nodes need.
 */

/** Largest SVG file decoded (bytes); bigger files fail to load (09 § 9.7 untrusted input). */
export const SVG_MAX_BYTES = 16 * 1024 * 1024;

/** Largest side of an SVG raster, in device px (09 § 9.7 caps images at 16,384 px per side). */
export const SVG_MAX_RASTER = 4096;

/** The size an SVG without a usable width, height or viewBox gets (CSS's default object size). */
export const SVG_DEFAULT_SIZE: readonly [number, number] = [300, 150];

/** True if the start of a file looks like SVG markup (not a PNG, JPEG or WebP). */
export function looksLikeSvg(head: string): boolean {
  const s = head.replace(/^\uFEFF/, '').trimStart();
  if (!s.startsWith('<')) return false;
  return /<svg[\s>/]/i.test(s);
}

/** The root `<svg …>` start tag: where it is and its attributes. */
export interface SvgRoot {
  /** Offset of `<svg` and of the end of the start tag (after `>`). */
  start: number;
  end: number;
  attrs: Map<string, string>;
}

/**
 * Finds the root `<svg>` start tag, skipping the XML declaration, comments, a doctype and
 * processing instructions. Null if the document does not start with an `svg` element.
 */
export function svgRoot(text: string): SvgRoot | null {
  let i = 0;
  const n = text.length;
  while (i < n) {
    const lt = text.indexOf('<', i);
    if (lt < 0) return null;
    if (text.startsWith('<?', lt)) {
      const e = text.indexOf('?>', lt + 2);
      if (e < 0) return null;
      i = e + 2;
      continue;
    }
    if (text.startsWith('<!--', lt)) {
      const e = text.indexOf('-->', lt + 4);
      if (e < 0) return null;
      i = e + 3;
      continue;
    }
    if (text.startsWith('<!', lt)) {
      // A doctype, possibly with an internal subset in brackets.
      let j = lt + 2;
      let depth = 0;
      while (j < n) {
        const c = text[j];
        if (c === '[') depth++;
        else if (c === ']') depth--;
        else if (c === '>' && depth <= 0) break;
        j++;
      }
      i = j + 1;
      continue;
    }
    const m = /^<(?:[A-Za-z_][\w.-]*:)?svg(?=[\s/>])/.exec(text.slice(lt, lt + 64));
    if (m === null) return null;
    // Attributes up to the end of the start tag (quotes may contain '>').
    const attrs = new Map<string, string>();
    const re = /\s*([A-Za-z_:][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')|\s*(\/?>)/y;
    re.lastIndex = lt + m[0].length;
    for (;;) {
      const a = re.exec(text);
      if (a === null) return null;
      if (a[5] !== undefined) return { start: lt, end: re.lastIndex, attrs };
      attrs.set(a[1] as string, a[3] ?? a[4] ?? '');
    }
  }
  return null;
}

const UNIT_PX: Readonly<Record<string, number>> = {
  '': 1,
  px: 1,
  pt: 4 / 3,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
};

/** An absolute SVG length in px (`24`, `24px`, `10mm`…), or null (percentages, em, invalid). */
export function svgLength(value: string | undefined): number | null {
  if (value === undefined) return null;
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-zA-Z]*)\s*$/.exec(value);
  if (m === null) return null;
  const factor = UNIT_PX[(m[2] as string).toLowerCase()];
  const v = Number(m[1]) * (factor ?? Number.NaN);
  return Number.isFinite(v) && v > 0 ? v : null;
}

/** A `viewBox` attribute as `[x, y, w, h]` with a positive size, or null. */
export function svgViewBox(value: string | undefined): [number, number, number, number] | null {
  if (value === undefined) return null;
  const parts = value
    .trim()
    .split(/[\s,]+/)
    .map((p) => Number(p));
  if (parts.length !== 4 || !parts.every((p) => Number.isFinite(p))) return null;
  const [x, y, w, h] = parts as [number, number, number, number];
  return w > 0 && h > 0 ? [x, y, w, h] : null;
}

/**
 * Intrinsic size of an SVG in px: `width`/`height` when absolute; one of them with a `viewBox`
 * takes the other from its aspect ratio; else the `viewBox` size; else 300 × 150. Null if the
 * text has no `<svg>` root.
 */
export function svgIntrinsicSize(text: string): { width: number; height: number } | null {
  const root = svgRoot(text);
  if (root === null) return null;
  const w = svgLength(root.attrs.get('width'));
  const h = svgLength(root.attrs.get('height'));
  const vb = svgViewBox(root.attrs.get('viewBox'));
  if (w !== null && h !== null) return { width: w, height: h };
  if (vb !== null) {
    if (w !== null) return { width: w, height: (w * vb[3]) / vb[2] };
    if (h !== null) return { width: (h * vb[2]) / vb[3], height: h };
    return { width: vb[2], height: vb[3] };
  }
  return { width: w ?? SVG_DEFAULT_SIZE[0], height: h ?? SVG_DEFAULT_SIZE[1] };
}

/**
 * Removes what an SVG image cannot use anyway (09 § 9.7 untrusted input): scripts, event
 * handler attributes, `foreignObject`, style sheet processing instructions, `@import`, and
 * references to anything but the document itself (`#id`) or `data:` URLs (`href`,
 * `xlink:href`, `url(…)`). Browsers already run no scripts and fetch nothing for SVG images;
 * stripping makes every browser draw the same (some draw a broken-image icon for a blocked
 * `<image>`). A regular-expression pass over markup, not a parser: defense in depth only.
 */
export function sanitizeSvg(text: string): string {
  const local = (v: string): boolean => /^\s*(#|data:)/i.test(v);
  return text
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script\b[^>]*\/>/gi, '')
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject\s*>/gi, '')
    .replace(/<foreignObject\b[^>]*\/>/gi, '')
    .replace(/<\?xml-stylesheet[\s\S]*?\?>/gi, '')
    .replace(/@import[^;]*;?/gi, '')
    .replace(
      /\s(?:xlink:)?href\s*=\s*("([^"]*)"|'([^']*)')/gi,
      (m, _q: string, d?: string, s?: string) => (local(d ?? s ?? '') ? m : ''),
    )
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '')
    .replace(/url\(\s*(['"]?)([^)'"]*)\1\s*\)/gi, (m, _q: string, target: string) =>
      local(target) ? m : 'none',
    );
}

/**
 * Rewrites the root start tag with an explicit `width`/`height` (the intrinsic size) and a
 * `viewBox` (the original, else `0 0 w h` in px), so the browser scales the vector to any size
 * it is drawn at. Other attributes are kept as written.
 */
export function normalizeSvg(text: string): { text: string; width: number; height: number } | null {
  const root = svgRoot(text);
  const size = svgIntrinsicSize(text);
  if (root === null || size === null) return null;
  const vb = svgViewBox(root.attrs.get('viewBox'));
  const attrs = new Map(root.attrs);
  const fmt = (v: number): string => String(Math.round(v * 1000) / 1000);
  // Without a viewBox, user units are px from the origin of the original viewport.
  const ow = svgLength(root.attrs.get('width')) ?? size.width;
  const oh = svgLength(root.attrs.get('height')) ?? size.height;
  attrs.set('viewBox', vb !== null ? vb.map(fmt).join(' ') : `0 0 ${fmt(ow)} ${fmt(oh)}`);
  attrs.set('width', fmt(size.width));
  attrs.set('height', fmt(size.height));
  const esc = (v: string): string =>
    v.replace(/&(?![a-zA-Z]+;|#\d+;|#x[\da-fA-F]+;)/g, '&amp;').replace(/"/g, '&quot;');
  const tag = /^<((?:[A-Za-z_][\w.-]*:)?svg)/.exec(text.slice(root.start))?.[1] ?? 'svg';
  const open = `<${tag}${[...attrs].map(([k, v]) => ` ${k}="${esc(v)}"`).join('')}>`;
  const selfClosing = text.slice(root.start, root.end).endsWith('/>');
  return {
    text:
      text.slice(0, root.start) + open + (selfClosing ? `</${tag}>` : '') + text.slice(root.end),
    width: size.width,
    height: size.height,
  };
}

/**
 * The raster scale (raster px per SVG px) for drawing at `needed` device px per SVG px: the
 * next power of two at or above it (so small zoom changes reuse a raster), capped so neither
 * side exceeds `maxSide`.
 */
export function svgRasterScale(
  needed: number,
  width: number,
  height: number,
  maxSide = SVG_MAX_RASTER,
): number {
  const want = Number.isFinite(needed) && needed > 0 ? needed : 1;
  let k = 2 ** Math.ceil(Math.log2(want) - 1e-9);
  k = Math.max(1 / 16, k);
  const side = Math.max(width, height);
  if (side > 0 && side * k > maxSide) k = maxSide / side;
  return k;
}
