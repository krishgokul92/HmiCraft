import { findNode, type JsonObject } from '@hmicraft/model';

/** The name of a node in a document; null if there is no such node or it has no name. */
export function findNodeName(doc: JsonObject, id: string): string | null {
  const name = findNode(doc, id)?.node['name'];
  return typeof name === 'string' ? name : null;
}
