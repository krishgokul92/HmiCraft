/**
 * The result of a client demo (07 § 7.25): what the client marked and wrote, as one HTML file. A
 * browser shows it as a report; the editor reads the same file back (`readResult`), from the JSON
 * that stands in it. It holds no script that runs.
 */

import { escapeHtml } from './web-config';

export type DemoMark = 'ok' | 'notOk';

export interface DemoResultCase {
  id: string;
  name: string;
  /** Null: not checked. */
  mark: DemoMark | null;
  comment?: string;
}

export interface DemoResult {
  format: 'hmicraft.demo-result';
  version: 1;
  demo: {
    /** Of the project that the demo was made from. */
    project: string;
    title: string;
    client?: string;
    /** When the demo was made (ISO). */
    made?: string;
  };
  /** Who checked it, as they wrote it. */
  by?: string;
  /** When it was saved (ISO). */
  at: string;
  comment?: string;
  cases: DemoResultCase[];
}

/** Pictures of the prototype, by use case: how it was when the client marked it. */
export type DemoPictures = ReadonlyMap<string, string>;

const RESULT_ID = 'hmicraft-demo-result';
const PICTURE = /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+=*$/;

export const MARK_TEXT: Readonly<Record<DemoMark, string>> = { ok: 'OK', notOk: 'Not OK' };

/** "3 OK, 1 not OK, 2 not checked"; what there is none of is left out. */
export function markCounts(marks: readonly (DemoMark | null)[]): string {
  const count = (m: DemoMark | null): number => marks.filter((x) => x === m).length;
  return (
    [
      [count('ok'), 'OK'],
      [count('notOk'), 'not OK'],
      [count(null), 'not checked'],
    ] as const
  )
    .filter(([n]) => n > 0)
    .map(([n, text]) => `${n} ${text}`)
    .join(', ');
}

/** A moment (ISO) as the report and the editor write it; a damaged one is an empty text. */
export function resultDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short' });
}

/**
 * `Hybrid Cluster`, saved on 2 January at 19:05:30: `hybrid-cluster-result-2027-01-02-190530.html`.
 * With the time the name is a new one each time, and the client sends the right file.
 */
export function resultFileName(title: string, at: Date): string {
  const name = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const two = (...numbers: number[]): string[] => numbers.map((n) => String(n).padStart(2, '0'));
  const day = two(at.getFullYear(), at.getMonth() + 1, at.getDate()).join('-');
  const time = two(at.getHours(), at.getMinutes(), at.getSeconds()).join('');
  return `${name === '' ? 'demo' : name}-result-${day}-${time}.html`;
}

const REPORT_CSS = `
* { box-sizing: border-box; }
body { margin: 0; background: #f7f2ed; color: #2b1a1c; font: 15px/1.5 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
header { background: #191415; color: #f4ebe2; }
.wrap { max-width: 860px; margin: 0 auto; padding: 28px 28px; }
header .wrap { display: flex; align-items: center; gap: 22px; }
header img { display: block; max-height: 56px; max-width: 190px; object-fit: contain; }
header .plate { background: #f4ebe2; padding: 8px 12px; border-radius: 6px; }
h1 { margin: 0; font-size: 26px; line-height: 1.2; font-weight: 650; text-wrap: balance; }
header p { margin: 4px 0 0; color: #c9bab2; }
.counts { margin: 0 0 4px; font-size: 20px; font-weight: 650; }
.meta { margin: 0; color: #6f5d5b; }
.general { margin: 22px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
article { padding: 20px 0; border-top: 1px solid #dccfc6; break-inside: avoid; }
article:first-of-type { margin-top: 26px; }
h2 { display: flex; align-items: baseline; gap: 12px; margin: 0; font-size: 17px; line-height: 1.35; font-weight: 650; overflow-wrap: anywhere; }
.mark { flex: none; min-width: 92px; padding: 2px 9px; border-radius: 5px; font-size: 13px; text-align: center; font-weight: 600; }
.ok { background: #cfe38a; color: #25300a; }
.notOk { background: #8e1f34; color: #fff; }
.none { background: #e9dfd7; color: #6f5d5b; font-weight: 400; }
article p { margin: 8px 0 0 104px; white-space: pre-wrap; overflow-wrap: anywhere; }
article img { display: block; margin: 14px 0 0 104px; width: calc(100% - 104px); max-height: 420px; object-fit: contain; object-position: left top; border-radius: 6px; }
@media (max-width: 560px) {
  .wrap { padding: 20px 18px; }
  header .wrap { flex-wrap: wrap; gap: 14px; }
  article p { margin-left: 0; }
  article img { margin-left: 0; width: 100%; }
}
@media print { body { background: #fff; } .wrap { max-width: none; } article img { max-height: 300px; } }
`;

export interface ReportExtras {
  pictures?: DemoPictures;
  /** The client's logo as a data URL; `plate`: on a light ground. */
  logo?: { src: string; plate: boolean };
}

/** The report. */
export function resultPage(result: DemoResult, { pictures, logo }: ReportExtras = {}): string {
  const { demo, by, comment, cases } = result;
  const img =
    logo === undefined
      ? ''
      : `<img${logo.plate ? ' class="plate"' : ''} src="${escapeHtml(logo.src)}" alt="" />`;
  const who = demo.client === undefined ? '' : `<p>for ${escapeHtml(demo.client)}</p>`;
  const made = demo.made === undefined ? '' : resultDate(demo.made);
  const entry = (c: DemoResultCase): string => {
    const picture = pictures?.get(c.id);
    return `<article>
<h2><span class="mark ${c.mark ?? 'none'}">${c.mark === null ? 'Not checked' : MARK_TEXT[c.mark]}</span>${escapeHtml(c.name)}</h2>
${c.comment === undefined ? '' : `<p>${escapeHtml(c.comment)}</p>\n`}${
      picture === undefined
        ? ''
        : `<img data-case="${escapeHtml(c.id)}" src="${escapeHtml(picture)}" alt="${escapeHtml(c.name)} as it was checked" />\n`
    }</article>`;
  };
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(demo.title)}: result</title>
<style>${REPORT_CSS}</style>
</head>
<body>
<header><div class="wrap">${img}<div><h1>${escapeHtml(demo.title)}</h1>${who}</div></div></header>
<main class="wrap">
<p class="counts">${markCounts(cases.map((c) => c.mark))}</p>
<p class="meta">${by === undefined ? 'Checked' : `Checked by ${escapeHtml(by)}`} on ${resultDate(result.at)}${
    made === '' ? '' : `. Demo of ${made}`
  }.</p>
${comment === undefined ? '' : `<p class="general">${escapeHtml(comment)}</p>\n`}${cases.map(entry).join('\n')}
</main>
<script type="application/json" id="${RESULT_ID}">${JSON.stringify(result).replace(/</g, '\\u003c')}</script>
</body>
</html>
`;
}

// ---- reading it back --------------------------------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The longest text that is taken over from a file: it comes from outside. */
const MAX_TEXT = 20_000;
const MAX_CASES = 1_000;

const text = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() !== '' ? v.slice(0, MAX_TEXT) : undefined;

const given = <K extends string>(key: K, v: unknown): Partial<Record<K, string>> => {
  const t = text(v);
  return t === undefined ? {} : ({ [key]: t } as Partial<Record<K, string>>);
};

/** What a saved result says, with its pictures; null for any other file. */
export function readResult(html: string): { result: DemoResult; pictures: DemoPictures } | null {
  // Nothing in a document made this way runs or is loaded.
  const doc = new DOMParser().parseFromString(html, 'text/html');
  let raw: unknown;
  try {
    raw = JSON.parse(doc.getElementById(RESULT_ID)?.textContent ?? '');
  } catch {
    return null;
  }
  if (!isRecord(raw) || raw['format'] !== 'hmicraft.demo-result' || raw['version'] !== 1)
    return null;
  const { demo, cases } = raw;
  if (!isRecord(demo) || !Array.isArray(cases)) return null;
  const read = new Map<string, DemoResultCase>();
  for (const c of (cases as unknown[]).slice(0, MAX_CASES)) {
    if (!isRecord(c)) continue;
    const id = text(c['id']);
    if (id === undefined) continue;
    const mark = c['mark'] === 'ok' || c['mark'] === 'notOk' ? c['mark'] : null;
    read.set(id, { id, name: text(c['name']) ?? id, mark, ...given('comment', c['comment']) });
  }
  const pictures = new Map<string, string>();
  for (const img of doc.querySelectorAll('img[data-case]')) {
    const [id, src] = [img.getAttribute('data-case') ?? '', img.getAttribute('src') ?? ''];
    if (read.has(id) && PICTURE.test(src)) pictures.set(id, src);
  }
  return {
    result: {
      format: 'hmicraft.demo-result',
      version: 1,
      demo: {
        project: text(demo['project']) ?? '',
        title: text(demo['title']) ?? 'Prototype',
        ...given('client', demo['client']),
        ...given('made', demo['made']),
      },
      ...given('by', raw['by']),
      at: text(raw['at']) ?? '',
      ...given('comment', raw['comment']),
      cases: [...read.values()],
    },
    pictures,
  };
}
