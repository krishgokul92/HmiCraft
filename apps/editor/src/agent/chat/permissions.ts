/**
 * What Claude may do in the chat panel's Build mode (11 § 11.7.5): per kind of change, allowed,
 * asked first, or never. Ask mode allows no change at all. Looking, pictures and Play are always
 * allowed; data feeds are never turned on by Claude (11 § 11.4).
 */
import type { JsonObject } from '@hmicraft/model';

import { resolveDoc } from '../edits';
import { findNodeName } from '../node-names';
import type { AgentHost } from '../tool-types';

export type Permission = 'allow' | 'ask' | 'never';

export const PERMISSIONS = [
  {
    id: 'change',
    title: 'Change screens and components',
    note: 'Add, move and restyle layers; states, triggers, animations, pictures',
    verb: 'change the project',
    initial: 'allow',
  },
  {
    id: 'delete',
    title: 'Delete',
    note: 'Layers and whole documents',
    verb: 'delete',
    initial: 'ask',
  },
  {
    id: 'data',
    title: 'Change data',
    note: 'Data sources, fields and CAN signals',
    verb: 'change data',
    initial: 'allow',
  },
  {
    id: 'import',
    title: 'Import files',
    note: 'Pictures, SVG and 3D models into the project',
    verb: 'import files',
    initial: 'ask',
  },
  {
    id: 'save',
    title: 'Save the project',
    note: 'Otherwise you save when you like',
    verb: 'save the project',
    initial: 'ask',
  },
  {
    id: 'memory',
    title: 'Remember notes',
    note: 'design/brief.md and your notes, for later chats',
    verb: 'write notes for later chats',
    initial: 'allow',
  },
] as const satisfies readonly {
  id: string;
  title: string;
  note: string;
  verb: string;
  initial: Permission;
}[];

export type PermissionId = (typeof PERMISSIONS)[number]['id'];
export type Permissions = Readonly<Record<PermissionId, Permission>>;

export const DEFAULT_PERMISSIONS: Permissions = Object.fromEntries(
  PERMISSIONS.map((p) => [p.id, p.initial]),
) as Record<PermissionId, Permission>;

/** Stored permissions, with the defaults for anything missing or unknown. */
export function readPermissions(raw: unknown): Permissions {
  const o = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const out = { ...DEFAULT_PERMISSIONS } as Record<PermissionId, Permission>;
  for (const p of PERMISSIONS) {
    const v = o[p.id];
    if (v === 'allow' || v === 'ask' || v === 'never') out[p.id] = v;
  }
  return out;
}

/** What a call does that a permission covers, with the things it names for the user. */
export interface Need {
  id: PermissionId;
  items: readonly string[];
}

const IMPORTS = new Set(['import_asset', 'import_svg', 'add_from_library']);

const nameOf = (data: JsonObject, fallback: string): string =>
  typeof data['name'] === 'string' ? data['name'] : fallback;

/** The needs of one call of an editing tool; empty for a dry run. */
export function needsOf(host: AgentHost, tool: string, args: Record<string, unknown>): Need[] {
  const one = (id: PermissionId, item: string): Need[] => [
    { id, items: item === '' ? [] : [item] },
  ];
  const text = (k: string) => (typeof args[k] === 'string' ? (args[k] as string) : '');
  if (tool === 'save_project') return one('save', '');
  if (tool === 'remember') return one('memory', text('note'));
  if (IMPORTS.has(tool)) return one('import', text('file') || text('item') || text('name'));
  if (tool !== 'edit_project') return one('change', text('label'));
  if (args['dryRun'] === true) return [];

  const found = new Map<PermissionId, string[]>();
  const add = (id: PermissionId, item: string) => {
    const list = found.get(id) ?? [];
    if (item !== '' && !list.includes(item)) list.push(item);
    found.set(id, list);
  };
  const doc = (ref: unknown) => {
    try {
      return typeof ref === 'string' ? resolveDoc(host.store, ref) : undefined;
    } catch {
      // The edit itself says what is wrong.
      return undefined;
    }
  };
  const ops = Array.isArray(args['operations']) ? (args['operations'] as JsonObject[]) : [];
  for (const op of ops) {
    const d = doc(op['doc']);
    const docText = d === undefined ? String(op['doc'] ?? '') : nameOf(d.data as JsonObject, d.id);
    switch (op['op']) {
      case 'remove_nodes': {
        const nodes = Array.isArray(op['nodes']) ? op['nodes'] : [];
        for (const n of nodes) {
          const ref = String(n);
          const name = d === undefined ? null : findNodeName(d.data as JsonObject, ref);
          add('delete', `${name ?? ref} in ${docText}`);
        }
        break;
      }
      case 'delete_document':
        add('delete', `the ${d?.kind ?? 'document'} ${docText}`);
        break;
      case 'create_document':
        if (op['kind'] === 'data') add('data', `new data source ${String(op['name'] ?? '')}`);
        else add('change', '');
        break;
      case 'rename':
        if (op['what'] === 'dataField') add('data', `rename ${String(op['from'] ?? '')}`);
        else add('change', '');
        break;
      default:
        if (d?.kind === 'data') add('data', docText);
        else add('change', '');
    }
  }
  if (found.has('change') && text('label') !== '') add('change', text('label'));
  return [...found].map(([id, items]) => ({ id, items }));
}

export interface Approval {
  /** "Claude wants to delete and change data" */
  title: string;
  items: readonly string[];
  ids: readonly PermissionId[];
}

/**
 * What to do with a call: run it, refuse it (with the words for Claude), or ask the user first.
 * `allowed` holds what the user allowed for the rest of this chat.
 */
export function decide(
  needs: readonly Need[],
  permissions: Permissions,
  allowed: ReadonlySet<PermissionId>,
): { do: 'run' } | { do: 'refuse'; text: string } | { do: 'ask'; approval: Approval } {
  const never = needs.filter((n) => permissions[n.id] === 'never');
  if (never.length > 0) {
    const what = never.map((n) => verbOf(n.id)).join(' or ');
    return {
      do: 'refuse',
      text: `The user does not let you ${what} (Claude panel › Permissions). Leave it out, or tell them what you would do and why.`,
    };
  }
  const asked = needs.filter((n) => permissions[n.id] === 'ask' && !allowed.has(n.id));
  if (asked.length === 0) return { do: 'run' };
  return {
    do: 'ask',
    approval: {
      title: `Claude wants to ${asked.map((n) => verbOf(n.id)).join(' and ')}`,
      items: asked.flatMap((n) => n.items).slice(0, 12),
      ids: asked.map((n) => n.id),
    },
  };
}

function verbOf(id: PermissionId): string {
  return PERMISSIONS.find((p) => p.id === id)!.verb;
}

/** Claude's words for a refusal by the user on the approval card. */
export function deniedText(approval: Approval): string {
  return `The user said no: ${approval.title.replace(/^Claude wants to /, '')}. Do not do it another way. Go on without it, or ask them what they want instead.`;
}
