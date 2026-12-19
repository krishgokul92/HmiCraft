/**
 * Fonts for the package (12.8): TrueType and OpenType files as they are, WOFF and WOFF2 files
 * unpacked (W3C "WOFF File Format 2.0"). The engine then needs no decoder, and the font can be used
 * where it lies in the package.
 */

/** Undoes a compression: `brotli` for WOFF2, `deflate` (zlib) for WOFF. */
export type Decompress = (
  format: 'brotli' | 'deflate',
  data: Uint8Array,
) => Promise<Uint8Array<ArrayBufferLike>>;

export type FontResult = { ok: true; font: Uint8Array } | { ok: false; error: string };

/** A font that cannot be read; caught by `unpackFont`. */
class FontError extends Error {}

/** Largest font accepted, unpacked. */
const MAX_FONT_BYTES = 64 * 1024 * 1024;

/** Table names by their number in a WOFF2 directory. */
const KNOWN_TAGS = (
  'cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp hdmx ' +
  'kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG  sbix ' +
  'acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak ' +
  'Zapf Silf Glat Gloc Feat Sill'
)
  .match(/.{4} ?/g)!
  .map((t) => t.slice(0, 4));

/** Reads big-endian numbers and refuses to read past the end. */
class Reader {
  private readonly view: DataView;
  at = 0;

  constructor(readonly data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  private take(count: number): number {
    const at = this.at;
    if (count < 0 || at + count > this.data.length) throw new FontError('the file ends too early');
    this.at = at + count;
    return at;
  }
  u8(): number {
    return this.view.getUint8(this.take(1));
  }
  u16(): number {
    return this.view.getUint16(this.take(2));
  }
  i16(): number {
    return this.view.getInt16(this.take(2));
  }
  u32(): number {
    return this.view.getUint32(this.take(4));
  }
  tag(): string {
    return String.fromCharCode(this.u8(), this.u8(), this.u8(), this.u8());
  }
  bytes(count: number): Uint8Array {
    const at = this.take(count);
    return this.data.subarray(at, at + count);
  }
  /** A number in 1 to 5 bytes, the highest bits first. */
  base128(): number {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const b = this.u8();
      if (i === 0 && b === 0x80) throw new FontError('a number has leading zeros');
      value = value * 128 + (b & 0x7f);
      if (value > 0xffffffff) throw new FontError('a number is too large');
      if ((b & 0x80) === 0) return value;
    }
    throw new FontError('a number is too long');
  }
  /** A number in 1 to 3 bytes; small ones take one. */
  short255(): number {
    const code = this.u8();
    if (code === 253) return this.u16();
    if (code === 255) return this.u8() + 253;
    if (code === 254) return this.u8() + 506;
    return code;
  }
}

/** Growing big-endian output. */
class Output {
  private buffer = new Uint8Array(1024);
  size = 0;

  private room(count: number): number {
    const at = this.size;
    this.size += count;
    if (this.size > MAX_FONT_BYTES) throw new FontError('the font is too large');
    if (this.size > this.buffer.length) {
      const next = new Uint8Array(Math.max(this.size, this.buffer.length * 2));
      next.set(this.buffer);
      this.buffer = next;
    }
    return at;
  }
  u8(v: number): void {
    const at = this.room(1);
    this.buffer[at] = v;
  }
  u16(v: number): void {
    const at = this.room(2);
    this.buffer[at] = (v >> 8) & 255;
    this.buffer[at + 1] = v & 255;
  }
  u32(v: number): void {
    this.u16((v >>> 16) & 0xffff);
    this.u16(v & 0xffff);
  }
  bytes(data: Uint8Array): void {
    const at = this.room(data.length);
    this.buffer.set(data, at);
  }
  align(step: number): void {
    this.room((step - (this.size % step)) % step);
  }
  patch32(at: number, v: number): void {
    new DataView(this.buffer.buffer).setUint32(at, v);
  }
  finish(): Uint8Array {
    return this.buffer.slice(0, this.size);
  }
}

interface Table {
  tag: string;
  data: Uint8Array;
}

function checksum(data: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) {
    const word =
      (((data[i] ?? 0) << 24) |
        ((data[i + 1] ?? 0) << 16) |
        ((data[i + 2] ?? 0) << 8) |
        (data[i + 3] ?? 0)) >>>
      0;
    sum = (sum + word) >>> 0;
  }
  return sum;
}

/** Joins tables into a font file, with the checksums the format asks for. */
function assemble(flavor: number, tables: readonly Table[]): Uint8Array {
  const sorted = [...tables].sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  const count = sorted.length;
  const power = 2 ** Math.floor(Math.log2(count));
  const out = new Output();
  out.u32(flavor);
  out.u16(count);
  out.u16(power * 16);
  out.u16(Math.log2(power));
  out.u16(count * 16 - power * 16);
  const directory = out.size;
  for (let i = 0; i < count * 4; i++) out.u32(0);
  let headAt = -1;
  sorted.forEach((table, i) => {
    let data = table.data;
    if (table.tag === 'head') {
      if (data.length < 12) throw new FontError('the table "head" is too short');
      headAt = out.size;
      // Its checksum counts as 0 while the others are calculated.
      data = data.slice();
      data.fill(0, 8, 12);
    }
    const entry = directory + i * 16;
    out.patch32(entry, tagNumber(table.tag));
    out.patch32(entry + 4, checksum(data));
    out.patch32(entry + 8, out.size);
    out.patch32(entry + 12, data.length);
    out.bytes(data);
    out.align(4);
  });
  if (headAt >= 0) {
    const sum = checksum(out.finish());
    out.patch32(headAt + 8, (0xb1b0afba - sum) >>> 0);
  }
  return out.finish();
}

function tagNumber(tag: string): number {
  return (
    ((tag.charCodeAt(0) << 24) |
      (tag.charCodeAt(1) << 16) |
      (tag.charCodeAt(2) << 8) |
      tag.charCodeAt(3)) >>>
    0
  );
}

// ------------------------------------------------------------------ WOFF2

/** One point of a transformed outline (WOFF2 § 5.2): how many bytes follow, and the deltas. */
function pointDelta(flag: number, r: Reader): [number, number] {
  const sign = (bit: number, value: number): number => ((flag & bit) !== 0 ? value : -value);
  if (flag < 10) return [0, sign(1, ((flag & 14) << 7) + r.u8())];
  if (flag < 20) return [sign(1, (((flag - 10) & 14) << 7) + r.u8()), 0];
  if (flag < 84) {
    const b0 = flag - 20;
    const b1 = r.u8();
    return [sign(1, 1 + (b0 & 0x30) + (b1 >> 4)), sign(2, 1 + ((b0 & 0x0c) << 2) + (b1 & 0x0f))];
  }
  if (flag < 120) {
    const b0 = flag - 84;
    const x = r.u8();
    const y = r.u8();
    return [sign(1, 1 + (Math.floor(b0 / 12) << 8) + x), sign(2, 1 + (((b0 % 12) >> 2) << 8) + y)];
  }
  if (flag < 124) {
    const b1 = r.u8();
    const b2 = r.u8();
    const b3 = r.u8();
    return [sign(1, (b1 << 4) + (b2 >> 4)), sign(2, ((b2 & 0x0f) << 8) + b3)];
  }
  const x = r.u16();
  const y = r.u16();
  return [sign(1, x), sign(2, y)];
}

interface Point {
  x: number;
  y: number;
  on: boolean;
}

/** Writes a simple outline as TrueType stores it. */
function writeOutline(
  out: Output,
  ends: readonly number[],
  points: readonly Point[],
  instructions: Uint8Array,
  box: readonly number[] | null,
  overlap: boolean,
): void {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const bounds = box ?? [
    xs.reduce((a, b) => Math.min(a, b), xs[0] ?? 0),
    ys.reduce((a, b) => Math.min(a, b), ys[0] ?? 0),
    xs.reduce((a, b) => Math.max(a, b), xs[0] ?? 0),
    ys.reduce((a, b) => Math.max(a, b), ys[0] ?? 0),
  ];
  out.u16(ends.length);
  for (const b of bounds) out.u16(b);
  for (const end of ends) out.u16(end);
  out.u16(instructions.length);
  out.bytes(instructions);

  const flags: number[] = [];
  const xBytes: number[] = [];
  const yBytes: number[] = [];
  let x = 0;
  let y = 0;
  points.forEach((p, i) => {
    let flag = p.on ? 1 : 0;
    if (overlap && i === 0) flag |= 0x40;
    const part = (d: number, bytes: number[], short: number, same: number): void => {
      if (d === 0) flag |= same;
      else if (d > -256 && d < 256) {
        flag |= short | (d > 0 ? same : 0);
        bytes.push(Math.abs(d));
      } else bytes.push((d >> 8) & 255, d & 255);
    };
    part(p.x - x, xBytes, 0x02, 0x10);
    part(p.y - y, yBytes, 0x04, 0x20);
    x = p.x;
    y = p.y;
    flags.push(flag);
  });
  for (let i = 0; i < flags.length;) {
    let run = 1;
    while (run < 256 && flags[i + run] === flags[i]) run++;
    if (run > 1) {
      out.u8((flags[i] as number) | 8);
      out.u8(run - 1);
    } else out.u8(flags[i] as number);
    i += run;
  }
  out.bytes(Uint8Array.from(xBytes));
  out.bytes(Uint8Array.from(yBytes));
}

/** Undoes the transformation of `glyf` and `loca` (WOFF2 § 5.1, § 5.3). */
function restoreOutlines(data: Uint8Array): {
  glyf: Uint8Array;
  loca: Uint8Array;
  longOffsets: boolean;
  /** Smallest x of each glyph, for `hmtx`. */
  left: number[];
} {
  const head = new Reader(data);
  head.u16();
  const options = head.u16();
  const count = head.u16();
  const longOffsets = head.u16() !== 0;
  const sizes = Array.from({ length: 7 }, () => head.u32());
  const streams = sizes.map((size) => new Reader(head.bytes(size)));
  const [contours, counts, flags, coordinates, composites, boxes, instructions] = streams as [
    Reader,
    Reader,
    Reader,
    Reader,
    Reader,
    Reader,
    Reader,
  ];
  const overlapBits = (options & 1) !== 0 ? head.bytes(Math.ceil(count / 8)) : null;
  const boxBits = boxes.bytes(Math.ceil(count / 32) * 4);
  const bit = (bits: Uint8Array, i: number): boolean =>
    ((bits[i >> 3] as number) & (0x80 >> (i & 7))) !== 0;

  const glyf = new Output();
  const offsets: number[] = [];
  const left: number[] = [];
  for (let g = 0; g < count; g++) {
    offsets.push(glyf.size);
    const n = contours.i16();
    const box = bit(boxBits, g) ? [boxes.i16(), boxes.i16(), boxes.i16(), boxes.i16()] : null;
    if (n === 0) {
      if (box !== null) throw new FontError('an empty letter has a box');
      left.push(0);
      continue;
    }
    if (n > 0) {
      const ends: number[] = [];
      let total = 0;
      for (let c = 0; c < n; c++) {
        total += counts.short255();
        ends.push(total - 1);
      }
      if (total > 0xffff) throw new FontError('a letter has too many points');
      const points: Point[] = [];
      let x = 0;
      let y = 0;
      for (let i = 0; i < total; i++) {
        const flag = flags.u8();
        const [dx, dy] = pointDelta(flag & 0x7f, coordinates);
        x += dx;
        y += dy;
        points.push({ x, y, on: (flag & 0x80) === 0 });
      }
      const code = instructions.bytes(coordinates.short255());
      const overlap = overlapBits !== null && bit(overlapBits, g);
      writeOutline(glyf, ends, points, code, box, overlap);
      left.push(box?.[0] ?? points.reduce((a, p) => Math.min(a, p.x), points[0]?.x ?? 0));
    } else {
      if (box === null) throw new FontError('a letter made of others has no box');
      const start = composites.at;
      let hasCode = false;
      for (;;) {
        const f = composites.u16();
        composites.u16();
        // Arguments as words or bytes; then no scale, one, two or four numbers.
        composites.bytes((f & 1) !== 0 ? 4 : 2);
        composites.bytes((f & 0x08) !== 0 ? 2 : (f & 0x40) !== 0 ? 4 : (f & 0x80) !== 0 ? 8 : 0);
        hasCode ||= (f & 0x100) !== 0;
        if ((f & 0x20) === 0) break;
      }
      glyf.u16(0xffff);
      for (const b of box) glyf.u16(b);
      glyf.bytes(composites.data.subarray(start, composites.at));
      if (hasCode) {
        const code = instructions.bytes(coordinates.short255());
        glyf.u16(code.length);
        glyf.bytes(code);
      }
      left.push(box[0] as number);
    }
    glyf.align(4);
  }
  offsets.push(glyf.size);
  const loca = new Output();
  for (const offset of offsets) {
    if (longOffsets) loca.u32(offset);
    else if (offset > 0x1fffe) throw new FontError('the letters do not fit their table');
    else loca.u16(offset / 2);
  }
  return { glyf: glyf.finish(), loca: loca.finish(), longOffsets, left };
}

/** Undoes the transformation of `hmtx` (WOFF2 § 5.4): left sides that equal the outline's. */
function restoreMetrics(data: Uint8Array, metrics: number, left: readonly number[]): Uint8Array {
  const r = new Reader(data);
  const flags = r.u8();
  const glyphs = left.length;
  if (metrics < 1 || metrics > glyphs) throw new FontError('the table "hhea" is wrong');
  const widths = Array.from({ length: metrics }, () => r.u16());
  const sides = left.map((own, g) => {
    const stored = (flags & (g < metrics ? 1 : 2)) === 0;
    return stored ? null : own;
  });
  for (let g = 0; g < glyphs; g++) sides[g] ??= r.i16();
  const out = new Output();
  for (let g = 0; g < glyphs; g++) {
    if (g < metrics) out.u16(widths[g] as number);
    out.u16(sides[g] as number);
  }
  return out.finish();
}

async function unpackWoff2(file: Uint8Array, decompress: Decompress): Promise<Uint8Array> {
  const r = new Reader(file);
  r.u32();
  const flavor = r.u32();
  if (flavor === tagNumber('ttcf')) throw new FontError('font collections are not supported');
  r.u32();
  const count = r.u16();
  r.u16();
  r.u32();
  const packedSize = r.u32();
  r.bytes(24);
  const directory = Array.from({ length: count }, () => {
    const flags = r.u8();
    const known = flags & 0x3f;
    const tag = known === 63 ? r.tag() : (KNOWN_TAGS[known] as string);
    const version = flags >> 6;
    const size = r.base128();
    // For these two, version 3 means "not transformed"; for the others it is 0.
    const outlines = tag === 'glyf' || tag === 'loca';
    const transformed = outlines ? version !== 3 : version !== 0;
    return { tag, transformed, stored: transformed ? r.base128() : size };
  });
  const total = directory.reduce((sum, t) => sum + t.stored, 0);
  if (total > MAX_FONT_BYTES) throw new FontError('the font is too large');
  const stream = new Reader(await decompress('brotli', r.bytes(packedSize)));
  const stored = directory.map((t) => ({ ...t, data: stream.bytes(t.stored) }));
  const find = (tag: string): (typeof stored)[number] | undefined =>
    stored.find((t) => t.tag === tag);

  const glyf = find('glyf');
  const restored = glyf?.transformed === true ? restoreOutlines(glyf.data) : null;
  const tables = stored.map(({ tag, transformed, data }): Table => {
    if (!transformed) {
      if (tag === 'head' && restored !== null) {
        const copy = data.slice();
        if (copy.length < 52) throw new FontError('the table "head" is too short');
        copy[50] = 0;
        copy[51] = restored.longOffsets ? 1 : 0;
        return { tag, data: copy };
      }
      return { tag, data };
    }
    if (restored !== null && tag === 'glyf') return { tag, data: restored.glyf };
    if (restored !== null && tag === 'loca') return { tag, data: restored.loca };
    if (restored !== null && tag === 'hmtx') {
      const hhea = find('hhea')?.data;
      if (hhea === undefined || hhea.length < 36)
        throw new FontError('the table "hhea" is missing');
      const metrics = ((hhea[34] as number) << 8) | (hhea[35] as number);
      return { tag, data: restoreMetrics(data, metrics, restored.left) };
    }
    throw new FontError(`the table "${tag}" is packed in an unknown way`);
  });
  return assemble(flavor, tables);
}

async function unpackWoff(file: Uint8Array, decompress: Decompress): Promise<Uint8Array> {
  const r = new Reader(file);
  r.u32();
  const flavor = r.u32();
  r.u32();
  const count = r.u16();
  r.bytes(30);
  const tables: Table[] = [];
  for (let i = 0; i < count; i++) {
    const tag = r.tag();
    const offset = r.u32();
    const packed = r.u32();
    const size = r.u32();
    r.u32();
    if (size > MAX_FONT_BYTES) throw new FontError('the font is too large');
    const at = new Reader(file);
    at.bytes(offset);
    const data = at.bytes(packed);
    const unpacked = packed < size ? await decompress('deflate', data) : data;
    if (unpacked.length !== size) throw new FontError(`the table "${tag}" has the wrong size`);
    tables.push({ tag, data: unpacked });
  }
  return assemble(flavor, tables);
}

/** The font as a TrueType or OpenType file. Never throws. */
export async function unpackFont(file: Uint8Array, decompress: Decompress): Promise<FontResult> {
  try {
    const signature = new Reader(file).tag();
    if (signature === 'wOF2') return { ok: true, font: await unpackWoff2(file, decompress) };
    if (signature === 'wOFF') return { ok: true, font: await unpackWoff(file, decompress) };
    if (signature === '\0\x01\0\0' || signature === 'OTTO' || signature === 'true') {
      return { ok: true, font: file };
    }
    return { ok: false, error: 'not a TrueType, OpenType, WOFF or WOFF2 font' };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

// ------------------------------------------------------------------ characters

/** The characters a font has a letter for (its `cmap`), or null if that cannot be read. */
export function fontCharacters(font: Uint8Array): ReadonlySet<number> | null {
  try {
    const r = new Reader(font);
    r.u32();
    const count = r.u16();
    r.bytes(6);
    let cmap: Uint8Array | null = null;
    for (let i = 0; i < count; i++) {
      const tag = r.tag();
      r.u32();
      const offset = r.u32();
      const length = r.u32();
      if (tag === 'cmap') cmap = font.subarray(offset, offset + length);
    }
    if (cmap === null) return null;
    const out = new Set<number>();
    const list = new Reader(cmap);
    list.u16();
    const tables = list.u16();
    for (let i = 0; i < tables; i++) {
      const platform = list.u16();
      const encoding = list.u16();
      const offset = list.u32();
      const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
      if (unicode) readCharacters(cmap.subarray(offset), out);
    }
    return out;
  } catch {
    return null;
  }
}

function readCharacters(table: Uint8Array, out: Set<number>): void {
  const r = new Reader(table);
  const format = r.u16();
  if (format === 12) {
    r.bytes(10);
    const groups = r.u32();
    for (let i = 0; i < groups; i++) {
      const start = r.u32();
      const end = r.u32();
      const glyph = r.u32();
      if (end > 0x10ffff) return;
      for (let c = start; c <= end; c++) if (glyph + c - start !== 0) out.add(c);
    }
    return;
  }
  if (format !== 4) return;
  r.bytes(4);
  const segments = r.u16() / 2;
  r.bytes(6);
  const ends = Array.from({ length: segments }, () => r.u16());
  r.u16();
  const starts = Array.from({ length: segments }, () => r.u16());
  const deltas = Array.from({ length: segments }, () => r.u16());
  const rangesAt = r.at;
  const ranges = Array.from({ length: segments }, () => r.u16());
  for (let s = 0; s < segments; s++) {
    for (let c = starts[s] as number; c <= (ends[s] as number) && c !== 0xffff; c++) {
      let glyph = c;
      const range = ranges[s] as number;
      if (range !== 0) {
        const at = new Reader(table);
        at.bytes(rangesAt + s * 2 + range + (c - (starts[s] as number)) * 2);
        glyph = at.u16();
        if (glyph === 0) continue;
      }
      if (((glyph + (deltas[s] as number)) & 0xffff) !== 0) out.add(c);
    }
  }
}
