/**
 * Walks over the behavior parts of a host document (03 § 3.2–3.4): triggers (node and document
 * level) and their actions, nested `if` branches included, with their paths from the document
 * root. Also resolves action `target` node paths to the document they reach (03 § 3.3).
 */
import { isJsonObject, type JsonPath } from './json';
import { findNode, walkNodes } from './tree';
import type { DocId, DocKind, JsonObject, ProjectSnapshot } from './types';

/** Where a trigger is: its node (`null`: document-level triggers) and its path. */
export interface TriggerSite {
  trigger: JsonObject;
  path: JsonPath;
  nodeId: string | null;
}

/** Calls `fn` for every trigger of a document: node triggers in tree order, then the document's. */
export function walkTriggers(data: JsonObject, fn: (site: TriggerSite) => void): void {
  const visit = (list: unknown, path: JsonPath, nodeId: string | null): void => {
    if (!Array.isArray(list)) return;
    list.forEach((t, i) => {
      if (isJsonObject(t)) fn({ trigger: t, path: [...path, i], nodeId });
    });
  };
  walkNodes(data, (node, loc) => {
    const id = node['id'];
    visit(node['triggers'], [...loc.path, 'triggers'], typeof id === 'string' ? id : null);
  });
  visit(data['triggers'], ['triggers'], null);
}

/** Calls `fn` for every action of an action list and its `if` branches, parents first. */
export function walkActionList(
  list: unknown,
  path: JsonPath,
  fn: (action: JsonObject, path: JsonPath) => void,
): void {
  if (!Array.isArray(list)) return;
  list.forEach((a, i) => {
    if (!isJsonObject(a)) return;
    const ap = [...path, i];
    fn(a, ap);
    if (a['action'] === 'if') {
      walkActionList(a['then'], [...ap, 'then'], fn);
      walkActionList(a['else'], [...ap, 'else'], fn);
    }
  });
}

/** Calls `fn` for every action of a document, with the trigger site holding it. */
export function walkActions(
  data: JsonObject,
  fn: (action: JsonObject, path: JsonPath, site: TriggerSite) => void,
): void {
  walkTriggers(data, (site) =>
    walkActionList(site.trigger['do'], [...site.path, 'do'], (a, p) => fn(a, p, site)),
  );
}

/**
 * The document an action `target` reaches (03 § 3.3): the component or scene placed by the
 * `instance`/`viewport3d` node the path ends at, following `n_inst/n_inner` segments through
 * placed documents. Undefined when a segment does not resolve or a node places nothing.
 */
export function targetDocOf(
  snapshot: ProjectSnapshot,
  docId: DocId,
  target: string,
): DocId | undefined {
  let data: JsonObject | undefined = snapshot.getDoc(docId)?.data;
  let ref: string | undefined;
  for (const seg of target.split('/')) {
    if (data === undefined) return undefined;
    const node = findNode(data, seg)?.node;
    if (node === undefined) return undefined;
    const placed =
      node['type'] === 'instance'
        ? node['component']
        : node['type'] === 'viewport3d'
          ? node['scene']
          : undefined;
    ref = typeof placed === 'string' ? placed : undefined;
    data = ref === undefined ? undefined : snapshot.getDoc(ref)?.data;
  }
  return ref;
}

/**
 * The document whose animation a page transition's `inAnimation` or `outAnimation` names
 * (03 § 3.6, `custom`: animations of the outgoing and incoming screens), when it is known
 * statically:
 *
 * - `inAnimation` of a `navigate` with a literal `to`: that screen;
 * - `outAnimation` of a `navigate` or `back` in a screen, on the screen's own navigator (no
 *   `host`): that screen, which is the one being left.
 *
 * Undefined otherwise: a bound `to`, an explicit `host` (its current screen is not known), a
 * navigation from a component, the screen a `back` reveals, overlay transitions.
 */
export function transitionAnimationDoc(
  doc: { id: DocId; kind: DocKind },
  action: JsonObject,
  field: 'inAnimation' | 'outAnimation',
): DocId | undefined {
  const kind = action['action'];
  if (field === 'inAnimation') {
    const to = action['to'];
    return kind === 'navigate' && typeof to === 'string' ? to : undefined;
  }
  return (kind === 'navigate' || kind === 'back') &&
    doc.kind === 'screen' &&
    action['host'] === undefined
    ? doc.id
    : undefined;
}
