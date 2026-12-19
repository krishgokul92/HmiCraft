/**
 * The Model Context Protocol side of the Claude link (11 § 11.2): answers JSON-RPC messages that
 * the desktop shell's local server hands over. Stateless: every request gets one JSON response,
 * notifications get none. Only the tools capability is offered.
 */
import type { ToolSet } from './tools';

/** Protocol revisions this server speaks, newest first. */
export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;

/** Sent at connection; clients show it to the model. Claude Code cuts it at 4,096 characters. */
export const INSTRUCTIONS = `HmiCraft is an editor for HMI prototypes (instrument clusters, center displays, control panels). These tools read and change the project the user has open in HmiCraft right now; the user sees every change at once.

Start with get_project, and read get_guide topic "start" once before your first edit. Never edit the project's .json files directly: use edit_project, which checks an edit before it applies it and makes it one Undo step for the user.

After every visual change take a screenshot and compare it with what the user asked for. Test behavior with play. Solve the problems an edit introduces before you report it as done. Save only when the user asks.`;

type Id = string | number | null;

interface Incoming {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

const reply = (id: Id, result: unknown): string => JSON.stringify({ jsonrpc: '2.0', id, result });
const failure = (id: Id, code: number, message: string): string =>
  JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } });

export interface McpOptions {
  tools: ToolSet;
  version: string;
  /** Name the client gives itself (`claude-code`), for the dialog. */
  onClient?(name: string): void;
}

/** Handles one message (JSON text). Returns the response, or null if none is due. */
export async function handleMcpMessage(text: string, options: McpOptions): Promise<string | null> {
  let message: Incoming;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
      return failure(null, INVALID_REQUEST, 'Expected one JSON-RPC message');
    message = parsed as Incoming;
  } catch {
    return failure(null, PARSE_ERROR, 'Not valid JSON');
  }
  const { method } = message;
  const id = typeof message.id === 'string' || typeof message.id === 'number' ? message.id : null;
  // A response or a notification: nothing to answer.
  if (typeof method !== 'string')
    return 'result' in message || 'error' in message
      ? null
      : failure(id, INVALID_REQUEST, 'No method');
  if (message.id === undefined) return null;
  const params = (
    typeof message.params === 'object' && message.params !== null ? message.params : {}
  ) as Record<string, unknown>;

  switch (method) {
    case 'initialize': {
      const asked = params['protocolVersion'];
      const version = PROTOCOL_VERSIONS.find((v) => v === asked) ?? PROTOCOL_VERSIONS[0];
      const client = params['clientInfo'];
      if (typeof client === 'object' && client !== null) {
        const { title, name } = client as { title?: unknown; name?: unknown };
        const label = typeof title === 'string' ? title : name;
        if (typeof label === 'string') options.onClient?.(label.slice(0, 60));
      }
      return reply(id, {
        protocolVersion: version,
        capabilities: { tools: {} },
        serverInfo: { name: 'hmicraft', title: 'HmiCraft', version: options.version },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return reply(id, {});
    case 'tools/list':
      return reply(id, { tools: options.tools.list() });
    case 'tools/call': {
      const { name, arguments: args } = params;
      if (typeof name !== 'string') return failure(id, INVALID_PARAMS, 'No tool name');
      if (!options.tools.has(name)) return failure(id, INVALID_PARAMS, `Unknown tool "${name}"`);
      return reply(id, await options.tools.call(name, args ?? {}));
    }
    default:
      return failure(id, METHOD_NOT_FOUND, `Unknown method "${method}"`);
  }
}
