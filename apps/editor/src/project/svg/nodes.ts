/** SVG layers as nodes of a screen or component: ids, unique names, pictures and fonts. */
import type { Doc } from '@hmicraft/model';

import type { NodeData } from '../nodes';
import { walkLayers, type SvgLayer, type SvgLayers } from './layers';

export interface NodeOptions {
  newId(): string;
  /** Names the document already uses. */
  taken: ReadonlySet<string>;
  /** Asset id of each picture of the drawing; null when it could not be imported. */
  images: readonly (string | null)[];
  /** Font families the project has. */
  fonts: ReadonlySet<string>;
}

/**
 * The drawing as one group at 0, 0 named `name`, with its layers inside. A font the project does
 * not have is left out, so the text shows in the project's own font.
 */
export function svgNodes(drawing: SvgLayers, name: string, o: NodeOptions): NodeData {
  const used = new Set(o.taken);
  const free = (wanted: string): string => {
    let n = wanted;
    for (let i = 2; used.has(n); i++) n = `${wanted}${i}`;
    used.add(n);
    return n;
  };
  const node = (l: SvgLayer): NodeData => {
    const props = { ...l.props };
    const family = props['fontFamily'];
    if (typeof family === 'string' && !o.fonts.has(family.toLowerCase()))
      delete props['fontFamily'];
    if (l.image !== undefined) props['source'] = o.images[l.image] ?? null;
    const out: NodeData = { id: o.newId(), type: l.type, name: free(l.name), props };
    if (l.children) out.children = l.children.map(node);
    return out;
  };
  // A layer named like the file keeps its name: the group around everything gives way.
  const inside = new Set([...walkLayers(drawing.layers)].map((l) => l.name));
  const root = free(inside.has(name) ? `${name}Drawing` : name);
  // Parts outside the drawing's edge are cut off, as a browser shows the file.
  const over = drawing.layers.some((l) => {
    const n = (k: string): number => (typeof l.props[k] === 'number' ? (l.props[k] as number) : 0);
    return (
      n('x') < -0.5 ||
      n('y') < -0.5 ||
      n('x') + n('width') > drawing.width + 0.5 ||
      n('y') + n('height') > drawing.height + 0.5
    );
  });
  return {
    id: o.newId(),
    type: 'group',
    name: root,
    props: { width: drawing.width, height: drawing.height, ...(over ? { clip: true } : {}) },
    children: drawing.layers.map(node),
  };
}

/** The font families of a project, in lower case: its font assets and the built-in one. */
export function projectFonts(assets: readonly Doc[]): Set<string> {
  const out = new Set(['inter']);
  for (const a of assets) {
    const { kind, family } = a.data as { kind?: unknown; family?: unknown };
    if (kind === 'font' && typeof family === 'string') out.add(family.toLowerCase());
  }
  return out;
}

/** Families the drawing asks for that the project does not have. */
export const missingFonts = (drawing: SvgLayers, fonts: ReadonlySet<string>): string[] =>
  drawing.fonts.filter((f) => !fonts.has(f.toLowerCase()));

/** What a drawing holds, in a few words: "5 groups, 12 paths, 3 texts". */
export function summary(drawing: SvgLayers): string {
  const n = new Map<string, number>();
  for (const l of walkLayers(drawing.layers)) n.set(l.type, (n.get(l.type) ?? 0) + 1);
  return [...n].map(([type, k]) => `${k} ${type}${k === 1 ? '' : 's'}`).join(', ');
}
