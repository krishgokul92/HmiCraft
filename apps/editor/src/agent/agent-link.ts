/**
 * The Claude link (11 § 11.2): runs the local MCP server of the desktop shell for the open
 * project and answers its messages with the tools. Off until the user starts it; it stops when
 * the project closes.
 */
import type { AgentServer, AgentServerInfo, PlatformServices } from '../platform/types';
import { joinPath } from '../platform/paths';
import { useAgent } from './agent-store';
import { handleMcpMessage } from './mcp';
import type { AgentHost } from './tool-types';
import { ToolSet, type ToolActivity, type ToolQueue } from './tools';

/** The name Claude Code lists the server under. */
export const SERVER_NAME = 'hmicraft';
export const PROJECT_CONFIG = '.mcp.json';

/** The server's entry in a Claude Code configuration. */
export function serverEntry(info: AgentServerInfo): Record<string, unknown> {
  return { type: 'http', url: info.url, headers: { Authorization: `Bearer ${info.token}` } };
}

/** The command that adds the server for every folder; it works in PowerShell and other shells. */
export function addCommand(info: AgentServerInfo): string {
  return `claude mcp add --scope user --transport http ${SERVER_NAME} ${info.url} --header "Authorization: Bearer ${info.token}"`;
}

export class AgentLink {
  private readonly server: AgentServer | undefined;
  private readonly tools: ToolSet;
  private run = 0;
  /** Starts and stops reach the shell one after the other. */
  private ready: Promise<unknown>;
  private disposed = false;

  constructor(
    private readonly platform: Pick<PlatformServices, 'agentServer' | 'fs'>,
    private readonly host: AgentHost,
    private readonly options: {
      version: string;
      /** Tells the user about a finished edit. */
      onEdit(label: string): void;
      /** Shared with the chat panel, so that calls never overlap. */
      queue?: ToolQueue;
    },
  ) {
    this.server = platform.agentServer;
    this.tools = new ToolSet(
      () => (this.disposed ? null : this.host),
      () => useAgent.getState().settings.access,
      (a) => this.onActivity(a),
      options.queue,
    );
    // A server left over from an earlier page load has nobody to answer it.
    this.ready = this.server?.stop().catch(() => {}) ?? Promise.resolve();
    useAgent.getState().stopped();
    if (this.server !== undefined && useAgent.getState().settings.autoStart) void this.start();
  }

  /** False in the plain-browser build, which cannot run a server. */
  get available(): boolean {
    return this.server !== undefined;
  }

  private onActivity(a: ToolActivity): void {
    useAgent.getState().addActivity(a);
    if (a.ok && a.changed) this.options.onEdit(a.detail === '' ? a.title : a.detail);
  }

  /** Starts the server; with `renewToken`, everything set up before must be set up again. */
  async start(renewToken = false): Promise<void> {
    const server = this.server;
    if (server === undefined || this.disposed) return;
    const run = ++this.run;
    const ui = useAgent.getState();
    ui.starting();
    await this.ready;
    if (run !== this.run) return;
    try {
      const info = await server.start({ port: ui.settings.port, renewToken }, (m) => {
        if (run === this.run) void this.answer(server, m.id, m.text);
      });
      if (run !== this.run || this.disposed) return;
      useAgent.getState().started(info);
    } catch (e) {
      if (run === this.run && !this.disposed)
        useAgent.getState().failed(e instanceof Error ? e.message : String(e));
    }
  }

  private async answer(server: AgentServer, id: number, text: string): Promise<void> {
    let reply: string | null;
    try {
      reply = await handleMcpMessage(text, {
        tools: this.tools,
        version: this.options.version,
        onClient: (name) => useAgent.getState().connected(name),
      });
    } catch (e) {
      reply = JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32603, message: e instanceof Error ? e.message : String(e) },
      });
    }
    // False or an error: the client has gone.
    await server.reply(id, reply).catch(() => false);
  }

  async stop(): Promise<void> {
    this.run++;
    useAgent.getState().stopped();
    this.ready = this.ready.then(() => this.server?.stop().catch(() => {}));
    await this.ready;
  }

  /**
   * Writes the project's `.mcp.json`, so Claude Code finds the server when it is opened in this
   * folder, and keeps the file (it holds the token) out of Git. A file that configures other
   * servers is left alone: it is probably shared with a team. Returns what to tell the user.
   */
  async setUpProjectFolder(): Promise<{ ok: boolean; message: string }> {
    const { info } = useAgent.getState();
    if (info === null) return { ok: false, message: 'Start the connection first.' };
    const { fs } = this.platform;
    const read = async (name: string): Promise<string | null> => {
      try {
        return await fs.readText(joinPath(this.host.root, name));
      } catch {
        return null;
      }
    };
    const current = await read(PROJECT_CONFIG);
    if (current !== null && !onlyOurs(current))
      return {
        ok: false,
        message: `This folder already has a ${PROJECT_CONFIG} with other servers, so it was left alone. Use the command instead.`,
      };
    try {
      const ignore = await read('.gitignore');
      const lines = (ignore ?? '').split(/\r?\n/).map((l) => l.trim());
      if (!lines.includes(PROJECT_CONFIG) && !lines.includes(`/${PROJECT_CONFIG}`)) {
        const gap = ignore === null || ignore === '' || ignore.endsWith('\n') ? '' : '\n';
        await fs.writeTextAtomic(
          joinPath(this.host.root, '.gitignore'),
          `${ignore ?? ''}${gap}${PROJECT_CONFIG}\n`,
        );
      }
      await fs.writeTextAtomic(
        joinPath(this.host.root, PROJECT_CONFIG),
        `${JSON.stringify({ mcpServers: { [SERVER_NAME]: serverEntry(info) } }, null, 2)}\n`,
      );
    } catch (e) {
      return {
        ok: false,
        message: `The file could not be written: ${e instanceof Error ? e.message : String(e)}`,
      };
    }
    return {
      ok: true,
      message: `Done. Start a new Claude Code session in ${this.host.root} and allow the server "${SERVER_NAME}".`,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    void this.stop();
  }
}

/** True if a `.mcp.json` holds nothing but our own server. */
function onlyOurs(text: string): boolean {
  try {
    const v = JSON.parse(text) as unknown;
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
    const { mcpServers, ...rest } = v as { mcpServers?: unknown };
    if (Object.keys(rest).length > 0) return false;
    if (mcpServers === undefined) return true;
    return (
      typeof mcpServers === 'object' &&
      mcpServers !== null &&
      Object.keys(mcpServers).every((k) => k === SERVER_NAME)
    );
  } catch {
    return false;
  }
}
