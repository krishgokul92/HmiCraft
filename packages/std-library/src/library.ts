/**
 * The 3D library (07 § 7.13): models in `assets/models` and ready scenes that use them. All are
 * original: `tools/models` makes them by rule, without anyone else's work. Hosts copy the files a project needs into it and
 * create the scene document; from then on both are ordinary parts of that project.
 */
import { CAR_SCENE_PARAMS, carScene } from './car-scene';
import { demoDriveFields, demoDriveParams } from './demo-drive';
import { driverAssistanceScene, DRIVER_ASSISTANCE_PARAMS } from './driver-assistance';
import type { JsonObject } from './json';

export interface LibraryModel {
  /** File in `assets/models`, and its name in a project. */
  file: string;
  title: string;
}

const model = (file: string, title: string): LibraryModel => ({ file, title });

/** Everything that can be added on its own, by id. */
export const LIBRARY_MODELS = {
  sedan: model('sedan.glb', 'Sedan'),
  suv: model('suv.glb', 'SUV'),
  sport: model('sport.glb', 'Sports car'),
  'sedan-traffic': model('sedan-traffic.glb', 'Sedan, for traffic'),
  'suv-traffic': model('suv-traffic.glb', 'SUV, for traffic'),
  'compact-traffic': model('compact-traffic.glb', 'Compact car, for traffic'),
  'van-traffic': model('van-traffic.glb', 'Van, for traffic'),
  truck: model('truck.glb', 'Truck'),
  motorcycle: model('motorcycle.glb', 'Motorcycle'),
  cyclist: model('cyclist.glb', 'Cyclist'),
  pedestrian: model('pedestrian.glb', 'Pedestrian'),
  road: model('road.glb', 'Piece of road'),
  marks: model('marks.glb', 'Marks for driver assistance'),
  stage: model('stage.glb', 'Floor with a ring of light'),
  'studio-night': model('studio-night.hdr', 'Light of a dark studio'),
  'studio-day': model('studio-day.hdr', 'Light of a bright studio'),
  drive: model('drive.csv', 'A recorded minute of driving'),
} as const satisfies Readonly<Record<string, LibraryModel>>;

export type LibraryModelId = keyof typeof LIBRARY_MODELS;

/** Cars a scene can show as the own car. */
export const LIBRARY_CARS = ['sedan', 'suv', 'sport'] as const;
export type LibraryCar = (typeof LIBRARY_CARS)[number];

export interface LibraryScene {
  id: 'driver-assistance' | 'car';
  title: string;
  about: string;
  params: JsonObject;
  /** Files the scene needs besides the car. */
  models: readonly LibraryModelId[];
  /** A recording that moves the scene: a data source named `source`, and the params it drives. */
  demo?: {
    model: LibraryModelId;
    source: string;
    fields(csv: string): JsonObject;
    params(source: string): JsonObject;
  };
  /** Props of a viewport that suit the scene. */
  viewport: JsonObject;
  /** The document without `format`, `id` and `name`. */
  build(ids: Readonly<Record<LibraryModelId, string>>, car: LibraryCar): JsonObject;
}

const VIEWPORT: JsonObject = {
  transparent: true,
  bloom: { strength: 0.5, radius: 0.5, threshold: 0.9 },
};

export const LIBRARY_SCENES: readonly LibraryScene[] = [
  {
    id: 'driver-assistance',
    title: 'Driver assistance scene',
    about: 'The own car from behind, its lanes, the path, distance bars and the traffic around it',
    params: DRIVER_ASSISTANCE_PARAMS,
    models: [
      'sedan-traffic',
      'suv-traffic',
      'compact-traffic',
      'van-traffic',
      'truck',
      'motorcycle',
      'cyclist',
      'pedestrian',
      'road',
      'marks',
      'studio-night',
    ],
    demo: { model: 'drive', source: 'drive', fields: demoDriveFields, params: demoDriveParams },
    viewport: VIEWPORT,
    build: (ids, car) =>
      driverAssistanceScene(
        {
          sedan: ids['sedan-traffic'],
          suv: ids['suv-traffic'],
          compact: ids['compact-traffic'],
          van: ids['van-traffic'],
          truck: ids.truck,
          motorcycle: ids.motorcycle,
          cyclist: ids.cyclist,
          pedestrian: ids.pedestrian,
          road: ids.road,
          marks: ids.marks,
          'studio-night': ids['studio-night'],
        },
        ids[car],
      ),
  },
  {
    id: 'car',
    title: 'Car scene',
    about: 'One car on a dark floor that mirrors it, to turn and to look at from any side',
    params: CAR_SCENE_PARAMS,
    models: ['stage', 'studio-night'],
    // Light paint mirrors the lamps: only the lights themselves shall glow.
    viewport: { ...VIEWPORT, bloom: { strength: 0.5, radius: 0.5, threshold: 1.1 } },
    build: (ids, car) => carScene(ids, ids[car]),
  },
];
