/**
 * The way between the in-vehicle view and the running prototype (07 § 7.15): `play-session.ts`
 * connects each run, `VehicleStage.tsx` tells the page where the displays are seen.
 */
import type { LookPayload, PicturePayload, TextsPayload, VehiclePayload } from '@hmicraft/protocol';
import { create } from 'zustand';

import type { PathTarget } from '../play/node-path';
import type { DisplayRole } from './panels';

export interface VehicleConnection {
  /** What each display of the run is, in the order of the player; null: none of the vehicle. */
  roles: readonly (DisplayRole | null)[];
  /** Displays that run another project: their nodes are not those of this one. */
  others: readonly boolean[];
  /** Design px of each display. */
  sizes: readonly { width: number; height: number }[];
  send(payload: VehiclePayload): void;
  picture(display: number, width: number, height: number): Promise<PicturePayload>;
  /** The texts that each display shows now. */
  texts(): Promise<TextsPayload>;
  /** The document and node of a path of the running prototype. */
  where(path: string): PathTarget | null;
  /** Outlines a node on its display; null: none. */
  highlight(path: string | null): void;
  /** The Inspector shows this node with its live values, as after an Inspect tap. */
  pick(path: string | null): void;
}

interface VehicleLink {
  connection: VehicleConnection | null;
  /** Mean color of each display, linear. */
  light: readonly (readonly [number, number, number])[];
  /** Input beside the displays goes here. */
  look: ((look: LookPayload) => void) | null;
  connect(connection: VehicleConnection | null): void;
}

export const useVehicleLink = create<VehicleLink>()((set) => ({
  connection: null,
  light: [],
  look: null,
  connect: (connection) => set({ connection, light: [] }),
}));
