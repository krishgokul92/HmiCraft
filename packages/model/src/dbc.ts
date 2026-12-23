/**
 * Reads a DBC file (the common text format for CAN signal catalogs) into the project's CAN
 * catalog (02 § 2.13.1): messages (`BO_`), signals (`SG_`, with multiplexing), named values
 * (`VAL_`), comments (`CM_`), send intervals (`BA_ "GenMsgCycleTime"`), CAN FD frames
 * (`BA_ "VFrameFormat"`) and float signals (`SIG_VALTYPE_`). Our own reader: it keeps what the
 * catalog uses and reports what it skips.
 */

/** A signal of the project's catalog (02 § 2.13.1). */
export interface CanSignalDef {
  name: string;
  start: number;
  length: number;
  byteOrder?: 'little' | 'big';
  signed?: boolean;
  valueType?: 'integer' | 'float32' | 'float64';
  factor?: number;
  offset?: number;
  min?: number;
  max?: number;
  unit?: string;
  comment?: string;
  values?: Record<string, string>;
  multiplexer?: boolean;
  multiplexValue?: number;
}

/** A message of the project's catalog. */
export interface CanMessageDef {
  name: string;
  id: number;
  extended?: boolean;
  fd?: boolean;
  length?: number;
  cycleMs?: number;
  /** How long the values stand without a frame, ms; 0 or absent: for ever. A DBC has none. */
  timeoutMs?: number;
  comment?: string;
  signals: CanSignalDef[];
}

export interface DbcResult {
  messages: CanMessageDef[];
  /** Lines the reader did not understand or skipped, with their numbers. */
  warnings: string[];
}

/** The id DBC files use for signals that belong to no message. */
const INDEPENDENT = 0xc0000000;

/**
 * The statements of a DBC: one a line, except a string (a comment) that runs over several lines.
 * A closing `;` is dropped.
 */
function statements(text: string): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = [];
  let cur = '';
  let start = 1;
  let inString = false;
  const lines = text.split(/\r\n|\n|\r/);
  lines.forEach((raw, i) => {
    if (inString) cur += `\n${raw}`;
    else {
      cur = raw;
      start = i + 1;
    }
    for (let k = 0; k < raw.length; k++) {
      if (raw[k] === '\\') k++;
      else if (raw[k] === '"') inString = !inString;
    }
    if (inString) return;
    const t = cur.trim().replace(/;\s*$/, '').trim();
    if (t !== '') out.push({ line: start, text: t });
  });
  return out;
}

function unquote(s: string): string {
  return s.replace(/^"/, '').replace(/"$/, '').replace(/\\"/g, '"');
}

/** Reads a DBC text. */
export function parseDbc(text: string): DbcResult {
  const warnings: string[] = [];
  const messages: CanMessageDef[] = [];
  const byId = new Map<number, CanMessageDef>();
  let current: CanMessageDef | null = null;
  const fdIds = new Set<number>();
  for (const st of statements(text.replace(/^\uFEFF/, ''))) {
    const s = st.text;
    const bo = /^BO_\s+(\d+)\s+([A-Za-z_][\w]*)\s*:\s*(\d+)\s*([\w]*)/.exec(s);
    if (bo) {
      const raw = Number(bo[1]);
      if (raw === INDEPENDENT) {
        current = null;
        continue;
      }
      const extended = raw >= 0x80000000;
      const id = extended ? raw - 0x80000000 : raw;
      current = {
        name: bo[2]!,
        id,
        ...(extended ? { extended: true } : {}),
        length: Number(bo[3]),
        signals: [],
      };
      messages.push(current);
      byId.set(raw, current);
      // A signal may follow on the same line.
      const rest = s.slice(bo[0].length).trim();
      if (rest.startsWith('SG_')) readSignal(rest, st.line);
      continue;
    }
    if (s.startsWith('SG_')) {
      readSignal(s, st.line);
      continue;
    }
    const val = /^VAL_\s+(\d+)\s+(\w+)\s+(.*)$/.exec(s);
    if (val) {
      const m = byId.get(Number(val[1]));
      const sig = m?.signals.find((x) => x.name === val[2]);
      if (sig) {
        const values: Record<string, string> = {};
        for (const p of val[3]!.matchAll(/(-?\d+)\s+"((?:[^"\\]|\\.)*)"/g))
          values[p[1]!] = unquote(`"${p[2]!}"`);
        if (Object.keys(values).length > 0) sig.values = values;
      }
      continue;
    }
    const cmMsg = /^CM_\s+BO_\s+(\d+)\s+("(?:[^"\\]|\\.)*")/.exec(s);
    if (cmMsg) {
      const m = byId.get(Number(cmMsg[1]));
      if (m) m.comment = unquote(cmMsg[2]!).trim();
      continue;
    }
    const cmSig = /^CM_\s+SG_\s+(\d+)\s+(\w+)\s+("(?:[^"\\]|\\.)*")/.exec(s);
    if (cmSig) {
      const sig = byId.get(Number(cmSig[1]))?.signals.find((x) => x.name === cmSig[2]);
      if (sig) sig.comment = unquote(cmSig[3]!).trim();
      continue;
    }
    const cycle = /^BA_\s+"GenMsgCycleTime"\s+BO_\s+(\d+)\s+(-?[\d.]+)/.exec(s);
    if (cycle) {
      const m = byId.get(Number(cycle[1]));
      if (m) m.cycleMs = Number(cycle[2]);
      continue;
    }
    const format = /^BA_\s+"VFrameFormat"\s+BO_\s+(\d+)\s+(\d+)/.exec(s);
    if (format) {
      // 14 and 15: CAN FD (standard and extended) in the usual attribute definition.
      if (Number(format[2]) >= 14) fdIds.add(Number(format[1]));
      continue;
    }
    const valType = /^SIG_VALTYPE_\s+(\d+)\s+(\w+)\s*:?\s*(\d)/.exec(s);
    if (valType) {
      const sig = byId.get(Number(valType[1]))?.signals.find((x) => x.name === valType[2]);
      if (sig)
        sig.valueType = valType[3] === '1' ? 'float32' : valType[3] === '2' ? 'float64' : 'integer';
      continue;
    }
    if (s.startsWith('SG_MUL_VAL_')) {
      warnings.push(
        `line ${st.line}: extended multiplexing (SG_MUL_VAL_) is not supported; skipped`,
      );
      continue;
    }
  }
  for (const [raw, m] of byId) {
    if (fdIds.has(raw) || (m.length ?? 8) > 8) m.fd = true;
  }
  // The project's catalog leaves out what is the default.
  for (const m of messages) {
    for (const sig of m.signals) {
      if (sig.factor === 1) delete sig.factor;
      if (sig.offset === 0) delete sig.offset;
      if (sig.valueType === 'integer') delete sig.valueType;
    }
  }
  return { messages, warnings };

  function readSignal(s: string, line: number): void {
    const sg =
      /^SG_\s+(\w+)\s*(M|m\d+M?)?\s*:\s*(\d+)\|(\d+)@([01])([+-])\s*\(\s*([^,]+),\s*([^)]+)\)\s*\[\s*([^|\]]*)\|([^\]]*)\]\s*("(?:[^"\\]|\\.)*")?/.exec(
        s,
      );
    if (!sg) {
      warnings.push(`line ${line}: a signal could not be read; skipped`);
      return;
    }
    if (current === null) return;
    const mux = sg[2];
    const factor = Number(sg[7]);
    const offset = Number(sg[8]);
    const min = Number(sg[9]);
    const max = Number(sg[10]);
    const unit = sg[11] ? unquote(sg[11]) : '';
    const sig: CanSignalDef = {
      name: sg[1]!,
      start: Number(sg[3]),
      length: Number(sg[4]),
      ...(sg[5] === '0' ? { byteOrder: 'big' as const } : {}),
      ...(sg[6] === '-' ? { signed: true } : {}),
      factor: Number.isFinite(factor) ? factor : 1,
      offset: Number.isFinite(offset) ? offset : 0,
      ...(Number.isFinite(min) && Number.isFinite(max) && !(min === 0 && max === 0)
        ? { min, max }
        : {}),
      ...(unit !== '' ? { unit } : {}),
    };
    if (mux === 'M') sig.multiplexer = true;
    else if (mux !== undefined && mux.startsWith('m')) {
      sig.multiplexValue = Number.parseInt(mux.slice(1), 10);
      if (mux.endsWith('M')) {
        warnings.push(
          `line ${line}: signal ${sig.name} is a multiplexer inside a multiplexed group; read as multiplexed only`,
        );
      }
    }
    current.signals.push(sig);
  }
}

/** A field name from a signal name: `VehSpd_Kph` → `vehSpdKph`, `ABS_Active` → `absActive`. */
export function fieldNameOf(signal: string): string {
  const parts = signal.split(/[^A-Za-z0-9]+/).filter((p) => p !== '');
  const words = parts.map((p, i) => {
    const lower = /^[A-Z0-9]+$/.test(p) ? p.toLowerCase() : p;
    if (i === 0) return lower.charAt(0).toLowerCase() + lower.slice(1);
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  });
  const name = words.join('') || 'signal';
  return /^[0-9]/.test(name) ? `s${name}` : name;
}
