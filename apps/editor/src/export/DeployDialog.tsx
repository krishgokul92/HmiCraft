/**
 * **File → Deploy** (Docs/plans/deployment-and-can.md § 3, 07 § 7.24). Integration kits for QNX
 * (the instrument cluster), Android (infotainment) and other platforms: the design's data package,
 * its data contract, the engine in source, a template app and a brief for a coding agent. And
 * Windows (Docs/plans/native-engine.md, stage 6): HmiCraft Player and the project in a folder, for
 * a PC.
 */
import { kitFolderName, kitPrefix, packageName, type KitTarget } from '@hmicraft/deploy';
import { useEffect, useState } from 'react';

import { FeedAddresses } from '../play/FeedQuestion';
import type { WebExporter } from './exporter';
import {
  useDeployUi,
  type DeployOptions,
  type DeployTarget,
  type KitSummary,
  type NativeDeployer,
} from './native-deploy';
import './deploy.css';

const TARGETS: readonly { id: DeployTarget; mark: string; title: string; note: string }[] = [
  {
    id: 'qnx',
    mark: 'QNX',
    title: 'QNX — cluster',
    note: 'Kit in source for the cluster ECU, with a brief for an agent',
  },
  {
    id: 'android',
    mark: 'AND',
    title: 'Android — infotainment',
    note: 'Kit in source for a head unit app, with a brief for an agent',
  },
  {
    id: 'other',
    mark: 'ANY',
    title: 'Other platform',
    note: 'Kit in source for any board, with a brief for an agent',
  },
  { id: 'windows', mark: 'WIN', title: 'Windows — PC demo', note: 'HmiCraft Player in a folder' },
];

const NEEDS: Record<KitTarget, string> = {
  qnx: "The brief and the README name what QNX needs: a window on QNX Screen with EGL, touch and keys from Screen's events, QNX's compiler through CMake, the system log, and how to add the app to a QNX image.",
  android:
    'The brief and the README name what Android needs: one native app with EGL that keeps its context when the window goes and comes back, touch and keys, the data folder inside the app, the NDK through CMake, and an .apk.',
  other:
    'A C++17 compiler and OpenGL ES 3.0. The brief tells a coding agent the four places to fill in, and to stop and say so when the board has no OpenGL ES 3.0.',
};

function agentExample(target: KitTarget, platformName: string): string {
  if (target === 'qnx')
    return 'Build this for our i.MX 8 cluster with QNX 8.0. The SDP is in C:\\qnx800.';
  if (target === 'android') return 'Make an .apk of this for our head unit, Android 12, ARM64.';
  const name = platformName.trim() === '' ? 'our board' : platformName.trim();
  return `Port this to ${name}. Its SDK is in C:\\sdk.`;
}

function sdkName(target: KitTarget): string {
  return target === 'qnx'
    ? 'the QNX SDP'
    : target === 'android'
      ? 'the Android NDK'
      : "the board's SDK";
}

export function DeployDialog({
  deployer,
  choices,
}: {
  deployer: NativeDeployer;
  /** Screens, devices, themes and locales, as the export dialog lists them. */
  choices: WebExporter;
}) {
  const open = useDeployUi((s) => s.open);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const state = useDeployUi.getState().status.state;
      if (e.key === 'Escape' && state !== 'packing' && state !== 'writing')
        useDeployUi.getState().setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return open ? <DeployForm deployer={deployer} choices={choices} /> : null;
}

function DeployForm({ deployer, choices }: { deployer: NativeDeployer; choices: WebExporter }) {
  const status = useDeployUi((s) => s.status);
  const [options, setOptions] = useState<DeployOptions>(() => ({
    ...deployer.defaults(),
    target: useDeployUi.getState().target,
  }));
  const [can, setCan] = useState<{ deploy: boolean; kit: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    void deployer.available().then((a) => live && setCan({ deploy: a.deploy, kit: a.kit }));
    return () => {
      live = false;
    };
  }, [deployer]);
  const set = (patch: Partial<DeployOptions>) => {
    setOptions({ ...options, ...patch });
    if (patch.target !== undefined && status.state !== 'packing' && status.state !== 'writing') {
      useDeployUi.getState().setStatus({ state: 'idle' });
    }
  };
  const busy = status.state === 'packing' || status.state === 'writing';
  const close = () => useDeployUi.getState().setOpen(false);
  const start = choices.startScreen();
  const startName = choices.screens().find((s) => s.id === start)?.name;
  const target = options.target;
  const kit = target === 'windows' ? null : target;
  // The program, and for a kit also the engine source and template it copies.
  const available = can === null ? null : kit === null ? can.deploy : can.deploy && can.kit;
  const project = deployer.programName();
  const subtitle =
    target === 'qnx'
      ? `${project} for QNX 8.0`
      : target === 'android'
        ? `${project} for Android 8.0 and newer`
        : target === 'other'
          ? `${project} for another platform`
          : `${project} for Windows`;

  return (
    <div className="modal-backdrop">
      <div
        className="modal deploy-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="deploy-title"
      >
        <header className="deploy-head">
          <h2 id="deploy-title">Deploy</h2>
          <span className="muted">{subtitle}</span>
        </header>
        <div className="deploy-body">
          <div className="deploy-targets" role="radiogroup" aria-label="Target">
            {TARGETS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={target === t.id}
                className={`deploy-target${target === t.id ? ' selected' : ''}${t.id === 'windows' ? ' apart' : ''}`}
                disabled={busy}
                onClick={() => set({ target: t.id })}
              >
                <span className="deploy-mark" aria-hidden="true">
                  {t.mark}
                </span>
                <span>
                  <b>{t.title}</b>
                  <span className="muted">{t.note}</span>
                </span>
              </button>
            ))}
          </div>
          <div className="deploy-main">
            <section>
              <h3>Data package</h3>
              <div className="deploy-grid">
                <label>
                  Start screen
                  <select
                    aria-label="Start screen"
                    value={options.startScreen ?? ''}
                    onChange={(e) =>
                      set({ startScreen: e.target.value === '' ? null : e.target.value })
                    }
                  >
                    <option value="">
                      Project start screen{startName ? ` (${startName})` : ''}
                    </option>
                    {choices.screens().map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Display
                  <select
                    aria-label="Device profile"
                    value={options.deviceProfile}
                    onChange={(e) => set({ deviceProfile: e.target.value })}
                  >
                    {choices.devices().map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Theme
                  <select
                    aria-label="Theme"
                    value={options.theme}
                    onChange={(e) => set({ theme: e.target.value })}
                  >
                    {choices.themes().map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Language
                  <select
                    aria-label="Locale"
                    value={options.locale}
                    onChange={(e) => set({ locale: e.target.value })}
                  >
                    {choices.locales().map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="deploy-field">
                  <span>Pictures</span>
                  <span className="deploy-seg" role="radiogroup" aria-label="Pictures">
                    {(
                      [
                        ['exact', 'Exact'],
                        ['auto', 'Compressed (ETC2)'],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={options.pictures === value}
                        className={options.pictures === value ? 'on' : ''}
                        onClick={() => set({ pictures: value })}
                      >
                        {label}
                      </button>
                    ))}
                  </span>
                </div>
              </div>
            </section>

            {kit === null ? (
              <section>
                <h3>Program</h3>
                <p className="muted">
                  A folder with HmiCraft Player and the project, drawn by the same engine as the
                  editor. Copy it to any Windows PC and start {project}.exe.
                </p>
                <label className="toggle">
                  <input
                    type="checkbox"
                    checked={options.fullscreen}
                    onChange={(e) => set({ fullscreen: e.target.checked })}
                  />{' '}
                  Start on the whole screen (F11 switches)
                </label>
                <label className="toggle">
                  <input
                    type="checkbox"
                    checked={options.feeds}
                    onChange={(e) => set({ feeds: e.target.checked })}
                  />{' '}
                  Data feeds (connect to the project’s external feeds)
                </label>
                {options.feeds && <FeedAddresses />}
              </section>
            ) : (
              <section>
                <h3>{kit === 'other' ? 'Platform' : 'Target'}</h3>
                {kit === 'other' && (
                  <label className="deploy-name">
                    Name
                    <input
                      type="text"
                      aria-label="Platform name"
                      placeholder="For example: R-Car H3 with INTEGRITY"
                      value={options.platformName}
                      onChange={(e) => set({ platformName: e.target.value })}
                    />
                  </label>
                )}
                <p className="muted deploy-needs">{NEEDS[kit]}</p>
                <label className="toggle">
                  <input
                    type="checkbox"
                    checked={options.feeds}
                    onChange={(e) => set({ feeds: e.target.checked })}
                  />{' '}
                  Desk mode: the app connects the project’s data feeds
                </label>
                {options.feeds && <FeedAddresses />}
              </section>
            )}

            {kit !== null && status.state !== 'done' && (
              <div className="deploy-cards">
                <KitTree target={kit} project={project} platformName={options.platformName} />
                <div className="deploy-card">
                  <h3>Then, with a coding agent</h3>
                  <p className="muted">
                    On the machine with {sdkName(kit)}, open Claude Code or another coding agent in
                    the kit’s folder and say:
                  </p>
                  <p className="deploy-say">{agentExample(kit, options.platformName)}</p>
                  <p className="muted">
                    It fills in the four places, builds, runs <b>--check</b> on the device, and
                    writes what it did in PORT.md.
                  </p>
                </div>
              </div>
            )}

            {status.state === 'packing' && <p role="status">Packing the project…</p>}
            {status.state === 'writing' && (
              <p role="status">
                {kit === null
                  ? 'Writing the folder…'
                  : 'Writing the kit and drawing the reference frames…'}
              </p>
            )}
            {status.state === 'error' && (
              <p className="error" role="alert">
                {status.message}
              </p>
            )}
            {status.state === 'done' && (
              <div className="deploy-card deploy-done">
                <p role="status">
                  {status.kit === undefined
                    ? `Deployed ${status.files.length} files to `
                    : `Deployed the kit (${status.kit.files} files) to `}
                  <code>{status.folder}</code>
                  {status.warnings.length > 0
                    ? ` (${status.warnings.length} warning${status.warnings.length === 1 ? '' : 's'})`
                    : ''}
                  .
                </p>
                {status.kit !== undefined && <KitDone summary={status.kit} />}
                {status.warnings.length > 0 && (
                  <ul className="deploy-warnings">
                    {status.warnings.slice(0, 6).map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                )}
                <button
                  type="button"
                  className="secondary"
                  onClick={() => deployer.reveal(status.folder)}
                >
                  Show folder
                </button>
              </div>
            )}
            {available === false && (
              <p className="muted">
                {kit === null
                  ? 'HmiCraft Player is not part of this build of the editor (see native/README.md).'
                  : 'HmiCraft Player or the kits’ engine source is not part of this build of the editor (see native/README.md).'}
              </p>
            )}
          </div>
        </div>
        <footer className="modal-actions deploy-foot">
          <span className="muted">
            {kit === null
              ? 'Needs nothing on the PC: the program brings the engine.'
              : `No ${kit === 'qnx' ? 'QNX' : kit === 'android' ? 'Android' : 'board'} tools needed here: the kit is built where ${sdkName(kit)} is.`}
          </span>
          <button
            type="button"
            disabled={busy || available !== true}
            onClick={() => void deployer.deploy(options)}
          >
            {busy ? 'Deploying…' : 'Deploy to folder…'}
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={close}>
            {status.state === 'done' ? 'Done' : 'Cancel'}
          </button>
        </footer>
      </div>
    </div>
  );
}

function KitTree({
  target,
  project,
  platformName,
}: {
  target: KitTarget;
  project: string;
  platformName: string;
}) {
  const prefix = kitPrefix(project);
  const pkg = packageName(project);
  const places =
    target === 'qnx'
      ? '4 places for QNX'
      : target === 'android'
        ? '4 places for Android'
        : '4 places to fill';
  const rows: [string, string][] = [
    ['AGENTS.md  CLAUDE.md  README.md', ''],
    ['data/', `${pkg}.hcpkg · contract.json · app.cfg · check/`],
    ['include/', `artz_engine.h · ${prefix}_data.h`],
    ['engine/', 'source · CMake · licenses'],
    ['app/', `app.cpp · signals.cpp · ${places}`],
    ['app/windows/', 'the same, working, to compare'],
  ];
  return (
    <div className="deploy-card">
      <h3>Writes</h3>
      <div className="deploy-tree">
        <div>{kitFolderName(project, target, platformName)}/</div>
        {rows.map(([name, what]) => (
          <div key={name} className={what === '' ? 'deploy-row wide' : 'deploy-row'}>
            <span>{name}</span>
            {what !== '' && <span className="muted">{what}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

function KitDone({ summary }: { summary: KitSummary }) {
  const mb = (summary.packageBytes / 1e6).toFixed(1);
  return (
    <ul className="deploy-checks">
      <li>
        Data package of {mb} MB; contract: {summary.values} values, {summary.writes} written back by
        the HMI, {summary.fromCan} from CAN
      </li>
      <li>
        {summary.frames} reference frame{summary.frames === 1 ? '' : 's'} for the check, drawn by
        HmiCraft
      </li>
      {summary.appKept && (
        <li>
          app/ of the earlier kit was kept: it may hold a port. The rest is new. If the earlier kit
          is from HmiCraft 1.0.0, README.md says which line app/app.cpp needs for --demo.
        </li>
      )}
      <li className="muted">
        Next: on the machine with {sdkName(summary.target)}, give the folder to a coding agent, or
        build it as its README says.
      </li>
    </ul>
  );
}
