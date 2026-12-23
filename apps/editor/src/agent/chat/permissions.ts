/**
 * What Claude may do in the chat panel's Build mode (11 § 11.7.5): per kind of change, allowed,
 * asked first, or never. Ask mode allows no change at all. Looking, pictures and Play are always
 * allowed; data feeds are never turned on by Claude (11 § 11.4).
 */
import { LIBRARY_SCENES } from '@hmicraft/std-library';

import type { AgentHost } from '../tool-types';
import { effectsOfCall } from '../tools-edit';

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

/** Longest list on an approval card. */
const MAX_ITEMS = 12;

/** What a call does that a permission covers, with the things it names for the user. */
export interface Need {
  id: PermissionId;
  items: readonly string[];
}

/**
 * The needs of one call of an editing tool; empty for one that changes nothing. An edit counts by
 * what it does to the project, not by the names of its operations: a layer can also be removed by
 * its path, or by writing its group anew.
 */
export function needsOf(host: AgentHost, tool: string, args: Record<string, unknown>): Need[] {
  const text = (k: string): string => (typeof args[k] === 'string' ? args[k] : '');
  const need = (id: PermissionId, item = ''): Need => ({ id, items: item === '' ? [] : [item] });
  switch (tool) {
    case 'save_project':
      return [need('save')];
    case 'remember':
      return [need('memory', text('note'))];
    case 'import_asset':
      return [need('import', text('file') || text('name'))];
    case 'import_svg':
      return [need('change'), need('import', text('file') || text('name'))];
    case 'add_from_library': {
      const scene = LIBRARY_SCENES.find((s) => s.id === args['item']);
      const data = args['demo'] === false ? undefined : scene?.demo?.source;
      return [
        ...(scene === undefined ? [] : [need('change')]),
        ...(data === undefined ? [] : [need('data', `new data source ${data}`)]),
        need('import', text('item')),
      ];
    }
    case 'make_picture':
      return args['preview'] === true ? [] : [need('change', text('as'))];
    case 'edit_project':
    case 'fix_problem':
      return needsOfEdit(host, tool, args);
    default:
      return [need('change')];
  }
}

function needsOfEdit(
  host: AgentHost,
  tool: 'edit_project' | 'fix_problem',
  args: Record<string, unknown>,
): Need[] {
  if (args['dryRun'] === true) return [];
  let call: ReturnType<typeof effectsOfCall>;
  try {
    call = effectsOfCall(host, tool, args);
  } catch {
    // The call itself fails in the same way, and says what is wrong.
    return [];
  }
  const { label, effects } = call;
  const needs: Need[] = [
    { id: 'change', items: effects.changed ? [label] : [] },
    { id: 'delete', items: effects.deleted },
    { id: 'data', items: effects.data.map((name) => `${name}: ${label}`) },
  ];
  return needs.filter((n) => n.items.length > 0);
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
    const what = listed(never, 'or');
    return {
      do: 'refuse',
      text: `The user does not let you ${what} (Claude panel › Permissions). Leave it out, or tell them what you would do and why.`,
    };
  }
  const asked = needs.filter((n) => permissions[n.id] === 'ask' && !allowed.has(n.id));
  if (asked.length === 0) return { do: 'run' };
  const items = [...new Set(asked.flatMap((n) => n.items))];
  const more = items.length - MAX_ITEMS;
  return {
    do: 'ask',
    approval: {
      title: `Claude wants to ${listed(asked, 'and')}`,
      items: more > 0 ? [...items.slice(0, MAX_ITEMS), `and ${more} more`] : items,
      ids: asked.map((n) => n.id),
    },
  };
}

/** "change data, delete and import files" */
function listed(needs: readonly Need[], word: 'and' | 'or'): string {
  const verbs = needs.map((n) => PERMISSIONS.find((p) => p.id === n.id)!.verb);
  const last = verbs.pop() ?? '';
  return verbs.length === 0 ? last : `${verbs.join(', ')} ${word} ${last}`;
}

/** Claude's words for a refusal by the user on the approval card. */
export function deniedText(approval: Approval): string {
  return `The user said no: ${approval.title.replace(/^Claude wants to /, '')}. Do not do it another way. Go on without it, or ask them what they want instead.`;
}
