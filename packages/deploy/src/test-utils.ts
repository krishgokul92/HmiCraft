/** A reader for what the packer writes, for tests. */
export class TestReader {
  private readonly view: DataView;
  at = 0;

  constructor(readonly data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  get finished(): boolean {
    return this.at === this.data.length;
  }
  u8(): number {
    return this.view.getUint8(this.at++);
  }
  u32(): number {
    this.at += 4;
    return this.view.getUint32(this.at - 4, true);
  }
  u64(): bigint {
    this.at += 8;
    return this.view.getBigUint64(this.at - 8, true);
  }
  f64(): number {
    this.at += 8;
    return this.view.getFloat64(this.at - 8, true);
  }
  v(): number {
    let value = 0;
    for (let factor = 1; ; factor *= 128) {
      const b = this.u8();
      value += (b & 0x7f) * factor;
      if ((b & 0x80) === 0) return value;
    }
  }
  z(): number {
    const n = this.v();
    return n % 2 === 0 ? n / 2 : -(n + 1) / 2;
  }
}

/** The texts of a `TEXT` section. */
export function readTexts(section: Uint8Array): string[] {
  const r = new TestReader(section);
  const entries = Array.from({ length: r.u32() }, () => [r.u32(), r.u32()] as const);
  const body = r.at;
  return entries.map(([offset, head]) => {
    const wide = (head & 1) !== 0;
    const t = new TestReader(section);
    t.at = body + offset;
    let out = '';
    for (let i = 0; i < head >>> 1; i++) {
      out += String.fromCharCode(wide ? t.u8() + t.u8() * 256 : t.u8());
    }
    return out;
  });
}
