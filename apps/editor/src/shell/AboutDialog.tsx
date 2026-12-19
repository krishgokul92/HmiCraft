/**
 * About HmiCraft (07 § 7.2, § 7.18; Help menu, start page): a fact sheet, credits by layer, the
 * license texts that ship with the app (HmiCraft's own license, 09 § 9.8: `THIRD_PARTY_NOTICES.md`
 * and the licenses of bundled fonts) and the keyboard shortcuts. The desktop app reads the files installed with it
 * (src-tauri/src/about.rs); builds without installed files show the same texts bundled with the
 * page.
 */
import { useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';

import { version as editorVersion } from '../../package.json';
import { LogoMark, Wordmark } from '../brand/Logo';
import type { AboutInfo, PlatformServices } from '../platform/types';
import { Icon } from '../ui/Icon';
import { parseNotices, searchNotices } from './notices';
import { SHORTCUTS } from './shortcuts';
import './about.css';

const TABS = [
  ['about', 'About'],
  ['credits', 'Credits'],
  ['licenses', 'Licenses'],
  ['shortcuts', 'Shortcuts'],
] as const;

export type AboutTab = (typeof TABS)[number][0];

export const useAbout = create<{
  open: boolean;
  tab: AboutTab;
  show(tab: AboutTab): void;
  setOpen(open: boolean): void;
}>()((set) => ({
  open: false,
  tab: 'about',
  show: (tab) => set({ open: true, tab }),
  setOpen: (open) => set({ open }),
}));

const NOTICES = 'THIRD_PARTY_NOTICES.md';
const OWN_LICENSE = 'LICENSE.txt';
const TITLES: Record<string, string> = {
  [OWN_LICENSE]: 'HmiCraft license',
  [NOTICES]: 'Full text',
  'Inter-OFL.txt': 'Inter font license',
};

/** One part in the credits; `packages` and `notice` tie it to the license list (about tests). */
export interface CreditPart {
  name: string;
  does?: string;
  /** Package names in the license list. */
  packages?: readonly string[];
  /** Words of the bundled-content table in the license list. */
  notice?: string;
}

/** Who HmiCraft is built on, by layer: its own work first, then what Artz and the editor use. */
export const CREDITS: readonly {
  layer: string;
  note: string;
  tone?: 'own' | 'engine';
  parts: readonly CreditPart[];
}[] = [
  {
    layer: 'Made for HmiCraft',
    note: 'by its authors',
    tone: 'own',
    parts: [
      { name: 'Artz engine' },
      { name: 'Editor' },
      { name: 'Icons' },
      { name: '3D cars and road' },
      { name: 'Templates and lessons' },
      { name: 'Drive Demo' },
    ],
  },
  {
    layer: 'Inside Artz',
    note: 'text, layout and pictures',
    tone: 'engine',
    parts: [
      { name: 'HarfBuzz', does: 'letter positions', notice: 'HarfBuzz' },
      { name: 'FreeType', does: 'letter shapes', notice: 'FreeType' },
      { name: 'Yoga', does: 'stacks and grids', notice: 'Yoga' },
      { name: 'Brotli', does: 'fonts', notice: 'Brotli' },
      { name: 'stb_image', does: 'pictures', notice: 'stb_image' },
    ],
  },
  {
    layer: 'The editor',
    note: 'window and interface',
    parts: [
      { name: 'Tauri', does: 'window', packages: ['tauri'] },
      { name: 'React', does: 'interface', packages: ['react'] },
      { name: 'Zustand', does: 'state', packages: ['zustand'] },
      { name: 'Dockview', does: 'panels', packages: ['dockview'] },
      { name: 'three.js', does: '3D handles', packages: ['three'] },
      { name: 'Axum and Tokio', does: 'device preview', packages: ['axum', 'tokio'] },
    ],
  },
  {
    layer: 'Claude',
    note: 'the panel and the link',
    parts: [{ name: 'Anthropic SDK', packages: ['@anthropic-ai/sdk'] }],
  },
  {
    layer: 'Type',
    note: 'editor and new projects',
    parts: [{ name: 'Inter', does: 'The Inter Project Authors', notice: 'Inter 4.1' }],
  },
];

/** The license texts bundled with the page (loaded on demand), for builds without installed files. */
export async function bundledAbout(): Promise<AboutInfo> {
  const [own, notices, ofl] = await Promise.all([
    import('../../../../LICENSE?raw'),
    import('../../../../THIRD_PARTY_NOTICES.md?raw'),
    import('@hmicraft/std-library/assets/fonts/Inter-OFL.txt?raw'),
  ]);
  return {
    version: editorVersion,
    licenses: [
      { file: OWN_LICENSE, text: own.default },
      { file: NOTICES, text: notices.default },
      { file: 'Inter-OFL.txt', text: ofl.default },
    ],
  };
}

export function AboutDialog({ platform }: { platform: PlatformServices }) {
  const open = useAbout((s) => s.open);
  const tab = useAbout((s) => s.tab);
  const [loaded, setLoaded] = useState<{ info: AboutInfo | null; error: string | null }>({
    info: null,
    error: null,
  });
  /** The license text the Licenses tab shows, or null for its list. */
  const [file, setFile] = useState<string | null>(null);
  const { info, error } = loaded;

  useEffect(() => {
    if (!open) return;
    let live = true;
    (platform.about ?? bundledAbout)().then(
      (i) => {
        if (live) setLoaded({ info: i, error: null });
      },
      (e: unknown) => {
        if (live) setLoaded({ info: null, error: e instanceof Error ? e.message : String(e) });
      },
    );
    return () => {
      live = false;
    };
  }, [open, platform]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') useAbout.getState().setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;
  const close = () => useAbout.getState().setOpen(false);
  const version = info?.version ?? editorVersion;
  const showLicense = (f: string | null) => {
    setFile(f);
    useAbout.setState({ tab: 'licenses' });
  };
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div
        className="modal about-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-title"
      >
        <aside className="about-side">
          <h2 id="about-title" className="visually-hidden">
            About HmiCraft
          </h2>
          <LogoMark size={84} />
          <Wordmark height={40} />
          <p className="about-version">Version {version}</p>
          <p className="about-promise">
            Design the screens of cars, bikes and machines, give them data and behavior, and hand
            them to the hardware team as a kit.
          </p>
          <span className="spacer" />
          <p className="about-owner">
            © 2026 The HmiCraft authors
            <br />
            Business Source License 1.1
          </p>
          <CopyVersion version={version} />
        </aside>
        <section className="about-main">
          <div className="tab-strip" role="tablist" aria-label="About HmiCraft">
            {TABS.map(([id, title]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={id === tab}
                onClick={() => useAbout.setState({ tab: id })}
              >
                {title}
              </button>
            ))}
            <button
              type="button"
              className="icon-btn about-close"
              aria-label="Close"
              onClick={close}
            >
              <Icon name="close" size={16} />
            </button>
          </div>
          <div
            className="about-body"
            role="tabpanel"
            aria-label={TABS.find((t) => t[0] === tab)![1]}
          >
            {error !== null && (
              <p className="error" role="alert">
                Could not read the license files: {error}
              </p>
            )}
            {tab === 'about' && (
              <AboutTab
                onLicense={() => showLicense(OWN_LICENSE)}
                onSource={() => platform.shell.openExternal(SOURCE_URL)}
              />
            )}
            {tab === 'credits' && <CreditsTab info={info} onLicenses={() => showLicense(null)} />}
            {tab === 'licenses' && info !== null && (
              <LicensesTab info={info} platform={platform} file={file} onFile={setFile} />
            )}
            {tab === 'shortcuts' && <ShortcutsTab />}
          </div>
        </section>
      </div>
    </div>
  );
}

function CopyVersion({ version }: { version: string }) {
  const [copied, setCopied] = useState(false);
  const text = `HmiCraft ${version}\n${navigator.userAgent}`;
  return (
    <button
      type="button"
      className="about-copy"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => setCopied(true));
      }}
    >
      {copied ? 'Copied' : 'Copy version info'}
    </button>
  );
}

/** Where the source is kept and where problems are reported. */
export const SOURCE_URL = 'https://github.com/krishgokul92/HmiCraft';

/** The fact sheet: what HmiCraft is made of and what it does with your work. */
function AboutTab({ onLicense, onSource }: { onLicense: () => void; onSource: () => void }) {
  return (
    <dl className="about-sheet">
      <div>
        <dt>Engine</dt>
        <dd>
          <strong>Artz</strong>, HmiCraft&apos;s own C++ engine. The same code draws the canvas,
          runs Play and runs on the device.
          <small>WebGL 2 in the editor, OpenGL ES 3.0 on devices</small>
        </dd>
      </div>
      <div>
        <dt>Runs on</dt>
        <dd>Windows 10 and 11</dd>
      </div>
      <div>
        <dt>Deploys to</dt>
        <dd>
          A QNX cluster, Android and other platforms
          <small>
            as a source kit with a brief for a coding agent, and a Windows program to try it
          </small>
        </dd>
      </div>
      <div>
        <dt>Your projects</dt>
        <dd>Plain files in your own folders. No account and no tracking.</dd>
      </div>
      <div>
        <dt>Network</dt>
        <dd>Only for what you start: the Claude panel, a data feed, a preview on a device.</dd>
      </div>
      <div>
        <dt>License</dt>
        <dd>
          Business Source License 1.1: free to use, change and share, except in production. It
          becomes the Apache License 2.0 on 19 December 2030.{' '}
          <button type="button" className="link" onClick={onLicense}>
            Read the license
          </button>
        </dd>
      </div>
      <div>
        <dt>Source</dt>
        <dd>
          <button type="button" className="link" onClick={onSource}>
            github.com/krishgokul92/HmiCraft
          </button>
          <small>the code, the specification and the place to report a problem</small>
        </dd>
      </div>
    </dl>
  );
}

function CreditsTab({ info, onLicenses }: { info: AboutInfo | null; onLicenses: () => void }) {
  const count = useMemo(() => {
    const groups = parseNotices(info?.licenses.find((l) => l.file === NOTICES)?.text ?? '');
    return groups.reduce((n, g) => n + g.items.length, 0);
  }, [info]);
  return (
    <>
      <h3 className="about-kicker">What HmiCraft is built from</h3>
      <ul className="credit-layers">
        {CREDITS.map((c) => (
          <li key={c.layer} className={c.tone ?? ''}>
            <div>
              <strong>{c.layer}</strong>
              <span>{c.note}</span>
            </div>
            <ul>
              {c.parts.map((p) => (
                <li key={p.name}>
                  {p.name}
                  {p.does !== undefined && <span> · {p.does}</span>}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <p className="muted">
        {count > 0
          ? `${count} packages and bundled files, each with its license: `
          : 'Each part has its license: '}
        <button type="button" className="link" onClick={onLicenses}>
          Licenses
        </button>
      </p>
    </>
  );
}

function LicensesTab({
  info,
  platform,
  file,
  onFile: setFile,
}: {
  info: AboutInfo;
  platform: PlatformServices;
  /** A file shown as text, or null for the list. */
  file: string | null;
  onFile: (file: string | null) => void;
}) {
  const [query, setQuery] = useState('');
  const groups = useMemo(
    () => parseNotices(info.licenses.find((l) => l.file === NOTICES)?.text ?? ''),
    [info],
  );
  const found = useMemo(() => searchNotices(groups, query), [groups, query]);
  const shown = info.licenses.find((l) => l.file === file);
  return (
    <>
      <div className="license-bar">
        <div className="segmented" role="group" aria-label="Show">
          <button type="button" aria-pressed={file === null} onClick={() => setFile(null)}>
            List
          </button>
          {info.licenses.map((l) => (
            <button
              key={l.file}
              type="button"
              aria-pressed={file === l.file}
              onClick={() => setFile(l.file)}
            >
              {TITLES[l.file] ?? l.file}
            </button>
          ))}
        </div>
        {shown === undefined && (
          <input
            type="search"
            placeholder="Search packages, licenses, authors"
            aria-label="Search licenses"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}
      </div>
      {shown !== undefined ? (
        <pre className="license-text" aria-label={TITLES[shown.file] ?? shown.file} tabIndex={0}>
          {shown.text}
        </pre>
      ) : (
        <div className="license-list" tabIndex={0} role="region" aria-label="Packages">
          {found.length === 0 && <p className="muted">Nothing found.</p>}
          {found.map((g) => (
            <section key={g.title}>
              <h3>
                {g.title} <span>{g.items.length}</span>
              </h3>
              <ul>
                {g.items.map((i) => (
                  <li key={`${i.name} ${i.version}`}>
                    {/^https?:\/\//.test(i.source) ? (
                      <button
                        type="button"
                        className="link"
                        title={i.source}
                        onClick={() => platform.shell.openExternal(i.source)}
                      >
                        {i.name}
                      </button>
                    ) : (
                      <span className="name">{i.name}</span>
                    )}
                    <span className="muted">{i.version}</span>
                    <span>{i.license}</span>
                    {i.copyright !== '' && <span className="copyright">{i.copyright}</span>}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}

function ShortcutsTab() {
  return (
    <div className="shortcuts">
      {SHORTCUTS.map((g) => (
        <section key={g.title}>
          <h3>{g.title}</h3>
          <dl>
            {g.keys.map(([what, keys]) => (
              <div key={what}>
                <dt>{what}</dt>
                <dd>
                  {keys.split(' ').map((k) => (
                    <kbd key={k}>{k}</kbd>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
