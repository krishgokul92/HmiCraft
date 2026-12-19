/** The tool that adds cars, road users and ready 3D scenes from the library (07 § 7.13). */
import { isJsonObject, type JsonObject } from '@hmicraft/model';
import {
  LIBRARY_CARS,
  LIBRARY_MODELS,
  LIBRARY_SCENES,
  type LibraryCar,
  type LibraryModelId,
  type LibraryScene,
} from '@hmicraft/std-library';

import { addLibraryModel, addLibraryScene } from '../assets/library';
import { textResult, ToolError, type Tool } from './tool-types';

const SCENES = LIBRARY_SCENES.map((s) => s.id);
const MODELS = Object.keys(LIBRARY_MODELS) as LibraryModelId[];

/** One line for each param: name, type, default and what it does. */
export function paramLines(params: JsonObject): string {
  return Object.entries(params)
    .map(([name, p]) => {
      if (!isJsonObject(p)) return `- ${name}`;
      const start = typeof p['default'] === 'string' ? `"${p['default']}"` : String(p['default']);
      return `- ${name} (${String(p['type'])}, ${start}): ${String(p['description'])}`;
    })
    .join('\n');
}

export const libraryTools: readonly Tool[] = [
  {
    name: 'add_from_library',
    title: 'Add from the 3D library',
    edits: true,
    description: [
      'Adds a ready 3D scene or a 3D model that comes with HmiCraft. Scenes:',
      ...LIBRARY_SCENES.map((s) => `- ${s.id}: ${s.about}.`),
      'A scene brings all its models, is an ordinary document you can change, and is driven by params of the viewport3d that shows it; the answer lists them with a node to copy. Read get_guide "cars" for bindings, traffic that moves by itself and how such views are laid out.',
      `Models on their own, for scenes you build: ${MODELS.join(', ')}. Own cars (${LIBRARY_CARS.join(', ')}) are fine enough for close views; "-traffic" ones are light. All are neutral designs, free to use; they look like no real brand.`,
    ].join('\n'),
    inputSchema: {
      type: 'object',
      properties: {
        item: { type: 'string', enum: [...SCENES, ...MODELS] },
        name: { type: 'string', description: 'Name of the scene document' },
        car: { type: 'string', enum: [...LIBRARY_CARS], description: 'The own car. Default: suv' },
        demo: {
          type: 'boolean',
          description:
            'driver-assistance: also add a recorded minute of driving as data source `drive`, which moves everything. Default: true',
        },
      },
      required: ['item'],
      additionalProperties: false,
    },
    run: async (host, args) => {
      if (host.store.readOnly) throw new ToolError('The project is read-only');
      const item = args['item'] as LibraryScene['id'] | LibraryModelId;
      const { name, car, demo } = args as { name?: string; car?: LibraryCar; demo?: boolean };
      if (!(SCENES as string[]).includes(item)) {
        if (name !== undefined || car !== undefined || demo !== undefined)
          throw new ToolError('"name", "car" and "demo" are for scenes');
        const { assetId, added } = await addLibraryModel(host.library, item as LibraryModelId);
        const data = host.store.getDoc(assetId)?.data as JsonObject | undefined;
        return textResult(
          `${added ? 'Imported' : 'The project has it already'}: ${assetId}. ${JSON.stringify(data ?? {})}`,
        );
      }
      const result = await addLibraryScene(host.library, item as LibraryScene['id'], {
        ...(name === undefined ? {} : { name }),
        ...(car === undefined ? {} : { car }),
        ...(demo === undefined ? {} : { demo }),
      });
      const { scene, docId, ids, added, params, source } = result;
      const node = {
        type: 'viewport3d',
        name: scene.id === 'car' ? 'carView' : 'assistView',
        scene: docId,
        params,
        props: { x: 0, y: 0, width: 960, height: 540, ...scene.viewport },
      };
      const cars = LIBRARY_CARS.filter((c) => ids[c] !== undefined).map((c) => `${c} ${ids[c]}`);
      return textResult(
        [
          `Added the scene ${docId} (${host.store.getDoc(docId)?.path ?? ''}) and ${added.length} new models (one Undo step). Own car: ${cars.join(', ')}.`,
          ...(source === undefined
            ? []
            : [
                `The data source "${source}" plays a recorded minute in a loop: data.${source}.speed, power, limit, danger and the fields the params use. For another car, keep the names and change the fields to "value".`,
              ]),
          `Show it with this node: ${JSON.stringify(node)}`,
          'Its params, with type and default; give literals or {"$bind": …}:',
          paramLines(scene.params),
          'Next: get_guide "cars" has the data and the bindings to go with it.',
        ].join('\n'),
      );
    },
  },
];
