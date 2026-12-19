/**
 * The start page (07 § 7.2): the recent projects with their pictures, a way into a new one, and
 * the templates, samples, 3D library, tutorial and settings behind the sidebar.
 */
import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { LIBRARY_SCENES, type LibraryScene } from '@hmicraft/std-library';

import { imageFiles, MAX_IMAGES, readImage, type AddedImage } from '../agent/chat/images';
import { version } from '../../package.json';
import { Wordmark } from '../brand/Logo';
import { basename } from '../platform/paths';
import type { PlatformServices } from '../platform/types';
import { whenOpened } from '../project/project-info';
import {
  STARTER_GROUPS,
  TEMPLATES,
  type StarterGroup,
  type TemplateId,
} from '../project/templates';
import { LESSONS } from '../learn/lessons';
import { AppSettings } from '../shell/AppSettings';
import { useAbout } from '../shell/AboutDialog';
import { TitleBar } from '../shell/TitleBar';
import { refreshRecents, useRecents, type RecentCard } from '../state/recents-store';
import { Icon, type IconName } from '../ui/Icon';
import { MenuButton } from '../ui/Menu';
import { DeviceDrawing, templateFor } from './DeviceDrawing';
import { TEMPLATE_ORDER, TEMPLATE_TITLES, templateSize } from './NewProjectDialog';
import { LIBRARY_PICTURES, SAMPLE_PICTURE } from './pictures';
import { TemplatePicture } from './TemplatePicture';
import './home.css';

/** What happens in a new project once it is open. */
export type AfterCreate =
  | { do: 'ask'; text: string; images: readonly AddedImage[] }
  | { do: 'library'; scene: LibraryScene['id'] }
  | { do: 'learn'; lesson: string };

export interface HomeActions {
  openFolder(): void;
  openRecent(path: string): void;
  openSample(): void;
  /** Shows the New project dialog. */
  newProject(template: TemplateId, after?: AfterCreate): void;
}

const SECTIONS = [
  { id: 'projects', title: 'Projects', icon: 'folder' },
  { id: 'templates', title: 'Templates', icon: 'templates' },
  { id: 'samples', title: 'Samples', icon: 'sample' },
  { id: 'library', title: '3D library', icon: 'cube' },
  { id: 'learn', title: 'Learn', icon: 'book' },
  { id: 'settings', title: 'Settings', icon: 'settings' },
] as const satisfies readonly { id: string; title: string; icon: IconName }[];

type Section = (typeof SECTIONS)[number]['id'];

export function HomePage({
  platform,
  busy,
  error,
  actions,
}: {
  platform: PlatformServices;
  busy: boolean;
  error: string | null;
  actions: HomeActions;
}) {
  const [section, setSection] = useState<Section>('projects');
  const nav = (s: (typeof SECTIONS)[number]) => (
    <button
      key={s.id}
      type="button"
      aria-current={s.id === section ? 'page' : undefined}
      onClick={() => setSection(s.id)}
    >
      <Icon name={s.icon} size={20} />
      {s.title}
    </button>
  );
  return (
    <div className="start-page">
      <TitleBar frame={platform.frame} title="HmiCraft" tone="deep" />
      <nav className="home-side" aria-label="Start page">
        <div className="home-logo">
          <Wordmark height={32} />
        </div>
        {SECTIONS.filter((s) => s.id !== 'settings').map(nav)}
        <span className="spacer" />
        {SECTIONS.filter((s) => s.id === 'settings').map(nav)}
        <button type="button" onClick={() => useAbout.getState().show('about')}>
          <Icon name="info" size={20} />
          About
        </button>
        <small>Version {version}</small>
      </nav>
      <main className="home-main" aria-busy={busy}>
        {section === 'projects' && (
          <Projects platform={platform} busy={busy} error={error} actions={actions} />
        )}
        {section !== 'projects' && (
          <>
            <h1>{SECTIONS.find((s) => s.id === section)!.title}</h1>
            <Problem text={error} />
          </>
        )}
        {section === 'templates' && <Templates actions={actions} />}
        {section === 'samples' && <Samples busy={busy} actions={actions} />}
        {section === 'library' && <Library actions={actions} />}
        {section === 'learn' && <Learn busy={busy} actions={actions} />}
        {section === 'settings' && <AppSettings platform={platform} />}
      </main>
    </div>
  );
}

function Problem({ text }: { text: string | null }) {
  return text === null ? null : (
    <p role="alert" className="home-error">
      {text}
    </p>
  );
}

const VIEW_KEY = 'hmicraft.homeView';

function loadView(): 'grid' | 'list' {
  try {
    return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

function Projects({
  platform,
  busy,
  error,
  actions,
}: {
  platform: PlatformServices;
  busy: boolean;
  error: string | null;
  actions: HomeActions;
}) {
  const projects = useRecents((s) => s.projects);
  const [query, setQuery] = useState('');
  const [view, setView] = useState(loadView);
  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (projects ?? []).filter((p) => {
      const text = `${p.info.name} ${p.path} ${p.info.device?.name ?? ''}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [projects, query]);
  const choose = (v: 'grid' | 'list') => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      // Not saved; it lasts for this session.
    }
  };
  return (
    <>
      <header className="home-head">
        <h1>Projects</h1>
        <label className="home-search">
          <Icon name="search" />
          <input
            type="search"
            placeholder="Search projects"
            aria-label="Search projects"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <button type="button" className="outline" disabled={busy} onClick={actions.openFolder}>
          <Icon name="folder" />
          Open folder…
        </button>
        <button
          type="button"
          className="strong"
          disabled={busy}
          onClick={() => actions.newProject('cluster')}
        >
          New project
        </button>
      </header>
      <Problem text={error} />
      <div className="start-new">
        <AskClaude actions={actions} />
        {TEMPLATE_ORDER.map((id) => (
          <button
            key={id}
            type="button"
            className="template-tile"
            disabled={busy}
            onClick={() => actions.newProject(id)}
          >
            <DeviceDrawing template={id} />
            {TEMPLATE_TITLES[id]}
            <span>{id === 'blank' ? 'Any size' : templateSize(id)}</span>
          </button>
        ))}
      </div>
      <div className="recent-head">
        <h2>Recent</h2>
        <div className="segmented" role="group" aria-label="View">
          <button
            type="button"
            aria-pressed={view === 'grid'}
            aria-label="Pictures"
            title="Pictures"
            onClick={() => choose('grid')}
          >
            <Icon name="grid" size={16} />
          </button>
          <button
            type="button"
            aria-pressed={view === 'list'}
            aria-label="List"
            title="List"
            onClick={() => choose('list')}
          >
            <Icon name="list" size={16} />
          </button>
        </div>
      </div>
      {projects !== null && projects.length === 0 && (
        <div className="home-empty">
          <p>Your projects will be here, with a picture of their start screen.</p>
          <button type="button" className="outline" disabled={busy} onClick={actions.openSample}>
            Open sample
          </button>
        </div>
      )}
      {projects !== null && projects.length > 0 && shown.length === 0 && (
        <p className="home-empty">No project matches “{query}”.</p>
      )}
      <ul className={`recent ${view}`}>
        {shown.map((p) => (
          <ProjectCard key={p.path} project={p} platform={platform} busy={busy} actions={actions} />
        ))}
      </ul>
    </>
  );
}

/** "Drive Demo" and "drive-demo" are one name. */
function sameName(a: string, b: string): boolean {
  const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return plain(a) === plain(b);
}

function ProjectCard({
  project: p,
  platform,
  busy,
  actions,
}: {
  project: RecentCard;
  platform: PlatformServices;
  busy: boolean;
  actions: HomeActions;
}) {
  const { name, device } = p.info;
  const folder = basename(p.path);
  const change = (job: Promise<void>) =>
    void job.catch(() => {}).then(() => refreshRecents(platform));
  const facts = p.exists
    ? [
        // The folder's name, unless the project is called the same.
        sameName(name, folder) ? null : folder,
        device && device.name,
        device && `${device.width} × ${device.height}`,
      ]
    : ['The folder is gone'];
  return (
    <li className={p.exists ? 'project' : 'project missing'}>
      <button
        type="button"
        className="project-open"
        title={p.path}
        disabled={busy || !p.exists}
        onClick={() => actions.openRecent(p.path)}
      >
        <span className="project-picture">
          {p.thumbnailUrl !== null && p.exists ? (
            <img src={p.thumbnailUrl} alt="" loading="lazy" />
          ) : p.exists ? (
            <DeviceDrawing template={templateFor(device?.width ?? 1920, device?.height ?? 1080)} />
          ) : (
            <Icon name="missing" size={40} />
          )}
        </span>
        <span className="project-text">
          <strong>
            {name}
            {p.pinned && <Icon name="pin" size={14} />}
          </strong>
          <span>{[...facts, whenOpened(p.openedAt)].filter(Boolean).join(' · ')}</span>
        </span>
      </button>
      <MenuButton
        label={`More about ${name}`}
        className="project-more"
        entries={() => [
          {
            id: 'open',
            title: 'Open',
            disabled: !p.exists,
            run: () => actions.openRecent(p.path),
          },
          {
            id: 'pin',
            title: p.pinned ? 'Unpin' : 'Pin to the top',
            run: () => change(platform.recents.pin(p.path, !p.pinned)),
          },
          null,
          {
            id: 'reveal',
            title: 'Show in the file manager',
            disabled: !p.exists || platform.kind !== 'tauri',
            run: () => platform.shell.reveal(p.path),
          },
          {
            id: 'path',
            title: 'Copy folder path',
            run: () => void navigator.clipboard?.writeText(p.path),
          },
          null,
          {
            id: 'forget',
            title: 'Remove from this list',
            run: () => change(platform.recents.forget(p.path)),
          },
        ]}
      >
        <Icon name="more" />
      </MenuButton>
    </li>
  );
}

/** Words or a picture to start from; the project is made first, then Claude works in it. */
function AskClaude({ actions }: { actions: HomeActions }) {
  const [text, setText] = useState('');
  const [images, setImages] = useState<readonly AddedImage[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const add = async (files: readonly File[]) => {
    setProblem(null);
    for (const f of files)
      try {
        const image = await readImage(f);
        setImages((list) => (list.length < MAX_IMAGES ? [...list, image] : list));
      } catch (e) {
        setProblem(e instanceof Error ? e.message : String(e));
      }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const words = text.trim();
    if (words === '' && images.length === 0) return;
    const ask = words === '' ? 'Build this screen from the picture.' : words;
    actions.newProject(guessTemplate(ask), { do: 'ask', text: ask, images });
  };
  return (
    <form
      className={over ? 'ask-claude-tile over' : 'ask-claude-tile'}
      onSubmit={submit}
      onDragOver={(e) => {
        if (![...e.dataTransfer.items].some((i) => i.type.startsWith('image/'))) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void add(imageFiles(e.dataTransfer));
      }}
    >
      <h2>Design with Claude</h2>
      <p role={problem === null ? undefined : 'alert'}>
        {problem ?? 'Describe a screen, or drop in a picture of one.'}
      </p>
      {images.length > 0 && (
        <span className="ask-pictures">
          {images.map((i) => (
            <button
              key={i.url}
              type="button"
              title={`Remove ${i.name}`}
              aria-label={`Remove ${i.name}`}
              onClick={() => setImages((list) => list.filter((x) => x !== i))}
            >
              <img src={i.url} alt="" />
            </button>
          ))}
        </span>
      )}
      <div className="ask-box">
        <button
          type="button"
          aria-label="Add a picture"
          title="Add a picture"
          onClick={() => file.current?.click()}
        >
          <Icon name="picture" size={19} />
        </button>
        <input
          aria-label="What to design"
          placeholder="A gauge for a scooter…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const files = imageFiles(e.clipboardData);
            if (files.length > 0) {
              e.preventDefault();
              void add(files);
            }
          }}
        />
        <button
          type="submit"
          className="ask-go"
          aria-label="Design it"
          disabled={text.trim() === '' && images.length === 0}
        >
          <Icon name="arrow" />
        </button>
        <input
          ref={file}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            void add([...(e.target.files ?? [])]);
            e.target.value = '';
          }}
        />
      </div>
    </form>
  );
}

/** The template the words point to; the dialog shows it and the user can change it. */
export function guessTemplate(text: string): TemplateId {
  const t = text.toLowerCase();
  if (/\b(phone|mobile|handy|app)\b/.test(t)) return 'phone';
  if (/\b(machine|industrial|factory|plant|press|panel|pump|cnc)\b/.test(t)) return 'industrial';
  if (/\b(cent(?:er|re)|infotainment|ivi|media|map|navigation|climate)\b/.test(t)) return 'center';
  return 'cluster';
}

type GalleryFilter = 'all' | StarterGroup;

/** The designed starters as a gallery with a filter by group (07 § 7.2). */
function Templates({ actions }: { actions: HomeActions }) {
  const [filter, setFilter] = useState<GalleryFilter>('all');
  const starters = TEMPLATES.filter((t) => t.kind === 'starter');
  const shown = starters.filter((t) => filter === 'all' || t.group === filter);
  const chips: readonly { id: GalleryFilter; title: string; count: number }[] = [
    { id: 'all', title: 'All', count: starters.length },
    ...STARTER_GROUPS.map((g) => ({
      id: g.id,
      title: g.title,
      count: starters.filter((t) => t.group === g.id).length,
    })),
  ];
  return (
    <>
      <p className="home-lead">
        Each template is a working design with day and night colors: press Play and it runs, then
        make it yours. For an empty screen, use New project.
      </p>
      <div className="gallery-filter" role="group" aria-label="Show templates">
        {chips.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={filter === c.id}
            onClick={() => setFilter(c.id)}
          >
            {c.title}
            <span>{c.count}</span>
          </button>
        ))}
      </div>
      <ul className="template-gallery">
        {shown.map((t) => {
          const title = t.title ?? t.label;
          const size = `${t.device.width} × ${t.device.height}`;
          return (
            <li key={t.id}>
              <button
                type="button"
                className="template-card"
                aria-label={`${title}, ${size}. Use template`}
                title={t.about}
                onClick={() => actions.newProject(t.id)}
              >
                <span className="template-card-picture">
                  <TemplatePicture template={t} />
                  <span className="template-card-use" aria-hidden="true">
                    Use template
                  </span>
                </span>
                <span className="template-card-text">
                  <strong>{title}</strong>
                  <span className="template-card-size">{size}</span>
                  <span className="template-card-about">{t.about}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Samples({ busy, actions }: { busy: boolean; actions: HomeActions }) {
  return (
    <div className="home-cards">
      <HomeCard
        picture={<img src={SAMPLE_PICTURE} alt="" />}
        title="Drive Demo"
        detail="Center display"
        text="A complete center display: four pages, media, a 3D car, day and night, two languages. You get your own copy to change."
        action="Open sample"
        disabled={busy}
        onAction={actions.openSample}
      />
    </div>
  );
}

function Library({ actions }: { actions: HomeActions }) {
  return (
    <>
      <p className="home-lead">
        Ready 3D scenes with models made for HmiCraft, which look like no real brand. In an open
        project you find them under Insert › From the 3D library.
      </p>
      <div className="home-cards">
        {LIBRARY_SCENES.map((s) => (
          <HomeCard
            key={s.id}
            picture={<img src={LIBRARY_PICTURES[s.id]} alt="" />}
            title={s.title}
            text={`${s.about}.`}
            action="Start a project with it"
            onAction={() =>
              actions.newProject(s.id === 'car' ? 'center' : 'cluster', {
                do: 'library',
                scene: s.id,
              })
            }
          />
        ))}
      </div>
    </>
  );
}

function Learn({ busy, actions }: { busy: boolean; actions: HomeActions }) {
  const [first, ...lessons] = LESSONS;
  return (
    <>
      <p className="home-lead">
        Each lesson makes a project of its own and opens the Learn panel beside it. The panel ticks
        off each step as soon as your project shows it.
      </p>
      <div className="home-cards">
        {first !== undefined && (
          <HomeCard
            picture={<Icon name="book" size={56} />}
            title="Build your first screens"
            detail={`${first.steps.length} steps`}
            text="Start from an empty display: a clock, a gauge, pages and colors, one step at a time."
            action="Start the tutorial"
            disabled={busy}
            onAction={() => actions.newProject(first.template, { do: 'learn', lesson: first.id })}
          />
        )}
        {lessons.map((l, i) => {
          const t = TEMPLATES.find((x) => x.id === l.template);
          return (
            <HomeCard
              key={l.id}
              picture={
                t !== undefined ? <TemplatePicture template={t} /> : <Icon name="book" size={56} />
              }
              title={`${i + 1}. ${l.title}`}
              detail={`${l.steps.length} steps`}
              text={t?.about ?? l.intro}
              action="Start the lesson"
              disabled={busy}
              onAction={() => actions.newProject(l.template, { do: 'learn', lesson: l.id })}
            />
          );
        })}
        <HomeCard
          picture={<img src={SAMPLE_PICTURE} alt="" />}
          title="See how it is done"
          text="Open the finished demo and look inside: every page, animation and data source is there to take apart."
          action="Open the demo"
          disabled={busy}
          onAction={actions.openSample}
        />
        <HomeCard
          picture={
            <span className="key-picture">
              <kbd>F5</kbd>
              <kbd>V</kbd>
              <kbd>Ctrl</kbd>
            </span>
          }
          title="Keyboard shortcuts"
          text="Tools, play, arrange and zoom without the mouse."
          action="Show shortcuts"
          onAction={() => useAbout.getState().show('shortcuts')}
        />
      </div>
    </>
  );
}

function HomeCard({
  picture,
  title,
  detail,
  text,
  action,
  disabled = false,
  onAction,
}: {
  picture: ReactNode;
  title: string;
  detail?: string;
  text: string;
  action: string;
  disabled?: boolean;
  onAction(): void;
}) {
  return (
    <article className="home-card">
      <div className="project-picture">{picture}</div>
      <div className="home-card-text">
        <h2>
          {title}
          {detail !== undefined && <span>{detail}</span>}
        </h2>
        <p>{text}</p>
        <button type="button" className="outline" disabled={disabled} onClick={onAction}>
          {action}
        </button>
      </div>
    </article>
  );
}
