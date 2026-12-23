/**
 * CAN frames to signal values and back, as the player does it (05 § 5.9.1, native/logic/src/
 * can.cpp): DBC bit numbering in both byte orders, signed and float signals, factor and offset,
 * named values and multiplexing. The editor's CAN tab uses it to show the bus log and to send a
 * message with one signal changed (07 § 7.23).
 */
import type { CanMessageDef, CanSignalDef } from './dbc';

const mask = (bits: number): bigint => (1n << BigInt(bits)) - 1n;

/** The raw bits of a signal, or null when they run past the frame's bytes. */
export function canExtract(
  data: Uint8Array,
  start: number,
  length: number,
  big: boolean,
): bigint | null {
  if (length < 1 || length > 64 || start < 0) return null;
  let r = 0n;
  if (big) {
    let pos = start;
    for (let i = 0; i < length; i++) {
      const byte = Math.floor(pos / 8);
      if (byte >= data.length || pos < 0) return null;
      const bit = pos % 8;
      r = (r << 1n) | BigInt((data[byte]! >> bit) & 1);
      pos = bit === 0 ? pos + 15 : pos - 1;
    }
  } else {
    if (start + length > data.length * 8) return null;
    for (let i = 0; i < length; i++) {
      const pos = start + i;
      r |= BigInt((data[Math.floor(pos / 8)]! >> (pos % 8)) & 1) << BigInt(i);
    }
  }
  return r;
}

/** Writes a signal's raw bits; bits past the frame are left out. */
export function canInsert(
  data: Uint8Array,
  start: number,
  length: number,
  big: boolean,
  raw: bigint,
): void {
  if (length < 1 || length > 64 || start < 0) return;
  if (big) {
    let pos = start;
    for (let i = length - 1; i >= 0; i--) {
      const byte = Math.floor(pos / 8);
      if (byte >= data.length || pos < 0) return;
      const bit = pos % 8;
      if ((raw >> BigInt(i)) & 1n) data[byte]! |= 1 << bit;
      else data[byte]! &= ~(1 << bit);
      pos = bit === 0 ? pos + 15 : pos - 1;
    }
  } else {
    if (start + length > data.length * 8) return;
    for (let i = 0; i < length; i++) {
      const pos = start + i;
      const m = 1 << (pos % 8);
      if ((raw >> BigInt(i)) & 1n) data[Math.floor(pos / 8)]! |= m;
      else data[Math.floor(pos / 8)]! &= ~m;
    }
  }
}

const roundHalfAway = (v: number): number => Math.sign(v) * Math.round(Math.abs(v));

/** Raw bits as the number a DBC means by them: below zero where the signal is signed. */
const rawNumber = (sig: CanSignalDef, raw: bigint): bigint =>
  sig.signed === true ? BigInt.asIntN(sig.length, raw) : raw;

/** The physical value of raw bits (05 § 5.9.1). */
export function canPhysical(sig: CanSignalDef, raw: bigint): number {
  let v: number;
  if (sig.valueType === 'float32') {
    const view = new DataView(new ArrayBuffer(4));
    view.setUint32(0, Number(raw & 0xffffffffn));
    v = view.getFloat32(0);
  } else if (sig.valueType === 'float64') {
    const view = new DataView(new ArrayBuffer(8));
    view.setBigUint64(0, raw & mask(64));
    v = view.getFloat64(0);
  } else {
    v = Number(rawNumber(sig, raw));
  }
  return v * (sig.factor ?? 1) + (sig.offset ?? 0);
}

/** Raw bits for a physical value: scaled, rounded half away from zero, kept in range. */
export function canRaw(sig: CanSignalDef, value: number): bigint {
  const factor = sig.factor ?? 1;
  const offset = sig.offset ?? 0;
  if (sig.valueType === 'float32') {
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, (value - offset) / factor);
    return BigInt(view.getUint32(0));
  }
  if (sig.valueType === 'float64') {
    const view = new DataView(new ArrayBuffer(8));
    view.setFloat64(0, (value - offset) / factor);
    return view.getBigUint64(0);
  }
  let r = roundHalfAway((value - offset) / factor);
  if (!Number.isFinite(r)) r = 0;
  const n = sig.length;
  if (sig.signed === true) {
    const lo = -(2 ** (n - 1));
    const hi = 2 ** (n - 1) - 1;
    r = Math.min(hi, Math.max(lo, r));
    return BigInt.asUintN(n, BigInt(r));
  }
  r = Math.min(2 ** n - 1, Math.max(0, r));
  return BigInt(r) & mask(n);
}

/** One decoded signal: raw bits, physical value, and its name in the signal's `values`. */
export interface CanDecoded {
  signal: CanSignalDef;
  raw: bigint;
  value: number;
  label?: string;
}

/** The value of the multiplexer, or null when the message has none (or the frame is short). */
function muxOf(msg: CanMessageDef, data: Uint8Array): bigint | null {
  const m = msg.signals.find((s) => s.multiplexer === true);
  return m === undefined ? null : canExtract(data, m.start, m.length, m.byteOrder === 'big');
}

/** The signals a frame of the message carries, decoded (multiplexed ones only when chosen). */
export function canDecode(msg: CanMessageDef, data: Uint8Array): CanDecoded[] {
  const mux = muxOf(msg, data);
  const out: CanDecoded[] = [];
  for (const sig of msg.signals) {
    if (sig.multiplexValue !== undefined && (mux === null || BigInt(sig.multiplexValue) !== mux))
      continue;
    const raw = canExtract(data, sig.start, sig.length, sig.byteOrder === 'big');
    if (raw === null) continue;
    const d: CanDecoded = { signal: sig, raw, value: canPhysical(sig, raw) };
    // Some files list the bits of a negative value as they are (`255` for -1 in 8 bits).
    const label = sig.values?.[rawNumber(sig, raw).toString()] ?? sig.values?.[raw.toString()];
    if (label !== undefined) d.label = label;
    out.push(d);
  }
  return out;
}

/** A signal's value for `canEncode`: a physical number, a name of its `values`, or its raw bits. */
export type CanInput = number | string | boolean | bigint;

/** The bits of a value; without one those of `min`, else 0, as the player sends them. */
function rawOf(sig: CanSignalDef, v: CanInput | undefined): bigint {
  if (typeof v === 'bigint') return BigInt.asUintN(sig.length, v);
  if (typeof v === 'boolean') return canRaw(sig, v ? 1 : 0);
  if (typeof v !== 'string') return canRaw(sig, v ?? sig.min ?? 0);
  const entry = Object.entries(sig.values ?? {}).find(([, name]) => name === v);
  return entry === undefined ? 0n : BigInt.asUintN(sig.length, BigInt(entry[0]));
}

/**
 * A frame of the message from signal values. The multiplexer's value (when not given, the lowest
 * one that a signal has) picks the multiplexed signals that go in.
 */
export function canEncode(
  msg: CanMessageDef,
  values: Readonly<Record<string, CanInput>>,
): Uint8Array {
  const data = new Uint8Array(msg.length ?? 8);
  const muxSig = msg.signals.find((s) => s.multiplexer === true);
  const pages = msg.signals.flatMap((s) => s.multiplexValue ?? []);
  let mux: bigint | null = null;
  if (muxSig !== undefined) {
    const given = values[muxSig.name];
    mux =
      given === undefined && pages.length > 0 ? BigInt(Math.min(...pages)) : rawOf(muxSig, given);
  }
  for (const sig of msg.signals) {
    if (sig.multiplexValue !== undefined && (mux === null || BigInt(sig.multiplexValue) !== mux))
      continue;
    const raw = sig === muxSig && mux !== null ? mux : rawOf(sig, values[sig.name]);
    canInsert(data, sig.start, sig.length, sig.byteOrder === 'big', raw);
  }
  return data;
}

/** Bytes as lower-case hex without spaces, as frames carry them. */
export function canHex(data: Uint8Array): string {
  return [...data].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Bytes from hex (spaces allowed); null for text that is not whole bytes of hex. */
export function canBytes(hex: string): Uint8Array | null {
  const h = hex.replace(/\s+/g, '');
  if (h.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(h)) return null;
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** A signal's value as the CAN tab shows it: `87.38 km/h`, `D (3)`. */
export function canValueText(d: CanDecoded): string {
  if (d.label !== undefined) return `${d.label} (${rawNumber(d.signal, d.raw).toString()})`;
  const factor = d.signal.factor ?? 1;
  const decimals = Number.isInteger(factor)
    ? 0
    : Math.min(6, Math.max(0, -Math.floor(Math.log10(Math.abs(factor)) + 1e-9)));
  const n =
    d.signal.valueType === 'float32' || d.signal.valueType === 'float64'
      ? String(Number(d.value.toPrecision(7)))
      : d.value.toFixed(decimals);
  return d.signal.unit ? `${n} ${d.signal.unit}` : n;
}
