/**
 * The agent's tool set (11 § 11.3). The same tools serve every way an agent can reach the editor:
 * the local MCP link and the chat panel. Calls run one at a time, in order, so two calls never
 * work on different states of the project.
 */
import type { JsonValue } from '@hmicraft/model';

import { checkArgs, type ArgSchema } from './json-args';
import { artworkTools } from './tools-artwork';
import { designTools } from './tools-design';
import { editTools } from './tools-edit';
import { libraryTools } from './tools-library';
import { readTools } from './tools-read';
import { svgTools } from './tools-svg';
import { MAX_TEXT, wellFormed, type AgentHost, type Tool, type ToolResult } from './tool-types';
import { viewTools } from './tools-view';

export const TOOLS: readonly Tool[] = [
  ...readTools,
  ...viewTools,
  ...designTools,
  ...artworkTools,
  ...libraryTools,
  ...svgTools,
  ...editTools,
];

/** What an agent may do: look at the project, or also change it. */
export type AgentAccess = 'look' | 'edit';

/**
 * Asked before a call that changes the project runs: null lets it run, a text refuses it with
 * these words for the agent. The chat panel asks the user here (11 § 11.7.5).
 */
export type ToolGate = (tool: string, args: Record<string, unknown>) => Promise<string | null>;

export interface ToolSetOptions {
  gate?: ToolGate;
  /** What a refused change says while access is "look". */
  lookOnly?: string;
}

const LOOK_ONLY =
  'The user lets you look only. Ask them to choose "Look and edit" in HmiCraft, under Connect Claude.';

/** One finished call, for the activity list. */
export interface ToolActivity {
  title: string;
  /** The edit's label, the document, or the first line of an error. */
  detail: string;
  ok: boolean;
  /** The project changed. */
  changed: boolean;
  ms: number;
}

/** A tool as `tools/list` reports it. */
export interface ToolListing {
  name: string;
  title: string;
  description: string;
  inputSchema: ArgSchema;
  annotations: Record<string, JsonValue>;
  _meta: Record<string, JsonValue>;
}

function detailOf(args: Record<string, unknown>): string {
  for (const key of [
    'label',
    'doc',
    'file',
    'screen',
    'topic',
    'type',
    'text',
    'name',
    'code',
    'as',
    'item',
    'note',
  ]) {
    const v = args[key];
    if (typeof v === 'string') return v.slice(0, 80);
  }
  return '';
}

/** Runs calls one after the other. Tool sets of one project share a queue. */
export class ToolQueue {
  private last: Promise<unknown> = Promise.resolve();

  run<T>(call: () => Promise<T>): Promise<T> {
    const result = this.last.then(call);
    this.last = result.catch(() => {});
    return result;
  }
}

export class ToolSet {
  constructor(
    /** The open project, or null between projects. */
    private readonly host: () => AgentHost | null,
    private readonly access: () => AgentAccess,
    private readonly onActivity: (a: ToolActivity) => void = () => {},
    private readonly queue = new ToolQueue(),
    private readonly options: ToolSetOptions = {},
  ) {}

  has(name: string): boolean {
    return TOOLS.some((t) => t.name === name);
  }

  /**
   * Every tool, whatever the access: clients keep the list they got at the start, and the user
   * may change the access later. A call that is not allowed says why.
   */
  list(): ToolListing[] {
    return TOOLS.map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description,
      inputSchema: t.inputSchema,
      annotations: {
        title: t.title,
        readOnlyHint: t.edits !== true,
        // Edits can be undone; saving writes over files.
        destructiveHint: t.name === 'save_project',
        openWorldHint: false,
      },
      _meta: { 'anthropic/maxResultSizeChars': MAX_TEXT + 2000 },
    }));
  }

  /** Runs a tool after the calls before it. Failures come back as results with `isError`. */
  call(name: string, args: unknown): Promise<ToolResult> {
    return this.queue.run(() => this.run(name, args));
  }

  private async run(name: string, args: unknown): Promise<ToolResult> {
    const started = performance.now();
    const tool = TOOLS.find((t) => t.name === name);
    let changed = false;
    const done = (result: ToolResult, detail: string): ToolResult => {
      this.onActivity({
        title: tool?.title ?? name,
        detail,
        ok: result.isError !== true,
        changed,
        ms: Math.round(performance.now() - started),
      });
      return {
        ...result,
        content: result.content.map((c) =>
          c.type === 'text' ? { ...c, text: wellFormed(c.text) } : c,
        ),
      };
    };
    const fail = (message: string): ToolResult =>
      done(
        { content: [{ type: 'text', text: message }], isError: true },
        message.split('\n')[0]!.slice(0, 160),
      );
    if (tool === undefined) return fail(`Unknown tool "${name}"`);
    if (tool.edits === true && this.access() !== 'edit')
      return fail(this.options.lookOnly ?? LOOK_ONLY);
    const host = this.host();
    if (host === null) return fail('No project is open in HmiCraft. Ask the user to open one.');
    const problem = checkArgs(tool.inputSchema, args);
    if (problem !== null) return fail(`Bad arguments. ${problem}`);
    if (tool.edits === true && this.options.gate !== undefined) {
      // A gate that breaks lets nothing through.
      const refusal = await this.options
        .gate(tool.name, args as Record<string, unknown>)
        .catch((e: unknown) => `Not run: ${e instanceof Error ? e.message : String(e)}`);
      if (refusal !== null) return fail(refusal);
    }
    const off = host.store.subscribe(() => {
      changed = true;
    });
    try {
      const result = await tool.run(host, args as Record<string, unknown>);
      return done(result, detailOf(args as Record<string, unknown>));
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    } finally {
      off();
    }
  }
}
