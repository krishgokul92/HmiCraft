/**
 * Shared types of the agent's tools (11 § 11.3): what a tool is, what it may use and what it
 * returns. Tools get their arguments checked against their schema before they run, and may throw;
 * the tool set turns that into an error result.
 */
import type { JsonObject, Problem } from '@hmicraft/model';

import type { LibraryHost } from '../assets/library';
import type { DesignFolder } from './design-folder';
import type { ArgSchema } from './json-args';
import type { RenderHost } from './render';

export type ToolContent =
  { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };

export interface ToolResult {
  content: ToolContent[];
  isError?: boolean;
}

/** What tools use of the editor. */
export interface AgentHost extends RenderHost {
  /** The project folder. */
  root: string;
  /** Writes unsaved documents to disk; throws when that fails. Returns the number of files. */
  save(): Promise<number>;
  /** Imports a file as an asset; returns its id. Throws when the file cannot be used. */
  importAsset(name: string, bytes: Uint8Array): Promise<string>;
  /** The 3D library: adds models and scenes to the project (07 § 7.13). */
  library: LibraryHost;
  /** Reads a file by its path in the project folder. */
  readProjectFile(path: string): Promise<Uint8Array>;
  /** Reference pictures and the design brief (11 § 11.8, § 11.9). */
  design: DesignFolder;
  /** What Claude remembers about the user in every project (11 § 11.9). */
  userNotes: { read(): string; write(text: string): void };
  /** What the user has open and selected. */
  view(): { activeDocId: string | null; selection: readonly string[] };
  /** Opens a document for the user and selects nodes in it. */
  show(docId: string, nodeIds: readonly string[]): void;
}

export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: ArgSchema;
  /** Changes the project or its files: refused while access is "Look only". */
  edits?: boolean;
  run(host: AgentHost, args: Record<string, unknown>): Promise<ToolResult> | ToolResult;
}

/**
 * Longest text of one result. Claude Code refuses results above 25,000 tokens; JSON takes a
 * token for about every two to three characters.
 */
export const MAX_TEXT = 48_000;

/**
 * Text as every reader takes it. A cut can go through the middle of an emoji, and Claude's API
 * refuses the whole request for half a character.
 */
export const wellFormed = (t: string): string => t.replace(/\p{Surrogate}/gu, '\uFFFD');

export function textResult(t: string): ToolResult {
  const cut =
    t.length <= MAX_TEXT
      ? t
      : `${t.slice(0, MAX_TEXT)}\n… cut: ${t.length - MAX_TEXT} more characters. Ask for a smaller part.`;
  return { content: [{ type: 'text', text: cut }] };
}

/** A failure the agent can act on. */
export class ToolError extends Error {}

/** One line per problem: severity, code, where, message. */
export function problemLine(p: Problem): string {
  const where = [p.docId ?? p.file ?? 'project', p.nodeId, p.path === '' ? undefined : p.path]
    .filter((x) => x !== undefined)
    .join(' ');
  return `${p.severity} ${p.code} · ${where} · ${p.message}`;
}

export const nameOf = (data: Readonly<JsonObject>): string =>
  typeof data['name'] === 'string' ? data['name'] : '';
