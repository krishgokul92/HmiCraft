/**
 * A tiny project used by the plain-browser build, where there is no real file system.
 * Content follows the examples in 04 § 4.3 and 02 § 2.10–2.13.
 */
export const SAMPLE_PROJECT_ROOT = '/samples/DriveDemo';

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

export const SAMPLE_PROJECT_FILES: Record<string, string> = {
  [`${SAMPLE_PROJECT_ROOT}/project.hmc.json`]: json({
    format: 'hmicraft.project',
    formatVersion: 1,
    id: 'prj_D7kq2Vx9Lm',
    name: 'Drive Demo',
    startScreen: 'scr_home',
    locales: ['en-US', 'de-DE'],
    defaultLocale: 'en-US',
    themes: ['day', 'night'],
    defaultTheme: 'night',
    deviceProfiles: [
      {
        id: 'dev_center',
        name: 'Center display',
        width: 1920,
        height: 1080,
        dpr: 1,
        class: 'embedded',
        limits: {
          maxTextureSize: 4096,
          textureMemoryMB: 256,
          maxTriangles: 300000,
          maxViewports3d: 2,
        },
      },
    ],
    activeDeviceProfile: 'dev_center',
  }),
  [`${SAMPLE_PROJECT_ROOT}/screens/home.screen.json`]: json({
    format: 'hmicraft.screen',
    formatVersion: 1,
    id: 'scr_home',
    name: 'Home',
    designSize: [1920, 1080],
    root: {
      id: 'n_root',
      type: 'group',
      name: 'root',
      props: { fill: { $token: 'color.surface' } },
    },
  }),
  [`${SAMPLE_PROJECT_ROOT}/themes/tokens.json`]: json({
    format: 'hmicraft.tokens',
    formatVersion: 1,
    tokens: {
      'color.surface': { type: 'color', values: { day: '#F4F6F8FF', night: '#0B0E13FF' } },
    },
  }),
  [`${SAMPLE_PROJECT_ROOT}/locales/en-US.strings.json`]: json({
    format: 'hmicraft.strings',
    formatVersion: 1,
    locale: 'en-US',
    strings: { 'home.title': 'Home', 'units.speed': 'km/h' },
  }),
  [`${SAMPLE_PROJECT_ROOT}/data/vehicle.data.json`]: json({
    format: 'hmicraft.data',
    formatVersion: 1,
    id: 'ds_vehicle01',
    name: 'vehicle',
    fields: {
      speed: { kind: 'signal', type: 'number', wave: 'sine', min: 0, max: 180, periodMs: 20000 },
    },
  }),
  [`${SAMPLE_PROJECT_ROOT}/.hmicraft/workspace.json`]: json({}),
  [`${SAMPLE_PROJECT_ROOT}/README.txt`]: 'Not a project document; the editor ignores it.\n',
};
