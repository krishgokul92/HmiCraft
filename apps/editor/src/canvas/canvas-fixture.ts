/**
 * Test fixture for the canvas on the real engine: a session with the editor controller, the
 * canvas engine (it draws nothing) and the canvas controller with the context the view gives it.
 */
import { createPlayer } from '@hmicraft/logic-native/node';
import { NullRenderBackend } from '@hmicraft/runtime-core';
import type { DeviceProfile } from '@hmicraft/schema';

import { behaviorFiles, closeController, openController } from '../panels/behavior-fixture';
import { findNode, rootNode, type NodeData } from '../project/nodes';
import type { EditorController } from '../shell/editor-controller';
import * as M from '../shell/model-commands';
import { docView, useEditor } from '../state/editor-store';
import { useTimeline } from '../state/timeline-store';
import { canvasContext } from './context';
import { CanvasController, type PointerInfo } from './controller';
import { CanvasEngine, type EngineDeps } from './engine';
import { registerController, registerEngine } from './registry';

const DEVICE: DeviceProfile = {
  id: 'dev_d',
  name: 'D',
  width: 1920,
  height: 1080,
  class: 'desktop',
};

/** What an engine needs, without a picture. */
export const NULL_ENGINE: EngineDeps = {
  createPlayer,
  createBackend: () =>
    Promise.resolve(
      Object.assign(new NullRenderBackend(), {
        canvas: document.createElement('canvas'),
        resize: () => {},
        setView: () => {},
        setPasteboard: () => {},
      }),
    ),
  buildBundle: (store) => M.bundle(store, () => 'about:blank'),
};

/** The Vehicle screen of the behavior fixture with these layers instead of its own. */
export function vehicleWith(
  children: readonly unknown[],
  extra: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  const files = behaviorFiles();
  const screen = files['screens/vehicle.screen.json'] as Record<string, unknown>;
  screen['root'] = { id: 'n_root', type: 'group', name: 'root', props: {}, children };
  Object.assign(screen, { stateGroups: [], animations: [] }, extra);
  return files;
}

/** A layer `n_<name>`. */
export const layer = (
  type: string,
  name: string,
  props: Readonly<Record<string, unknown>>,
  extra: Readonly<Record<string, unknown>> = {},
) => ({ id: `n_${name}`, type, name, props, ...extra });

/** A state group `mode` with the states `off` and `on`. */
export const MODE = {
  id: 'sg_mode',
  name: 'mode',
  initial: 'off',
  states: [{ name: 'off' }, { name: 'on' }],
};

export interface CanvasBench {
  c: EditorController;
  engine: CanvasEngine;
  canvas: CanvasController;
  node(id: string): NodeData;
  props(id: string): Readonly<Record<string, unknown>>;
  /** The overrides of a state of the first group: `n_a.x` → value. */
  overrides(state: string): Record<string, unknown>;
  /** The keys of an animation: `n_a.x` → its times and values. */
  keys(animation: string): Record<string, [number, unknown][]>;
  /** What the canvas shows, in the pinned state or at the playhead. */
  shown(id: string, ...props: string[]): unknown[];
  select(...ids: string[]): void;
  selection(): readonly string[];
  /** Pins a state of the group `mode`, or none. */
  pin(state: string | null): void;
  /** Shows an animation at a time, with auto-key on. */
  autoKey(animation: string, t: number): void;
  drag(
    from: readonly [number, number],
    to: readonly [number, number],
    e?: Partial<PointerInfo>,
  ): void;
  toasts(): string[];
}

let open: { c: EditorController; engine: CanvasEngine; docId: string } | null = null;

/** Opens the document with its canvas. `closeCanvas` in `afterEach`. */
export async function openCanvas(
  files: Record<string, unknown>,
  docId = 'scr_vehicle',
): Promise<CanvasBench> {
  const c = await openController(docId, files);
  const st = useEditor.getState;
  useEditor.setState({ snapping: false, toasts: [] });
  const engine = new CanvasEngine(c.session.store, docId, NULL_ENGINE, () => DEVICE);
  await engine.init(document.createElement('div'), DEVICE.width, DEVICE.height, 1);
  st().setView(docId, { scale: 1, x: 0, y: 0 });
  const canvas = new CanvasController(
    canvasContext(docId, engine, {
      actions: c.canvasActions(docId),
      onTransient: () => {},
      pickImage: () => Promise.resolve(null),
      editText: () => {},
    }),
  );
  registerEngine(docId, engine);
  registerController(docId, canvas);
  open = { c, engine, docId };
  const data = () => c.session.store.getDoc(docId)!.data as Record<string, unknown>;
  const node = (id: string) => findNode(rootNode(c.session.store.getDoc(docId)), id)!.node;
  const at = (p: readonly [number, number], e: Partial<PointerInfo> = {}): PointerInfo => ({
    screen: [p[0], p[1]],
    button: 0,
    shift: false,
    alt: false,
    ctrl: false,
    target: { kind: 'canvas' },
    ...e,
  });
  return {
    c,
    engine,
    canvas,
    node,
    props: (id) => node(id).props ?? {},
    overrides(state) {
      const groups = data()['stateGroups'] as {
        states: { name: string; overrides?: Record<string, unknown>[] }[];
      }[];
      const list = groups[0]?.states.find((s) => s.name === state)?.overrides ?? [];
      return Object.fromEntries(
        list.map((o) => [`${String(o['target'])}.${String(o['prop'] ?? o['param'])}`, o['value']]),
      );
    },
    keys(animation) {
      const list = data()['animations'] as {
        name: string;
        tracks: { target: string; prop: string; keys: { t: number; v: unknown }[] }[];
      }[];
      const tracks = list.find((a) => a.name === animation)?.tracks ?? [];
      return Object.fromEntries(
        tracks.map((t) => [`${t.target}.${t.prop}`, t.keys.map((k) => [k.t, k.v])]),
      );
    },
    shown: (id, ...props) => props.map((p) => engine.displayed(id, p)),
    select: (...ids) => st().setSelection(docId, ids),
    selection: () => docView(st(), docId).selection,
    pin(state) {
      st().setPinned(docId, state === null ? null : { group: 'mode', state });
      engine.pinState('mode', state);
    },
    autoKey(animation, t) {
      const tl = useTimeline.getState();
      tl.setAnimation(docId, animation);
      tl.setPlayhead(docId, t);
      tl.setAutoKey(true);
      engine.scrub(animation, t);
    },
    drag(from, to, e) {
      canvas.pointerDown(at(from, e));
      for (const f of [0.25, 0.5, 0.75, 1])
        canvas.pointerMove(
          at([from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f], {
            ...e,
            target: { kind: 'canvas' },
          }),
        );
      canvas.pointerUp(at(to, { ...e, target: { kind: 'canvas' } }));
    },
    toasts: () => st().toasts.map((t) => t.text),
  };
}

export function closeCanvas(): void {
  if (open) {
    registerEngine(open.docId, null);
    registerController(open.docId, null);
    open.engine.dispose();
  }
  useTimeline.getState().reset();
  useEditor.setState({ docViews: {}, tool: 'select', toasts: [] });
  closeController(open?.c ?? null);
  open = null;
}
