/**
 * The changes of the render tree since the last frame, in the binary form `artz::host::JsonReader`
 * reads (`native/host/include/artz/host/json.h`): texts first, then one list of changes. Each change
 * is a list: `[0, id, type]` create, `[1, id, update]` update, `[2, id, children]` children,
 * `[3, id]` remove, `[4, id]` root.
 */

/** A prop that is no longer set: `undefined` in `RenderNodeUpdate.props`. */
export const ABSENT: unique symbol = Symbol('absent');

const encoder = new TextEncoder();

export class ChangeWriter {
  private texts = new Map<string, number>();
  private changes: unknown[] = [];

  get size(): number {
    return this.changes.length;
  }

  create(id: number, type: string): void {
    this.changes.push([0, id, type]);
  }
  update(id: number, update: Readonly<Record<string, unknown>>): void {
    this.changes.push([1, id, update]);
  }
  children(id: number, children: readonly number[]): void {
    this.changes.push([2, id, children]);
  }
  remove(id: number): void {
    this.changes.push([3, id]);
  }
  root(id: number | null): void {
    this.changes.push([4, id ?? -1]);
  }

  /** The bytes of all changes so far, and a fresh start. */
  take(): Uint8Array {
    const bytes = encode(this.changes, this.texts);
    this.changes = [];
    this.texts = new Map();
    return bytes;
  }
}

/** Encodes one value. Exported for the tests. */
export function encode(value: unknown, texts = new Map<string, number>()): Uint8Array {
  const body = new Growing();
  const text = (s: string): number => {
    let i = texts.get(s);
    if (i === undefined) {
      i = texts.size;
      texts.set(s, i);
    }
    return i;
  };
  const write = (v: unknown): void => {
    if (v === ABSENT) body.u8(7);
    else if (v === null || v === undefined) body.u8(0);
    else if (typeof v === 'boolean') body.u8(v ? 2 : 1);
    else if (typeof v === 'number') {
      body.u8(3);
      body.f64(v);
    } else if (typeof v === 'string') {
      body.u8(4);
      body.u32(text(v));
    } else if (Array.isArray(v)) {
      body.u8(5);
      body.u32(v.length);
      for (const x of v) write(x);
    } else if (typeof v === 'object') {
      const entries = Object.entries(v as Record<string, unknown>);
      body.u8(6);
      body.u32(entries.length);
      for (const [k, x] of entries) {
        body.u32(text(k));
        write(x);
      }
    } else {
      body.u8(0);
    }
  };
  write(value);
  const head = new Growing();
  head.u32(texts.size);
  for (const s of texts.keys()) {
    const b = encoder.encode(s);
    head.u32(b.length);
    head.bytes(b);
  }
  const out = new Uint8Array(head.length + body.length);
  out.set(head.view(), 0);
  out.set(body.view(), head.length);
  return out;
}

/** A byte buffer that grows. */
class Growing {
  private buffer = new Uint8Array(1024);
  private data = new DataView(this.buffer.buffer);
  length = 0;

  private room(n: number): void {
    if (this.length + n <= this.buffer.length) return;
    let size = this.buffer.length * 2;
    while (size < this.length + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buffer.subarray(0, this.length));
    this.buffer = next;
    this.data = new DataView(next.buffer);
  }
  u8(v: number): void {
    this.room(1);
    this.buffer[this.length++] = v;
  }
  u32(v: number): void {
    this.room(4);
    this.data.setUint32(this.length, v, true);
    this.length += 4;
  }
  f64(v: number): void {
    this.room(8);
    this.data.setFloat64(this.length, v, true);
    this.length += 8;
  }
  bytes(b: Uint8Array): void {
    this.room(b.length);
    this.buffer.set(b, this.length);
    this.length += b.length;
  }
  view(): Uint8Array {
    return this.buffer.subarray(0, this.length);
  }
}
