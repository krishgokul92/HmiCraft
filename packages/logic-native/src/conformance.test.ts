/**
 * The behavior tests (09 § 9.5) with the native logic: today's runner, with players of the
 * WebAssembly module instead of `createPlayer` (Docs/plans/native-engine.md, stage 7).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  FIXTURE_TIMEOUT_MS,
  fixtureNames,
  readFixtureJson,
  runFixture,
  type FixtureMeta,
} from '@hmicraft/runtime-core/conformance';
import { describe, expect, it } from 'vitest';

import { loadNativeLogic } from './module';

const CONFORMANCE = new URL('../../../conformance/', import.meta.url);
const logic = await loadNativeLogic(
  new Uint8Array(readFileSync(new URL('./generated/artz_logic.wasm', import.meta.url))),
);

describe('behavior tests with the native logic', () => {
  for (const name of fixtureNames) {
    const meta = readFixtureJson<FixtureMeta>(
      join(decodeURIComponent(CONFORMANCE.pathname.replace(/^\/([A-Za-z]:)/, '$1')), name),
      'fixture.json',
    );
    it(
      `${name}: ${meta.description}`,
      async () => {
        expect(await runFixture(name, () => logic.createPlayer())).toEqual([]);
      },
      FIXTURE_TIMEOUT_MS,
    );
  }
});
