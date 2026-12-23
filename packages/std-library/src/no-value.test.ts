/**
 * The starters in a device that hears nothing yet: every field of their data has no value. What a
 * layer shows of the data must say so (`--`) and not look like something the device knows.
 */
import { createPlayer } from '@hmicraft/logic-native/node';
import {
  NullRenderBackend,
  type Bundle,
  type Player,
  type PlayerOptions,
} from '@hmicraft/runtime-core';
import { describe, expect, it } from 'vitest';

import { isJsonObject, type JsonObject, type JsonValue } from './json';
import { TEMPLATES, getTemplate, templateFiles, type TemplateId } from './templates';
import { counterIds, walkNodes } from './test-utils';

const LINKED = new Set(['number', 'integer', 'boolean', 'string']);

/** The fields of a data source, each in a message that must keep coming: without it, no value. */
function silent(doc: JsonObject, index: number): JsonObject {
  const signals: JsonValue[] = [];
  const link = (fields: JsonObject): JsonObject =>
    Object.fromEntries(
      Object.entries(fields).map(([name, f]) => {
        if (!isJsonObject(f)) return [name, f];
        if (isJsonObject(f['fields'])) return [name, { ...f, fields: link(f['fields']) }];
        if (!LINKED.has(String(f['type'] ?? 'number'))) return [name, f];
        const signal = `S${signals.length}`;
        signals.push({ name: signal, start: signals.length, length: 1 });
        return [name, { ...f, can: { message: 'All', signal } }];
      }),
    );
  const fields = link(isJsonObject(doc['fields']) ? doc['fields'] : {});
  return {
    ...doc,
    fields,
    can: {
      messages: [
        { name: 'All', id: 256 + index, length: 8, cycleMs: 100, timeoutMs: 500, signals },
      ],
    },
  };
}

/** Plays a template without the simulation. */
function play(id: TemplateId, documents: JsonObject[], project: JsonObject): Player {
  const player = createPlayer();
  const options = {
    mode: 'play',
    simulate: false,
    deviceProfile: getTemplate(id).device,
    locale: 'en-US',
    theme: 'day',
    seed: 0,
    backend: new NullRenderBackend(),
    utcOffsetMinutes: () => 0,
  } as unknown as PlayerOptions;
  player.load(
    {
      format: 'hmicraft.bundle',
      formatVersion: 1,
      project,
      documents,
      assets: [],
    } as unknown as Bundle,
    options,
  );
  return player;
}

/** The texts that depend on data, by layer, on every screen of a template. */
function textsWithoutValues(id: TemplateId): Record<string, unknown> {
  const files = templateFiles(id, 'Test', counterIds());
  const documents = files
    .slice(1)
    .map((f, i) => (f.data['format'] === 'hmicraft.data' ? silent(f.data, i) : f.data));
  const player = play(id, documents, files[0]!.data);
  const out: Record<string, unknown> = {};
  for (const doc of documents.filter((d) => d['format'] === 'hmicraft.screen')) {
    player.resetRoot(String(doc['id']));
    for (let i = 0; i < 130; i++) player.step(16);
    const root = player.rootInstancePath();
    walkNodes(doc, ({ node, props }) => {
      const text = props['text'];
      if (!isJsonObject(text) || !String(text['$bind']).includes('data.')) return;
      const path = `${root}/${String(node['id'])}`;
      out[`${String(doc['name'])}: ${String(node['name'])}`] = player.getDisplayedValue(
        path,
        'text',
      )?.value;
    });
  }
  player.dispose();
  return out;
}

/** Texts that say nothing of the car or the machine: the name of a button, a hint, no gear. */
const NEUTRAL = new Set(['', '-', 'Lock', 'Tap Climate to warm it up']);

describe('starters without a value', () => {
  for (const { id, kind } of TEMPLATES) {
    if (kind === 'empty') continue;
    it(id, () => {
      const shown = Object.entries(textsWithoutValues(id));
      const others = shown.filter(
        ([, text]) => !String(text).includes('--') && !NEUTRAL.has(String(text)),
      );
      expect(Object.fromEntries(others)).toEqual({});
    });
  }
});

it('the charger counts the energy that the power gives', () => {
  const files = templateFiles('charger', 'Test', counterIds());
  const player = play(
    'charger',
    files.slice(1).map((f) => f.data),
    files[0]!.data,
  );
  player.resetRoot('scr_charging');
  player.setDataOverride('data.session.power', 60);
  player.setDataOverride('data.session.startedAt', -10 * 60_000);
  player.step(16);
  const text = (id: string) =>
    player.getDisplayedValue(`${player.rootInstancePath()}/${id}`, 'text')?.value;
  // Ten minutes at 60 kW.
  expect(text('n_stat1Value')).toBe('10.0 kWh');
  expect(text('n_stat2Value')).toBe('10:00');
  player.dispose();
});
