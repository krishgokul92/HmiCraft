/**
 * Recordings of a CAN bus, for the CAN tab's replay (07 § 7.23): candump logs (`.log`, from
 * Linux's can-utils, with or without `-L`) and Vector ASCII logs (`.asc`, classic CAN and CAN
 * FD). Our own reader of these text formats; error and remote frames are skipped.
 */

/** A recorded frame: `t` in ms from the first frame of the recording. */
export interface CanRecordedFrame {
  t: number;
  id: number;
  extended: boolean;
  /** Bytes in hex. */
  data: string;
}

export interface CanLog {
  format: 'candump' | 'asc';
  frames: CanRecordedFrame[];
  /** Lines with a frame that could not be read, or error and remote frames. */
  skipped: number;
}

const HEX_BYTE = /^[0-9A-Fa-f]{1,2}$/;

function relative(frames: CanRecordedFrame[]): CanRecordedFrame[] {
  if (frames.length === 0) return frames;
  const t0 = Math.min(...frames.map((f) => f.t));
  return frames.map((f) => ({ ...f, t: Math.round((f.t - t0) * 1000) / 1000 }));
}

/** `(1436509052.249713) can0 123#DEADBEEF`, `…#R`, `…##1DEADBEEF` (CAN FD). */
const CANDUMP_L = /^\s*\((\d+(?:\.\d+)?)\)\s+\S+\s+([0-9A-Fa-f]{1,8})#(#?)([0-9A-Fa-f.]*|R\d*)\s*$/;
/** `(1436509052.249713)  can0  123   [4]  DE AD BE EF` (timestamp optional). */
const CANDUMP = /^\s*(?:\((\d+(?:\.\d+)?)\)\s+)?\S+\s+([0-9A-Fa-f]{3,8})\s+\[(\d+)\]\s*(.*)$/;

function readCandump(lines: string[]): CanLog {
  const frames: CanRecordedFrame[] = [];
  let skipped = 0;
  lines.forEach((line, i) => {
    if (line.trim() === '') return;
    const l = CANDUMP_L.exec(line);
    if (l) {
      const idText = l[2]!;
      const id = Number.parseInt(idText, 16);
      let body = l[4]!.replaceAll('.', '');
      // Error frames carry 0x20000000; remote frames carry no data.
      if (body.startsWith('R') || id > 0x1fffffff) {
        skipped++;
        return;
      }
      if (l[3] === '#') body = body.slice(1); // CAN FD: one hex digit of flags first
      if (body.length % 2 !== 0 || body.length > 128) {
        skipped++;
        return;
      }
      frames.push({
        t: Number(l[1]) * 1000,
        id,
        extended: idText.length > 3,
        data: body.toLowerCase(),
      });
      return;
    }
    const m = CANDUMP.exec(line);
    if (m) {
      const idText = m[2]!;
      const id = Number.parseInt(idText, 16);
      const bytes = m[4]!
        .trim()
        .split(/\s+/)
        .filter((b) => b !== '');
      const n = Number(m[3]);
      if (
        id > 0x1fffffff ||
        bytes[0] === 'remote' ||
        bytes.length < n ||
        !bytes.slice(0, n).every((b) => HEX_BYTE.test(b))
      ) {
        skipped++;
        return;
      }
      frames.push({
        t: m[1] !== undefined ? Number(m[1]) * 1000 : i,
        id,
        extended: idText.length > 3,
        data: bytes
          .slice(0, n)
          .map((b) => b.padStart(2, '0').toLowerCase())
          .join(''),
      });
      return;
    }
    skipped++;
  });
  return { format: 'candump', frames: relative(frames), skipped };
}

function readAsc(lines: string[]): CanLog {
  const frames: CanRecordedFrame[] = [];
  let skipped = 0;
  let base = 16;
  for (const line of lines) {
    const t = line.trim();
    const b = /^base\s+(hex|dec)/i.exec(t);
    if (b) {
      base = b[1]!.toLowerCase() === 'dec' ? 10 : 16;
      continue;
    }
    const tok = t.split(/\s+/);
    if (tok.length < 3 || !/^\d+(\.\d+)?$/.test(tok[0]!)) continue;
    const time = Number(tok[0]) * 1000;
    const byte = (s: string): number => Number.parseInt(s, base);
    const idOf = (s: string): { id: number; extended: boolean } | null => {
      const ext = /x$/i.test(s);
      const text = ext ? s.slice(0, -1) : s;
      if (!(base === 16 ? /^[0-9A-Fa-f]+$/ : /^\d+$/).test(text)) return null;
      return {
        id: Number.parseInt(text, base),
        extended: ext || Number.parseInt(text, base) > 0x7ff,
      };
    };
    const bytesHex = (list: string[]): string | null =>
      list.every((s) => (base === 16 ? HEX_BYTE.test(s) : /^\d{1,3}$/.test(s)) && byte(s) < 256)
        ? list.map((s) => byte(s).toString(16).padStart(2, '0')).join('')
        : null;
    if (tok[1]!.toUpperCase() === 'CANFD') {
      // time CANFD channel dir id [name] brs esi dlc length bytes…
      const id = idOf(tok[4] ?? '');
      let k = 5;
      if (tok[k] !== undefined && !/^[01]$/.test(tok[k]!)) k++;
      const length = Number(tok[k + 3]);
      const data = Number.isInteger(length) ? bytesHex(tok.slice(k + 4, k + 4 + length)) : null;
      if (id === null || data === null || data.length !== length * 2) {
        skipped++;
        continue;
      }
      frames.push({ t: time, ...id, data });
      continue;
    }
    // time channel id dir d dlc bytes…  (r: remote frame; ErrorFrame; other events)
    if (!/^\d+$/.test(tok[1]!)) continue;
    if (tok[2] === 'ErrorFrame' || tok[4] === 'r' || tok[4] === 'R') {
      skipped++;
      continue;
    }
    if (tok[4] !== 'd' && tok[4] !== 'D') continue;
    const id = idOf(tok[2]!);
    const n = Number.parseInt(tok[5] ?? '', 16);
    const data = Number.isInteger(n) && n <= 8 ? bytesHex(tok.slice(6, 6 + n)) : null;
    if (id === null || data === null || data.length !== n * 2) {
      skipped++;
      continue;
    }
    frames.push({ t: time, ...id, data });
  }
  return { format: 'asc', frames: relative(frames), skipped };
}

/** Reads a recording; the format is taken from the file name, else from the text. */
export function parseCanLog(text: string, fileName = ''): CanLog {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  const asc =
    /\.asc$/i.test(fileName) ||
    (!/\.log$/i.test(fileName) && lines.some((l) => /^\s*(date|base\s+(hex|dec))\b/i.test(l)));
  return asc ? readAsc(lines) : readCandump(lines);
}
