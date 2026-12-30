/**
 * The cabin model of one's own that the project shows (07 § 7.15): read from the project folder, or put
 * there. It is no asset of the project, so nothing of it goes into a vehicle.
 */
import { create } from 'zustand';

import { basename, joinPath } from '../platform/paths';
import type { PlatformServices } from '../platform/types';
import { setOwnCar } from './cars';
import { MODEL_FOLDER } from './displays';
import { readOwnModel, type OwnModel } from './own-model';

interface OwnCabin {
  file: string | null;
  state: 'none' | 'loading' | 'ready' | 'missing';
  /** Counts the models that were read. */
  version: number;
  model: OwnModel | null;
  problem: string | null;
}

const NONE: OwnCabin = { file: null, state: 'none', version: 0, model: null, problem: null };

export const useOwnCabin = create<OwnCabin>()(() => NONE);

/** Larger ones take too long to prepare. */
const MOST_BYTES = 150 * 1024 * 1024;

/** `My Van (2).glb` as a file name that works everywhere. */
export function modelFileName(name: string): string {
  const stem = basename(name)
    .replace(/\.glb$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${stem === '' ? 'cabin' : stem}.glb`;
}

/** Reads a model for whoever needs it: the reader belongs to the open project. */
export const readOwnCabin = (file: string): void => reader?.(file);
let reader: ((file: string) => void) | null = null;

export class OwnCabinReader {
  private disposed = false;
  private readonly read = (file: string): void => void this.open(file);

  constructor(
    private readonly platform: PlatformServices,
    private readonly root: string,
  ) {
    setOwnCar(null);
    useOwnCabin.setState(NONE);
    reader = this.read;
  }

  /** Reads the model if it was not read yet. */
  async open(file: string): Promise<void> {
    if (this.disposed || useOwnCabin.getState().file === file) return;
    useOwnCabin.setState({ file, state: 'loading', problem: null });
    try {
      const bytes = await this.platform.fs.readBinary(joinPath(this.root, file)).catch(() => {
        throw new Error(`The file ${file} is not in the project folder`);
      });
      this.show(file, readOwnModel(bytes));
    } catch (e) {
      if (this.disposed || useOwnCabin.getState().file !== file) return;
      setOwnCar(null);
      const problem = e instanceof Error ? e.message : String(e);
      useOwnCabin.setState((s) => ({
        state: 'missing',
        model: null,
        problem,
        version: s.version + 1,
      }));
    }
  }

  private show(file: string, model: OwnModel): void {
    if (this.disposed) return;
    setOwnCar(model.car);
    useOwnCabin.setState((s) => ({
      file,
      model,
      state: 'ready',
      problem: null,
      version: s.version + 1,
    }));
  }

  /**
   * Asks for a GLB and puts it into the project folder: in place of the one that is shown if it has the
   * same name, never in place of another one. Null if nothing was chosen; throws if the model cannot be
   * used, and changes nothing then.
   */
  async choose(): Promise<string | null> {
    const [picked] = await this.platform.dialogs.pickFiles([
      { name: 'Cabin model (GLB)', extensions: ['glb'] },
    ]);
    if (picked === undefined) return null;
    const bytes = await this.platform.fs.readBinary(picked);
    if (bytes.length > MOST_BYTES) {
      throw new Error(
        `${basename(picked)} has ${Math.round(bytes.length / 1048576)} MB; ${MOST_BYTES / 1048576} MB is the most`,
      );
    }
    const model = readOwnModel(bytes);
    const file = await this.fileFor(modelFileName(picked), bytes);
    await this.platform.fs.writeBinaryAtomic(joinPath(this.root, file), bytes);
    this.show(file, model);
    return file;
  }

  private async fileFor(name: string, bytes: Uint8Array): Promise<string> {
    for (let n = 1; ; n++) {
      const file = `${MODEL_FOLDER}/${n === 1 ? name : name.replace(/\.glb$/, `-${n}.glb`)}`;
      if (file === useOwnCabin.getState().file) return file;
      const there = await this.platform.fs.readBinary(joinPath(this.root, file)).catch(() => null);
      const same = there?.length === bytes.length && there.every((b, i) => b === bytes[i]);
      if (there === null || same) return file;
    }
  }

  dispose(): void {
    if (reader === this.read) reader = null;
    this.disposed = true;
    setOwnCar(null);
    useOwnCabin.setState(NONE);
  }
}
