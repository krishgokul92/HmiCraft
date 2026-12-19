/**
 * Claude's text in the chat panel (11 § 11.7.4): headings, lists, bold, italics and code. It
 * builds React elements and never HTML, so nothing in a reply can become markup, a link or a
 * loaded picture; anything else shows as the characters it is.
 */
import { memo, type ReactNode } from 'react';

const INLINE = /(`[^`\n]+`|\*\*[^\n]+?\*\*|\*[^\s*][^*\n]*\*)/g;

function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    if (i % 2 === 0) return part;
    if (part.startsWith('`')) return <code key={i}>{part.slice(1, -1)}</code>;
    if (part.startsWith('**')) return <strong key={i}>{inline(part.slice(2, -2))}</strong>;
    return <em key={i}>{part.slice(1, -1)}</em>;
  });
}

const ITEM = /^(\s*)(?:[-*•]|(\d+)[.)])\s+(.*)$/;

interface Item {
  text: string;
  children: Item[];
  ordered: boolean;
  start: number;
}

function List({ items }: { items: readonly Item[] }) {
  const body = items.map((item, i) => (
    <li key={i}>
      {inline(item.text)}
      {item.children.length > 0 && <List items={item.children} />}
    </li>
  ));
  const first = items[0]!;
  return first.ordered ? <ol start={first.start}>{body}</ol> : <ul>{body}</ul>;
}

/** Markdown as React elements. A reply that is still being written shows as far as it got. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const lines = text.split('\n');
  const out: ReactNode[] = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i]!;
    const key = i;
    if (line.trim() === '') {
      i++;
      continue;
    }
    const fence = /^\s*(`{3,})/.exec(line)?.[1];
    if (fence !== undefined) {
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i]!.trim().startsWith(fence); i++) code.push(lines[i]!);
      i++;
      out.push(<pre key={key}>{code.join('\n')}</pre>);
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading !== null) {
      out.push(<h4 key={key}>{inline(heading[1]!)}</h4>);
      i++;
      continue;
    }
    if (ITEM.test(line)) {
      const top: Item[] = [];
      let last: Item | null = null;
      const indent = ITEM.exec(line)![1]!.length;
      for (; i < lines.length; i++) {
        const m = ITEM.exec(lines[i]!);
        if (m === null) {
          // A line that goes on with the item above it.
          if (last === null || !/^\s+\S/.test(lines[i]!)) break;
          last.text += ` ${lines[i]!.trim()}`;
          continue;
        }
        const item: Item = {
          text: m[3]!,
          children: [],
          ordered: m[2] !== undefined,
          start: Number(m[2] ?? 1),
        };
        const parent = top[top.length - 1];
        if (m[1]!.length > indent && parent !== undefined) parent.children.push(item);
        else if (parent !== undefined && parent.ordered !== item.ordered) break;
        else top.push(item);
        last = item;
      }
      out.push(<List key={key} items={top} />);
      continue;
    }
    const paragraph = [line];
    for (i++; i < lines.length; i++) {
      const next = lines[i]!;
      if (next.trim() === '' || ITEM.test(next) || /^(\s*`{3,}|#{1,6}\s)/.test(next)) break;
      paragraph.push(next);
    }
    out.push(
      <p key={key}>
        {paragraph.flatMap((l, n) => (n === 0 ? inline(l) : [<br key={`br${n}`} />, ...inline(l)]))}
      </p>,
    );
  }
  return <>{out}</>;
});
