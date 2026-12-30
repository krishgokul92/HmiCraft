/** Which other project a display shows a screen of (07 § 7.15): one that was opened before, or a folder. */
import { useEffect, useState } from 'react';

import { useOtherProjects } from './other-projects';
import type { VehicleHost } from './vehicle-host';

const FOLDER = '*folder';

export function ProjectChoice({
  files,
  onChoose,
  onCancel,
}: {
  files: Pick<VehicleHost, 'otherProjects' | 'pickProject' | 'readProject'>;
  /** The folder of a project that was read. */
  onChoose(folder: string): void;
  onCancel(): void;
}) {
  const [list, setList] = useState<{ folder: string; name: string }[] | null>(null);
  const [asked, setAsked] = useState<string | null>(null);
  const project = useOtherProjects((s) => (asked === null ? undefined : s.projects[asked]));
  useEffect(() => {
    let gone = false;
    void files.otherProjects().then(
      (l) => gone || setList(l),
      () => gone || setList([]),
    );
    return () => {
      gone = true;
    };
  }, [files]);
  useEffect(() => {
    if (asked !== null && project?.state === 'ready') onChoose(asked);
  }, [asked, project?.state, onChoose]);

  const ask = (folder: string): void => {
    setAsked(folder);
    files.readProject(folder);
  };
  return (
    <div className="vehicle-project">
      <label className="vehicle-row">
        <span>Project</span>
        <select
          autoFocus
          value=""
          disabled={list === null || project?.state === 'loading'}
          onChange={(e) => {
            if (e.target.value !== FOLDER) {
              ask(e.target.value);
              return;
            }
            void files.pickProject().then((folder) => (folder === null ? onCancel() : ask(folder)));
          }}
        >
          <option value="" disabled>
            {project?.state === 'loading' ? 'Loading…' : 'Choose a project'}
          </option>
          {(list ?? []).map((p) => (
            <option key={p.folder} value={p.folder}>
              {p.name}
            </option>
          ))}
          <option value={FOLDER}>Another folder…</option>
        </select>
      </label>
      {project?.state === 'missing' && (
        <p className="vehicle-hint" role="note">
          It cannot be shown: {project.problem}.
        </p>
      )}
      <button type="button" className="secondary small-btn" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}
