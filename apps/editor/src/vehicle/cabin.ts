/**
 * Draws the cabin of the in-vehicle view (07 § 7.15) with the engine: a picture with an opening where
 * the glass of each display is. The running screens lie behind it (`apps/player/src/vehicle.ts`), so
 * nothing is drawn here while nobody looks around.
 */
import type { NativeBackend } from '@hmicraft/renderer-native';
import type { RenderId, ViewportOptions } from '@hmicraft/runtime-core';

import {
  cabinProps,
  layersOf,
  lightLayers,
  MOODS,
  OPEN_LIGHT,
  ownGlow,
  type CabinState,
} from './cabin-look';
import { carOf, isCycle, isOwn, type Steering, type VehicleId } from './cars';
import {
  displayMatrix,
  mirroredLook,
  mirroredPlane,
  type Look,
  type Plane,
  type Vec3,
  wholeLook,
} from './geometry';
import { coverFrom, type Cover } from './numbers';
import { useOwnCabin } from './own-cabin';
import type { DisplayRole } from './panels';
import { eyeShift, movedPlane, placeParts, shownPlaces, type Places } from './places';
import { streetModel } from './street';
import type { Eyes, Mood, Seat } from './vehicle-store';

const FILES = import.meta.glob<string>('./cabins/*/*.{glb,jpg,hdr}', {
  query: '?url',
  import: 'default',
  eager: true,
});

const urlOf = (folder: string, file: string): string => {
  const url = FILES[`./cabins/${folder}/${file}`];
  if (url === undefined) throw new Error(`There is no file ${file} for the ${folder}`);
  return url;
};

/** Sides of the light maps, px (`tools/cabins/light.py`). */
const MAP_SIZE: Readonly<Record<string, number>> = { Body: 2048, Cluster: 2048, Center: 256 };
const VIEW: RenderId = 1;
const SCENE: RenderId = 2;
const CABIN: RenderId = 3;
/** Around a model of one's own, which brings neither street nor light. */
const STREET: RenderId = 4;
const SUN: RenderId = 5;
const GLOWS: readonly (readonly [RenderId, DisplayRole])[] = [
  [6, 'cluster'],
  [7, 'center'],
];

const vec = (v: readonly number[] | undefined): Vec3 => [v?.[0] ?? 0, v?.[1] ?? 0, v?.[2] ?? 0];

/** A car, the side its driver sits on, and typed-in numbers. */
export interface Place {
  vehicle: VehicleId;
  steering: Steering;
  places?: Places | null;
}

/** Where a display is in the cabin. */
export function planeOf({ vehicle, steering, places }: Place, role: DisplayRole): Plane {
  const d = carOf(vehicle).info.displays[role === 'cluster' ? 'Ic' : 'Ivi'];
  const modeled = { center: vec(d?.center), right: vec(d?.right), up: vec(d?.up) };
  const plane = places ? movedPlane(modeled, vehicle, shownPlaces(vehicle, places), role) : modeled;
  return steering === 'right' ? mirroredPlane(plane) : plane;
}

/** The view from a seat at first: ahead, a little toward the middle of the car, or down to the handlebar. */
export function seatLook({ vehicle, steering, places }: Place, asked: Seat, eyes: Eyes): Look {
  const { seats, look } = carOf(vehicle).info;
  const seat = seats[asked] === undefined ? 'driver' : asked;
  const place = seats[seat] ?? {};
  // A model of one's own says itself where a passenger is.
  const by: Vec3 =
    !places || (isOwn(vehicle) && seat === 'passenger')
      ? [0, 0, 0]
      : eyeShift(vehicle, shownPlaces(vehicle, places));
  const moved = (v: readonly number[] | undefined): Vec3 => {
    const [x, y, z] = vec(v);
    return [x + by[0], y + by[1], z + by[2]];
  };
  // The passenger is of average height: the numbers know nothing else.
  const eye = moved(place[eyes === 'average' ? 'eye' : eyes] ?? place['eye']);
  const ahead = { eye, target: moved(look[seat]?.to), fov: look[seat]?.fov ?? 52 };
  return steering === 'right' ? mirroredLook(ahead) : ahead;
}

/** The pixels of a stored light picture. */
async function pixelsOf(url: string): Promise<ImageData> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  const bitmap = await createImageBitmap(await response.blob(), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const paint = canvas.getContext('2d', { willReadFrequently: true });
  if (paint === null) throw new Error('No 2D canvas');
  paint.drawImage(bitmap, 0, 0);
  bitmap.close();
  return paint.getImageData(0, 0, canvas.width, canvas.height);
}

/** Which parts of a drawn picture are there (alpha, 0 to 255). */
function alphaOf(canvas: HTMLCanvasElement): Uint8Array | null {
  const probe = new OffscreenCanvas(canvas.width, canvas.height);
  const paint = probe.getContext('2d', { willReadFrequently: true });
  if (paint === null) return null;
  paint.drawImage(canvas, 0, 0);
  const { data } = paint.getImageData(0, 0, probe.width, probe.height);
  return Uint8Array.from({ length: data.length / 4 }, (_, i) => data[i * 4 + 3] ?? 0);
}

export class Cabin {
  private readonly lights = new Set<string>();
  private readonly loaded = new Set<string>();
  private state: CabinState | null = null;
  private generation = 0;
  private disposed = false;
  /** Made for a model of one's own. */
  private readonly urls: string[] = [];

  private constructor(
    private readonly backend: NativeBackend,
    private readonly vehicle: VehicleId,
  ) {
    backend.createNode(VIEW, 'viewport3d');
    backend.createNode(SCENE, 'scene');
    backend.createNode(CABIN, 'model');
    backend.updateNode(VIEW, { transform: [1, 0, 0, 1, 0, 0], visible: true });
    backend.updateNode(CABIN, {
      transform3d: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      visible: true,
      props: { asset: 'cabin' },
    });
    backend.setChildren(VIEW, [SCENE]);
    backend.setChildren(SCENE, [CABIN]);
    backend.setRoot(VIEW);
    if (!isOwn(vehicle)) return;
    backend.updateNode(CABIN, {
      transform3d: {
        position: [0, 0, 0],
        rotation: [0, useOwnCabin.getState().model?.yaw ?? 0, 0],
        scale: [1, 1, 1],
      },
      props: { asset: 'cabin', castShadow: true, receiveShadow: true },
    });
    backend.createNode(STREET, 'model');
    for (const id of [SUN, ...GLOWS.map(([id]) => id)]) backend.createNode(id, 'light');
    backend.setChildren(SCENE, [CABIN, STREET, SUN, ...GLOWS.map(([id]) => id)]);
  }

  /** Loads the cabin of a car into a backend whose canvas is see-through. */
  static async create(backend: NativeBackend, vehicle: VehicleId): Promise<Cabin> {
    const cabin = new Cabin(backend, vehicle);
    if (!isOwn(vehicle)) {
      await cabin.asset('cabin', 'model', `${vehicle}.glb`);
      return cabin;
    }
    const { model } = useOwnCabin.getState();
    if (model === null) throw new Error('The model is not read yet');
    await cabin.load('cabin', 'model', cabin.urlFor(model.glb), 'model');
    return cabin;
  }

  private urlFor(glb: Uint8Array): string {
    const url = URL.createObjectURL(new Blob([glb.slice()], { type: 'model/gltf-binary' }));
    this.urls.push(url);
    return url;
  }

  private asset(
    id: string,
    kind: 'model' | 'image' | 'environment',
    file: string,
    folder: string = this.vehicle,
  ): Promise<void> {
    return this.load(id, kind, urlOf(folder, file), file);
  }

  private async load(
    id: string,
    kind: 'model' | 'image' | 'environment',
    url: string,
    name: string,
  ): Promise<void> {
    if (this.loaded.has(id)) return;
    const info = await this.backend.loadAsset({ id, kind, url, meta: {} });
    if (!info.ok) throw new Error(`The cabin's ${name} cannot be read: ${info.error ?? ''}`);
    this.loaded.add(id);
  }

  /** Shows a state; the newest call wins. False if a newer one overtook it. */
  async show(state: CabinState): Promise<boolean> {
    const generation = ++this.generation;
    const current = (): boolean => !this.disposed && generation === this.generation;
    if (isOwn(this.vehicle)) {
      await Promise.all([
        this.load('street', 'model', this.urlFor(streetModel()), 'street'),
        this.asset(`street-${state.mood}`, 'image', `street-${state.mood}.jpg`, 'streets'),
        // What a rider has around them: light from all sides.
        this.asset(`around-${state.mood}`, 'environment', `around-${state.mood}.hdr`, 'motorcycle'),
      ]);
      if (!current()) return false;
      this.dress(state);
      return true;
    }
    const { info } = carOf(this.vehicle);
    const layers = lightLayers(info, state);
    const groups = Object.keys(info.light).filter(
      (g) => !(state.center === null ? ['With', 'Center'] : ['Without']).includes(g),
    );
    const needed = groups.map((g) => ({ group: g, layers: layersOf(info, g, layers, state.mood) }));
    const files = needed.flatMap((n) => n.layers).filter((l) => !this.lights.has(l.light));
    await Promise.all([
      this.moodAssets(state.mood),
      ...files.map(async (l) => {
        const p = await pixelsOf(urlOf(this.vehicle, l.file));
        if (this.disposed || this.lights.has(l.light)) return;
        if (this.backend.addLight(l.light, p.width, p.height, p.data)) this.lights.add(l.light);
      }),
    ]);
    if (!current()) return false;
    for (const { group, layers: list } of needed) {
      const side = info.maps?.[group] ?? MAP_SIZE[group] ?? 1024;
      this.backend.mixLight(`light-${group}`, side, side, list);
    }
    // Light of the other mood takes a lot of graphics memory.
    const used = new Set(needed.flatMap((n) => n.layers.map((l) => l.light)));
    for (const light of [...this.lights]) {
      if (used.has(light)) continue;
      this.backend.removeLight(light);
      this.lights.delete(light);
    }
    this.dress(state);
    return true;
  }

  private async moodAssets(mood: Mood): Promise<void> {
    await Promise.all([
      this.asset(`street-${mood}`, 'image', `street-${mood}.jpg`, 'streets'),
      this.asset(`around-${mood}`, 'environment', `around-${mood}.hdr`),
      ...(isCycle(this.vehicle)
        ? [this.asset(`ground-${mood}`, 'image', `ground-${mood}.jpg`, 'streets')]
        : []),
    ]);
  }

  /** Fits the housings to the displays without any light: enough to see what covers a display. */
  arrange(state: CabinState): void {
    this.dress(state);
  }

  private dress(state: CabinState): void {
    const { info } = carOf(this.vehicle);
    const propsOf = (s: CabinState): Record<string, unknown> => ({
      ...cabinProps(info, s),
      ...(s.places === null || isOwn(this.vehicle)
        ? {}
        : placeParts(this.vehicle, shownPlaces(this.vehicle, s.places), s)),
    });
    const props = propsOf(state);
    const before = this.state === null ? {} : propsOf(this.state);
    // An override that is gone gives way to the model's own value.
    const gone = Object.keys(before).filter((k) => !(k in props));
    this.state = state;
    this.backend.updateNode(CABIN, {
      props: { ...props, ...Object.fromEntries(gone.map((k) => [k, null])) },
    });
    const own = isOwn(this.vehicle);
    this.backend.updateNode(SCENE, {
      props: {
        envMap: `around-${state.mood}`,
        envIntensity: own ? OPEN_LIGHT[state.mood].around : (info.shine?.[state.mood] ?? 1),
        background: 'transparent',
      },
    });
    if (own) this.light(state);
  }

  /** Street, sun and the light of the displays for a model that brings no light of its own. */
  private light(state: CabinState): void {
    const place: Place = { vehicle: this.vehicle, steering: 'left', places: state.places };
    const { eye } = seatLook(place, 'driver', 'average');
    const { street } = MOODS[state.mood];
    const { sun } = OPEN_LIGHT[state.mood];
    const at = (position: Vec3, rotation: Vec3 = [0, 0, 0]) => ({
      transform3d: { position, rotation, scale: [1, 1, 1] as Vec3 },
      visible: true,
    });
    this.backend.updateNode(STREET, {
      ...at(eye),
      props: {
        asset: 'street',
        'material.Street.baseColorMap': `street-${state.mood}`,
        'material.Street.baseColor': street,
      },
    });
    this.backend.updateNode(SUN, {
      ...at([0, 0, 0], sun.from),
      props: {
        kind: 'directional',
        color: sun.color,
        intensity: sun.strength,
        castShadow: sun.strength > 0,
      },
    });
    for (const [id, role] of GLOWS) {
      const glow = ownGlow(state, role);
      const { center, right, up } = planeOf(place, role);
      // Just behind the glass: the display does not mirror its own light.
      const out: Vec3 = [
        right[1] * up[2] - right[2] * up[1],
        right[2] * up[0] - right[0] * up[2],
        right[0] * up[1] - right[1] * up[0],
      ];
      this.backend.updateNode(id, {
        ...at([center[0] - out[0] * 0.01, center[1] - out[1] * 0.01, center[2] - out[2] * 0.01]),
        visible: glow !== null,
        props: { kind: 'point', range: 2, ...(glow ?? { intensity: 0 }) },
      });
    }
  }

  /**
   * Draws what the eyes see, into the backend's canvas. `fine`: with more px than the canvas has, so
   * that thin bright lines have smooth edges; it takes about a third longer.
   *
   * A car with the driver on the right is the same cabin in a mirror: it is drawn from the mirrored
   * place, and whoever shows the canvas turns the picture round.
   */
  draw(from: Look, fine = false): void {
    this.drawFrom(this.state?.steering === 'right' ? mirroredLook(from) : from, fine);
  }

  /** From a place in the cabin as it is modeled, with the driver on the left. */
  private drawFrom(look: Look, fine: boolean): void {
    if (this.disposed || this.state === null) return;
    const { width, height } = this.backend.size;
    const viewport: ViewportOptions = {
      camera: null,
      transparent: true,
      renderScale: fine ? 1.5 : 1,
      antialias: true,
      toneMapping: 'neutral',
      exposure: MOODS[this.state.mood].exposure,
      renderMode: 'onDemand',
      editor: {
        camera: {
          position: [...look.eye],
          target: [...look.target],
          fov: look.fov,
          near: 0.03,
          // Around one that is open to the sides the street stands 60 m away, around a car 14 m.
          far: isCycle(this.vehicle) ? 130 : 60,
        },
        grid: false,
        axes: false,
      },
    };
    this.backend.updateNode(VIEW, { size: { width, height }, viewport });
    this.backend.render();
  }

  /**
   * How much of a display is covered for these eyes, by the wheel, the housings and all else: the
   * cabin is drawn from there and read where its glass is open. The driver sits on the left in it.
   * The picture in the canvas is lost: draw again before the browser shows it.
   */
  cover(role: DisplayRole, seat: Seat, eyes: Eyes): Cover | null {
    const display = role === 'cluster' ? this.state?.cluster : this.state?.center;
    if (this.disposed || this.state === null || !display) return null;
    const place: Place = {
      vehicle: this.vehicle,
      steering: 'left',
      places: this.state.places,
    };
    const plane = planeOf(place, role);
    const meters = [display.width / 1000, display.height / 1000] as const;
    const { width, height } = this.backend.canvas;
    const look = wholeLook(seatLook(place, seat, eyes).eye, plane, meters, width, height);
    const matrix = displayMatrix(look, width, height, plane, meters);
    if (matrix === null) return null;
    // Only this display is open: through the glass of the other one it would look uncovered.
    const open = (which: DisplayRole | null) => ({
      'material.IcGlass.window':
        which === null ? this.state?.cluster.on === true : which === 'cluster',
      ...(this.state?.center
        ? {
            'material.IviGlass.window': which === null ? this.state.center.on : which === 'center',
          }
        : {}),
    });
    this.backend.updateNode(CABIN, { props: open(role) });
    this.drawFrom(look, false);
    const alpha = alphaOf(this.backend.canvas);
    this.backend.updateNode(CABIN, { props: open(null) });
    return alpha === null ? null : coverFrom(alpha, width, height, matrix, display);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.backend.dispose();
    for (const url of this.urls) URL.revokeObjectURL(url);
  }
}
