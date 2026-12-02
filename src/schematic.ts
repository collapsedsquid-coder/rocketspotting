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

// ---------- the course outline: the outermost level a course crosses ----------

export interface OutlineVisit {
  body: Id; // the body orbiting the centre that stands for these stops (or the centre itself)
  stops: Id[]; // the course's stops during this visit
  atCentre: boolean;
  ghost: boolean; // the body is visited again later: this is the earlier one
  step: number; // order along the course, 0 first
}
export interface CourseOutline { centre: Id; visits: OutlineVisit[]; rings: Id[] }

const chainOf = (w: World, body: Id): Id[] => {
  const out: Id[] = [];
  for (let b: Id | undefined = body; b && !out.includes(b); b = w.bodies.find(x => x.id === b)?.parent ?? undefined) out.push(b);
  return out;
};

/**
 * A course seen from its outermost level: the centre is the innermost body every stop orbits (the Sun
 * for Callisto to Luna, Jupiter for Callisto to Europa), and each stop is drawn as the body orbiting
 * that centre it lies in. Stops in a row inside one such body are one visit; a body visited again is
 * drawn again further on, its earlier visit a ghost.
 */
export function courseOutline(w: World, course: Id[]): CourseOutline | undefined {
  const bodies = course.map(id => w.nodes.find(n => n.id === id)?.body).filter((b): b is Id => !!b);
  if (bodies.length === 0) return undefined;
  const chains = bodies.map(b => chainOf(w, b));
  const centre = chains[0].find(b => chains.every(c => c.includes(b))) ?? chains[0][chains[0].length - 1];
  const visits: OutlineVisit[] = [];
  course.forEach((stop, i) => {
    const c = chains[i];
    const k = c.indexOf(centre);
    const body = k > 0 ? c[k - 1] : centre;
    const last = visits[visits.length - 1];
    if (last && last.body === body) last.stops.push(stop);
    else visits.push({ body, stops: [stop], atCentre: body === centre, ghost: false, step: visits.length });
  });
  for (const v of visits) v.ghost = !v.atCentre && visits.some(x => x.body === v.body && x.step > v.step);
  const dist = (id: Id) => { const p = w.bodies.find(b => b.id === id)?.position as { orbit_au?: number; orbit_km?: number } | undefined; return p?.orbit_au !== undefined ? p.orbit_au * 1.496e8 : p?.orbit_km ?? 0; };
  const rings = [...new Set(visits.filter(v => !v.atCentre).map(v => v.body))].sort((a, b) => dist(a) - dist(b));
  return { centre, visits, rings };
}
