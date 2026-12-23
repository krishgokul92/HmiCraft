/**
 * The chat panel behind its buttons (11 § 11.7): the key, sending, stopping, going on, and taking
 * a message's edits back. One per open project; closing the project ends the chat.
 */
import type { ClaudeApi, PlatformServices } from '../../platform/types';
import { AGENT_LABEL } from '../edits';
import type { AgentHost } from '../tool-types';
import { ToolSet, type AgentAccess, type ToolQueue } from '../tools';
import { ChatFiles, storedMessages, storedRows, type SavedChat } from './chat-files';
import { useChat, type ApprovalAnswer, type RunEdits } from './chat-store';
import type { ChatEngine, TurnResult } from './engine';
import { WorkReview, type Question } from './harness';
import type { AddedImage } from './images';
import { decide, deniedText, needsOf, type Approval, type PermissionId } from './permissions';

/** The panel's mode as tool access: Ask looks only, Build may change the project. */
const accessOfMode = (): AgentAccess =>
  useChat.getState().settings.mode === 'ask' ? 'look' : 'edit';

/** What a change says in Ask mode. */
const ASK_MODE =
  'The Claude panel is in Ask mode: look, take pictures and play, but do not change the project. Describe the change instead; the user can switch to Build.';

/** What a call says that Stop kept from running. */
const STOPPED = 'Not run: the user pressed Stop.';

/** How long closing the project waits for a tool call that runs. */
const FINISH_MS = 4_000;

/** Where a key is made and credit is added. */
export const CONSOLE_URL = 'https://platform.claude.com/settings/keys';

export class ClaudeChat {
  private readonly api: ClaudeApi | undefined;
  private readonly files: ChatFiles;
  private engine: ChatEngine | null = null;
  private disposed = false;
  /** The work on a message, until it is over and saved. */
  private working: Promise<void> | null = null;
  /** Ends that work; a tool call that runs finishes first. */
  private abort = new AbortController();
  /** The user's last message, for when it leaves the conversation again. */
  private sent: { text: string; images: readonly AddedImage[] } = { text: '', images: [] };
  /** Of the chat shown now; a new one gets its id with its first message. */
  private chat: { id: string; title: string } | null = null;
  /** A saved chat to go on with, until the engine is loaded. */
  private earlier: Pick<SavedChat, 'messages' | 'plan'> | null = null;
  private answerWith: ((text: string | null) => void) | null = null;
  /** Answers the approval card that is open. */
  private approveWith: ((answer: ApprovalAnswer) => void) | null = null;
  /** Kinds of change the user allowed for the rest of this chat. */
  private allowed = new Set<PermissionId>();

  constructor(
    private readonly platform: Pick<PlatformServices, 'claudeApi' | 'shell' | 'fs'>,
    private readonly host: AgentHost,
    private readonly queue: ToolQueue,
  ) {
    this.api = platform.claudeApi;
    this.files = new ChatFiles(platform.fs, host.root);
    useChat.getState().clear();
    useChat.getState().setSaved([]);
  }

  /** False in the plain-browser build, which has no place for the key. */
  get available(): boolean {
    return this.api !== undefined;
  }

  /** Looks for a stored key and for saved chats, when the panel opens. */
  async open(): Promise<void> {
    if (this.api === undefined) return;
    const ui = useChat.getState();
    const tell = (text: string): void => {
      if (!this.disposed) ui.add({ kind: 'notice', tone: 'error', text });
    };
    try {
      const saved = await this.files.list();
      if (!this.disposed) ui.setSaved(saved);
    } catch (e) {
      tell(`The earlier chats of this project cannot be read now: ${message(e)}`);
    }
    if (useChat.getState().key !== undefined) return;
    try {
      ui.setKey(await this.api.key());
    } catch (e) {
      ui.setKey(null);
      tell(message(e));
    }
  }

  /** Checks and stores a key; throws with the reason when it cannot be used. */
  async setKey(key: string): Promise<void> {
    if (this.api === undefined) return;
    useChat.getState().setKey(await this.api.setKey(key));
  }

  async clearKey(): Promise<void> {
    await this.api?.clearKey();
    useChat.getState().setKey(null);
  }

  openConsole(): void {
    this.platform.shell.openExternal(CONSOLE_URL);
  }

  /** Both texts Claude remembers, for the user to read and change (11 § 11.9). */
  async memory(): Promise<{ brief: string; user: string }> {
    return { brief: await this.host.design.brief(), user: this.host.userNotes.read() };
  }

  async saveMemory(texts: { brief: string; user: string }): Promise<void> {
    const before = await this.memory();
    if (texts.brief !== before.brief) await this.host.design.writeBrief(texts.brief);
    if (texts.user !== before.user) this.host.userNotes.write(texts.user);
  }

  /** Sends a message, or answers the question Claude waits with. */
  async send(text: string, images: readonly AddedImage[]): Promise<void> {
    if (this.answerWith !== null) {
      this.answer(text);
      return;
    }
    await this.turn(
      () => {
        this.sent = { text, images };
        useChat.getState().add({ kind: 'user', text, images: images.map((i) => i.url) });
      },
      async (engine, signal) => {
        const { editorNote, memoryNote, picturesNote } = await import('./prompt');
        // Also when every message before this one was taken out again.
        const first = engine.messages.length === 0;
        if (first) this.chat = { id: this.chat?.id ?? newId(), title: titleFrom(text) };
        const notes = [
          first ? await memoryNote(this.host) : '',
          editorNote(this.host, accessOfMode()),
          picturesNote(await this.keepPictures(images)),
        ];
        return engine.send(notes.filter((n) => n !== '').join('\n'), text, images, signal);
      },
    );
  }

  /** Stores the pictures of a message as references (11 § 11.8), so Claude can measure them. */
  private async keepPictures(images: readonly AddedImage[]): Promise<string[]> {
    const names: string[] = [];
    if (this.host.store.readOnly) return names;
    for (const image of images)
      try {
        names.push(await this.host.design.addReference(image.name, image.original));
      } catch (e) {
        // Claude still sees the picture in the message.
        useChat.getState().add({
          kind: 'notice',
          tone: 'info',
          text: `A picture could not be stored as a reference: ${message(e)}`,
        });
      }
    return names;
  }

  /** "Continue" and "Try again". */
  async resume(): Promise<void> {
    await this.turn(
      () => {},
      (engine, signal) => engine.resume(signal),
    );
  }

  /** Puts the last message back into the box, to change and send again. */
  private putBack(): void {
    const { draft, pictures, setDraft, setPictures } = useChat.getState();
    if (draft !== '') return;
    setDraft(this.sent.text);
    if (pictures.length === 0) setPictures(this.sent.images);
  }

  /** The user's answer to the open question. */
  answer(text: string): void {
    this.answerWith?.(text);
  }

  /** The user's answer on the open approval card. */
  approve(answer: ApprovalAnswer): void {
    this.approveWith?.(answer);
  }

  /**
   * Before a change runs (11 § 11.7.5): runs it, refuses it, or shows an approval card and waits
   * for the user. The project may change while the card is open, so what was allowed is compared
   * with what the call would do now.
   */
  private async gate(tool: string, args: Record<string, unknown>): Promise<string | null> {
    const { signal } = this.abort;
    for (let allowed = ''; ;) {
      // Also when the call had to wait for one of the link's to finish.
      if (signal.aborted) return STOPPED;
      const needs = needsOf(this.host, tool, args);
      const choice = decide(needs, useChat.getState().settings.permissions, this.allowed);
      if (choice.do === 'run') return null;
      if (choice.do === 'refuse') return choice.text;
      const asked = JSON.stringify(needs);
      if (asked === allowed) return null;
      const { approval } = choice;
      const answer = await this.approval(approval);
      if (answer === 'deny') return signal.aborted ? STOPPED : deniedText(approval);
      if (answer === 'chat') for (const id of approval.ids) this.allowed.add(id);
      allowed = asked;
    }
  }

  /** Shows an approval card and waits for the answer; Stop answers "no". */
  private async approval(approval: Approval): Promise<ApprovalAnswer> {
    const ui = useChat.getState();
    const row = ui.add({ kind: 'approve', ...approval, answer: null, open: true });
    const answer = await new Promise<ApprovalAnswer>((resolve) => {
      this.approveWith = resolve;
    });
    this.approveWith = null;
    if (!this.disposed) ui.patch(row, { answer, open: false });
    return answer;
  }

  private ask(question: Question, signal: AbortSignal): Promise<string | null> {
    const ui = useChat.getState();
    const row = ui.add({ kind: 'question', question, answer: null, open: true });
    ui.setAsking(true);
    return new Promise((resolve) => {
      const done = (answer: string | null): void => {
        signal.removeEventListener('abort', stop);
        this.answerWith = null;
        if (!this.disposed) {
          ui.setAsking(false);
          ui.patch(row, { answer, open: false });
        }
        resolve(answer);
      };
      const stop = (): void => done(null);
      this.answerWith = done;
      if (signal.aborted) stop();
      else signal.addEventListener('abort', stop);
    });
  }

  private turn(
    show: () => void,
    work: (engine: ChatEngine, signal: AbortSignal) => Promise<TurnResult>,
  ): Promise<void> {
    const { api } = this;
    const ui = useChat.getState();
    if (api === undefined || this.disposed || ui.busy) return Promise.resolve();
    ui.clearActions();
    ui.setBusy(true);
    show();
    this.abort = new AbortController();
    const { signal } = this.abort;
    const working = this.run(async () => {
      this.engine ??= await this.load(api);
      return work(this.engine, signal);
    }).finally(() => {
      // The next message may be on its way while this one is saved.
      if (this.working === working) this.working = null;
    });
    this.working = working;
    return working;
  }

  private async run(work: () => Promise<TurnResult>): Promise<void> {
    const ui = useChat.getState();
    const before = this.host.store.history();
    let result: TurnResult | null = null;
    try {
      result = await work();
    } catch (e) {
      // Before the message was sent, so the conversation does not have it.
      if (!this.disposed) ui.add({ kind: 'notice', tone: 'error', text: message(e) });
    }
    // A closed project's chat must not write into the next one's.
    if (this.disposed) return;
    if (result !== null)
      ui.add({ kind: 'end', usd: result.usd, edits: this.editsSince(before.applied) });
    if (result === null || result.removed) this.putBack();
    ui.setBusy(false);
    await this.store();
  }

  /** Saves the chat as it is now; a failure does not get in the way of the work. */
  private async store(): Promise<void> {
    const { chat, engine } = this;
    if (chat === null || engine === null || engine.messages.length === 0) return;
    if (this.disposed || this.host.store.readOnly) return;
    const { rows, usd, plan } = useChat.getState();
    try {
      await this.files.write({
        ...chat,
        savedAt: new Date().toISOString(),
        usd,
        plan,
        rows: storedRows(rows),
        messages: storedMessages(engine.messages),
      });
      const saved = await this.files.list();
      if (!this.disposed) useChat.getState().setSaved(saved);
    } catch (e) {
      console.warn('The chat could not be saved', e);
    }
  }

  private async load(api: ClaudeApi): Promise<ChatEngine> {
    const { ChatEngine } = await import('./engine');
    const ui = useChat.getState();
    const live =
      <A extends unknown[], R>(f: (...args: A) => R, otherwise: R) =>
      (...args: A): R =>
        this.disposed ? otherwise : f(...args);
    const { earlier } = this;
    this.earlier = null;
    return new ChatEngine({
      api,
      tools: (onActivity) =>
        new ToolSet(
          () => (this.disposed ? null : this.host),
          accessOfMode,
          onActivity,
          this.queue,
          { gate: (tool, args) => this.gate(tool, args), lookOnly: ASK_MODE },
        ),
      settings: () => useChat.getState().settings,
      review: new WorkReview(this.host),
      // Whatever ends the app, what Claude did up to here is kept.
      onStep: () => void this.store(),
      ...(earlier !== null ? { earlier } : {}),
      view: {
        add: live(ui.add, 0),
        patch: live(ui.patch, undefined),
        remove: live(ui.remove, undefined),
        setPlan: live(ui.setPlan, undefined),
        ask: live((q: Question, s: AbortSignal) => this.ask(q, s), Promise.resolve(null)),
        // Money was spent whether or not the project is still open.
        addCost: ui.addCost,
      },
    });
  }

  /** The history entries since `from`, if they are all Claude's; null when there are none. */
  private editsSince(from: number): RunEdits | null {
    const { entries, applied } = this.host.store.history();
    const labels = entries.slice(from, applied).map((e) => e.label);
    return labels.length > 0 && labels.every((l) => l.startsWith(AGENT_LABEL))
      ? { from, labels }
      : null;
  }

  /** True while a message's edits are the newest entries of the history. */
  canUndo(edits: RunEdits): boolean {
    const { entries, applied } = this.host.store.history();
    return (
      applied === edits.from + edits.labels.length &&
      edits.labels.every((l, i) => entries[edits.from + i]?.label === l)
    );
  }

  undo(edits: RunEdits): void {
    if (this.canUndo(edits)) this.host.store.revertTo(edits.from);
  }

  stop(): void {
    this.abort.abort();
    this.approveWith?.('deny');
  }

  /**
   * Before the project closes (07 § 7.2): stops the work, so that what it did is in the project
   * and in the saved chat. A tool call that runs finishes first, but never keeps the user long.
   */
  async finish(): Promise<void> {
    const { working } = this;
    if (working === null) return;
    this.stop();
    const inTime = working.then(() => true);
    const late = new Promise<boolean>((done) => setTimeout(() => done(false), FINISH_MS));
    if (!(await Promise.race([inTime, late]))) await this.store();
  }

  newChat(): void {
    if (useChat.getState().busy) return;
    this.engine = null;
    this.earlier = null;
    this.chat = null;
    this.allowed = new Set();
    this.sent = { text: '', images: [] };
    useChat.getState().clear();
  }

  /** Opens a saved chat and goes on with it. */
  async openSaved(id: string): Promise<void> {
    if (useChat.getState().busy) return;
    const saved = await this.files.read(id);
    if (this.disposed || useChat.getState().busy) return;
    this.newChat();
    this.chat = { id: saved.id, title: saved.title };
    this.earlier = { messages: saved.messages, plan: saved.plan };
    useChat.getState().restore(saved.rows, saved.usd, saved.plan);
  }

  async removeSaved(id: string): Promise<void> {
    await this.files.remove(id);
    if (!this.disposed) useChat.getState().setSaved(await this.files.list());
  }

  dispose(): void {
    if (this.disposed) return;
    // Closed without `finish`, or before the work came to its end.
    if (this.working !== null) void this.store();
    this.disposed = true;
    this.stop();
    useChat.getState().clear();
  }
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Sortable, and unique enough for one project: `20261213-143210-k3f9`. */
function newId(): string {
  const now = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  return `${now}-${Math.random().toString(36).slice(2, 6).padEnd(4, '0')}`;
}

function titleFrom(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
}
