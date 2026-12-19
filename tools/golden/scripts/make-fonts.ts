/**
 * Generates the test font the font-fallback golden fixture uses (02 § 2.11, P1), into
 * `conformance/golden/_shared/fonts/HmcFallbackTest.ttf`. The repository has no CJK font and
 * fonts are not downloaded, so this is a tiny TrueType font made from scratch (CC0 1.0): block
 * glyphs for 日 本 中 文, a boxed `A` (to show which font wins for Latin), a space and
 * `.notdef`. It is deterministic: the same bytes every run.
 *
 * Run: node --experimental-strip-types tools/golden/scripts/make-fonts.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const OUT = resolve(import.meta.dirname, '../../../conformance/golden/_shared/fonts');

export const FAMILY = 'HmcFallbackTest';
const UPM = 1000;
const ASCENT = 969;
const DESCENT = -241;
/** 2026-01-01T00:00Z in seconds since 1904-01-01 (a fixed date keeps the bytes stable). */
const CREATED = 3850070400;

type Pt = [number, number];
/** A closed contour of on-curve points (TrueType: clockwise for filled areas, y up). */
type Contour = Pt[];

interface Glyph {
  name: string;
  code: number | null;
  advance: number;
  contours: Contour[];
}

/** A filled rectangle, clockwise (y up). */
function rect(x0: number, y0: number, x1: number, y1: number): Contour {
  return [
    [x0, y0],
    [x0, y1],
    [x1, y1],
    [x1, y0],
  ];
}

/** A rectangular hole, counter-clockwise. */
function hole(x0: number, y0: number, x1: number, y1: number): Contour {
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
}

/** A stroke from a to b, `w` units wide, as a clockwise quadrilateral. */
function stroke(a: Pt, b: Pt, w: number): Contour {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  const nx = Math.round((-dy / len) * (w / 2));
  const ny = Math.round((dx / len) * (w / 2));
  const quad: Contour = [
    [a[0] - nx, a[1] - ny],
    [a[0] + nx, a[1] + ny],
    [b[0] + nx, b[1] + ny],
    [b[0] - nx, b[1] - ny],
  ];
  // Clockwise in y-up coordinates: negative signed area.
  return signedArea(quad) > 0 ? quad.reverse() : quad;
}

function signedArea(c: Contour): number {
  let s = 0;
  for (let i = 0; i < c.length; i++) {
    const [x0, y0] = c[i] as Pt;
    const [x1, y1] = c[(i + 1) % c.length] as Pt;
    s += x0 * y1 - x1 * y0;
  }
  return s / 2;
}

const T = 80; // stroke thickness

export const GLYPHS: Glyph[] = [
  {
    name: '.notdef',
    code: null,
    advance: 500,
    contours: [rect(50, 0, 450, 700), hole(100, 50, 400, 650)],
  },
  { name: 'space', code: 0x20, advance: 250, contours: [] },
  // A boxed A: a filled box with a triangular window, unmistakably not Inter's A.
  {
    name: 'A',
    code: 0x41,
    advance: 600,
    contours: [
      rect(60, 0, 540, 700),
      [
        [150, 100],
        [450, 100],
        [300, 600],
      ],
    ],
  },
  // 日: a frame with a middle bar.
  {
    name: 'uni65E5',
    code: 0x65e5,
    advance: 1000,
    contours: [
      rect(180, -60, 820, 820),
      hole(180 + T, 420, 820 - T, 820 - T),
      hole(180 + T, -60 + T, 820 - T, 340),
    ],
  },
  // 本: a cross, two legs and a short bar.
  {
    name: 'uni672C',
    code: 0x672c,
    advance: 1000,
    contours: [
      rect(80, 560, 920, 560 + T),
      rect(460, -80, 460 + T, 840),
      stroke([480, 560], [110, 120], T),
      stroke([520, 560], [890, 120], T),
      rect(300, 120, 700, 120 + T),
    ],
  },
  // 中: a frame crossed by a stem.
  {
    name: 'uni4E2D',
    code: 0x4e2d,
    advance: 1000,
    contours: [
      rect(160, 180, 840, 660),
      hole(160 + T, 180 + T, 840 - T, 660 - T),
      rect(460, -80, 460 + T, 840),
    ],
  },
  // 文: a dot, a bar and two crossing strokes.
  {
    name: 'uni6587',
    code: 0x6587,
    advance: 1000,
    contours: [
      rect(460, 700, 460 + T, 850),
      rect(100, 560, 900, 560 + T),
      stroke([300, 560], [820, -60], T),
      stroke([700, 560], [180, -60], T),
    ],
  },
];

// ------------------------------------------------------------------------------------- binary

class Writer {
  private bytes: number[] = [];
  get length(): number {
    return this.bytes.length;
  }
  u8(v: number): this {
    this.bytes.push(v & 0xff);
    return this;
  }
  u16(v: number): this {
    return this.u8(v >>> 8).u8(v);
  }
  i16(v: number): this {
    return this.u16(v < 0 ? v + 0x10000 : v);
  }
  u32(v: number): this {
    return this.u16((v >>> 16) & 0xffff).u16(v & 0xffff);
  }
  tag(t: string): this {
    for (let i = 0; i < 4; i++) this.u8(t.charCodeAt(i));
    return this;
  }
  raw(b: Uint8Array): this {
    for (const x of b) this.bytes.push(x);
    return this;
  }
  pad4(): this {
    while (this.bytes.length % 4 !== 0) this.bytes.push(0);
    return this;
  }
  out(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

function checksum(b: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < b.length; i += 4) {
    const w =
      ((b[i] ?? 0) << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0);
    sum = (sum + (w >>> 0)) >>> 0;
  }
  return sum;
}

function bbox(g: Glyph): [number, number, number, number] | null {
  const pts = g.contours.flat();
  if (pts.length === 0) return null;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function glyfData(g: Glyph): Uint8Array {
  const b = bbox(g);
  if (b === null) return new Uint8Array(0);
  const w = new Writer();
  w.i16(g.contours.length).i16(b[0]).i16(b[1]).i16(b[2]).i16(b[3]);
  let end = -1;
  for (const c of g.contours) {
    end += c.length;
    w.u16(end);
  }
  w.u16(0); // no instructions
  const pts = g.contours.flat();
  for (let i = 0; i < pts.length; i++) w.u8(0x01); // on-curve, 16-bit deltas
  let x = 0;
  for (const p of pts) {
    w.i16(p[0] - x);
    x = p[0];
  }
  let y = 0;
  for (const p of pts) {
    w.i16(p[1] - y);
    y = p[1];
  }
  return w.pad4().out();
}

function utf16be(s: string): Uint8Array {
  const w = new Writer();
  for (let i = 0; i < s.length; i++) w.u16(s.charCodeAt(i));
  return w.out();
}

export function buildFont(): Uint8Array {
  const glyphs = GLYPHS;
  const numGlyphs = glyphs.length;
  const boxes = glyphs.map(bbox);
  const all = boxes.filter((b): b is [number, number, number, number] => b !== null);
  const xMin = Math.min(...all.map((b) => b[0]));
  const yMin = Math.min(...all.map((b) => b[1]));
  const xMax = Math.max(...all.map((b) => b[2]));
  const yMax = Math.max(...all.map((b) => b[3]));

  // glyf + loca (long offsets)
  const glyf = new Writer();
  const loca = new Writer();
  for (const g of glyphs) {
    loca.u32(glyf.length);
    glyf.raw(glyfData(g));
  }
  loca.u32(glyf.length);

  // head (checkSumAdjustment patched at the end)
  const head = new Writer()
    .u32(0x00010000)
    .u32(0x00010000)
    .u32(0)
    .u32(0x5f0f3cf5)
    .u16(0x000b)
    .u16(UPM)
    .u32(0)
    .u32(CREATED) // created: 2026-01-01 (seconds since 1904)
    .u32(0)
    .u32(CREATED) // modified
    .i16(xMin)
    .i16(yMin)
    .i16(xMax)
    .i16(yMax)
    .u16(0)
    .u16(8)
    .i16(2)
    .i16(1) // long loca
    .i16(0);

  // hhea
  let minLsb = Infinity;
  let minRsb = Infinity;
  let maxExtent = -Infinity;
  glyphs.forEach((g, i) => {
    const b = boxes[i];
    if (!b) return;
    minLsb = Math.min(minLsb, b[0]);
    minRsb = Math.min(minRsb, g.advance - b[2]);
    maxExtent = Math.max(maxExtent, b[2]);
  });
  const hhea = new Writer()
    .u32(0x00010000)
    .i16(ASCENT)
    .i16(DESCENT)
    .i16(0)
    .u16(Math.max(...glyphs.map((g) => g.advance)))
    .i16(minLsb)
    .i16(minRsb)
    .i16(maxExtent)
    .i16(1)
    .i16(0)
    .i16(0)
    .i16(0)
    .i16(0)
    .i16(0)
    .i16(0)
    .i16(0)
    .u16(numGlyphs);

  // hmtx
  const hmtx = new Writer();
  glyphs.forEach((g, i) => hmtx.u16(g.advance).i16(boxes[i]?.[0] ?? 0));

  // maxp 1.0
  const maxPoints = Math.max(...glyphs.map((g) => g.contours.flat().length));
  const maxContours = Math.max(...glyphs.map((g) => g.contours.length));
  const maxp = new Writer()
    .u32(0x00010000)
    .u16(numGlyphs)
    .u16(maxPoints)
    .u16(maxContours)
    .u16(0)
    .u16(0)
    .u16(2)
    .u16(0)
    .u16(0)
    .u16(0)
    .u16(0)
    .u16(0)
    .u16(0)
    .u16(0)
    .u16(0);

  // cmap: format 4 for the BMP, shared by (0, 3) and (3, 1)
  const mapped = glyphs
    .map((g, gid) => ({ code: g.code, gid }))
    .filter((m): m is { code: number; gid: number } => m.code !== null)
    .sort((a, b) => a.code - b.code);
  const segs = [
    ...mapped.map((m) => ({ start: m.code, end: m.code, delta: (m.gid - m.code) & 0xffff })),
    { start: 0xffff, end: 0xffff, delta: 1 },
  ];
  const segCount = segs.length;
  const searchRange = 2 * 2 ** Math.floor(Math.log2(segCount));
  const sub = new Writer();
  const subLength = 16 + segCount * 8;
  sub
    .u16(4)
    .u16(subLength)
    .u16(0)
    .u16(segCount * 2)
    .u16(searchRange)
    .u16(Math.log2(searchRange / 2))
    .u16(segCount * 2 - searchRange);
  for (const s of segs) sub.u16(s.end);
  sub.u16(0);
  for (const s of segs) sub.u16(s.start);
  for (const s of segs) sub.u16(s.delta);
  for (let i = 0; i < segCount; i++) sub.u16(0);
  const cmap = new Writer()
    .u16(0)
    .u16(2)
    .u16(0)
    .u16(3)
    .u32(20)
    .u16(3)
    .u16(1)
    .u32(20)
    .raw(sub.out());

  // OS/2 version 4
  const advances = glyphs.filter((g) => g.advance > 0).map((g) => g.advance);
  const os2 = new Writer()
    .u16(4)
    .i16(Math.round(advances.reduce((a, b) => a + b, 0) / advances.length))
    .u16(400)
    .u16(5)
    .u16(0)
    .i16(650)
    .i16(600)
    .i16(0)
    .i16(75)
    .i16(650)
    .i16(600)
    .i16(0)
    .i16(350)
    .i16(50)
    .i16(300)
    .i16(0);
  for (let i = 0; i < 10; i++) os2.u8(0); // panose
  os2
    .u32(1) // Basic Latin
    .u32(1 << 27) // bit 59: CJK Unified Ideographs
    .u32(0)
    .u32(0)
    .tag('NONE')
    .u16(0x0040) // REGULAR
    .u16(mapped[0]?.code ?? 0x20)
    .u16(Math.min(0xffff, mapped[mapped.length - 1]?.code ?? 0x20))
    .i16(ASCENT)
    .i16(DESCENT)
    .i16(0)
    .u16(ASCENT)
    .u16(-DESCENT)
    .u32((1 << 0) | (1 << 17)) // Latin 1, JIS/Japan
    .u32(0)
    .i16(500)
    .i16(700)
    .u16(0)
    .u16(0x20)
    .u16(0);

  // name (Windows, Unicode BMP, en-US)
  const names: [number, string][] = [
    [0, 'Generated for HmiCraft golden tests. CC0 1.0.'],
    [1, FAMILY],
    [2, 'Regular'],
    [3, `${FAMILY}-Regular;1.000`],
    [4, `${FAMILY} Regular`],
    [5, 'Version 1.000'],
    [6, `${FAMILY}-Regular`],
    [13, 'CC0 1.0 Universal: public domain dedication'],
  ];
  const name = new Writer()
    .u16(0)
    .u16(names.length)
    .u16(6 + 12 * names.length);
  const strings = new Writer();
  for (const [id, text] of names) {
    const bytes = utf16be(text);
    name.u16(3).u16(1).u16(0x0409).u16(id).u16(bytes.length).u16(strings.length);
    strings.raw(bytes);
  }
  name.raw(strings.out());

  // post 3.0
  const post = new Writer()
    .u32(0x00030000)
    .u32(0)
    .i16(-100)
    .i16(50)
    .u32(0)
    .u32(0)
    .u32(0)
    .u32(0)
    .u32(0);

  const tables: [string, Uint8Array][] = [
    ['OS/2', os2.out()],
    ['cmap', cmap.out()],
    ['glyf', glyf.out()],
    ['head', head.out()],
    ['hhea', hhea.out()],
    ['hmtx', hmtx.out()],
    ['loca', loca.out()],
    ['maxp', maxp.out()],
    ['name', name.out()],
    ['post', post.out()],
  ];
  tables.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const n = tables.length;
  const sr = 16 * 2 ** Math.floor(Math.log2(n));
  const font = new Writer()
    .u32(0x00010000)
    .u16(n)
    .u16(sr)
    .u16(Math.log2(sr / 16))
    .u16(n * 16 - sr);
  let offset = 12 + 16 * n;
  const offsets: number[] = [];
  for (const [tag, data] of tables) {
    font.tag(tag).u32(checksum(data)).u32(offset).u32(data.length);
    offsets.push(offset);
    offset += Math.ceil(data.length / 4) * 4;
  }
  for (const [, data] of tables) font.raw(data).pad4();
  const bytes = font.out();
  // head.checkSumAdjustment = 0xB1B0AFBA − checksum of the whole font.
  const headIndex = tables.findIndex(([t]) => t === 'head');
  const adj = (0xb1b0afba - checksum(bytes)) >>> 0;
  const at = (offsets[headIndex] as number) + 8;
  bytes[at] = adj >>> 24;
  bytes[at + 1] = (adj >>> 16) & 0xff;
  bytes[at + 2] = (adj >>> 8) & 0xff;
  bytes[at + 3] = adj & 0xff;
  return bytes;
}

if (import.meta.main) {
  mkdirSync(OUT, { recursive: true });
  const file = join(OUT, `${FAMILY}.ttf`);
  writeFileSync(file, buildFont());
  console.log(`wrote ${file}`);
}
