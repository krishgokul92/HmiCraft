/**
 * What the chat panel adds around the model (11 § 11.11): the plan and question tools, the check
 * before a message ends, and advice for calls that keep failing.
 */
import type { Problem } from '@hmicraft/model';

import { AGENT_LABEL } from '../edits';
import type { ArgSchema } from '../json-args';
import { problemLine, type AgentHost } from '../tool-types';

export type StepState = 'open' | 'doing' | 'done';

export interface PlanStep {
  text: string;
  state: StepState;
}

export interface Question {
  question: string;
  options: readonly { label: string; note?: string }[];
}

/** Tools that only make sense where a user sits next to Claude; Claude Code has its own. */
export const CHAT_TOOLS: readonly {
  name: string;
  title: string;
  description: string;
  inputSchema: ArgSchema;
}[] = [
  {
    name: 'ask_user',
    title: 'Question',
    description:
      'Asks the user one question with two to four answers to choose from and waits for the choice; they may also answer in their own words. For decisions that change the result and that neither the project nor the brief settles: the kind of display, a style, what to do first. Put the answer you recommend first.',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'One short question' },
        options: {
          type: 'array',
          minItems: 2,
          maxItems: 4,
          items: {
            type: 'object',
            properties: {
              label: { type: 'string', description: 'One to five words' },
              note: { type: 'string', description: 'What it means, in one line' },
            },
            required: ['label'],
            additionalProperties: false,
          },
        },
      },
      required: ['question', 'options'],
      additionalProperties: false,
    },
  },
  {
    name: 'plan',
    title: 'Plan',
    description:
      'Shows the user the steps of a job with three or more of them, and how far you are. Give the whole list each time; keep one step "doing". Update it when a step is finished, in the same reply as the next call. Not for small jobs.',
    inputSchema: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: 15,
          items: {
            type: 'object',
            properties: {
              text: { type: 'string', description: 'A few words' },
              state: { type: 'string', enum: ['open', 'doing', 'done'] },
            },
            required: ['text', 'state'],
            additionalProperties: false,
          },
        },
      },
      required: ['steps'],
      additionalProperties: false,
    },
  },
];

const VISUAL = new Set(['screen', 'component', 'scene3d', 'tokens', 'strings']);
/** Tools whose pictures show the project as it is now. */
const LOOKS = new Set(['screenshot', 'compare_reference', 'play']);

const keyOf = (p: Problem): string =>
  [p.severity, p.code, p.docId ?? p.file ?? '', p.nodeId ?? '', p.path, p.message].join('|');

/** One thing the check found, for Claude and in a few words for the user. */
export interface Finding {
  /** The same for the same state of things, so Claude is not told twice. */
  key: string;
  forClaude: string;
  short: string;
}

/**
 * Watches what Claude does during one message and says what is unfinished at its end. The work on
 * a message can pause, at its spending limit or after an error, and go on later.
 */
export class WorkReview {
  /** The problems that are not from Claude's edits. */
  private others = new Set<string>();
  /** Those that are, when the work paused. */
  private own = new Set<string>();
  private edits = 0;
  private unseen = false;
  private off: () => void = () => {};

  constructor(private readonly host: AgentHost) {}

  private problems(): Problem[] {
    return this.host.store.validate().filter((p) => p.severity !== 'info');
  }

  /** The problems that Claude's edits brought in. */
  private brought(): Problem[] {
    return this.edits === 0 ? [] : this.problems().filter((p) => !this.others.has(keyOf(p)));
  }

  /** A new message. */
  begin(): void {
    this.edits = 0;
    this.unseen = false;
    this.own = new Set();
    this.resume();
  }

  /** Goes on with the same message. What the user did in the pause is not Claude's. */
  resume(): void {
    this.off();
    const now = this.problems().map(keyOf);
    this.others = new Set(now.filter((key) => !this.own.has(key)));
    const { store } = this.host;
    this.off = store.subscribe((change) => {
      if (change.origin !== 'command' || !change.label.startsWith(AGENT_LABEL)) return;
      this.edits++;
      // A removed document is not in the store any more; what showed it changed with it.
      if (change.docIds.some((id) => VISUAL.has(store.getDoc(id)?.kind ?? 'screen')))
        this.unseen = true;
    });
  }

  /** The work ends or pauses. */
  end(): void {
    this.off();
    this.off = () => {};
    this.own = new Set(this.brought().map(keyOf));
  }

  /** A tool has finished; a picture shows the edits before it. */
  ran(tool: string, pictures: number): void {
    if (LOOKS.has(tool) && pictures > 0) this.unseen = false;
  }

  /** What is unfinished; empty when Claude changed nothing or all is well. */
  findings(plan: readonly PlanStep[]): Finding[] {
    if (this.edits === 0) return [];
    const out: Finding[] = [];
    const fresh = this.brought();
    if (fresh.length > 0)
      out.push({
        key: fresh.map(keyOf).sort().join('\n'),
        forClaude: `Your edits brought in ${fresh.length} problem${fresh.length === 1 ? '' : 's'}:\n${fresh.slice(0, 12).map(problemLine).join('\n')}`,
        short: `${fresh.length} new problem${fresh.length === 1 ? '' : 's'}`,
      });
    if (this.unseen)
      out.push({
        key: `unseen ${this.edits}`,
        forClaude:
          'You changed what the user sees after your last picture. Look at the result (screenshot, compare_reference or play with a screenshot).',
        short: 'the result has not been looked at',
      });
    const open = plan.filter((s) => s.state !== 'done');
    if (open.length > 0)
      out.push({
        key: `plan ${open.map((s) => s.text).join('|')}`,
        forClaude: `Steps of your plan are not done: ${open.map((s) => s.text).join('; ')}. Go on with them, or update the plan. If you wait for the user's decision, ask with ask_user.`,
        short: `${open.length} step${open.length === 1 ? '' : 's'} of the plan open`,
      });
    return out;
  }
}

/** The message that sends Claude back to work. */
export function checkMessage(findings: readonly Finding[]): string {
  return `<harness>\nHmiCraft checked the work before ending this message:\n${findings.map((f) => `- ${f.forClaude}`).join('\n')}\nSolve this, or say in one line why it stays. Then end with your recap.\n</harness>`;
}

/** Notices when the same call fails the same way again and again. */
export class DeadEnd {
  private key = '';
  private times = 0;

  /** Text to add to a result; empty while there is nothing to say. */
  after(tool: string, failed: boolean, text: string): string {
    if (!failed) {
      this.times = 0;
      return '';
    }
    const key = `${tool}\n${text.split('\n')[0] ?? ''}`;
    this.times = key === this.key ? this.times + 1 : 1;
    this.key = key;
    return this.times >= 3
      ? `\n<harness>This has failed ${this.times} times in the same way. Do it differently, read the guide for it, or ask the user.</harness>`
      : '';
  }
}
