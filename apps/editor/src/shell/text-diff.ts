/**
 * Line diff for autosave recovery's Compare (07 § 7.2, P1): what the autosave would change in the
 * file on disk, as a unified diff with context. Myers' O(ND) algorithm after trimming the common
 * head and tail; past `MAX_EDITS` differing lines it gives up on alignment and shows the middle
 * as replaced, which keeps very different documents cheap.
 */

export interface DiffLine {
  kind: 'same' | 'del' | 'add';
  text: string;
  /** 1-based line in the old (disk) text; absent for added lines. */
  oldNo?: number;
  /** 1-based line in the new (autosaved) text; absent for deleted lines. */
  newNo?: number;
}

export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

const MAX_EDITS = 4000;

/** Lines of a text; a final line break does not make an empty last line. */
export function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

type Op = 'same' | 'del' | 'add';

/** Myers' shortest edit script between `a` and `b`, or null past `maxD` edits. */
function myers(a: readonly string[], b: readonly string[], maxD: number): Op[] | null {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, maxD);
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  /** `hist[d][k + d]`: the furthest x on diagonal k after d edits. */
  const hist: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[off + k - 1]! < v[off + k + 1]!)
          ? v[off + k + 1]!
          : v[off + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) found = d;
    }
    hist.push(v.slice(off - d, off + d + 1));
  }
  if (found < 0) return null;
  const ops: Op[] = [];
  let x = n;
  let y = m;
  const at = (d: number, k: number): number => hist[d]![k + d]!;
  for (let d = found; d > 0; d--) {
    const k = x - y;
    const prevK = k === -d || (k !== d && at(d - 1, k - 1) < at(d - 1, k + 1)) ? k + 1 : k - 1;
    const prevX = at(d - 1, prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push('same');
      x--;
      y--;
    }
    if (x === prevX) {
      ops.push('add');
      y--;
    } else {
      ops.push('del');
      x--;
    }
  }
  while (x > 0 && y > 0) {
    ops.push('same');
    x--;
    y--;
  }
  return ops.reverse();
}

/** Every line of `oldText` and `newText`, marked same, deleted or added. */
export function diffLines(oldText: string, newText: string, maxEdits = MAX_EDITS): DiffLine[] {
  const a = splitLines(oldText);
  const b = splitLines(newText);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++;
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  const ops: Op[] = [
    ...Array<Op>(head).fill('same'),
    ...(myers(midA, midB, maxEdits) ?? [
      ...Array<Op>(midA.length).fill('del'),
      ...Array<Op>(midB.length).fill('add'),
    ]),
    ...Array<Op>(tail).fill('same'),
  ];
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  for (const op of ops) {
    if (op === 'same') {
      out.push({ kind: 'same', text: a[i]!, oldNo: i + 1, newNo: j + 1 });
      i++;
      j++;
    } else if (op === 'del') {
      out.push({ kind: 'del', text: a[i]!, oldNo: i + 1 });
      i++;
    } else {
      out.push({ kind: 'add', text: b[j]!, newNo: j + 1 });
      j++;
    }
  }
  return out;
}

/** Groups a diff into hunks with `context` unchanged lines around each change. */
export function diffHunks(lines: readonly DiffLine[], context = 3): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let current: DiffLine[] | null = null;
  let trailing = 0;
  const close = () => {
    if (!current) return;
    // Drop unchanged lines past the context after the last change.
    const body = current.slice(0, current.length - Math.max(0, trailing - context));
    const oldLines = body.filter((l) => l.kind !== 'add').length;
    const newLines = body.filter((l) => l.kind !== 'del').length;
    // The first line of each side in the hunk (0 when the hunk has none, as in `-0,0`).
    const oldStart = body.find((l) => l.oldNo !== undefined)?.oldNo ?? 0;
    const newStart = body.find((l) => l.newNo !== undefined)?.newNo ?? 0;
    hunks.push({ oldStart, oldLines, newStart, newLines, lines: body });
    current = null;
  };
  lines.forEach((line, idx) => {
    if (line.kind === 'same') {
      if (current) {
        current.push(line);
        trailing++;
        if (trailing > context * 2) close();
      }
      return;
    }
    if (!current) {
      current = lines.slice(Math.max(0, idx - context), idx).slice();
    }
    current.push(line);
    trailing = 0;
  });
  close();
  return hunks;
}

/** Added and deleted line counts. */
export function diffStats(lines: readonly DiffLine[]): { added: number; deleted: number } {
  let added = 0;
  let deleted = 0;
  for (const l of lines) {
    if (l.kind === 'add') added++;
    else if (l.kind === 'del') deleted++;
  }
  return { added, deleted };
}
