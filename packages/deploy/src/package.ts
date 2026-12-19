/** The file around the sections (12.2). */
import { Writer } from './writer';

/** Version of the package format. The engine refuses any other one. */
export const PACKAGE_VERSION = 1;

const SIGNATURE = [0x48, 0x43, 0x50, 0x4b, 0x0d, 0x0a, 0x1a, 0x0a];
const HEADER_BYTES = 64;
const ENTRY_BYTES = 32;
/** Sections start at a multiple of this, so that their data can be used in place. */
const ALIGNMENT = 16;

export type SectionKind =
  'TEXT' | 'CODE' | 'DOCS' | 'MSGS' | 'ASET' | 'FONT' | 'PICT' | 'MODL' | 'LITE' | 'DATA';

export interface Section {
  kind: SectionKind;
  /** Within its kind, from 0. */
  number: number;
  data: Uint8Array;
}

/** Joins sections into a package. `hash` is XXH64 with seed 0. */
export function buildPackage(
  sections: readonly Section[],
  hash: (bytes: Uint8Array) => bigint,
): Uint8Array {
  const aligned = (n: number): number => Math.ceil(n / ALIGNMENT) * ALIGNMENT;
  const table = new Writer();
  let at = aligned(HEADER_BYTES + sections.length * ENTRY_BYTES);
  const places: number[] = [];
  for (const { kind, number, data } of sections) {
    for (const c of kind) table.u8(c.charCodeAt(0));
    table.u32(number);
    table.u64(at);
    table.u64(data.length);
    table.u64(hash(data));
    places.push(at);
    at = aligned(at + data.length);
  }
  const last = sections.length - 1;
  const size = last < 0 ? at : (places[last] as number) + (sections[last] as Section).data.length;

  const tableBytes = table.finish();
  const header = new Writer();
  for (const b of SIGNATURE) header.u8(b);
  header.u32(PACKAGE_VERSION);
  header.u32(0);
  header.u64(size);
  header.u32(sections.length);
  header.u32(0);
  header.u64(hash(tableBytes));
  header.u64(0);
  header.u64(0);
  header.u64(hash(header.finish()));

  const file = new Uint8Array(size);
  file.set(header.finish());
  file.set(tableBytes, HEADER_BYTES);
  sections.forEach((s, i) => file.set(s.data, places[i] as number));
  return file;
}
