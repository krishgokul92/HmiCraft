import { describe, expect, it } from 'vitest';

import { cName, contractGaps, contractHeader, contractJson, dataContract } from './contract';
import { frameNames, kitFiles, kitFolderName, kitPrefix, packageName, type KitInput } from './kit';

/** Node and browsers have it; this package's types have neither. */
const decoder = new (
  globalThis as unknown as { TextDecoder: new () => { decode(b: Uint8Array): string } }
).TextDecoder();

const vehicle = {
  kind: 'data',
  data: {
    format: 'hmicraft.data',
    formatVersion: 1,
    id: 'ds_vehicle',
    name: 'vehicle',
    fields: {
      speed: {
        kind: 'signal',
        type: 'number',
        wave: 'sine',
        min: 0,
        max: 180,
        periodMs: 20000,
        can: { message: 'VehicleStatus', signal: 'VehSpd' },
      },
      gear: {
        kind: 'value',
        type: 'string',
        value: 'P',
        can: { message: 'VehicleStatus', signal: 'Gear' },
      },
      range: { kind: 'value', type: 'number', value: 412 },
      doors: {
        kind: 'object',
        fields: { frontLeft: { kind: 'value', type: 'boolean', value: false } },
      },
      trip: { kind: 'sequence', type: 'number', source: 'ast_csv', column: 'speed', loop: true },
    },
    can: {
      catalog: 'vehicle.dbc',
      messages: [
        {
          name: 'VehicleStatus',
          id: 291,
          length: 8,
          signals: [
            { name: 'VehSpd', start: 0, length: 16, factor: 0.01, unit: 'km/h', max: 655.35 },
            {
              name: 'Gear',
              start: 16,
              length: 3,
              values: { '0': 'P', '1': 'R', '2': 'N', '3': 'D' },
            },
          ],
        },
      ],
    },
  },
};

const media = {
  kind: 'data',
  data: { name: 'media', fields: { tracks: { kind: 'value', type: 'list', value: [] } } },
};

const screen = {
  kind: 'screen',
  data: {
    id: 'scr_home',
    name: 'Home',
    triggers: [
      {
        on: 'tap',
        do: [{ action: 'setData', path: 'data.vehicle.doors.frontLeft', op: 'toggle' }],
      },
    ],
  },
};

const contract = dataContract('Drive Demo', [vehicle, media, screen]);

describe('the data contract', () => {
  it('lists every field with its type, range, unit, CAN signal and writes', () => {
    expect(contract.values.map((v) => v.path)).toEqual([
      'data.media.tracks',
      'data.vehicle.speed',
      'data.vehicle.gear',
      'data.vehicle.range',
      'data.vehicle.doors.frontLeft',
      'data.vehicle.trip',
    ]);
    const speed = contract.values.find((v) => v.path === 'data.vehicle.speed')!;
    expect(speed).toMatchObject({
      type: 'number',
      kind: 'signal',
      unit: 'km/h',
      min: 0,
      max: 180,
      simulation: 'sine between 0 and 180, every 20000 ms',
      can: { message: 'VehicleStatus', id: 291, extended: false, signal: 'VehSpd' },
      writtenByHmi: false,
    });
    const gear = contract.values.find((v) => v.path === 'data.vehicle.gear')!;
    expect(gear.names).toEqual({ '0': 'P', '1': 'R', '2': 'N', '3': 'D' });
    expect(gear.start).toBe('P');
    expect(
      contract.values.find((v) => v.path === 'data.vehicle.doors.frontLeft')!.writtenByHmi,
    ).toBe(true);
    expect(contract.values.find((v) => v.path === 'data.vehicle.trip')!.simulation).toBe(
      'the column speed of a recording, looping',
    );
    // A plain number without unit or range is worth a note.
    expect(contractGaps(contract)).toEqual(['data.vehicle.range']);
  });

  it('writes JSON for tools with the package it belongs to', () => {
    const json = JSON.parse(contractJson(contract, { package: 'DriveDemo.hcpkg', sha256: 'ab' }));
    expect(json).toMatchObject({
      format: 'hmicraft.contract',
      project: 'Drive Demo',
      package: 'DriveDemo.hcpkg',
      packageSha256: 'ab',
    });
    expect(json.values).toHaveLength(6);
  });

  it('writes a C header: setters by type, paths as macros, named values', () => {
    const h = contractHeader(contract, 'drive_demo');
    expect(h).toContain('#ifndef DRIVE_DEMO_DATA_H');
    expect(h).toContain('#define DRIVE_DEMO_CONTRACT_VALUES 6');
    expect(h).toContain('#define DRIVE_DEMO_VEHICLE_SPEED "data.vehicle.speed"');
    expect(h).toContain(
      'DRIVE_DEMO_INLINE void drive_demo_set_vehicle_speed(artz_engine* engine, double value) {',
    );
    expect(h).toContain('drive_demo_set_vehicle_gear(artz_engine* engine, const char* text)');
    expect(h).toContain('#define DRIVE_DEMO_VEHICLE_GEAR_D "D"');
    expect(h).toContain(
      'DRIVE_DEMO_INLINE void drive_demo_set_vehicle_doors_front_left(artz_engine* engine, int on)',
    );
    expect(h).toContain(
      'DRIVE_DEMO_INLINE int drive_demo_set_media_tracks(artz_engine* engine, const char* json)',
    );
    expect(h).toContain('/** km/h, 0 to 180. A number. In the editor: sine between 0 and 180');
    expect(h).toContain('CAN: VehicleStatus.VehSpd (0x123)');
    expect(h).toContain('The HMI writes it (artz_on_write)');
  });

  it('keeps C names unique when two paths meet', () => {
    const c = dataContract('X', [
      {
        kind: 'data',
        data: {
          name: 'a',
          fields: {
            b_c: { kind: 'value', type: 'number', value: 1 },
            b: { kind: 'object', fields: { c: { kind: 'value', type: 'number', value: 2 } } },
          },
        },
      },
    ]);
    const h = contractHeader(c, 'x');
    expect(h).toContain('x_set_a_b_c(');
    expect(h).toContain('x_set_a_b_c_2(');
  });

  it("never lets two macros share a name, the header's own included", () => {
    const c = dataContract('X', [
      {
        kind: 'data',
        data: {
          name: 'contract',
          fields: {
            values: { kind: 'value', type: 'number', value: 1 },
            gear: { kind: 'value', type: 'string', value: 'P', can: { message: 'M', signal: 'G' } },
            gear_p: { kind: 'value', type: 'number', value: 0 },
          },
          can: {
            messages: [
              {
                name: 'M',
                id: 1,
                signals: [{ name: 'G', start: 0, length: 2, values: { '0': 'P' } }],
              },
            ],
          },
        },
      },
    ]);
    const h = contractHeader(c, 'x');
    // X_INLINE is defined once in each branch of an #if.
    const defined = [...h.matchAll(/^#define (\w+)/gm)]
      .map((m) => m[1])
      .filter((m) => m !== 'X_INLINE');
    expect(new Set(defined).size).toBe(defined.length);
    expect(h).toContain('#define X_CONTRACT_VALUES 3');
    expect(h).toContain('#define X_CONTRACT_VALUES_2 "data.contract.values"');
    expect(h).toContain('x_set_contract_values_2(artz_engine* engine, double value)');
    expect(h).toContain('#define X_CONTRACT_GEAR_P "P"');
    expect(h).toContain('#define X_CONTRACT_GEAR_P_2 "data.contract.gear_p"');
    expect(h).toContain('x_set_contract_gear_p_2(');
  });

  it('gives named CAN values of a number field their physical value', () => {
    const c = dataContract('X', [
      {
        kind: 'data',
        data: {
          name: 'v',
          fields: {
            heat: { kind: 'value', type: 'number', value: 0, can: { message: 'M', signal: 'H' } },
          },
          can: {
            messages: [
              {
                name: 'M',
                id: 2,
                signals: [
                  {
                    name: 'H',
                    start: 0,
                    length: 8,
                    factor: 0.5,
                    offset: -40,
                    values: { '0': 'Off', '255': 'Error' },
                  },
                ],
              },
            ],
          },
        },
      },
    ]);
    expect(c.values[0]!.can).toMatchObject({ factor: 0.5, offset: -40 });
    const h = contractHeader(c, 'x');
    expect(h).toContain('#define X_V_HEAT_OFF -40');
    expect(h).toContain('#define X_V_HEAT_ERROR 87.5');
  });

  it('makes C names and file names from project names', () => {
    expect(cName('Drive Demo')).toBe('drive_demo');
    expect(cName('LumenFlow 2')).toBe('lumen_flow_2');
    expect(cName('3D Cluster')).toBe('hmi_3d_cluster');
    expect(cName('---')).toBe('hmi');
    // The kit's own macros are HMIKIT_…: no project may take that prefix, and a name without
    // Latin letters gets one.
    expect(kitPrefix('Drive Demo')).toBe('drive_demo');
    expect(kitPrefix('HmiKit')).toBe('hmi_kit');
    expect(kitPrefix('HMIKIT')).toBe('hmikit_project');
    expect(kitPrefix('計器')).toBe('project');
    expect(packageName('Drive Demo')).toBe('DriveDemo');
    expect(packageName('über')).toBe('Ber');
    expect(kitFolderName('Drive Demo', 'qnx')).toBe('DriveDemo-qnx');
    expect(kitFolderName('Drive Demo', 'android')).toBe('DriveDemo-android');
    expect(kitFolderName('Drive Demo', 'other', 'R-Car H3 / INTEGRITY')).toBe(
      'DriveDemo-r-car-h3-integrity',
    );
    expect(kitFolderName('Drive Demo', 'other', '')).toBe('DriveDemo-platform');
    expect(
      frameNames([
        { screen: 'a', title: 'Now Playing', width: 1, height: 1 },
        { screen: 'b', title: 'now playing', width: 1, height: 1 },
      ]),
    ).toEqual(['now-playing', 'now-playing-2']);
  });
});

describe('the kit files', () => {
  const input = (target: KitInput['target']): KitInput => ({
    target,
    platformName: target === 'other' ? 'R-Car H3 with INTEGRITY' : '',
    projectName: 'Drive Demo',
    package: new Uint8Array([1, 2, 3]),
    contract,
    frames: [
      { screen: 'scr_shell', title: 'Shell', width: 1920, height: 1080 },
      { screen: 'scr_home', title: 'Home', width: 1920, height: 1080 },
    ],
    device: 'dev_center',
    theme: 'night',
    locale: 'en-US',
    startScreen: null,
    size: { width: 1920, height: 1080 },
    feeds: false,
    version: '0.1.0',
  });
  const read = (files: { path: string; bytes: Uint8Array }[], path: string): string =>
    decoder.decode(files.find((f) => f.path === path)!.bytes);

  it('writes the package, contract, settings, frames, build file, README and brief', async () => {
    const files = await kitFiles(input('qnx'));
    expect(files.map((f) => f.path)).toEqual([
      'CMakeLists.txt',
      'README.md',
      'AGENTS.md',
      'CLAUDE.md',
      'data/DriveDemo.hcpkg',
      'data/DriveDemo.contract.json',
      'data/app.cfg',
      'data/check/frames.txt',
      'include/drive_demo_data.h',
      'include/hmi_project.h',
    ]);
    expect(read(files, 'CMakeLists.txt')).toContain('set(HMI_APP drive-demo)');
    expect(read(files, 'data/app.cfg')).toBe(
      '# Settings of the app, written by HmiCraft. One per line: name = value. The command line wins.\n' +
        'device = dev_center\ntheme = night\nlocale = en-US\nsize = 1920x1080\nfullscreen = no\nfeeds = off\n',
    );
    const frames = read(files, 'data/check/frames.txt');
    expect(frames).toContain('clock 1768470060000\n');
    expect(frames).toContain(
      'frame shell scr_shell 1920 1080 1 90\nframe home scr_home 1920 1080 1 90\n',
    );
    expect(read(files, 'include/hmi_project.h')).toContain(
      '#define HMIKIT_PACKAGE "DriveDemo.hcpkg"',
    );
    // The package's SHA-256 ties the README and the contract to it.
    const sha = '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81';
    expect(read(files, 'README.md')).toContain(sha);
    expect(read(files, 'data/DriveDemo.contract.json')).toContain(sha);
    expect(read(files, 'CLAUDE.md')).toContain('@AGENTS.md');
  });

  it('names what each target needs, and nothing it cannot know', async () => {
    const qnx = read(await kitFiles(input('qnx')), 'AGENTS.md');
    expect(qnx).toContain(
      '# Brief for a coding agent: build this HMI for QNX (instrument cluster)',
    );
    expect(qnx).toContain('SCREEN_USAGE_OPENGL_ES3');
    expect(qnx).toContain('app/platform_qnx.cpp');
    const android = read(await kitFiles(input('android')), 'AGENTS.md');
    expect(android).toContain('android_native_app_glue');
    expect(android).toContain('app/platform_android.cpp');
    const other = await kitFiles(input('other'));
    expect(read(other, 'AGENTS.md')).toContain('## The target: R-Car H3 with INTEGRITY');
    expect(read(other, 'README.md')).toContain(
      '# Drive Demo: integration kit for R-Car H3 with INTEGRITY',
    );
    expect(read(other, 'README.md')).toContain(
      'Numbers without a unit or range in the design (agree on them with its designers): `data.vehicle.range`.',
    );
  });
});
