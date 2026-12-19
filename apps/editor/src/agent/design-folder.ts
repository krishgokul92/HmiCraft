/**
 * The project's `design/` folder (11 § 11.8, § 11.9): the reference pictures a design follows and
 * the design brief, Claude's memory of the project. Plain files next to the documents; neither the
 * player nor the exports know them.
 */
import type { PlatformFs } from '../platform/types';
import { joinPath } from '../platform/paths';
import { imageSize } from '../project/image-size';

export const REFERENCES = 'design/references';
export const BRIEF = 'design/brief.md';
export const MAX_REFERENCE_BYTES = 20 * 1024 * 1024;

const PICTURE = /\.(png|jpe?g|webp|svg)$/i;

export interface Reference {
  /** File name in `design/references/`. */
  name: string;
  width: number;
  height: number;
}

/** A file name that works everywhere: "Cluster final (2).PNG" → "cluster-final-2.png". */
export function referenceName(name: string): string {
  const dot = name.lastIndexOf('.');
  const stem = (dot > 0 ? name.slice(0, dot) : name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const ext = dot > 0 ? name.slice(dot).toLowerCase() : '';
  return `${stem === '' ? 'picture' : stem}${ext === '.jpeg' ? '.jpg' : ext}`;
}

export class DesignFolder {
  private known: Reference[] | null = null;

  constructor(
    private readonly fs: PlatformFs,
    private readonly root: string,
  ) {}

  private path(rel: string): string {
    return joinPath(this.root, rel);
  }

  /** The reference pictures, by name. Files that are no readable picture are left out. */
  async references(): Promise<Reference[]> {
    const entries = await this.fs.list(this.path(REFERENCES), { recursive: false }).catch(() => []);
    const out: Reference[] = [];
    for (const e of entries) {
      if (e.isDir || !PICTURE.test(e.name) || e.size > MAX_REFERENCE_BYTES) continue;
      const before = this.known?.find((k) => k.name === e.name);
      const size =
        before ?? imageSize(await this.fs.readBinary(e.path).catch(() => new Uint8Array()));
      if (size !== null) out.push({ name: e.name, width: size.width, height: size.height });
    }
    this.known = out;
    return out;
  }

  readReference(name: string): Promise<Uint8Array> {
    // Only names from `references()` get here, so no path leads out of the folder.
    return this.fs.readBinary(this.path(`${REFERENCES}/${name}`));
  }

  /** Stores a picture the user added; the same picture is stored once. Returns its name. */
  async addReference(name: string, bytes: Uint8Array): Promise<string> {
    if (bytes.length > MAX_REFERENCE_BYTES) throw new Error(`${name} is larger than 20 MB.`);
    const wanted = referenceName(name);
    const dot = wanted.lastIndexOf('.');
    for (let i = 1; ; i++) {
      const free = i === 1 ? wanted : `${wanted.slice(0, dot)}-${i}${wanted.slice(dot)}`;
      const there = await this.readReference(free).catch(() => null);
      if (there === null) {
        await this.fs.writeBinaryAtomic(this.path(`${REFERENCES}/${free}`), bytes);
        this.known = null;
        return free;
      }
      if (there.length === bytes.length && there.every((b, k) => b === bytes[k])) return free;
    }
  }

  /** The design brief; empty when there is none. */
  async brief(): Promise<string> {
    return this.fs.readText(this.path(BRIEF)).catch(() => '');
  }

  async writeBrief(text: string): Promise<void> {
    await this.fs.writeTextAtomic(this.path(BRIEF), text.endsWith('\n') ? text : `${text}\n`);
  }
}
