/**
 * Claude's memory (11 § 11.9): two short Markdown texts with a heading per subject and one note
 * per bullet. The project's is `design/brief.md`; the user's is in the app settings. Both are for
 * people too, so a change touches one bullet and leaves everything else as it was written.
 */
export const MAX_BRIEF = 12_000;
export const MAX_USER_NOTES = 4_000;

export const BRIEF_SECTIONS = [
  'Product',
  'Look',
  'Structure',
  'Decisions',
  'Open questions',
] as const;

const NEW_BRIEF = `# Design brief

What this design is and what was decided. Claude reads it at the start of a chat and adds to it.
Change it as you like.
`;

const NEW_USER_NOTES = '# About the user\n';

const isHeading = (line: string): boolean => /^#{1,6}\s/.test(line);
const plain = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();

export interface NoteChange {
  section: string;
  /** The new note; empty to only remove. */
  note: string;
  /** An old note, or a part of it that is found once; the new one takes its place. */
  replaces?: string | undefined;
}

/** Adds, replaces or removes one note. Throws in words Claude can act on. */
export function changeNote(text: string, change: NoteChange, scope: 'project' | 'user'): string {
  const max = scope === 'project' ? MAX_BRIEF : MAX_USER_NOTES;
  const note = change.note.replace(/\s*\n\s*/g, ' ').trim();
  const lines = (text.trim() === '' ? (scope === 'project' ? NEW_BRIEF : NEW_USER_NOTES) : text)
    .trimEnd()
    .split('\n');
  if (change.replaces !== undefined && plain(change.replaces) !== '') {
    const want = plain(change.replaces);
    const hits = lines.flatMap((l, i) =>
      !isHeading(l) && plain(l.replace(/^\s*[-*]\s+/, '')).includes(want) ? [i] : [],
    );
    if (hits.length === 0) throw new Error(`No note contains "${change.replaces}"`);
    if (hits.length > 1)
      throw new Error(`${hits.length} notes contain "${change.replaces}"; give more of the text`);
    const i = hits[0]!;
    // A bullet may run over several lines; they go with it.
    let end = i + 1;
    while (end < lines.length && /^\s+\S/.test(lines[end]!) && !/^\s*[-*]\s/.test(lines[end]!))
      end++;
    lines.splice(i, end - i, ...(note === '' ? [] : [`- ${note}`]));
  } else if (note === '') throw new Error('Give a "note", or "replaces" to remove one');
  else if (lines.some((l) => plain(l.replace(/^\s*[-*]\s+/, '')) === plain(note))) return text;
  else {
    const title = change.section.replace(/[#\n]/g, ' ').trim() || 'Notes';
    let at = lines.findIndex((l) => isHeading(l) && plain(l.replace(/^#+/, '')) === plain(title));
    if (at < 0) {
      lines.push('', `## ${title}`, '');
      at = lines.length - 2;
    }
    let end = lines.findIndex((l, i) => i > at && isHeading(l));
    if (end < 0) end = lines.length;
    while (end > at + 1 && lines[end - 1]!.trim() === '') end--;
    lines.splice(end, 0, ...(end === at + 1 ? ['', `- ${note}`] : [`- ${note}`]));
    const next = end + (end === at + 1 ? 2 : 1);
    if (lines[next] !== undefined && isHeading(lines[next])) lines.splice(next, 0, '');
  }
  const out = `${lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd()}\n`;
  if (out.length > max)
    throw new Error(
      `The notes would be ${out.length} characters long; the limit is ${max}. Replace or remove old ones first`,
    );
  return out;
}
