/**
 * Plain words for the State map (07 § 7.22): times, actions and arrow labels.
 */
import type { JsonObject, MapTrigger, StateLink, StateMap } from '@hmicraft/model';

/** `0` → "instantly", `250` → "250 ms", `5000` → "5 s", `1500` → "1.5 s". */
export function timeWords(ms: number): string {
  if (ms <= 0) return 'instantly';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${Number((ms / 1000).toFixed(1))} s`;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** A value as written in an action: a literal, or `(expression)` for a binding. */
function valueWords(v: unknown): string {
  if (v !== null && typeof v === 'object' && '$bind' in v) {
    const e = String((v as { $bind: unknown }).$bind);
    return e.length <= 32 ? e : 'an expression';
  }
  if (v !== null && typeof v === 'object' && '$t' in v)
    return `“${String((v as { $t: unknown }).$t)}”`;
  if (typeof v === 'string') return `'${v}'`;
  return JSON.stringify(v) ?? '';
}

/** What an action does, in a few words. `docName` names documents by id. */
export function actionWords(a: JsonObject, docName: (id: string) => string): string {
  const t = str(a['target']);
  const of = t ? ` of ${t.split('/').at(-1)}` : '';
  switch (a['action']) {
    case 'setState':
      return `set ${str(a['group']) ?? '?'}${of} to ${typeof a['state'] === 'string' ? a['state'] : 'an expression'}`;
    case 'cycleState':
      return `step ${str(a['group']) ?? '?'}${of} to its next state`;
    case 'setData': {
      const op = str(a['op']);
      const path = str(a['path']) ?? '?';
      if (op === 'toggle') return `flip ${path}`;
      if (op !== undefined && op !== 'set') return `${op} ${path}`;
      return `write ${path} = ${valueWords(a['value'])}`;
    }
    case 'openOverlay':
      return `open ${docName(str(a['component']) ?? '?')}`;
    case 'closeOverlay':
      return 'close the overlay';
    case 'navigate': {
      const to = str(a['to']);
      return `go to ${to ? docName(to) : 'a screen'}`;
    }
    case 'back':
      return 'go back';
    case 'wait':
      return `wait ${timeWords(typeof a['ms'] === 'number' ? a['ms'] : 0)}`;
    case 'if':
      return `if ${str(a['when']) ?? '…'}`;
    case 'emit':
      return `send ${str(a['event']) ?? 'an event'}`;
    case 'playAnimation':
      return `play ${str(a['animation']) ?? 'an animation'}`;
    case 'startTimer':
      return `start timer ${str(a['name']) ?? ''}`.trim();
    case 'stopTimer':
      return `stop timer ${str(a['name']) ?? ''}`.trim();
    case 'setProperty':
      return `set ${str(a['target']) ?? '?'}.${str(a['prop']) ?? '?'}`;
    default:
      return String(a['action'] ?? '?');
  }
}

/** Label of an arrow into a state: its cause, also what the trigger waits for. */
export function stateLinkWords(map: StateMap, l: StateLink, withDoc: string | null): string {
  const t: MapTrigger | undefined = map.triggers.get(l.trigger);
  const group = map.groups.get(l.group);
  const after = l.afterMs > 0 ? `after ${timeWords(l.afterMs)}` : '';
  // The from-state's own on-enter trigger: only the wait says something.
  if (
    t !== undefined &&
    t.on === 'stateEntered' &&
    group !== undefined &&
    t.docId === group.docId &&
    t.group === group.name &&
    t.state !== undefined &&
    t.state === l.from
  )
    return after || 'on enter';
  const cause = t?.cause ?? '?';
  const words = [cause, after].filter((x) => x !== '').join(' · ');
  const cycle = l.cycle ? ' (cycles)' : '';
  return `${withDoc ? `${withDoc}: ` : ''}${words}${cycle}`;
}
