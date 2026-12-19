/** 11 § 11.8 and § 11.9: reference pictures, the design folder and Claude's memory. */
import { describe, expect, it } from 'vitest';

import { referenceName } from './design-folder';
import { MAX_BRIEF, MAX_USER_NOTES, changeNote } from './memory';
import { boxFromPicture, boxToPicture, gridStep, place, toPicture } from './references';
import { setupTools } from './test-host';

/** The header of a PNG: enough for its size. */
function png(width: number, height: number, tail = 0): Uint8Array {
  const b = new Uint8Array(40);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, width);
  new DataView(b.buffer).setUint32(20, height);
  b[39] = tail;
  return b;
}

describe('11.8 reference pictures', () => {
  it('keeps pictures once, under names that work everywhere', async () => {
    const { host } = setupTools();
    expect(referenceName('Cluster final (2).JPEG')).toBe('cluster-final-2.jpg');
    expect(referenceName('.png')).toBe('png');
    expect(referenceName('日本.png')).toBe('picture.png');
    expect(await host.design.addReference('My Cluster.png', png(1920, 720))).toBe('my-cluster.png');
    expect(await host.design.addReference('My Cluster.png', png(1920, 720))).toBe('my-cluster.png');
    expect(await host.design.addReference('my cluster.png', png(800, 600, 1))).toBe(
      'my-cluster-2.png',
    );
    await host.platform.fs.writeTextAtomic('/projects/Test/design/references/notes.txt', 'x');
    await host.platform.fs.writeTextAtomic('/projects/Test/design/references/broken.png', 'x');
    expect(await host.design.references()).toEqual([
      { name: 'my-cluster-2.png', width: 800, height: 600 },
      { name: 'my-cluster.png', width: 1920, height: 720 },
    ]);
    await expect(
      host.design.addReference('big.png', new Uint8Array(21 * 1024 * 1024)),
    ).rejects.toThrow('20 MB');
  });

  it('speaks in the px of the display', () => {
    const device = { width: 1920, height: 720 };
    const twice = place({ name: 'a.png', width: 3840, height: 1440 }, device, undefined);
    expect(twice).toMatchObject({ width: 1920, height: 720, onDisplay: true });
    expect(toPicture(twice, 100, 50)).toEqual([200, 100]);
    const box = { x: 10, y: 20, width: 30, height: 40 };
    expect(boxFromPicture(twice, boxToPicture(twice, box))).toEqual(box);

    const photo = { name: 'b.jpg', width: 1600, height: 1200 };
    expect(place(photo, device, undefined)).toMatchObject({ width: 1600, onDisplay: false });
    const part = place(photo, device, { x: 100, y: 300, width: 960, height: 360 });
    expect(toPicture(part, 1920, 720)).toEqual([1060, 660]);
    expect(() => place(photo, device, { x: 1000, y: 0, width: 960, height: 360 })).toThrow(
      'inside the picture, which is 1600×1200',
    );
    expect([1920, 720, 90, 8].map(gridStep)).toEqual([500, 100, 20, 1]);
  });

  it('tells Claude which pictures there are and what is missing', async () => {
    const { host, call } = setupTools();
    expect((await call('view_reference')).text).toContain('There is no reference picture');
    await host.design.addReference('one.png', png(1920, 1080));
    await host.design.addReference('two.png', png(1920, 1080, 1));
    expect((await call('view_reference')).text).toContain(
      'Give "name". References: one.png, two.png',
    );
    expect((await call('view_reference', { name: '../secret.png' })).text).toContain(
      'No reference',
    );
    expect((await call('measure_reference', { name: 'one' })).text).toContain(
      'Give "points", "lines" or "regions"',
    );
    expect((await call('compare_reference', { name: 'one', doc: 'vehicle' })).text).toContain(
      'is no screen',
    );
    const overview = (await call('get_project')).text;
    expect(overview).toContain('one.png 1920×1080');
    expect(overview).toContain('None yet.');
  });
});

describe('11.9 memory', () => {
  it('adds, replaces and removes single notes', () => {
    let t = changeNote('', { section: 'Look', note: 'Dark blue, no gradients' }, 'project');
    t = changeNote(t, { section: 'look', note: 'One accent color: #3D8BFF' }, 'project');
    t = changeNote(t, { section: 'Decisions', note: 'km/h only, for\nthe EU launch' }, 'project');
    expect(t).toMatch(/^# Design brief\n/);
    expect(t).toContain(
      '## Look\n\n- Dark blue, no gradients\n- One accent color: #3D8BFF\n\n## Decisions\n\n- km/h only, for the EU launch\n',
    );
    // The same note again changes nothing.
    expect(changeNote(t, { section: 'Look', note: 'dark blue,  no gradients' }, 'project')).toBe(t);
    const replaced = changeNote(
      t,
      { section: '', note: 'One accent color: green', replaces: 'One accent' },
      'project',
    );
    expect(replaced).toContain('- Dark blue, no gradients\n- One accent color: green\n');
    expect(changeNote(t, { section: '', note: '', replaces: 'km/h' }, 'project')).not.toContain(
      'km/h',
    );
  });

  it('keeps what people wrote, and says what it cannot do', () => {
    const own =
      '# Brief\n\nText of a person.\n\n## Look\n- short\n  and its second line\n- other\n';
    const t = changeNote(own, { section: 'Look', note: 'new', replaces: 'short' }, 'project');
    expect(t).toBe('# Brief\n\nText of a person.\n\n## Look\n- new\n- other\n');
    const change = (note: string, replaces?: string) => () =>
      changeNote(own, { section: 'Look', note, replaces }, 'project');
    expect(change('x', 'nothing like it')).toThrow('No note contains');
    expect(change('x', 'o')).toThrow('notes contain');
    expect(change('')).toThrow('Give a "note"');
    expect(change('x'.repeat(MAX_BRIEF))).toThrow('the limit is 12000');
    expect(() =>
      changeNote('', { section: 'Wishes', note: 'x'.repeat(MAX_USER_NOTES) }, 'user'),
    ).toThrow('the limit is 4000');
  });

  it('writes the brief into the project and wishes into the settings', async () => {
    const { host, call } = setupTools();
    const undoable = host.store.canUndo();
    await call('remember', { about: 'project', section: 'Product', note: 'Hybrid car, 1920×720' });
    await call('remember', { about: 'user', note: 'Short answers' });
    expect(await host.platform.fs.readText('/projects/Test/design/brief.md')).toContain(
      '## Product\n\n- Hybrid car, 1920×720',
    );
    expect(host.notes).toBe('# About the user\n\n## Wishes\n\n- Short answers\n');
    expect(host.store.canUndo()).toBe(undoable);
    expect((await call('get_project')).text).toContain('- Hybrid car, 1920×720');
    const look = setupTools(host, 'look');
    expect((await look.call('remember', { about: 'project', note: 'x' })).ok).toBe(false);
  });
});
