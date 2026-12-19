/** 11 § 11.10: every building block Claude copies works in a new project. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { addLibraryScene } from '../assets/library';
import { editProject, type EditOp } from './edits';
import { checkArgs } from './json-args';
import { setupTools, templateStore, testHost } from './test-host';
import { editTools } from './tools-edit';

const pages = ['recipes', 'light', 'motion', 'cars'].map((name) => {
  const text = readFileSync(resolve(import.meta.dirname, `guide/${name}.md`), 'utf8');
  return {
    sections: text.match(/^## /gm)!.length,
    recipes: [...text.matchAll(/^## ((?:(?!^## )[\s\S])*?)```json\n([\s\S]*?)```/gm)].map((m) => ({
      title: m[1]!.split('\n')[0]!,
      operations: JSON.parse(m[2]!) as EditOp[],
    })),
  };
});
const recipes = pages.flatMap((p) => p.recipes);

/** What a block must do, beyond starting without a complaint. */
const tryOut: Record<string, { steps: object[]; expected: string[] }> = {
  'Alert manager': {
    steps: [
      { do: 'set_data', path: 'data.alert.raised', value: ['service', 'tyre'] },
      { do: 'wait', ms: 400 },
      { do: 'read', nodes: ['alertTitle.text', 'alertCard.opacity'] },
      { do: 'key', key: 'Enter' },
      { do: 'wait', ms: 400 },
      { do: 'read', data: ['data.alert.current'] },
      { do: 'wait', ms: 7100 },
      { do: 'read', data: ['data.alert.acked'] },
      { do: 'set_data', path: 'data.alert.raised', value: ['brake', 'service'] },
      { do: 'wait', ms: 9000 },
      { do: 'key', key: 'Enter' },
      { do: 'wait', ms: 400 },
    ],
    expected: [
      'alertTitle.text = "Tyre pressure low"',
      'alertCard.opacity = 1',
      'data.alert.current = "service"',
      'data.alert.acked = ["tyre","service"]',
      'alert = critical',
    ],
  },
  'Shell with pages': {
    steps: [
      { do: 'tap', at: 'tabs/tab2' },
      { do: 'wait', ms: 600 },
    ],
    expected: ['scr_map@0'],
  },
  'Drive simulation': {
    steps: [
      { do: 'wait', ms: 12_000 },
      { do: 'read', nodes: ['driveSpeed.text'] },
    ],
    expected: ['driveSpeed.text = "90"'],
  },
  Scenarios: {
    steps: [
      { do: 'key', key: 'n' },
      { do: 'key', key: 'n' },
      { do: 'wait', ms: 100 },
      { do: 'read', nodes: ['scenarioTitle.text'], data: ['data.demo.fuel'] },
    ],
    expected: ['scenarioTitle.text = "Fuel low"', 'data.demo.fuel = 6'],
  },
  'Marker on a curved gauge': {
    steps: [
      { do: 'set_data', path: 'data.power.level', value: 0.5 },
      { do: 'wait', ms: 400 },
      // Half way on a gauge from -120° to 120° is the top: the middle of its 10 px ring.
      { do: 'read', nodes: ['powerMarker'] },
    ],
    expected: ['powerMarker: x 317, y 72, width 26, height 26 on screen'],
  },
  'Car on a route': {
    steps: [
      { do: 'wait', ms: 10_000 },
      { do: 'read', nodes: ['routeCar.guideProgress'] },
    ],
    expected: ['routeCar.guideProgress = 0.5'],
  },
  'Calm, sport and a shake': {
    steps: [
      { do: 'key', key: 's' },
      { do: 'wait', ms: 600 },
      // The key itself takes 50 ms.
      { do: 'key', key: 'x' },
      { do: 'wait', ms: 10 },
      { do: 'read', nodes: ['pulseRing.x'] },
      { do: 'wait', ms: 600 },
      { do: 'read', nodes: ['pulseRing.x', 'pulseRing.stroke'] },
    ],
    expected: ['pulseRing.x = 431.99', 'pulseRing.x = 420', 'pulseRing.stroke = "#FF4D4D"'],
  },
  'List from data': {
    steps: [
      { do: 'tap', at: 'contactList[1]' },
      { do: 'wait', ms: 200 },
      { do: 'read', data: ['data.contacts.selected'] },
    ],
    expected: ['data.contacts.selected = 1'],
  },
  'Temperature control': {
    steps: [
      { do: 'tap', at: 'warmer' },
      { do: 'wait', ms: 200 },
      { do: 'read', nodes: ['temperatureValue.text'] },
    ],
    expected: ['temperatureValue.text = "22.0°"'],
  },
  'Media player': {
    steps: [
      { do: 'tap', at: 'playButton' },
      { do: 'wait', ms: 200 },
      { do: 'read', data: ['data.media.playing'] },
    ],
    expected: ['data.media.playing = false'],
  },
  'Segments that light up': {
    steps: [{ do: 'read', nodes: ['revLit.trimEnd', 'revValue.text'] }],
    expected: ['revLit.trimEnd = '],
  },
  'Moods of one display': {
    steps: [
      { do: 'set_data', path: 'data.mood.mode', value: 'sport' },
      { do: 'wait', ms: 1200 },
      { do: 'read', nodes: ['moodNormal.opacity', 'moodSport.opacity'] },
    ],
    expected: ['moodNormal.opacity = 0', 'moodSport.opacity = 1'],
  },
  'Numbers for the view': {
    steps: [
      { do: 'wait', ms: 46_500 },
      {
        do: 'read',
        nodes: ['assistLimit.text', 'assistBrake.opacity'],
        data: ['data.drive.danger'],
      },
    ],
    expected: ['assistLimit.text = "100"', 'assistBrake.opacity = 1', 'data.drive.danger = 2'],
  },
  'Dialog and toast': {
    steps: [
      { do: 'tap', at: 'resetTrip' },
      { do: 'wait', ms: 600 },
      { do: 'tap', at: 'confirm' },
      { do: 'wait', ms: 600 },
    ],
    expected: ['resetToast (cmp_stdToast)'],
  },
};

describe('11.10 recipes', () => {
  it('finds all of them', () => {
    // Every section of `recipes` is one; `light` starts with a section about how light works;
    // `cars` has one block, which needs the recorded drive.
    expect(pages.map((p) => p.recipes.length)).toEqual([
      pages[0]!.sections,
      pages[1]!.sections - 1,
      pages[2]!.sections,
      1,
    ]);
    expect(recipes.length).toBeGreaterThan(20);
    for (const title of Object.keys(tryOut)) expect(recipes.map((r) => r.title)).toContain(title);
  });

  it.each(recipes)('$title works in a new project', async ({ title, operations }) => {
    const { inputSchema } = editTools.find((t) => t.name === 'edit_project')!;
    expect(checkArgs(inputSchema, { label: 'Recipe', operations })).toBeNull();
    for (const template of ['cluster', 'center'] as const) {
      const host = testHost(templateStore(template));
      const problems = () =>
        host.store
          .validate()
          .filter((p) => p.severity !== 'info')
          .map((p) => `${p.severity} ${p.code} ${p.path}: ${p.message}`);
      if (title === 'Numbers for the view')
        await addLibraryScene(host.library, 'driver-assistance');
      const before = problems();
      const result = editProject(host.store, operations, {
        label: 'Recipe',
        device: host.device(),
      });
      expect(result.newProblems.filter((p) => p.severity !== 'info')).toEqual([]);
      expect(problems()).toEqual(before);
      const { call } = setupTools(host);
      const run = await call('play', {
        screen: 'Home',
        steps: [{ do: 'wait', ms: 500 }, ...(tryOut[title]?.steps ?? [])],
      });
      expect(run.ok, run.text).toBe(true);
      expect(run.text).toContain('Console: empty');
      for (const text of tryOut[title]?.expected ?? []) expect(run.text).toContain(text);
    }
  });
});
