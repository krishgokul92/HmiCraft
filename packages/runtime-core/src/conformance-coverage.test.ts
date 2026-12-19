/**
 * Coverage of the conformance suite (09 § 9.5, 10 § 10.3 "Correctness"): every numbered section
 * of 05 (runtime semantics) and 06 (expressions) must have at least one conformance fixture, and
 * the suite must have at least 300 fixtures.
 *
 * The map from fixtures to sections is the `sections` field of each `conformance/<name>/
 * fixture.json`. A heading with no text of its own (only sub-headings, e.g. "5.7 Input and hit
 * testing") is covered when each of its numbered sub-sections is. P1 sections whose feature is not
 * implemented yet are listed in `NOT_IMPLEMENTED` with the reason; the list may only name P1
 * headings without fixtures, so it shrinks as fixtures arrive.
 *
 * Set `HMC_COVERAGE_OUT=<file>` to write the map (section → fixtures) as JSON.
 *
 * 03 § 3.5 "Easing" is checked by form: every easing it names (`linear`, each `easeIn`/`easeOut`/
 * `easeInOut` × family, the steps, `cubicBezier` and P1 `spring`) must be played by a fixture
 * tagged `03.5` (as an `easing` or `leadEasing` value in one of its documents).
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { CONFORMANCE_DIR, SPEC_DIR } from './test-utils';

/** Chapters whose every numbered section needs a fixture (10 § 10.3). */
const CHAPTERS = ['05', '06'];

/** Minimum number of fixtures (10 § 10.3: "Conformance suite ≥ 300 fixtures"). */
const MIN_FIXTURES = 300;

/** P1 sections with no implementation yet, so no fixture can pass. Remove an entry with its fixture. */
const NOT_IMPLEMENTED: Readonly<Record<string, string>> = {};

/** Directories of `conformance/` that are not fixtures. */
const NOT_FIXTURES = new Set(['tools', 'golden']);

interface Heading {
  /** `05.4.1` for "### 5.4.1 …" in 05-*.md. */
  section: string;
  title: string;
  /** Whether the section has text of its own before the next heading. */
  hasBody: boolean;
}

/** Numbered headings of one spec chapter, in document order. */
function chapterHeadings(chapter: string): Heading[] {
  const file = readdirSync(SPEC_DIR).find((f) => f.startsWith(`${chapter}-`) && f.endsWith('.md'));
  if (file === undefined) throw new Error(`No spec file for chapter ${chapter}`);
  const lines = readFileSync(join(SPEC_DIR, file), 'utf8').split(/\r?\n/);
  const out: Heading[] = [];
  let current: Heading | null = null;
  let inFence = false;
  for (const line of lines) {
    if (line.startsWith('```')) inFence = !inFence;
    const heading = inFence ? null : /^(#{1,6}) (.*)$/.exec(line);
    if (heading !== null) {
      const numbered = /^(\d+(?:\.\d+)+) (.*)$/.exec(heading[2] as string);
      if (numbered === null) {
        // An unnumbered sub-heading ("### Math") is part of its section's text.
        if (current !== null && (heading[1] as string).length > 2) current.hasBody = true;
        continue;
      }
      const parts = (numbered[1] as string).split('.');
      current = {
        section: [String(Number(parts[0])).padStart(2, '0'), ...parts.slice(1)].join('.'),
        title: numbered[2] as string,
        hasBody: false,
      };
      out.push(current);
      continue;
    }
    if (current !== null && line.trim() !== '') current.hasBody = true;
  }
  return out;
}

/** Fixture names by the sections they are tagged with. */
function fixturesBySection(): Map<string, string[]> {
  const map = new Map<string, string[]>();
  if (!existsSync(CONFORMANCE_DIR)) return map;
  for (const name of readdirSync(CONFORMANCE_DIR).sort()) {
    if (NOT_FIXTURES.has(name) || !statSync(join(CONFORMANCE_DIR, name)).isDirectory()) continue;
    const meta = JSON.parse(readFileSync(join(CONFORMANCE_DIR, name, 'fixture.json'), 'utf8')) as {
      sections?: unknown;
    };
    const sections = Array.isArray(meta.sections) ? meta.sections : [];
    for (const s of sections) {
      if (typeof s !== 'string') continue;
      const list = map.get(s) ?? [];
      list.push(name);
      map.set(s, list);
    }
  }
  return map;
}

function fixtureCount(): number {
  return existsSync(CONFORMANCE_DIR)
    ? readdirSync(CONFORMANCE_DIR).filter(
        (n) => !NOT_FIXTURES.has(n) && statSync(join(CONFORMANCE_DIR, n)).isDirectory(),
      ).length
    : 0;
}

describe('10.3 conformance coverage of 05 and 06', () => {
  const headings = CHAPTERS.flatMap(chapterHeadings);
  const bySection = fixturesBySection();

  /** Whether `h` is covered: tagged directly, or a heading without text whose children are. */
  const covered = (h: Heading): boolean => {
    if ((bySection.get(h.section) ?? []).length > 0) return true;
    if (h.hasBody) return false;
    const children = headings.filter(
      (c) =>
        c.section.startsWith(`${h.section}.`) &&
        c.section.split('.').length === h.section.split('.').length + 1,
    );
    return (
      children.length > 0 &&
      children.every((c) => covered(c) || NOT_IMPLEMENTED[c.section] !== undefined)
    );
  };

  it('09.5 the suite has at least 300 fixtures', () => {
    expect(fixtureCount()).toBeGreaterThanOrEqual(MIN_FIXTURES);
  });

  it('09.5 every numbered section of 05 and 06 has a fixture', () => {
    expect(headings.length).toBeGreaterThan(30);
    const missing = headings
      .filter((h) => NOT_IMPLEMENTED[h.section] === undefined && !covered(h))
      .map((h) => `${h.section} ${h.title}`);
    expect(missing, 'sections without a conformance fixture').toEqual([]);

    const out = process.env['HMC_COVERAGE_OUT'];
    if (out !== undefined) {
      const map = headings.map((h) => ({
        section: h.section,
        title: h.title,
        fixtures: bySection.get(h.section) ?? [],
        coveredBySubsections: (bySection.get(h.section) ?? []).length === 0 && covered(h),
        notImplemented: NOT_IMPLEMENTED[h.section] ?? null,
      }));
      writeFileSync(
        out,
        `${JSON.stringify({ fixtures: fixtureCount(), sections: map }, null, 2)}\n`,
      );
    }
  });

  it('09.5 only unimplemented P1 sections without fixtures are exempt', () => {
    const problems: string[] = [];
    for (const [section, reason] of Object.entries(NOT_IMPLEMENTED)) {
      const h = headings.find((x) => x.section === section);
      if (h === undefined) problems.push(`${section}: not a heading of 05 or 06`);
      else if (!h.title.includes('(P1)')) problems.push(`${section}: not a P1 section (${reason})`);
      else if ((bySection.get(section) ?? []).length > 0)
        problems.push(`${section}: has fixtures now; remove it from NOT_IMPLEMENTED`);
    }
    expect(problems).toEqual([]);
  });
});

/** The easing forms 03 § 3.5 "Easing" names, read from its code spans. */
function easingForms(): Set<string> {
  const file = readdirSync(SPEC_DIR).find((f) => f.startsWith('03-') && f.endsWith('.md'));
  if (file === undefined) throw new Error('No spec file for chapter 03');
  const text = readFileSync(join(SPEC_DIR, file), 'utf8');
  const start = text.search(/^### Easing\s*$/m);
  if (start < 0) throw new Error('03 has no "### Easing" heading');
  const rest = text.slice(text.indexOf('\n', start) + 1);
  const end = rest.search(/^#{1,3} /m);
  const body = end < 0 ? rest : rest.slice(0, end);
  const plain = new Set<string>();
  const directions: string[] = [];
  const families: string[] = [];
  for (const m of body.matchAll(/`([^`]+)`/g)) {
    const span = m[1] as string;
    const key = /^\{\s*"(\w+)"/.exec(span);
    if (key !== null) plain.add(key[1] as string);
    else if (/^ease(In|Out|InOut)$/.test(span)) directions.push(span);
    else if (/^[A-Z][a-z]+$/.test(span)) families.push(span);
    else if (/^[a-z]\w*$/.test(span)) plain.add(span);
  }
  for (const d of directions) for (const f of families) plain.add(`${d}${f}`);
  return plain;
}

/** Easing forms played by fixtures tagged `03.5`: names, or `cubicBezier`/`spring` for objects. */
function easingFormsInFixtures(): Map<string, string[]> {
  const used = new Map<string, string[]>();
  const add = (form: string, fixture: string) => {
    const list = used.get(form) ?? [];
    if (!list.includes(fixture)) list.push(fixture);
    used.set(form, list);
  };
  const visit = (v: unknown, fixture: string): void => {
    if (Array.isArray(v)) {
      for (const x of v) visit(x, fixture);
      return;
    }
    if (typeof v !== 'object' || v === null) return;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if ((k === 'easing' || k === 'leadEasing') && typeof x === 'string') add(x, fixture);
      else if ((k === 'easing' || k === 'leadEasing') && typeof x === 'object' && x !== null) {
        const first = Object.keys(x)[0];
        if (first !== undefined) add(first, fixture);
      } else visit(x, fixture);
    }
  };
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) =>
      statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)],
    );
  for (const name of fixturesBySection().get('03.5') ?? []) {
    for (const file of walk(join(CONFORMANCE_DIR, name))) {
      if (!file.endsWith('.json') || /[\\/](fixture|script|expected)\.json$/.test(file)) continue;
      visit(JSON.parse(readFileSync(file, 'utf8')) as unknown, name);
    }
  }
  return used;
}

describe('03.5 conformance coverage of the easings', () => {
  it('03.5 every easing form of 03 § 3.5 "Easing" is played by a fixture tagged 03.5', () => {
    const forms = easingForms();
    // linear, 8 families × 3 directions, stepStart, stepEnd, the example, cubicBezier, spring.
    expect(forms.size).toBeGreaterThanOrEqual(29);
    expect(forms.has('spring') && forms.has('cubicBezier') && forms.has('easeInOutBounce')).toBe(
      true,
    );
    const used = easingFormsInFixtures();
    const missing = [...forms].filter((f) => !used.has(f)).sort();
    expect(missing, 'easings without a 03.5 conformance fixture').toEqual([]);
  });
});
