/** The two tables that the other sections refer to: names and texts (12.3), expressions (12.4). */
import { ExprCodeBuilder } from './expr-code';
import type { ExprError } from '@hmicraft/expr';

import { Writer } from './writer';

/** Every text of a package, once, numbered in the order of first use. */
export class TextTable {
  private readonly numbers = new Map<string, number>();

  /** The number of a text. */
  add(text: string): number {
    const known = this.numbers.get(text);
    if (known !== undefined) return known;
    const number = this.numbers.size;
    this.numbers.set(text, number);
    return number;
  }

  get texts(): string[] {
    return [...this.numbers.keys()];
  }

  /** How many texts there are. */
  get size(): number {
    return this.numbers.size;
  }

  build(): Uint8Array {
    const head = new Writer();
    const body = new Writer();
    head.u32(this.numbers.size);
    for (const text of this.numbers.keys()) {
      const wide = /[^\0-\x7f]/.test(text);
      if (wide) body.align(2);
      head.u32(body.size);
      head.u32(text.length * 2 + (wide ? 1 : 0));
      for (let i = 0; i < text.length; i++) {
        if (wide) body.u16(text.charCodeAt(i));
        else body.u8(text.charCodeAt(i));
      }
    }
    head.bytes(body.finish());
    return head.finish();
  }
}

/** An expression that the engine cannot run, as `compile` of `@hmicraft/expr` reports it. */
export interface BrokenExpression {
  source: string;
  error: ExprError;
}

/** The expressions of a package. Equal sources share a program. */
export class ExpressionTable {
  private readonly builder = new ExprCodeBuilder();
  private readonly known = new Map<string, number | BrokenExpression>();
  /** The source of each program, for messages and tests. */
  readonly sources: string[] = [];

  constructor(private readonly texts: TextTable) {}

  get broken(): BrokenExpression[] {
    return [...this.known.values()].filter((v) => typeof v !== 'number');
  }

  /**
   * Writes a reference: `v` program + 1, or 0 for an expression that does not compile, followed by
   * its error: `v` code and `v` message (texts), `v` start, `v` end.
   */
  write(out: Writer, source: string): void {
    let entry = this.known.get(source);
    if (entry === undefined) {
      const added = this.builder.add(source);
      if (added.ok) {
        entry = added.program;
        this.sources.push(source);
      } else {
        entry = { source, error: added.error };
      }
      this.known.set(source, entry);
    }
    if (typeof entry === 'number') {
      out.v(entry + 1);
      return;
    }
    const { code, message, start, end } = entry.error;
    out.v(0);
    out.v(this.texts.add(code));
    out.v(this.texts.add(message));
    out.v(start);
    out.v(end);
  }

  build(): Uint8Array {
    return this.builder.build();
  }
}
