/** Writes the numbers of a package (12 § 12.2): little endian, with growing memory. */
export class Writer {
  private bytesUsed = 0;
  private buffer = new Uint8Array(256);
  private view = new DataView(this.buffer.buffer);

  get size(): number {
    return this.bytesUsed;
  }

  private reserve(count: number): number {
    const at = this.bytesUsed;
    const needed = at + count;
    if (needed > this.buffer.length) {
      const next = new Uint8Array(Math.max(needed, this.buffer.length * 2));
      next.set(this.buffer);
      this.buffer = next;
      this.view = new DataView(next.buffer);
    }
    this.bytesUsed = needed;
    return at;
  }

  u8(value: number): void {
    const at = this.reserve(1);
    this.buffer[at] = value;
  }

  u16(value: number): void {
    const at = this.reserve(2);
    this.view.setUint16(at, value, true);
  }

  u32(value: number): void {
    const at = this.reserve(4);
    this.view.setUint32(at, value, true);
  }

  u64(value: bigint | number): void {
    const at = this.reserve(8);
    this.view.setBigUint64(at, BigInt(value), true);
  }

  f32(value: number): void {
    const at = this.reserve(4);
    this.view.setFloat32(at, value, true);
  }

  f64(value: number): void {
    const at = this.reserve(8);
    if (Number.isNaN(value)) {
      // One NaN, so that the same project always gives the same bytes.
      this.view.setUint32(at, 0, true);
      this.view.setUint32(at + 4, 0x7ff80000, true);
    } else {
      this.view.setFloat64(at, value, true);
    }
  }

  /** `v`: an unsigned whole number below 2^32 in 1 to 5 bytes. */
  v(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
      throw new RangeError(`${value} is not a 32-bit number`);
    }
    let rest = value;
    while (rest >= 0x80) {
      this.u8((rest % 0x80) | 0x80);
      rest = Math.floor(rest / 0x80);
    }
    this.u8(rest);
  }

  /** `z`: a signed 32-bit whole number, small ones short. */
  z(value: number): void {
    this.v(value >= 0 ? value * 2 : -value * 2 - 1);
  }

  bytes(data: Uint8Array): void {
    const at = this.reserve(data.length);
    this.buffer.set(data, at);
  }

  /** Zeros up to a multiple of `step`. */
  align(step: number): void {
    this.reserve((step - (this.bytesUsed % step)) % step);
  }

  /** Changes a number that was written before its value was known. */
  patchU64(at: number, value: bigint | number): void {
    this.view.setBigUint64(at, BigInt(value), true);
  }

  finish(): Uint8Array {
    return this.buffer.slice(0, this.bytesUsed);
  }
}
