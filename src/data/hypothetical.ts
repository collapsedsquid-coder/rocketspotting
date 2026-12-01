import type { Id, World } from './schema';

/** A node with an unlimited hypothetical structure: a source and sink for anything it can store. */
export function unlimitedAt(w: World, node: Id): boolean {
  return w.structures.some(s => s.node === node && s.hypothetical && s.unlimited !== false);
}
