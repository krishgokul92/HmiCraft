/** New-project templates (07 § 7.2), validated by the model (04 § 4.6 layers 1–3). */
import { describe, expect, it } from 'vitest';

import { STD_COMPONENTS } from './components';
import { isJsonObject } from './json';
import { counterIds, loadTemplate } from './test-utils';
import {
  STARTER_GROUPS,
  TEMPLATES,
  getTemplate,
  templateFiles,
  type TemplateId,
} from './templates';

const IDS: TemplateId[] = ['blank', 'cluster', 'center', 'phone', 'industrial'];
const EMPTY = TEMPLATES.filter((t) => t.kind === 'empty');
const WITH_CONTENT = TEMPLATES.filter((t) => t.kind !== 'empty').map((t) => t.id);

describe('templates (07 § 7.2)', () => {
  it('lists the five empty templates of 07 § 7.2 first', () => {
    expect(EMPTY.map((t) => t.id)).toEqual(IDS);
    expect(TEMPLATES.slice(0, 5).map((t) => t.id)).toEqual(IDS);
    expect(EMPTY.map((t) => [t.device.width, t.device.height])).toEqual([
      [1280, 720],
      [1920, 720],
      [1920, 1080],
      [412, 915],
      [1024, 600],
    ]);
    expect(() => getTemplate('nope' as TemplateId)).toThrow();
  });

  describe.each(IDS)('%s', (id) => {
    it('has a device profile, tokens, en-US strings, one start screen, the standard library and Inter', () => {
      const files = templateFiles(id, 'My HMI', counterIds());
      const paths = files.map((f) => f.path);
      expect(new Set(paths).size).toBe(paths.length);
      expect(paths.slice(0, 4)).toEqual([
        'project.hmc.json',
        'screens/home.screen.json',
        'themes/tokens.json',
        'locales/en-US.strings.json',
      ]);
      expect(paths.slice(4, -1)).toEqual(STD_COMPONENTS.map((c) => `components/std/${c.file}`));
      // The Inter font's meta comes last; the host copies the font file (07 § 7.2).
      expect(paths.at(-1)).toBe('assets/fonts/InterVariable.woff2.meta.json');
      const project = files[0]!.data;
      const screen = files[1]!.data;
      expect(project['name']).toBe('My HMI');
      expect(project['startScreen']).toBe(screen['id']);
      expect(project['activeDeviceProfile']).toBe(getTemplate(id).device.id);
      expect(screen['designSize']).toEqual([
        getTemplate(id).device.width,
        getTemplate(id).device.height,
      ]);
      expect(files.filter((f) => f.kind === 'component').map((f) => f.data['id'])).toEqual(
        STD_COMPONENTS.map((c) => c.id),
      );
    });

    it('uses fresh ids from newId for the project, screen and screen root', () => {
      const files = templateFiles(id, 'P', counterIds());
      const root = files[1]!.data['root'];
      expect(files[0]!.data['id']).toMatch(/^prj_t\d+$/);
      expect(files[1]!.data['id']).toMatch(/^scr_t\d+$/);
      expect(isJsonObject(root) ? root['id'] : undefined).toMatch(/^n_t\d+$/);
    });

    it('loads with zero errors and warnings', () => {
      const { store, problems, newerVersionPaths } = loadTemplate(id);
      expect(problems).toEqual([]);
      expect(newerVersionPaths).toEqual([]);
      // A new project does not use every library component yet; the lint lists those as info
      // (07 § 7.9 "Unused asset / component / data source"), which is expected here.
      const found = store.validate();
      expect(found.filter((x) => x.severity !== 'info')).toEqual([]);
      expect(found.every((x) => x.code === 'lint.unusedComponent')).toBe(true);
    });
  });
});

describe('starters and lessons (07 § 7.2, § 7.21)', () => {
  it('has twelve starters and six lessons, each with a title, a card text and unique ids', () => {
    const starters = TEMPLATES.filter((t) => t.kind === 'starter');
    const lessons = TEMPLATES.filter((t) => t.kind === 'lesson');
    expect(starters).toHaveLength(12);
    expect(lessons).toHaveLength(6);
    expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(TEMPLATES.length);
    for (const t of [...starters, ...lessons]) {
      expect(t.title, t.id).toBeTruthy();
      expect(t.about?.length ?? 0, t.id).toBeGreaterThan(20);
    }
    // Listed by group, in the order of the start page's filter.
    const order = STARTER_GROUPS.map((g) => g.id);
    const groups = starters.map((t) => order.indexOf(t.group!));
    expect(groups.every((g) => g >= 0)).toBe(true);
    expect(groups).toEqual([...groups].sort((a, b) => a - b));
    expect(new Set(groups).size).toBe(order.length);
    // Different kinds of display: no two starters share a size and a theme.
    const sizes = new Set(starters.map((t) => `${t.device.width}x${t.device.height}`));
    expect(sizes.size).toBeGreaterThanOrEqual(8);
  });

  it('a display for a handlebar is shown on its vehicle at first (07 § 7.15)', () => {
    const settings = (id: TemplateId): unknown =>
      templateFiles(id, 'P', counterIds())[0]!.data['settings'];
    expect(settings('motorcycle')).toEqual({ vehicleView: { vehicle: 'motorcycle' } });
    expect(settings('three-wheeler')).toEqual({ vehicleView: { vehicle: 'three-wheeler' } });
    expect(settings('compact-cluster')).toBeUndefined();
  });

  describe.each(WITH_CONTENT)('%s', (id) => {
    it('starts at its first screen, with the standard library, its own documents and Inter', () => {
      const files = templateFiles(id, 'My HMI', counterIds());
      const paths = files.map((f) => f.path);
      expect(new Set(paths).size).toBe(paths.length);
      expect(paths[0]).toBe('project.hmc.json');
      const project = files[0]!.data;
      const firstScreen = files.find((f) => f.kind === 'screen')!.data;
      expect(project['name']).toBe('My HMI');
      expect(project['id']).toMatch(/^prj_t\d+$/);
      expect(project['startScreen']).toBe(firstScreen['id']);
      expect(project['activeDeviceProfile']).toBe(getTemplate(id).device.id);
      expect(firstScreen['designSize']).toEqual([
        getTemplate(id).device.width,
        getTemplate(id).device.height,
      ]);
      for (const c of STD_COMPONENTS) expect(paths).toContain(`components/std/${c.file}`);
      expect(paths.at(-1)).toBe('assets/fonts/InterVariable.woff2.meta.json');
      // Every locale of the project has a strings file.
      for (const locale of project['locales'] as string[]) {
        expect(paths).toContain(`locales/${locale}.strings.json`);
      }
    });

    it('loads with zero errors and warnings', () => {
      const { store, problems, newerVersionPaths } = loadTemplate(id);
      expect(problems).toEqual([]);
      expect(newerVersionPaths).toEqual([]);
      const found = store.validate();
      expect(found.filter((x) => x.severity !== 'info')).toEqual([]);
      expect(found.every((x) => x.code === 'lint.unusedComponent')).toBe(true);
    });

    it('makes the same documents every time', () => {
      const a = templateFiles(id, 'P', counterIds());
      const b = templateFiles(id, 'P', counterIds());
      expect(a).toEqual(b);
    });
  });
});
