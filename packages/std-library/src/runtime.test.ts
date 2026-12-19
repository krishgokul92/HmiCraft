/**
 * Every standard component instantiates in runtime-core design mode (05 § 5.16), shown at the
 * root through `rootDocId`, in both themes.
 */
import {
  NullRenderBackend,
  type Bundle,
  type Player,
  type TraceEntry,
} from '@hmicraft/runtime-core';
import { createPlayer } from '@hmicraft/logic-native/node';
import type { DeviceProfile } from '@hmicraft/schema';
import { describe, expect, it } from 'vitest';

import { STD_COMPONENTS } from './components';
import { isJsonObject } from './json';
import { counterIds } from './test-utils';
import { getTemplate, templateFiles } from './templates';
import { STD_THEMES } from './tokens';

/**
 * Warning codes that only mean "runtime-core does not support this yet" (none since M2, when
 * stack layout, instances and bindings landed). Any other warning, and every error, fails.
 */
const PENDING_RUNTIME_SUPPORT = new Set<string>();

const files = templateFiles('center', 'Runtime test', counterIds());
const bundle = {
  format: 'hmicraft.bundle',
  formatVersion: 1,
  project: files[0]!.data,
  documents: files.slice(1).map((f) => f.data),
  assets: [],
} as unknown as Bundle;
const device: DeviceProfile = getTemplate('center').device;

function traceCode(e: TraceEntry): string | undefined {
  const d: unknown = e.detail;
  return isJsonObject(d) && typeof d['code'] === 'string' ? d['code'] : undefined;
}

/** Shows a document at the root in design mode and runs one step. */
function show(docId: string, theme: string): { player: Player; traces: TraceEntry[] } {
  const player = createPlayer();
  const traces: TraceEntry[] = [];
  player.onTrace((e) => traces.push(e));
  player.load(bundle, {
    mode: 'design',
    deviceProfile: device,
    locale: 'en-US',
    theme,
    seed: 0,
    backend: new NullRenderBackend(),
    rootDocId: docId,
  });
  player.step(16);
  return { player, traces };
}

describe('standard components in runtime-core design mode', () => {
  describe.each(STD_COMPONENTS.map((c) => ({ ...c })))('$name', ({ id }) => {
    it.each([...STD_THEMES])('instantiates in the %s theme without errors', (theme) => {
      const { player, traces } = show(id, theme);
      expect(player.rootInstancePath()).toBe(`root/${id}@0`);
      const problems = traces.filter(
        (e) =>
          e.kind === 'error' ||
          (e.kind === 'warning' && !PENDING_RUNTIME_SUPPORT.has(traceCode(e) ?? '')),
      );
      expect(problems).toEqual([]);

      // A numeric root size is the component's design size (02 § 2.9).
      const root = files.find((f) => f.data['id'] === id)?.data['root'];
      const props = isJsonObject(root) && isJsonObject(root['props']) ? root['props'] : {};
      const box = player.getLayoutBox(`root/${id}@0/n_root`);
      expect(box).not.toBeNull();
      if (typeof props['width'] === 'number') expect(box?.width).toBe(props['width']);
      if (typeof props['height'] === 'number') expect(box?.height).toBe(props['height']);
      player.dispose();
    });
  });
});
