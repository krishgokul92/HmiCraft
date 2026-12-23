/**
 * File › Deploy (07 § 7.24): the targets, what each shows, the options handed to the deployer,
 * the button off where the shell has no kits, and the summary of a kit.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectSession } from '../project/session';
import { useEditor } from '../state/editor-store';
import type { WebExporter } from './exporter';
import { DeployDialog } from './DeployDialog';
import { useDeployUi, type DeployOptions, type NativeDeployer } from './native-deploy';

const defaults: DeployOptions = {
  startScreen: null,
  deviceProfile: 'dev_center',
  theme: 'night',
  locale: 'en-US',
  fullscreen: false,
  feeds: false,
  target: 'windows',
  platformName: '',
  pictures: 'exact',
};

function fakeDeployer(can: { deploy: boolean; kit: boolean }) {
  const deploy = vi.fn((_: DeployOptions) => Promise.resolve([] as string[] | null));
  const deployer = {
    defaults: () => ({ ...defaults }),
    available: () => Promise.resolve({ play: true, ...can }),
    programName: () => 'Drive Demo',
    deploy,
    reveal: vi.fn(),
  } as unknown as NativeDeployer;
  return { deployer, deploy };
}

const choices = {
  startScreen: () => 'scr_shell',
  screens: () => [{ id: 'scr_shell', name: 'Shell' }],
  devices: () => [{ id: 'dev_center', name: 'Center display' }],
  themes: () => ['day', 'night'],
  locales: () => ['en-US'],
} as unknown as WebExporter;

async function open(target: DeployOptions['target'], can = { deploy: true, kit: true }) {
  const d = fakeDeployer(can);
  act(() => useDeployUi.getState().setOpen(true, target));
  render(<DeployDialog deployer={d.deployer} choices={choices} />);
  // The shell's answer about the program and the kits.
  await act(async () => {});
  return d;
}

const button = (name: string) => screen.getByRole('button', { name });

beforeEach(() => useDeployUi.setState({ open: false, status: { state: 'idle' } }));
afterEach(cleanup);

describe('the Deploy dialog', () => {
  it('opens on the target of the menu item and names what the kit holds', async () => {
    await open('qnx');
    expect(screen.getByText('Drive Demo for QNX 8.0')).toBeTruthy();
    expect(screen.getByRole('radio', { name: /QNX — cluster/ }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(screen.getByText('DriveDemo-qnx/')).toBeTruthy();
    expect(screen.getByText('artz_engine.h · drive_demo_data.h')).toBeTruthy();
    expect(screen.getByText(/i\.MX 8 cluster with QNX 8\.0/)).toBeTruthy();
  });

  it('hands the chosen target, name and pictures to the deployer', async () => {
    const { deploy } = await open('qnx');
    fireEvent.click(screen.getByRole('radio', { name: /Other platform/ }));
    fireEvent.change(screen.getByLabelText('Platform name'), {
      target: { value: 'R-Car H3 with INTEGRITY' },
    });
    expect(screen.getByText('DriveDemo-r-car-h3-with-integrity/')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Compressed (ETC2)' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Desk mode/ }));
    fireEvent.click(button('Deploy to folder…'));
    expect(deploy).toHaveBeenCalledTimes(1);
    expect(deploy.mock.calls[0]![0]).toMatchObject({
      target: 'other',
      platformName: 'R-Car H3 with INTEGRITY',
      pictures: 'auto',
      feeds: true,
    });
  });

  it('shows the program options for Windows', async () => {
    await open('windows');
    expect(screen.getByText('Drive Demo for Windows')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: /Start on the whole screen/ })).toBeTruthy();
    expect(screen.queryByText(/coding agent/)).toBeNull();
  });

  it('names the addresses that Desk mode puts into the kit', async () => {
    const feed = { url: 'ws://user:secret@10.1.2.3:9100', enabled: true };
    const docs = [{ id: 'ds_v', kind: 'data', data: { name: 'v', fields: {}, feed } }];
    const session = { root: '/p', store: { listDocs: () => docs } };
    useEditor.setState({ session: session as unknown as ProjectSession });
    await open('qnx');
    expect(screen.queryByText(/10\.1\.2\.3/)).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: /Desk mode/ }));
    expect(screen.getByText('ws://user:•••@10.1.2.3:9100')).toBeTruthy();
    expect(screen.getByText(/holds a password/)).toBeTruthy();
    useEditor.setState({ session: null });
  });

  it('turns the button off for a kit when the shell has no kit source', async () => {
    await open('android', { deploy: true, kit: false });
    expect((button('Deploy to folder…') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/engine source is not part of this build/)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /Windows — PC demo/ }));
    expect((button('Deploy to folder…') as HTMLButtonElement).disabled).toBe(false);
  });

  it('sums up a kit when it is done', async () => {
    await open('android');
    act(() =>
      useDeployUi.getState().setStatus({
        state: 'done',
        folder: 'D:/Kits/DriveDemo-android',
        files: [],
        warnings: [],
        kit: {
          target: 'android',
          files: 1012,
          frames: 6,
          values: 14,
          writes: 3,
          fromCan: 0,
          appKept: true,
          packageBytes: 3_100_000,
        },
      }),
    );
    expect(screen.getByRole('status').textContent).toBe(
      'Deployed the kit (1012 files) to D:/Kits/DriveDemo-android.',
    );
    expect(
      screen.getByText(/contract: 14 values, 3 written back by the HMI, 0 from CAN/),
    ).toBeTruthy();
    expect(screen.getByText(/6 reference frames for the check/)).toBeTruthy();
    expect(screen.getByText(/app\/ of the earlier kit was kept/)).toBeTruthy();
    expect(button('Done')).toBeTruthy();
  });
});
