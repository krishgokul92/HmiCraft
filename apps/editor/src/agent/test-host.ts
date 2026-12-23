/** A headless `AgentHost` for tests: the golden demo or a template, on the null renderer. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  createAssetMeta,
  loadProject,
  serializeDocument,
  type JsonObject,
  type ProjectStore,
} from '@hmicraft/model';
import { NullRenderBackend } from '@hmicraft/runtime-core';
import { createPlayer } from '@hmicraft/logic-native/node';
import type { DeviceProfile } from '@hmicraft/schema';
import { templateFiles, type TemplateId } from '@hmicraft/std-library';

import { assetKindOfFile } from '../assets/asset-info';
import { folderOf, prepareAsset } from '../assets/asset-import';
import { demoStore } from '../export/test-fixtures';
import * as M from '../shell/model-commands';
import type { EngineDeps } from '../canvas/engine';
import { MemoryPlatform } from '../platform/memory';
import { DesignFolder } from './design-folder';
import { AGENT_LABEL } from './edits';
import type { AgentHost } from './tool-types';
import { ToolSet, type AgentAccess, type ToolActivity } from './tools';

export interface TestHost extends AgentHost {
  /** Holds the `design/` folder. */
  platform: MemoryPlatform;
  notes: string;
  saved: number;
  shown: { docId: string; nodeIds: readonly string[] }[];
  imported: { name: string; bytes: Uint8Array }[];
  files: Map<string, Uint8Array>;
  current: { activeDocId: string | null; selection: readonly string[] };
}

export function templateStore(id: TemplateId): ProjectStore {
  let n = 0;
  return loadProject(
    templateFiles(id, 'Test', (prefix) => `${prefix}_t${++n}`).map((f) => ({
      path: f.path,
      text: serializeDocument(f.kind, f.data as JsonObject),
    })),
  ).store;
}

/** The null backend with the canvas features the editor's backends have. */
function backend(): Awaited<ReturnType<EngineDeps['createBackend']>> {
  return Object.assign(new NullRenderBackend(), {
    canvas: document.createElement('canvas'),
    resize: () => {},
    setView: () => {},
    setPasteboard: () => {},
  }) as unknown as Awaited<ReturnType<EngineDeps['createBackend']>>;
}

export function testHost(store: ProjectStore = demoStore()): TestHost {
  const platform = new MemoryPlatform({ files: { '/projects/Test/project.hmc.json': '' } });
  const host: TestHost = {
    store,
    platform,
    design: new DesignFolder(platform.fs, '/projects/Test'),
    notes: '',
    userNotes: {
      read: () => host.notes,
      write: (text) => {
        host.notes = text;
      },
    },
    root: '/projects/Test',
    deps: {
      createPlayer,
      createBackend: () => Promise.resolve(backend()),
      buildBundle: (s) => M.bundle(s, (d) => d.path),
      readDataAsset: (asset) => {
        const path = store.getDoc(asset.id)?.path.replace(/\.meta\.json$/, '') ?? '';
        return new TextDecoder().decode(host.files.get(path) ?? new Uint8Array());
      },
    },
    device: () => {
      const p = store.listDocs('project')[0]!.data;
      const list = p['deviceProfiles'] as unknown as DeviceProfile[];
      return list.find((d) => d.id === p['activeDeviceProfile']) ?? list[0]!;
    },
    saved: 0,
    shown: [],
    imported: [],
    files: new Map(),
    current: { activeDocId: null, selection: [] },
    save: () => {
      host.saved++;
      return Promise.resolve(store.dirtyDocs().length);
    },
    importAsset: (name, bytes) => {
      host.imported.push({ name, bytes });
      return Promise.resolve('ast_imported');
    },
    library: {
      store,
      readProjectFile: (path) => host.readProjectFile(path),
      readLibraryFile: (file) =>
        Promise.resolve(
          new Uint8Array(
            readFileSync(
              resolve(__dirname, '../../../../packages/std-library/assets/models', file),
            ),
          ),
        ),
      importAll: async (sources, label, also) => {
        const prepared = await Promise.all(
          sources.map(async (s) => {
            const kind = assetKindOfFile(s.name)!;
            const asset = await prepareAsset(kind, s);
            return { path: `${folderOf(kind)}/${asset.fileName}`, asset };
          }),
        );
        const commands = prepared.map(({ path, asset }) => {
          host.files.set(path, asset.bytes);
          return createAssetMeta(path, asset.meta);
        });
        const ids = () => commands.map((c) => c.result.assetId);
        store.apply({
          label: AGENT_LABEL + label,
          run: (draft) => {
            for (const c of commands) c.run(draft);
            also?.(draft, ids());
          },
        });
        return ids();
      },
      apply: (cmd) =>
        void store.apply({ label: AGENT_LABEL + cmd.label, run: (draft) => cmd.run(draft) }),
    },
    readProjectFile: (path) => {
      const bytes = host.files.get(path);
      return bytes === undefined
        ? Promise.reject(new Error(`No file ${path}`))
        : Promise.resolve(bytes);
    },
    view: () => host.current,
    show: (docId, nodeIds) => void host.shown.push({ docId, nodeIds }),
  };
  return host;
}

/** jsdom has no canvas; this one takes everything and gives a tiny picture. */
export function fakeCanvas(): void {
  const gradient = { addColorStop: () => {} };
  const context = new Proxy(
    {},
    {
      get: (_t, key) => (String(key).endsWith('Gradient') ? () => gradient : () => {}),
      set: () => true,
    },
  );
  (globalThis as { Path2D?: unknown }).Path2D ??= class {};
  HTMLCanvasElement.prototype.getContext = (() =>
    context) as unknown as HTMLCanvasElement['getContext'];
  HTMLCanvasElement.prototype.toBlob = (done: BlobCallback) =>
    done(new Blob(['picture'], { type: 'image/png' }));
}

/** A tool set over a host, with its activity and a `call` that joins the result's texts. */
export function setupTools(host: TestHost | null = testHost(), access: AgentAccess = 'edit') {
  const activity: ToolActivity[] = [];
  const tools = new ToolSet(
    () => host,
    () => access,
    (a) => activity.push(a),
  );
  const call = async (name: string, args: unknown = {}) => {
    const r = await tools.call(name, args);
    const text = r.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n');
    return { text, ok: r.isError !== true };
  };
  return { host: host as TestHost, tools, call, activity };
}
