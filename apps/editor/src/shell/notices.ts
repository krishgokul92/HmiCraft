/** The generated `THIRD_PARTY_NOTICES.md` as lists, for the Licenses tab of About HmiCraft. */
export interface NoticeItem {
  name: string;
  version: string;
  license: string;
  copyright: string;
  source: string;
}

export interface NoticeGroup {
  title: string;
  items: readonly NoticeItem[];
}

/** The cells of a table row, without the outer bars; null for anything else. */
function cells(line: string): string[] | null {
  if (!line.startsWith('| ') || !line.trimEnd().endsWith('|')) return null;
  return line
    .trim()
    .slice(1, -1)
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, '|').replace(/`/g, ''));
}

/** Reads the tables below each `##` heading; text it does not know gives no groups. */
export function parseNotices(text: string): NoticeGroup[] {
  const groups: { title: string; items: NoticeItem[] }[] = [];
  let rows = 0;
  for (const line of text.split(/\r?\n/)) {
    const heading = /^## (.+)$/.exec(line);
    if (heading) {
      groups.push({ title: heading[1]!.replace(/ \(\d+\)$/, ''), items: [] });
      rows = 0;
      continue;
    }
    const c = cells(line);
    const group = groups.at(-1);
    if (c === null || group === undefined) continue;
    // The first two rows are the head and its rule.
    if (++rows <= 2) continue;
    if (c.length >= 5)
      group.items.push({
        name: c[0]!,
        version: c[1]!,
        license: c[2]!,
        copyright: c[3]!,
        source: c[4]!,
      });
    // Bundled content: item, where, license.
    else if (c.length === 3)
      group.items.push({ name: c[0]!, version: '', license: c[2]!, copyright: '', source: c[1]! });
  }
  return groups.filter((g) => g.items.length > 0);
}

/** The items that contain every word of `query`, in their groups. */
export function searchNotices(groups: readonly NoticeGroup[], query: string): NoticeGroup[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...groups];
  return groups
    .map((g) => ({
      title: g.title,
      items: g.items.filter((i) => {
        const text = `${i.name} ${i.license} ${i.copyright}`.toLowerCase();
        return words.every((w) => text.includes(w));
      }),
    }))
    .filter((g) => g.items.length > 0);
}
