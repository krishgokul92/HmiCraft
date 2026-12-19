/**
 * How the canvas answers the mouse (07 § 7.3), kept on this computer: whether the wheel zooms
 * (the default; with a touchpad, scrolling may suit better), whether the shortcut tip shows
 * in the canvas's corner and whether the minimap shows (on the canvas and the State map).
 */
import { create } from 'zustand';

const WHEEL_KEY = 'hmicraft.canvas.wheel';
const HINTS_KEY = 'hmicraft.canvas.tip';
const MAP_KEY = 'hmicraft.canvas.minimap';

function read(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
    // Not kept: the choice holds until the editor closes.
  }
}

export const useCanvasPrefs = create<{
  /** The wheel zooms at the pointer (Shift+wheel scrolls sideways, Alt+wheel up and down). */
  wheelZooms: boolean;
  /** The shortcut tip in the canvas's corner. */
  hints: boolean;
  /** The minimap in the other corner: everything on the canvas and where the view is. */
  minimap: boolean;
  setWheelZooms(on: boolean): void;
  setHints(on: boolean): void;
  setMinimap(on: boolean): void;
}>()((set) => ({
  wheelZooms: read(WHEEL_KEY) !== 'scroll',
  hints: read(HINTS_KEY) !== 'hidden',
  minimap: read(MAP_KEY) !== 'hidden',
  setWheelZooms: (on) => {
    write(WHEEL_KEY, on ? 'zoom' : 'scroll');
    set({ wheelZooms: on });
  },
  setHints: (on) => {
    write(HINTS_KEY, on ? 'shown' : 'hidden');
    set({ hints: on });
  },
  setMinimap: (on) => {
    write(MAP_KEY, on ? 'shown' : 'hidden');
    set({ minimap: on });
  },
}));
