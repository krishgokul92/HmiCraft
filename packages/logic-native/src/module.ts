/**
 * The WebAssembly module of the logic (`native/web/logic.cpp`). One instance holds any number of
 * players; each answers the calls of its own player into JavaScript (`Module.artzHost`).
 */
import { DocumentPacker } from '@hmicraft/deploy/pack-documents';
import type { Bundle, Player } from '@hmicraft/runtime-core';

import createModule from './generated/artz_logic.mjs';
import { NativePlayer, type HostCalls } from './player';

/** What `logic.cpp` exports, and the parts of Emscripten's runtime it asks for. */
export interface LogicExports {
  HEAPU8: Uint8Array;
  HEAPF64: Float64Array;
  UTF8ToString(pointer: number, maxBytes?: number): string;
  _malloc(size: number): number;
  _free(pointer: number): void;
  _artz_logic_create(): number;
  _artz_logic_destroy(player: number): void;
  _artz_logic_load(
    player: number,
    bytes: number,
    size: number,
    options: number,
    optionsSize: number,
  ): number;
  _artz_logic_step(player: number, dtMs: number): number;
  _artz_logic_change(
    player: number,
    bytes: number,
    size: number,
    change: number,
    changeSize: number,
  ): number;
  _artz_logic_call(player: number, json: number, size: number): number;
  _artz_logic_hash(bytes: number, size: number): number;
  artzHost?: HostCalls;
}

const encoder = new TextEncoder();

/** Calls into the module with texts and bytes copied into its memory. */
export class LogicModule {
  /** The players of this instance, by their number in the module. */
  readonly players = new Map<number, NativePlayer>();

  constructor(readonly m: LogicExports) {
    const of = (p: number): NativePlayer => {
      const player = this.players.get(p);
      if (player === undefined) throw new Error(`No player ${p}`);
      return player;
    };
    m.artzHost = {
      createNode: (p, id, type) => of(p).host.createNode(id, type),
      updateNode: (p, id, json) => of(p).host.updateNode(id, json),
      setChildren: (p, id, children) => of(p).host.setChildren(id, children),
      removeNode: (p, id) => of(p).host.removeNode(id),
      setRoot: (p, id) => of(p).host.setRoot(id),
      measureText: (p, style, content, maxWidth) =>
        of(p).host.measureText(style, content, maxWidth),
      render: (p, ids) => of(p).host.render(ids),
      loadAsset: (p, ticket, id, kind) => of(p).host.loadAsset(ticket, id, kind),
      raycast3d: (p, viewport, ray) => of(p).host.raycast3d(viewport, ray),
      bounds3d: (p, id, part) => of(p).host.bounds3d(id, part),
      clock: (p) => of(p).host.clock(),
      utcOffset: (p, epochMs) => of(p).host.utcOffset(epochMs),
      trace: (p, json) => of(p).host.trace(json),
      log: (p, json) => of(p).host.log(json),
      write: (p, json) => of(p).host.write(json),
      feedConnect: (p, connection, url) => of(p).host.feedConnect(connection, url),
      feedSend: (p, connection, message) => of(p).host.feedSend(connection, message),
      feedClose: (p, connection) => of(p).host.feedClose(connection),
    };
  }

  /** Copies bytes into the module's memory for one call. */
  withBytes<T>(bytes: Uint8Array, use: (at: number, size: number) => T): T {
    const at = this.m._malloc(Math.max(1, bytes.length));
    this.m.HEAPU8.set(bytes, at);
    try {
      return use(at, bytes.length);
    } finally {
      this.m._free(at);
    }
  }

  withText<T>(text: string, use: (at: number, size: number) => T): T {
    return this.withBytes(encoder.encode(text), use);
  }

  /** The text an answer points to (valid until the module's next call). */
  text(at: number): string {
    return at === 0 ? '' : this.m.UTF8ToString(at);
  }

  /**
   * The packer the players of a project share. Its texts and expressions only grow, so every
   * package it makes stays consistent with the earlier ones, and what it made of a document (the
   * same object) or an expression is not made again when the canvas loads the project again.
   * Another project, or many loads (their tables keep every text ever packed), start a new one.
   */
  packerFor(projectId: string): DocumentPacker {
    const shared = this.shared;
    if (shared !== null && shared.project === projectId && shared.packs < 2000) {
      shared.packs++;
      return shared.packer;
    }
    const packer = new DocumentPacker((bytes) => this.hash(bytes));
    this.shared = { project: projectId, packer, packs: 1 };
    return packer;
  }

  private shared: { project: string; packer: DocumentPacker; packs: number } | null = null;

  /** The 64-bit hash that packages check their sections with. */
  hash(bytes: Uint8Array): bigint {
    return this.withBytes(bytes, (at, size) => {
      const out = this.m._artz_logic_hash(at, size) >> 3;
      const low = BigInt(this.m.HEAPF64[out] ?? 0);
      const high = BigInt(this.m.HEAPF64[out + 1] ?? 0);
      return (high << 32n) | low;
    });
  }
}

export interface NativeLogic {
  /** A new player on the native logic, with today's `Player` interface. */
  createPlayer(): Player;
  /**
   * Packs a bundle ahead of its `load`, into the packer its project's players share, so that the
   * load reuses what it made (expressions compiled, documents written). For a moment when the
   * page waits for something else, such as its drawing.
   */
  prepare(bundle: Bundle): void;
}

const compiled = new Map<string, Promise<WebAssembly.Module>>();

async function compile(wasm: string | Uint8Array): Promise<WebAssembly.Module> {
  if (typeof wasm !== 'string') return WebAssembly.compile(wasm.slice());
  let made = compiled.get(wasm);
  if (made === undefined) {
    made = (async () => {
      const response = await fetch(wasm);
      if (!response.ok) throw new Error(`The logic cannot be loaded (${response.status})`);
      return WebAssembly.compile(await response.arrayBuffer());
    })();
    compiled.set(wasm, made);
    made.catch(() => compiled.delete(wasm));
  }
  return made;
}

/**
 * Loads the logic: `wasm` is the URL of its module (`NATIVE_LOGIC_FILES`) or its bytes. One
 * instance serves every player made from it.
 */
export async function loadNativeLogic(wasm: string | Uint8Array): Promise<NativeLogic> {
  const module = await compile(wasm);
  const m = (await createModule({
    instantiateWasm(
      imports: WebAssembly.Imports,
      receive: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void,
    ) {
      void WebAssembly.instantiate(module, imports).then((made) => receive(made, module));
      return {};
    },
  })) as LogicExports;
  const logic = new LogicModule(m);
  return {
    createPlayer: () => new NativePlayer(logic),
    prepare: (bundle) => {
      const id = (bundle.project as { id?: unknown }).id;
      try {
        logic.packerFor(typeof id === 'string' ? id : '').pack(bundle as never);
      } catch {
        // `load` reports what cannot be packed.
      }
    },
  };
}
