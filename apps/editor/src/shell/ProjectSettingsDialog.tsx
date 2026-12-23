/**
 * Project settings (`project.hmc.json`, 04 § 4.3.1): the project's name and start screen; its
 * themes (02 § 2.10: add, remove, default, `settings.themeTransitionMs`); its locales (02 § 2.11:
 * add, remove, default); the default page transition (03 § 3.6,
 * `settings.defaultPageTransition`); and its device profiles (02 § 2.15: add, edit, remove, pick
 * the active one). Opened from the command palette (Project › Project settings…), the toolbar's
 * ⚙ button, and the token editor and string table. Each committed edit is one undo step; a
 * rejected one shows why and changes nothing.
 */
import { useEffect, useState, type ReactNode } from 'react';

import { TEMPLATES } from '../project/templates';
import { useEditor } from '../state/editor-store';
import { useProjectSettings, type SettingsTab } from '../state/settings-request';
import { EasingPopover, type AnchorRect } from '../ui/EasingEditor';
import { easingLabel, type Easing } from '../ui/easing-presets';
import { evalArithmetic } from '../ui/arith';
import type {
  DeviceClass,
  DeviceLimitKey,
  PageTransitionValue,
  ProjectResourceActions,
} from './project-resources';
import './project-settings.css';
import { ifConfirmed } from '../ui/confirm';

export { useProjectSettings, type SettingsTab };

const TABS: readonly { id: SettingsTab; title: string }[] = [
  { id: 'general', title: 'General' },
  { id: 'themes', title: 'Themes' },
  { id: 'locales', title: 'Locales' },
  { id: 'navigation', title: 'Page transitions' },
  { id: 'devices', title: 'Device profiles' },
];

const THEME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const LOCALE_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
/** Suggestions for the new-locale field; any BCP 47 tag is accepted. */
const COMMON_LOCALES = [
  'en-US',
  'en-GB',
  'de-DE',
  'fr-FR',
  'es-ES',
  'it-IT',
  'nl-NL',
  'sv-SE',
  'pl-PL',
  'pt-BR',
  'tr-TR',
  'ja-JP',
  'ko-KR',
  'zh-CN',
  'ar-SA',
];
/** Page transition kinds for the project default (03 § 3.6); `custom` names animations of one screen pair, so it is not a default. */
const TRANSITION_KINDS = [
  'none',
  'fade',
  'slideLeft',
  'slideRight',
  'slideUp',
  'slideDown',
  'push',
  'cover',
  'reveal',
  'scale',
];
/** The built-in default page transition (03 § 3.6). */
export const BUILT_IN_TRANSITION = {
  kind: 'fade',
  durationMs: 250,
  easing: 'easeInOutCubic',
} as const;
const DEVICE_CLASSES: readonly DeviceClass[] = ['embedded', 'desktop', 'android', 'web'];
const LIMITS: readonly { key: DeviceLimitKey; label: string; integer: boolean; min: number }[] = [
  { key: 'maxTextureSize', label: 'Max texture size (px)', integer: true, min: 1 },
  { key: 'textureMemoryMB', label: 'Texture memory (MB)', integer: false, min: 0 },
  { key: 'maxTriangles', label: 'Max triangles', integer: true, min: 0 },
  { key: 'maxViewports3d', label: 'Max 3D viewports', integer: true, min: 0 },
];

/**
 * A text field that commits on Enter or blur. `onCommit` returns an error message to keep the
 * text and show why it was refused; Escape restores the stored value.
 */
function DraftInput({
  label,
  value,
  placeholder,
  className,
  disabled,
  onCommit,
}: {
  label: string;
  value: string;
  placeholder?: string | undefined;
  className?: string | undefined;
  disabled?: boolean | undefined;
  onCommit(text: string): string | null;
}) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const commit = () => {
    if (text === null) return;
    if (text === value) {
      setText(null);
      setError(null);
      return;
    }
    const e = onCommit(text);
    setError(e);
    if (e === null) setText(null);
  };
  return (
    <span className={`draft-input ${className ?? ''}`}>
      <input
        aria-label={label}
        aria-invalid={error !== null}
        title={error ?? undefined}
        placeholder={placeholder}
        disabled={disabled}
        value={text ?? value}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape' && text !== null) {
            e.stopPropagation();
            setText(null);
            setError(null);
          }
        }}
      />
      {error !== null && (
        <span className="error small" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

/** A number typed in a field (arithmetic allowed, 07 § 7.6), or an error message. */
function parseNumber(
  text: string,
  what: string,
  opts: { integer?: boolean; min?: number; exclusiveMin?: boolean },
): number | string {
  const n = evalArithmetic(text);
  if (n === null || !Number.isFinite(n)) return `${what} must be a number`;
  if (opts.integer && !Number.isInteger(n)) return `${what} must be a whole number`;
  if (opts.min !== undefined && (opts.exclusiveMin ? n <= opts.min : n < opts.min))
    return `${what} must be ${opts.exclusiveMin ? 'more than' : 'at least'} ${opts.min}`;
  return n;
}

function Row({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="settings-row">
      <span className="settings-label">{label}</span>
      <span className="settings-control">{children}</span>
      {hint && <span className="muted small settings-hint">{hint}</span>}
    </div>
  );
}

export function ProjectSettingsDialog({
  actions,
  openTokens,
  openStrings,
}: {
  actions: ProjectResourceActions;
  /** Opens the token editor (theme values). */
  openTokens?: (() => void) | undefined;
  /** Opens the string table (translations). */
  openStrings?: (() => void) | undefined;
}) {
  const tab = useProjectSettings((s) => s.tab);
  useEditor((s) => s.revision);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setError(null);
    useProjectSettings.getState().close();
  };
  // Wherever the focus is: a dialog opened from a menu does not have it.
  const open = tab !== null;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  if (tab === null) return null;
  const p = actions.project();
  const readOnly = actions.readOnly();
  /** Shows a rejected edit's message (or clears it). */
  const report = (result: string | null) => setError(result);

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        className="modal project-settings"
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-settings-title"
      >
        <h2 id="project-settings-title">Project settings</h2>
        <div className="settings-tabs" role="tablist" aria-label="Project settings sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={tab === t.id ? undefined : 'secondary'}
              onClick={() => {
                setError(null);
                useProjectSettings.getState().show(t.id);
              }}
            >
              {t.title}
            </button>
          ))}
        </div>
        <div
          className="settings-panel"
          role="tabpanel"
          aria-label={TABS.find((t) => t.id === tab)?.title}
        >
          {tab === 'general' && <GeneralTab actions={actions} readOnly={readOnly} />}
          {tab === 'themes' && (
            <ThemesTab
              actions={actions}
              readOnly={readOnly}
              report={report}
              openTokens={openTokens}
            />
          )}
          {tab === 'locales' && (
            <LocalesTab
              actions={actions}
              readOnly={readOnly}
              report={report}
              openStrings={openStrings}
            />
          )}
          {tab === 'navigation' && (
            <TransitionTab value={p.defaultPageTransition} actions={actions} readOnly={readOnly} />
          )}
          {tab === 'devices' && (
            <DevicesTab actions={actions} readOnly={readOnly} report={report} />
          )}
        </div>
        {error !== null && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" onClick={close}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

function GeneralTab({ actions, readOnly }: { actions: ProjectResourceActions; readOnly: boolean }) {
  const p = actions.project();
  const screens = actions.screens();
  return (
    <>
      <Row label="Name">
        <DraftInput
          label="Project name"
          value={p.name}
          disabled={readOnly}
          onCommit={(t) => actions.setProjectName(t)}
        />
      </Row>
      <Row
        label="Start screen"
        hint="Play starts here (03 § 3.6). Also: Project panel › Set as start screen."
      >
        <select
          aria-label="Start screen"
          disabled={readOnly}
          value={p.startScreen ?? ''}
          onChange={(e) => actions.setStartScreen(e.target.value)}
        >
          {p.startScreen === null && <option value="">(none)</option>}
          {screens.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </Row>
    </>
  );
}

function ThemesTab({
  actions,
  readOnly,
  report,
  openTokens,
}: {
  actions: ProjectResourceActions;
  readOnly: boolean;
  report(error: string | null): void;
  openTokens?: (() => void) | undefined;
}) {
  const p = actions.project();
  const [name, setName] = useState('');
  const [copyFrom, setCopyFrom] = useState<string>('');
  const from = p.themes.includes(copyFrom) ? copyFrom : (p.defaultTheme ?? p.themes[0] ?? '');
  const nameOk = THEME_RE.test(name) && !p.themes.includes(name);
  return (
    <>
      <table className="grid-table settings-table" aria-label="Themes">
        <thead>
          <tr>
            <th>Theme</th>
            <th>Default</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {p.themes.map((t) => (
            <tr key={t}>
              <td>{t}</td>
              <td>
                <input
                  type="radio"
                  name="default-theme"
                  aria-label={`Default theme ${t}`}
                  checked={t === p.defaultTheme}
                  disabled={readOnly}
                  onChange={() => report(actions.setDefaultTheme(t))}
                />
              </td>
              <td>
                <button
                  type="button"
                  className="secondary small-btn"
                  aria-label={`Remove theme ${t}`}
                  title={
                    t === p.defaultTheme
                      ? 'The default theme cannot be removed: choose another default first'
                      : 'Remove the theme and its token values'
                  }
                  disabled={readOnly || t === p.defaultTheme}
                  onClick={() =>
                    ifConfirmed(
                      `Remove the theme ${t}? Its value in every token is deleted. setTheme actions that name it are reported in Problems.`,
                      () => report(actions.removeTheme(t)),
                    )
                  }
                >
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="settings-add">
        <input
          aria-label="New theme name"
          placeholder="e.g. highContrast"
          value={name}
          disabled={readOnly}
          onChange={(e) => setName(e.target.value)}
        />
        <label>
          starts as a copy of{' '}
          <select
            aria-label="Copy values from"
            value={from}
            disabled={readOnly || p.themes.length === 0}
            onChange={(e) => setCopyFrom(e.target.value)}
          >
            {p.themes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={readOnly || !nameOk}
          title={
            name !== '' && !THEME_RE.test(name)
              ? 'A theme name is letters, digits and _, not starting with a digit'
              : undefined
          }
          onClick={() => {
            const e = actions.addTheme(name, from === '' ? undefined : from);
            report(e);
            if (e === null) setName('');
          }}
        >
          Add theme
        </button>
      </div>
      <Row
        label="Theme transition"
        hint="Token-driven props fade to the new theme over this time when setTheme runs (02 § 2.10). Empty: 300 ms."
      >
        <DraftInput
          label="Theme transition (ms)"
          className="narrow"
          placeholder="300"
          disabled={readOnly}
          value={p.themeTransitionMs === null ? '' : String(p.themeTransitionMs)}
          onCommit={(t) => {
            if (t.trim() === '') return actions.setThemeTransitionMs(undefined);
            const n = parseNumber(t, 'The transition', { min: 0 });
            return typeof n === 'string' ? n : actions.setThemeTransitionMs(n);
          }}
        />{' '}
        ms
      </Row>
      {openTokens && (
        <p>
          <button type="button" className="link-btn" onClick={openTokens}>
            Edit token values per theme in the token editor…
          </button>
        </p>
      )}
    </>
  );
}

function LocalesTab({
  actions,
  readOnly,
  report,
  openStrings,
}: {
  actions: ProjectResourceActions;
  readOnly: boolean;
  report(error: string | null): void;
  openStrings?: (() => void) | undefined;
}) {
  const p = actions.project();
  const [code, setCode] = useState('');
  const codeOk = LOCALE_RE.test(code.trim()) && !p.locales.includes(code.trim());
  return (
    <>
      <table className="grid-table settings-table" aria-label="Locales">
        <thead>
          <tr>
            <th>Locale</th>
            <th>Default</th>
            <th>Missing translations</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {p.locales.map((l) => (
            <tr key={l}>
              <td>{l}</td>
              <td>
                <input
                  type="radio"
                  name="default-locale"
                  aria-label={`Default locale ${l}`}
                  checked={l === p.defaultLocale}
                  disabled={readOnly}
                  onChange={() => report(actions.setDefaultLocale(l))}
                />
              </td>
              <td className="muted">{actions.missingStrings(l)}</td>
              <td>
                <button
                  type="button"
                  className="secondary small-btn"
                  aria-label={`Remove locale ${l}`}
                  title={
                    l === p.defaultLocale
                      ? 'The default locale cannot be removed: choose another default first'
                      : 'Remove the locale and its strings file'
                  }
                  disabled={readOnly || l === p.defaultLocale}
                  onClick={() =>
                    ifConfirmed(
                      `Remove the locale ${l}? locales/${l}.strings.json moves to the trash when you save.`,
                      () => report(actions.removeLocale(l)),
                    )
                  }
                >
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="settings-add">
        <input
          aria-label="New locale code"
          placeholder="e.g. de-DE"
          list="settings-locale-codes"
          value={code}
          disabled={readOnly}
          onChange={(e) => setCode(e.target.value)}
        />
        <datalist id="settings-locale-codes">
          {COMMON_LOCALES.filter((l) => !p.locales.includes(l)).map((l) => (
            <option key={l} value={l} />
          ))}
        </datalist>
        <button
          type="button"
          disabled={readOnly || !codeOk}
          title={
            code !== '' && !LOCALE_RE.test(code.trim())
              ? 'A locale code is a BCP 47 tag such as de-DE'
              : 'Adds the locale and an empty strings file: every key shows as missing until translated'
          }
          onClick={() => {
            const e = actions.addLocale(code);
            report(e);
            if (e === null) setCode('');
          }}
        >
          Add locale
        </button>
      </div>
      <p className="muted small">
        The default locale is the source language: new keys take their text in it, and lookups fall
        back to it (02 § 2.11).
      </p>
      {openStrings && (
        <p>
          <button type="button" className="link-btn" onClick={openStrings}>
            Translate in the string table…
          </button>
        </p>
      )}
    </>
  );
}

/** The default page transition (03 § 3.6): kind, duration and easing. */
function TransitionTab({
  value,
  actions,
  readOnly,
}: {
  value: PageTransitionValue | null;
  actions: ProjectResourceActions;
  readOnly: boolean;
}) {
  /** The open easing popover: the button's rect and the button (a press on it is not outside). */
  const [easingAt, setEasingAt] = useState<{ rect: AnchorRect; el: Element } | null>(null);
  const kind = typeof value?.kind === 'string' ? value.kind : BUILT_IN_TRANSITION.kind;
  const durationMs =
    typeof value?.durationMs === 'number' ? value.durationMs : BUILT_IN_TRANSITION.durationMs;
  const easing = (value?.easing ?? BUILT_IN_TRANSITION.easing) as Easing;
  /** Writes the whole transition, so the file shows what plays. */
  const set = (patch: PageTransitionValue): string | null =>
    actions.setDefaultPageTransition({ kind, durationMs, easing, ...value, ...patch });
  return (
    <>
      <p className="muted small">
        Used by navigate and back when they have no transition of their own, and for the fields a
        transition leaves out.
      </p>
      <Row label="Kind">
        <select
          aria-label="Transition kind"
          value={kind}
          disabled={readOnly}
          onChange={(e) => set({ kind: e.target.value })}
        >
          {!TRANSITION_KINDS.includes(kind) && <option value={kind}>{kind}</option>}
          {TRANSITION_KINDS.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Duration">
        <DraftInput
          label="Transition duration (ms)"
          className="narrow"
          disabled={readOnly || kind === 'none'}
          value={String(durationMs)}
          onCommit={(t) => {
            const n = parseNumber(t, 'The duration', { min: 0 });
            return typeof n === 'string' ? n : set({ durationMs: n });
          }}
        />{' '}
        ms
      </Row>
      <Row label="Easing">
        <button
          type="button"
          className="secondary"
          aria-label="Transition easing"
          disabled={readOnly || kind === 'none'}
          onClick={(e) => {
            const el = e.currentTarget;
            const r = el.getBoundingClientRect();
            setEasingAt(
              easingAt ? null : { rect: { left: r.left, top: r.top, bottom: r.bottom }, el },
            );
          }}
        >
          {easingLabel(easing)} ▾
        </button>
      </Row>
      {easingAt && (
        <EasingPopover
          anchor={easingAt.rect}
          anchorEl={easingAt.el}
          title="Default page transition easing"
          value={easing}
          defaultLabel={`Default (${BUILT_IN_TRANSITION.easing})`}
          defaultEasing={BUILT_IN_TRANSITION.easing}
          onApply={(next) => {
            set({ easing: next ?? BUILT_IN_TRANSITION.easing });
            setEasingAt(null);
          }}
          onCancel={() => setEasingAt(null)}
        />
      )}
      <p>
        <button
          type="button"
          className="secondary"
          disabled={readOnly || value === null}
          onClick={() => actions.setDefaultPageTransition(undefined)}
        >
          Use the built-in default
        </button>{' '}
        <span className="muted small">
          {value === null ? 'In use: ' : 'Built-in: '}
          {BUILT_IN_TRANSITION.kind}, {BUILT_IN_TRANSITION.durationMs} ms,{' '}
          {BUILT_IN_TRANSITION.easing}
        </span>
      </p>
    </>
  );
}

function DevicesTab({
  actions,
  readOnly,
  report,
}: {
  actions: ProjectResourceActions;
  readOnly: boolean;
  report(error: string | null): void;
}) {
  const p = actions.project();
  const [preset, setPreset] = useState('');
  const presets = [...new Map(TEMPLATES.map((t) => [t.device.id, t.device])).values()];
  const add = () => {
    const base = presets.find((d) => d.id === preset);
    const names = new Set(p.deviceProfiles.map((d) => d.name));
    let name = base?.name ?? 'New device';
    for (let i = 2; names.has(name); i++) name = `${base?.name ?? 'New device'} ${i}`;
    const active = p.deviceProfiles.find((d) => d.id === p.activeDeviceProfile);
    const r = actions.addDeviceProfile(
      base
        ? {
            name,
            width: base.width,
            height: base.height,
            dpr: base.dpr,
            class: base.class,
            limits: base.limits,
          }
        : {
            name,
            width: active?.width ?? 1920,
            height: active?.height ?? 1080,
            dpr: 1,
            class: active?.class ?? 'embedded',
          },
      false,
    );
    report('error' in r ? r.error : null);
  };
  return (
    <>
      <p className="muted small">
        The active profile sets the screen size on the canvas and in Play, and the budgets that lint
        rules check (02 § 2.15). Expressions read it as <code>device.id</code>,{' '}
        <code>device.class</code>, <code>screen.width</code> and <code>screen.height</code>.
      </p>
      <ul className="device-list" aria-label="Device profiles">
        {p.deviceProfiles.map((d) => (
          <DeviceCard
            key={d.id}
            device={d}
            active={d.id === p.activeDeviceProfile}
            onlyOne={p.deviceProfiles.length <= 1}
            actions={actions}
            readOnly={readOnly}
            report={report}
          />
        ))}
      </ul>
      <div className="settings-add">
        <select
          aria-label="New profile preset"
          value={preset}
          disabled={readOnly}
          onChange={(e) => setPreset(e.target.value)}
        >
          <option value="">Same size as the active profile</option>
          {presets.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name} {d.width}×{d.height}
            </option>
          ))}
        </select>
        <button type="button" disabled={readOnly} onClick={add}>
          Add profile
        </button>
      </div>
    </>
  );
}

function DeviceCard({
  device,
  active,
  onlyOne,
  actions,
  readOnly,
  report,
}: {
  device: ReturnType<ProjectResourceActions['project']>['deviceProfiles'][number];
  active: boolean;
  onlyOne: boolean;
  actions: ProjectResourceActions;
  readOnly: boolean;
  report(error: string | null): void;
}) {
  const d = device;
  const limits = (d.limits ?? {}) as Partial<Record<DeviceLimitKey, number>>;
  const num = (
    label: string,
    value: number | undefined,
    what: string,
    opts: { integer?: boolean; min?: number; exclusiveMin?: boolean; optional?: boolean },
    commit: (n: number | undefined) => string | null,
  ) => (
    <label key={label} className="device-field">
      <span>{label}</span>
      <DraftInput
        label={`${d.name} ${label}`}
        className="narrow"
        disabled={readOnly}
        placeholder={opts.optional ? 'none' : undefined}
        value={value === undefined ? '' : String(value)}
        onCommit={(t) => {
          if (t.trim() === '' && opts.optional) return commit(undefined);
          const n = parseNumber(t, what, opts);
          return typeof n === 'string' ? n : commit(n);
        }}
      />
    </label>
  );
  return (
    <li className={`device-card ${active ? 'active' : ''}`} aria-label={`Device profile ${d.name}`}>
      <div className="device-head">
        <label title="The active profile (also: the toolbar's Device select)">
          <input
            type="radio"
            name="active-device"
            aria-label={`Active profile ${d.name}`}
            checked={active}
            disabled={readOnly}
            onChange={() => report(actions.setActiveDevice(d.id))}
          />{' '}
          {active ? 'Active' : 'Make active'}
        </label>
        <DraftInput
          label={`${d.name} name`}
          value={d.name}
          disabled={readOnly}
          onCommit={(t) =>
            t.trim() === ''
              ? 'The name must not be empty'
              : actions.updateDeviceProfile(d.id, { name: t.trim() })
          }
        />
        <code className="muted" title="The id never changes: expressions compare device.id">
          {d.id}
        </code>
        <button
          type="button"
          className="secondary small-btn"
          aria-label={`Remove profile ${d.name}`}
          title={onlyOne ? 'A project needs at least one device profile' : 'Remove the profile'}
          disabled={readOnly || onlyOne}
          onClick={() =>
            ifConfirmed(`Remove the device profile ${d.name}?`, () =>
              report(actions.removeDeviceProfile(d.id)),
            )
          }
        >
          ✕
        </button>
      </div>
      <div className="device-fields">
        {num('width', d.width, 'The width', { integer: true, min: 1 }, (n) =>
          actions.updateDeviceProfile(d.id, { width: n! }),
        )}
        {num('height', d.height, 'The height', { integer: true, min: 1 }, (n) =>
          actions.updateDeviceProfile(d.id, { height: n! }),
        )}
        {num('dpr', d.dpr, 'The pixel ratio', { min: 0, exclusiveMin: true, optional: true }, (n) =>
          actions.updateDeviceProfile(d.id, { dpr: n }),
        )}
        <label className="device-field">
          <span>class</span>
          <select
            aria-label={`${d.name} class`}
            value={d.class}
            disabled={readOnly}
            onChange={(e) =>
              report(actions.updateDeviceProfile(d.id, { class: e.target.value as DeviceClass }))
            }
          >
            {DEVICE_CLASSES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      </div>
      <details className="device-limits">
        <summary>
          Budgets{' '}
          <span className="muted small">
            {Object.keys(limits).length === 0 ? '(none: no budget checks)' : ''}
          </span>
        </summary>
        <div className="device-fields">
          {LIMITS.map((l) =>
            num(
              l.label,
              limits[l.key],
              l.label,
              { integer: l.integer, min: l.min, optional: true },
              (n) => {
                const next = { ...limits };
                if (n === undefined) delete next[l.key];
                else next[l.key] = n;
                return actions.updateDeviceProfile(d.id, { limits: next });
              },
            ),
          )}
        </div>
      </details>
    </li>
  );
}
