/**
 * New project (07 § 7.2): name, template and folder. The folder of the project is made in the
 * folder for new projects, so there is no folder dialog for each one.
 */
import { useEffect, useId, useState, type FormEvent } from 'react';

import type { PlatformServices } from '../platform/types';
import {
  TEMPLATES,
  getTemplate,
  type EmptyTemplateId,
  type TemplateId,
} from '../project/templates';
import { DeviceDrawing } from './DeviceDrawing';
import { TemplatePicture } from './TemplatePicture';

/** What a template tile says. */
export const TEMPLATE_TITLES: Record<EmptyTemplateId, string> = {
  cluster: 'Cluster',
  center: 'Center display',
  phone: 'Phone',
  industrial: 'Machine panel',
  blank: 'Blank',
};

/** Tiles in the order people look for them; Blank closes the row. */
export const TEMPLATE_ORDER: readonly EmptyTemplateId[] = [
  'cluster',
  'center',
  'phone',
  'industrial',
  'blank',
];

export const templateSize = (id: TemplateId): string => {
  const d = TEMPLATES.find((t) => t.id === id)!.device;
  return `${d.width} × ${d.height}`;
};

export function NewProjectDialog({
  platform,
  initial,
  heading = 'New project',
  note,
  error,
  busy,
  onCreate,
  onCancel,
}: {
  platform: PlatformServices;
  initial: { name: string; template: TemplateId };
  heading?: string | undefined;
  /** What happens after the project is there. */
  note?: string | undefined;
  error: string | null;
  busy: boolean;
  onCreate(template: TemplateId, name: string): void;
  onCancel(): void;
}) {
  const [name, setName] = useState(initial.name);
  const [template, setTemplate] = useState(initial.template);
  const [folder, setFolder] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const title = useId();
  useEffect(() => {
    let live = true;
    platform.newProjects.folder().then(
      (f) => live && setFolder(f),
      (e: unknown) => live && setProblem(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [platform]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() !== '' && !busy) onCreate(template, name.trim());
  };
  const shown = error ?? problem;
  return (
    <div className="modal-backdrop">
      <form
        className="modal new-project"
        role="dialog"
        aria-modal="true"
        aria-labelledby={title}
        onSubmit={submit}
      >
        <h2 id={title}>{heading}</h2>
        {note !== undefined && <p className="muted">{note}</p>}
        <label className="stacked">
          Name
          <input
            autoFocus
            aria-label="Project name"
            value={name}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {getTemplate(initial.template).kind !== 'empty' ? (
          <TemplateChosen id={initial.template} />
        ) : (
          <div className="template-choice" role="radiogroup" aria-label="Template">
            {TEMPLATE_ORDER.map((id) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={id === template}
                onClick={() => setTemplate(id)}
              >
                <DeviceDrawing template={id} />
                {TEMPLATE_TITLES[id]}
                <span>{templateSize(id)}</span>
              </button>
            ))}
          </div>
        )}
        <div className="stacked">
          Folder
          <div className="setting-row">
            <span className="path" title={folder ?? undefined}>
              {folder === null ? '…' : `${folder}/${name.trim() || '…'}`}
            </span>
            <button
              type="button"
              onClick={() =>
                void platform.newProjects.pickFolder().then(
                  (f) => f !== null && setFolder(f),
                  (e: unknown) => setProblem(e instanceof Error ? e.message : String(e)),
                )
              }
            >
              Change…
            </button>
          </div>
        </div>
        {shown !== null && (
          <p className="error" role="alert">
            {shown}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" disabled={busy || name.trim() === ''}>
            {busy ? 'Creating…' : 'Create project'}
          </button>
        </div>
      </form>
    </div>
  );
}

/** A starter or lesson: the dialog shows what it makes instead of the empty displays. */
function TemplateChosen({ id }: { id: TemplateId }) {
  const t = getTemplate(id);
  return (
    <div className="template-chosen" aria-label="Template">
      <TemplatePicture template={t} />
      <div>
        <strong>{t.title ?? t.label}</strong>
        <span className="muted">
          {t.kind === 'lesson' ? 'Lesson' : t.device.name} · {t.device.width} × {t.device.height}
        </span>
        {t.about !== undefined && <p className="muted">{t.about}</p>}
      </div>
    </div>
  );
}
