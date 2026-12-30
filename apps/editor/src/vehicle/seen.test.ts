/** 07 § 7.15, § 7.9 numbers from the seats: hard to read and covered texts, and the Problems list. */
import type { ShownText } from '@hmicraft/protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DRIVE_DEMO_FILES, DRIVE_DEMO_ROOT } from '../platform/drive-demo';
import { MemoryPlatform } from '../platform/memory';
import * as M from '../shell/model-commands';
import { VEHICLES, type VehicleId } from './cars';
import { roleOf } from './CoverGuide';
import type { VehicleDisplayPlan, VehiclePlan } from './displays';
import { useFindings, vehicleProblems } from './findings';
import { coverFrom, INTER_CAPS, type Cover } from './numbers';
import { measuredPlaces } from './places';
import { findingsOf, fontSizes, hardToRead, textNumbers } from './seen';
import { arrangementKey, coverOf, missingCovers, useSeen, VIEWPOINTS } from './seen-store';
import { standing } from './use-watched';
import { createVehicleHost, viewKey } from './vehicle-host';

const caps = (): number => INTER_CAPS;

const display = (
  role: 'cluster' | 'center',
  screen: string,
  px: [number, number],
  mm: [number, number],
): VehicleDisplayPlan => ({
  role,
  screen,
  device: { id: `dev_${role}`, name: role, width: px[0], height: px[1], class: 'embedded' },
  width: mm[0],
  height: mm[1],
  wanted: { width: mm[0], height: mm[1] },
});
const PLAN: VehiclePlan = {
  vehicle: 'sedan',
  steering: 'left',
  cluster: display('cluster', 'scr_cluster', [1920, 720], [292.03, 109.51]),
  center: display('center', 'scr_center', [1920, 1200], [331.3, 207.1]),
  places: null,
};

/** A text of 10 letters, its upper left corner at x, y. */
const text = (path: string, x: number, y: number, size: number, says = path): ShownText => ({
  path,
  text: says,
  size,
  family: 'Inter',
  quad: [
    [x, y],
    [x + size * 5, y],
    [x + size * 5, y + size * 1.2],
    [x, y + size * 1.2],
  ],
});

/** The left tenth is covered. */
const COVER: Cover = {
  cols: 20,
  rows: 10,
  cells: Array.from({ length: 200 }, (_, i) => (i % 20 < 2 ? 1 : 0)),
};

describe('07.15 texts seen from a seat', () => {
  it('the hardest to read come first, covered ones count as hard', () => {
    const texts = [
      text('good', 900, 300, 44),
      text('covered', 10, 300, 44),
      text('small', 900, 300, 25),
      text('tiny', 900, 300, 14),
    ];
    const seen = textNumbers(PLAN, PLAN.cluster, texts, COVER, 'driver', 'average', caps);
    expect(seen.map((t) => [t.path, t.reading])).toEqual([
      ['covered', 'good'],
      ['tiny', 'tooSmall'],
      ['small', 'small'],
      ['good', 'good'],
    ]);
    expect(
      seen
        .filter(hardToRead)
        .map((t) => t.path)
        .sort(),
    ).toEqual(['covered', 'small', 'tiny']);
    expect(seen.find((t) => t.path === 'covered')!.covered).toBeGreaterThan(0.8);
  });

  it('font sizes for a display: smaller for one with larger px', () => {
    const cluster = fontSizes(PLAN, PLAN.cluster, 'driver', 'average', caps);
    // 12 arcminutes in 0.732 m are 2.56 mm: 23.1 px of 0.152 mm, and a little more at a slant.
    expect(cluster).toEqual({ smallest: 24, acceptable: 31, good: 39 });
    const coarse = display('cluster', 'scr_cluster', [800, 480], [154.08, 85.92]);
    const few = fontSizes({ ...PLAN, cluster: coarse }, coarse, 'driver', 'average', caps);
    // As in the table of the plan (Docs/plans/in-vehicle-view.md, section 9).
    expect(few).toEqual({ smallest: 20, acceptable: 27, good: 33 });
    // Letters that fill less of their size need a larger one.
    const low = fontSizes(PLAN, PLAN.cluster, 'driver', 'average', () => 0.6);
    expect(low.smallest).toBeGreaterThan(cluster.smallest);
  });

  it('no car asks for a look further down than 30° to its cluster; two wheels have no limit', () => {
    for (const vehicle of VEHICLES) {
      const found = findingsOf(
        { ...PLAN, vehicle, center: null },
        {},
        () => null,
        caps,
        () => '',
      );
      expect(found).toEqual([]);
    }
  });
});

describe('07.15 texts for a rider', () => {
  it('are named after the rider, without a steering wheel', () => {
    const plan: VehiclePlan = { ...PLAN, vehicle: 'motorcycle', center: null };
    const texts = { cluster: [text('t', 10, 300, 14)] };
    const found = findingsOf(
      plan,
      texts,
      () => COVER,
      caps,
      () => 'km/h',
    );
    expect(found.map((f) => f.code)).toEqual(['vehicle.smallText', 'vehicle.coveredText']);
    expect(found[0]!.message).toContain("from the rider's seat (motorcycle)");
    expect(found[1]!.message).toBe(
      '“km/h” on the cluster is mostly covered for an average rider (motorcycle).',
    );
    const three = findingsOf(
      { ...plan, vehicle: 'three-wheeler' },
      texts,
      () => COVER,
      caps,
      () => 'km/h',
    );
    expect(three.map((f) => f.code)).toEqual(['vehicle.smallText', 'vehicle.coveredText']);
    expect(three[0]!.message).toContain("from the driver's seat (three-wheeler)");
  });
});

describe('07.15 what covers a display', () => {
  beforeEach(() => useSeen.setState({ covers: {} }));

  it('is read from a picture: drawn is covered, beyond the picture, too', () => {
    // 100 × 60 px, the lower half drawn; the display from 10 to 90 and 10 to 50.
    const alpha = Array.from({ length: 6000 }, (_, i) => (i >= 3000 ? 255 : 0));
    const cover = coverFrom(alpha, 100, 60, [80, 0, 10, 0, 40, 10, 0, 0, 1], {
      width: 80,
      height: 40,
    });
    expect([cover.cols, cover.rows]).toEqual([40, 20]);
    expect(cover.cells.slice(0, 400).every((c) => c === 0)).toBe(true);
    expect(cover.cells.slice(400).every((c) => c === 1)).toBe(true);
    const out = coverFrom(alpha, 100, 60, [80, 0, 60, 0, 20, 5, 0, 0, 1], {
      width: 80,
      height: 40,
    });
    expect(out.cells[39]).toBe(1);
    expect(out.cells[0]).toBe(0);
  });

  it('is measured once for a car and its display sizes, for all four places', () => {
    const at = {
      vehicle: 'sedan' as VehicleId,
      cluster: PLAN.cluster,
      center: PLAN.center,
      places: null,
    };
    expect(missingCovers(at)).toHaveLength(8);
    expect(missingCovers({ ...at, center: null })).toHaveLength(4);
    for (const { role, from } of missingCovers(at))
      useSeen.getState().setCover(arrangementKey(at), role, from, COVER);
    expect(missingCovers(at)).toEqual([]);
    expect(missingCovers({ ...at, vehicle: 'suv' })).toHaveLength(8);
    // The wheel is elsewhere then.
    expect(missingCovers({ ...at, places: measuredPlaces('sedan') })).toHaveLength(8);
  });

  it('lies on the other side with the driver on the right', () => {
    for (const from of VIEWPOINTS)
      useSeen.getState().setCover(arrangementKey(PLAN), 'cluster', from, COVER);
    const { covers } = useSeen.getState();
    expect(coverOf(covers, PLAN, 'cluster', 'average')).toBe(COVER);
    const right = coverOf(covers, { ...PLAN, steering: 'right' }, 'cluster', 'average')!;
    expect([right.cells[0], right.cells[19]]).toEqual([0, 1]);
    expect(coverOf(covers, PLAN, 'center', 'average')).toBeNull();
  });

  it('is drawn on the screen a display shows, and on others of its size', () => {
    const size = (width: number, height: number) => ({ width, height });
    expect(roleOf(PLAN, 'scr_center', size(800, 600))).toBe('center');
    expect(roleOf(PLAN, 'scr_other', size(1920, 720))).toBe('cluster');
    expect(roleOf(PLAN, 'scr_other', size(800, 480))).toBeNull();
    expect(roleOf({ ...PLAN, center: null }, 'scr_center', size(1920, 1200))).toBeNull();
  });
});

describe('07.9 findings of the in-vehicle view', () => {
  const make = () => {
    const files = Object.entries(DRIVE_DEMO_FILES).map(([path, text]) => ({
      path: path.slice(DRIVE_DEMO_ROOT.length + 1),
      text,
    }));
    const { store } = M.modelApi.loadProject(files);
    const host = createVehicleHost({
      store: () => store,
      device: () => PLAN.cluster.device,
      platform: new MemoryPlatform(),
      root: DRIVE_DEMO_ROOT,
      projectName: () => 'Drive Demo',
      readAsset: () => Promise.reject(new Error('no file')),
      toast: vi.fn(),
    });
    return { store, host };
  };

  it('come from texts that stand still, not from those that move or change', () => {
    const a = text('a', 10, 10, 20);
    const moved = { ...a, quad: text('a', 10, 40, 20).quad };
    const grown = { ...a, size: 24 };
    const wider = { ...a, quad: text('a', 4, 10, 20).quad };
    const paths = (now: ShownText, before: ShownText[]) =>
      standing({ cluster: [now] }, { cluster: before }).cluster?.map((t) => t.path);
    expect(paths(a, [])).toEqual([]);
    expect(paths(a, [moved])).toEqual([]);
    expect(paths(a, [grown])).toEqual([]);
    expect(paths(a, [a])).toEqual(['a']);
    expect(paths(a, [wider])).toEqual(['a']);
  });

  it('stay until the text they are about changes', () => {
    const { store, host } = make();
    const doc = store.listDocs('screen')[0]!;
    const root = doc.data['root'] as { id: string; children: { id: string; type: string }[] };
    store.apply(
      M.insertNode(doc.id, root.id, 0, {
        id: 'n_tiny',
        type: 'text',
        name: 'tinyText',
        props: { x: 5, y: 300, text: { $bind: '1 + 1' }, fontSize: 14 },
      }),
    );
    const path = `root/${doc.id}@0/n_tiny`;
    const where = (p: string) => (p === path ? { docId: doc.id, nodeId: 'n_tiny' } : null);
    const key = viewKey(PLAN);
    const codes = () => vehicleProblems(store, () => key).map((p) => [p.code, p.nodeId]);

    useSeen.setState({ covers: {} });
    useSeen.getState().setCover(arrangementKey(PLAN), 'cluster', 'average', COVER);
    host.note(PLAN, { cluster: [text(path, 5, 300, 14, '2')] }, caps, where);
    expect(codes().sort()).toEqual([
      ['vehicle.coveredText', 'n_tiny'],
      ['vehicle.smallText', 'n_tiny'],
    ]);
    // Called by its name: its value changes.
    const [first] = vehicleProblems(store, () => key);
    expect(first).toMatchObject({ severity: 'info', docId: doc.id });
    expect(first!.message).toContain('“tinyText” on the cluster');

    // Seen again as before: nothing new. Another screen: it stays.
    const { kept } = useFindings.getState();
    host.note(PLAN, { cluster: [text(path, 5, 300, 14, '3')] }, caps, where);
    host.note(PLAN, { cluster: [] }, caps, where);
    expect(useFindings.getState().kept).toBe(kept);

    // Another car or other displays: they are not about it.
    expect(vehicleProblems(store, () => viewKey({ ...PLAN, vehicle: 'suv' }))).toEqual([]);

    store.apply(
      M.setProps(doc.id, [{ nodeId: 'n_tiny', prop: 'fontSize', value: 40 }], 'Larger text'),
    );
    expect(codes()).toEqual([]);
    host.note(PLAN, { cluster: [text(path, 900, 300, 40, '2')] }, caps, where);
    expect(Object.keys(useFindings.getState().kept)).toEqual([]);
  });

  it('a font that cannot be read counts with usual letters', async () => {
    const { host } = make();
    const heights = await host.capHeights();
    expect(heights('Inter')).toBe(INTER_CAPS);
    expect(heights('Something')).toBeCloseTo(0.7);
  });
});
