/**
 * Learn panel (07 § 7.21, P1): a dockable, interactive lesson. The first lesson builds a mini
 * version of the golden demo; the others change a small working project, one idea each
 * (`lessons.ts`). Each step is ticked as soon as the project shows it is done (or by hand), with
 * a progress bar, Back/Next, and buttons that open the panel or document a step needs. The full
 * Drive Demo tutorial is Docs/tutorial/drive-demo.md; the finished demo is the bundled sample
 * (start page › Open sample).
 */
import { Fragment } from 'react';

import { usePlay } from '../state/play-store';
import { useEditor } from '../state/editor-store';
import { useLearn } from './learn-store';
import { LESSONS, lessonOf } from './lessons';
import {
  LEARN_STEPS,
  firstOpenStep,
  parseMarkup,
  type LearnContext,
  type LearnLink,
  type LearnProject,
  type LearnStep,
} from './steps';
import './learn.css';

/** What the panel's buttons need from the editor (EditorController fits). */
export interface LearnActions {
  openTokens(): void;
  openStrings(): void;
  close(): void | Promise<unknown>;
}

const LINK_LABELS: Record<LearnLink, string> = {
  openStart: 'Open the start screen',
  showProject: 'Show Project',
  showData: 'Show Data',
  showStates: 'Show States',
  showTriggers: 'Show Triggers',
  showTimeline: 'Show Timeline',
  showProblems: 'Show Problems',
  openTokens: 'Open token editor',
  openStrings: 'Open string table',
  play: '▶ Play (F5)',
};

/** Workbench panel ids of the "Show …" links. */
const PANEL_OF: Record<
  Exclude<LearnLink, 'openStart' | 'openTokens' | 'openStrings' | 'play'>,
  string
> = {
  showProject: 'project',
  showData: 'data',
  showStates: 'states',
  showTriggers: 'triggers',
  showTimeline: 'timeline',
  showProblems: 'problems',
};

/** Which steps the project (and session) show as done; a failing check counts as not done. */
export function autoDone(
  project: LearnProject,
  ctx: LearnContext,
  steps: readonly LearnStep[] = LEARN_STEPS,
): boolean[] {
  return steps.map((s) => {
    try {
      return s.check(project, ctx);
    } catch {
      return false;
    }
  });
}

function Markup({ text }: { text: string }) {
  return (
    <>
      {parseMarkup(text).map((p, i) =>
        p.kind === 'label' ? (
          <strong key={i}>{p.text}</strong>
        ) : p.kind === 'code' ? (
          <code key={i}>{p.text}</code>
        ) : (
          <Fragment key={i}>{p.text}</Fragment>
        ),
      )}
    </>
  );
}

export function LearnPanel({ actions }: { actions: LearnActions }) {
  const session = useEditor((s) => s.session);
  useEditor((s) => s.revision);
  const problems = useEditor((s) => s.problems);
  const current = useLearn((s) => s.current);
  const manual = useLearn((s) => s.manual);
  const played = useLearn((s) => s.played);
  const lesson = lessonOf(useLearn((s) => s.lesson));
  const steps = lesson.steps;
  const store = session?.store;

  if (!store) return <p className="panel-empty">Open or create a project to start the tutorial.</p>;

  const errors = problems.filter((p) => p.severity === 'error').length;
  const auto = autoDone(store, { played, errors }, steps);
  const done = steps.map((s, i) => auto[i] === true || manual.includes(s.id));
  const count = done.filter(Boolean).length;
  const total = steps.length;
  const first = lesson.id === LESSONS[0]?.id;
  const open = Math.min(current, total - 1);
  const learn = useLearn.getState();

  const runLink = (link: LearnLink): void => {
    const ui = useEditor.getState();
    switch (link) {
      case 'openStart': {
        const project = store.listDocs('project')[0];
        const start = project?.data['startScreen'];
        const id =
          typeof start === 'string' && store.getDoc(start)
            ? start
            : store.listDocs('screen')[0]?.id;
        if (id) ui.openDoc(id);
        else ui.toast('This project has no screen yet: click + Screen in the Project panel.');
        return;
      }
      case 'openTokens':
        actions.openTokens();
        return;
      case 'openStrings':
        actions.openStrings();
        return;
      case 'play':
        if (usePlay.getState().status === 'stopped') usePlay.getState().start(null);
        return;
      default:
        ui.showPanel(PANEL_OF[link]);
    }
  };

  const stepBody = (step: LearnStep, i: number) => (
    <div className="learn-body" id={`learn-step-${step.id}`}>
      <p className="learn-goal">{step.goal}</p>
      <ol className="learn-instructions">
        {step.instructions.map((line, k) => (
          <li key={k}>
            <Markup text={line} />
          </li>
        ))}
      </ol>
      {step.links.length > 0 && (
        <div className="learn-links">
          {step.links.map((l) => (
            <button key={l} type="button" className="secondary" onClick={() => runLink(l)}>
              {LINK_LABELS[l]}
            </button>
          ))}
        </div>
      )}
      <p className={done[i] ? 'learn-status done' : 'learn-status'} role="status">
        {auto[i]
          ? '✓ Done: the project shows this step.'
          : done[i]
            ? '✓ Marked as done.'
            : 'Not done yet: the step is ticked as soon as the project shows it.'}
      </p>
      <div className="learn-nav">
        <button type="button" disabled={i === 0} onClick={() => learn.select(i - 1)}>
          ← Back
        </button>
        {!auto[i] && (
          <button type="button" className="secondary" onClick={() => learn.toggleManual(step.id)}>
            {manual.includes(step.id) ? 'Unmark' : 'Mark as done'}
          </button>
        )}
        <button type="button" disabled={i === total - 1} onClick={() => learn.select(i + 1)}>
          Next →
        </button>
      </div>
    </div>
  );

  return (
    <section className="learn" aria-label="Learn tutorial">
      <header className="learn-header">
        <h2>{lesson.title}</h2>
        <p className="muted">{lesson.intro}</p>
        <label className="learn-lesson">
          Lesson
          <select value={lesson.id} onChange={(e) => learn.open(e.target.value)}>
            {LESSONS.map((l, i) => (
              <option key={l.id} value={l.id}>
                {i === 0 ? l.title : `${i}. ${l.title}`}
              </option>
            ))}
          </select>
        </label>
        <div
          className="learn-progress"
          role="progressbar"
          aria-label="Tutorial progress"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={count}
        >
          <span style={{ width: `${(count / total) * 100}%` }} />
        </div>
        <p className="learn-count">
          {count} of {total} steps done
          {count < total && (
            <>
              {' · '}
              <button
                type="button"
                className="link-btn"
                onClick={() => learn.select(firstOpenStep(done))}
              >
                Go to the next open step
              </button>
            </>
          )}
        </p>
      </header>
      <ol className="learn-steps">
        {steps.map((step, i) => (
          <li key={step.id} className={i === open ? 'open' : ''}>
            <button
              type="button"
              className="learn-step-title"
              aria-expanded={i === open}
              aria-controls={i === open ? `learn-step-${step.id}` : undefined}
              onClick={() => learn.select(i)}
            >
              <span className={done[i] ? 'learn-mark done' : 'learn-mark'} aria-hidden="true">
                {done[i] ? '✓' : i + 1}
              </span>
              <span>{step.title}</span>
              {done[i] && <span className="learn-sr"> (done)</span>}
            </button>
            {i === open && stepBody(step, i)}
          </li>
        ))}
      </ol>
      <footer className="learn-footer">
        {count === total && (
          <p className="learn-status done">
            {first
              ? 'All ten steps are done. Next: the full tutorial.'
              : 'All steps are done. Pick the next lesson above, or on the start page.'}
          </p>
        )}
        {first ? (
          <>
            <p>
              <strong>See the finished demo.</strong> The bundled sample is the complete Drive Demo:
              close this project, then choose <strong>Samples</strong> on the start page.{' '}
              <button type="button" className="link-btn" onClick={() => void actions.close()}>
                Close project…
              </button>
            </p>
            <p>
              The full tutorial, <code>Docs/tutorial/drive-demo.md</code>, builds the whole demo:
              shell and tab bar, four pages, data, 3D and two languages.
            </p>
          </>
        ) : (
          <p>
            Each lesson has a project of its own: start it from <strong>Learn</strong> on the start
            page, so its steps can see what you change.{' '}
            <button type="button" className="link-btn" onClick={() => void actions.close()}>
              Close project…
            </button>
          </p>
        )}
        <button type="button" className="link-btn" onClick={() => learn.reset()}>
          Start over
        </button>
      </footer>
    </section>
  );
}
