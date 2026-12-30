/** The content of the starter templates and lessons, by template id (templates.ts). */
import { charger } from './charger';
import { compactCluster } from './compact-cluster';
import { companionApp } from './companion-app';
import { ebike } from './ebike';
import { evCluster } from './ev-cluster';
import { hud } from './hud';
import { infotainment } from './infotainment';
import {
  lessonAnimation,
  lessonData,
  lessonLists,
  lessonPages,
  lessonStates,
  lessonThemes,
} from './lessons';
import { machinePanel } from './machine-panel';
import { motorcycle } from './motorcycle';
import { sportCluster } from './sport-cluster';
import { thermostat } from './thermostat';
import { threeWheeler } from './three-wheeler';
import type { StarterContent } from './types';

export type { StarterContent } from './types';

export const STARTER_CONTENT: Readonly<Record<string, () => StarterContent>> = {
  'ev-cluster': evCluster,
  'sport-cluster': sportCluster,
  'compact-cluster': compactCluster,
  infotainment,
  hud,
  motorcycle,
  ebike,
  'three-wheeler': threeWheeler,
  'companion-app': companionApp,
  'machine-panel': machinePanel,
  thermostat,
  charger,
  'lesson-states': lessonStates,
  'lesson-data': lessonData,
  'lesson-pages': lessonPages,
  'lesson-animation': lessonAnimation,
  'lesson-lists': lessonLists,
  'lesson-themes': lessonThemes,
};
