// The schematic map of the solar system: a nest of views, not to scale.
//   system: the groups, nearest the star first (planetary systems and asteroid groups)
//   group:  the bodies in one group (a planet and its moons, or a group's asteroids)
//   body:   one body's places (surface, orbits, Lagrange points)
// A group with one body is skipped: its view is the body's.

import type { Id, World, WorldNode } from './data/schema';
import { bodyName, groupOf, groups, nodesOf } from './atlas';

export type SchematicView = { level: 'system' } | { level: 'group'; group: Id } | { level: 'body'; body: Id };

export const SYSTEM: SchematicView = { level: 'system' };

/** The view a group opens to: its own, or its only body's. */
export function groupView(w: World, group: Id): SchematicView {
  const g = groups(w).find(x => x.id === group);
  return g && g.bodies.length === 1 ? { level: 'body', body: g.bodies[0].id } : { level: 'group', group };
}

/** The view that shows a node: its body's. */
export function viewOf(w: World, node: Id): SchematicView {
  const n = w.nodes.find(x => x.id === node);
  return n ? { level: 'body', body: n.body } : SYSTEM;
}

/** The views from the top down to this one, for breadcrumbs. */
export function trail(w: World, v: SchematicView): { view: SchematicView; label: string }[] {
  const top = { view: SYSTEM, label: 'Solar system' };
  if (v.level === 'system') return [top];
  if (v.level === 'group') return [top, { view: v, label: groups(w).find(g => g.id === v.group)?.name ?? v.group }];
  const g = groupOf(w, v.body);
  const out = [top];
  if (g && g.bodies.length > 1) out.push({ view: { level: 'group', group: g.id }, label: g.name });
  out.push({ view: v, label: bodyName(w, v.body) });
  return out;
}

/** The nodes inside a view (all of a group's, or of the system). */
export function nodesIn(w: World, v: SchematicView): WorldNode[] {
  if (v.level === 'body') return nodesOf(w, v.body);
  if (v.level === 'group') return (groups(w).find(g => g.id === v.group)?.bodies ?? []).flatMap(b => nodesOf(w, b.id));
  return w.nodes;
}

/** Where a course can go next in one leg: the edges out of a node. */
export const nextStops = (w: World, from: Id | undefined): Set<Id> =>
  new Set(from ? w.edges.filter(e => e.from === from).map(e => e.to) : []);

export const sameView = (a: SchematicView, b: SchematicView) =>
  a.level === b.level && (a.level === 'system' || (a.level === 'group' && b.level === 'group' && a.group === b.group) || (a.level === 'body' && b.level === 'body' && a.body === b.body));
