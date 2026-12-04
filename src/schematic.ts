// The schematic map of the solar system: a nest of views, not to scale.
//   system: the groups, nearest the star first (planetary systems and asteroid groups)
//   group:  the bodies in one group (a planet and its moons, or a group's asteroids)
//   body:   one body's places (surface, orbits, Lagrange points)
// A group with one body is skipped: its view is the body's.

import type { Id, World, WorldNode } from './data/schema';
import { bodyName, groupOf, groups, nodesOf } from './atlas';

export type SchematicView = { level: 'system' } | { level: 'group'; group: Id } | { level: 'body'; body: Id };

export const SYSTEM: SchematicView = { level: 'system' };

/**
 * A pass, as the course plotter offers it: an orbit not stopped at but passed through (burning there),
 * picked as a place of its own beside the orbit. Only the plotter has these: a course keeps the orbit,
 * and the leg into it is flown as a pass.
 */
const PASS = 'pass:';
export const passId = (node: Id) => PASS + node;
export const isPassId = (id: Id | undefined): id is Id => !!id && id.startsWith(PASS);
/** The orbit a pick is at: itself, or the one a pass goes through. */
export const nodeOfPick = (id: Id) => (isPassId(id) ? id.slice(PASS.length) : id);

/** The view a group opens to: its own, or its only body's. */
export function groupView(w: World, group: Id): SchematicView {
  const g = groups(w).find(x => x.id === group);
  return g && g.bodies.length === 1 ? { level: 'body', body: g.bodies[0].id } : { level: 'group', group };
}

/** The view that shows a node: its body's. */
export function viewOf(w: World, node: Id): SchematicView {
  const n = w.nodes.find(x => x.id === nodeOfPick(node));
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

/** The nodes inside a view (all of a group's, or of the system), less the orbits trains only pass through. */
export function nodesIn(w: World, v: SchematicView): WorldNode[] {
  const all = v.level === 'body' ? nodesOf(w, v.body)
    : v.level === 'group' ? (groups(w).find(g => g.id === v.group)?.bodies ?? []).flatMap(b => nodesOf(w, b.id))
    : w.nodes;
  return all.filter(n => !n.pass_through);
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

// ---------- one visit, zoomed in ----------

/** The key of a body's atmosphere as a place in its space, for aerocapture passes (not a node). */
export const atmoKey = (body: Id) => `${body}~atmosphere`;

export interface ZoomStop {
  key: Id; // a moon, or one of the centre's own places (an orbit of it)
  label: string; stops: Id[];
  atCentre: boolean; // on the centre itself (its surface)
  ghost: boolean; step: number;
}
export interface VisitZoom { centre: Id; visits: ZoomStop[]; rings: Id[] }

/**
 * Inside one visit of a course outline: the visit's body at the centre, its own orbits as inner rings,
 * its moons the course touches as outer rings, and the stops as visits along them in order, the same
 * timeline as the outline. Stops at one moon in a row are one visit (Low Callisto orbit, Callisto L2).
 */
export function visitZoom(w: World, centre: Id, stops: Id[], aeroPass?: boolean[]): VisitZoom {
  const visits: ZoomStop[] = [];
  const nodeOf = (id: Id) => w.nodes.find(n => n.id === id);
  for (const [j, stop] of stops.entries()) {
    const n = nodeOf(stop);
    if (!n) continue;
    const chain = chainOf(w, n.body);
    const k = chain.indexOf(centre);
    const own = n.body === centre;
    // An aerocapture pass through the centre's own atmosphere: a visit to the atmosphere, drawn as the
    // centre's lowest orbit, its own place in the run of visits.
    const atmo = own && !!aeroPass?.[j] && n.kind !== 'surface' && n.kind !== 'atmosphere';
    const key = atmo ? atmoKey(centre) : own ? (n.kind === 'surface' || n.kind === 'atmosphere' ? centre : stop) : k > 0 ? chain[k - 1] : n.body;
    const label = atmo ? 'Aerocapture' : own ? (key === centre ? n.name ?? stop : n.name ?? stop) : w.bodies.find(b => b.id === key)?.name ?? key;
    const last = visits[visits.length - 1];
    if (last && last.key === key) last.stops.push(stop);
    else visits.push({ key, label, stops: [stop], atCentre: key === centre, ghost: false, step: visits.length });
  }
  for (const v of visits) v.ghost = !v.atCentre && visits.some(x => x.key === v.key && x.step > v.step);
  const ownOrder = (id: Id) => w.nodes.findIndex(n => n.id === id);
  const dist = (id: Id) => { const p = w.bodies.find(b => b.id === id)?.position as { orbit_km?: number } | undefined; return p?.orbit_km ?? 0; };
  const keys = [...new Set(visits.filter(v => !v.atCentre).map(v => v.key))];
  const own = keys.filter(k => w.nodes.some(n => n.id === k)).sort((a, b) => ownOrder(a) - ownOrder(b));
  const moons = keys.filter(k => !own.includes(k) && k !== atmoKey(centre)).sort((a, b) => dist(a) - dist(b));
  return { centre, visits, rings: [...keys.filter(k => k === atmoKey(centre)), ...own, ...moons] };
}
