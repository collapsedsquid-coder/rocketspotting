// The route optimizer's flyby search: for one leg between planets, sequences of planets that might
// be worth flying past, each searched for its cheapest dates; and a found route costed again (for the
// walk) on its dates. Patched conics on level 2's planetary orbits (src/model/mga.ts).

import type { Day, Id, World } from '../data/schema';
import { burnForExcess, hohmann, orbitRadiusKm, PHYS, planetOfNode, synodic } from '../model/l1';
import { julianDay } from '../model/l2';
import { planet, search, tripCost, type Body, type End } from '../model/mga';

/** The planets a flyby may use, and the lowest pass allowed (km above the cloud tops or surface). */
const PASS_ALT: Record<Id, number> = { venus: 300, earth: 300, mars: 300, jupiter: 200000, saturn: 80000 };
export const FLYBY_PLANETS = Object.keys(PASS_ALT);

export interface FlybyRoute {
  via: Id[];
  /** Game day it leaves, and the days for each part (one more than the flybys). */
  departDay: Day; tofs: number[];
  departKms: number; flybyKms: number[]; arriveKms: number; dvKms: number;
  /** Closest approach at each flyby, km from the planet's centre. */
  passKm: number[];
  arriveDay: Day;
}

const bodyOf = (w: World, id: Id) => w.bodies.find(b => b.id === id);
const periodD = (w: World, id: Id) => (bodyOf(w, id)?.position as { period_d?: number } | undefined)?.period_d;
const radius = (w: World, id: Id) => { const b = bodyOf(w, id); return b ? orbitRadiusKm(b) : undefined; };

/** The sequences worth trying for a leg from one planet to another: each planet on its own, and the classic chains (Venus–Earth, Venus–Venus and so on). */
export function candidates(w: World, from: Id, to: Id): Id[][] {
  const a = planetOfNode(w, from)?.id, b = planetOfNode(w, to)?.id;
  if (!a || !b || a === b) return [];
  const ra = radius(w, a), rb = radius(w, b);
  if (!ra || !rb) return [];
  // Planets much further out than both ends don't help.
  const near = (p: Id) => (radius(w, p) ?? Infinity) <= Math.max(ra, rb) * 1.05;
  const singles = FLYBY_PLANETS.filter(p => p !== a && p !== b && near(p)).map(p => [p]);
  const chains = [['venus', 'earth'], ['venus', 'venus'], ['mars', 'earth'], ['venus', 'earth', 'earth'], ['venus', 'venus', 'earth']]
    .filter(s => s[0] !== a && s[s.length - 1] !== b && s.every(near));
  return [...singles, ...chains];
}

const burnAt = (w: World, node: Id): End => ({ kind: 'burn', burn: v => burnForExcess(w, node, v).dv ?? Infinity });
const seqOf = (w: World, from: Id, to: Id, via: Id[]): Body[] => [planet(planetOfNode(w, from)!.id, 0), ...via.map(p => planet(p, PASS_ALT[p] ?? 300)), planet(planetOfNode(w, to)!.id, 0)];
const epochJd = (w: World) => julianDay(w.epoch ?? '2000-01-01');

/** A route on given dates: the burns leaving, at each flyby and arriving. Null where no arc fits. */
export function routeCost(w: World, from: Id, to: Id, via: Id[], departDay: Day, tofs: number[]): FlybyRoute | null {
  const t = tripCost(seqOf(w, from, to, via), epochJd(w) + departDay, tofs, burnAt(w, from), burnAt(w, to), 1);
  if (!t || !isFinite(t.total)) return null;
  const e = t.encounters;
  return {
    via, departDay, tofs, departKms: e[0].dv, flybyKms: e.slice(1, -1).map(x => x.dv), arriveKms: e[e.length - 1].dv, dvKms: t.total,
    passKm: e.slice(1, -1).map(x => x.rp ?? 0), arriveDay: departDay + tofs.reduce((x, y) => x + y, 0),
  };
}

/** Bounds on how long one part of the trip may take: around the Hohmann time between the two, or a whole orbit or two back to the same planet. */
function tofBounds(w: World, p: Id, q: Id): [number, number] {
  if (p === q) { const P = periodD(w, p) ?? 365; return [0.9 * P, 2.1 * P]; }
  const h = hohmann(PHYS.sun.mu, radius(w, p)!, radius(w, q)!).time_d;
  // Long enough for a leg that loops round once more (the inner planets' resonant legs), no longer.
  return [Math.max(20, 0.35 * h), Math.max(1.6 * h, 2 * Math.min(periodD(w, p) ?? 365, periodD(w, q) ?? 365))];
}

/**
 * The cheapest dates for one sequence of flybys, leaving no earlier than `earliest` (game day) and
 * within about a synodic period of it. A short search (differential evolution, then a polish): it
 * finds promising routes, not the best possible.
 */
export function searchRoute(w: World, from: Id, to: Id, via: Id[], earliest: Day, effort = 1): FlybyRoute | null {
  const a = planetOfNode(w, from)!.id, b = planetOfNode(w, to)!.id;
  const stops = [a, ...via, b];
  const pa = periodD(w, a) ?? 365, pf = periodD(w, via[0]) ?? 365;
  const span = Math.min(900, Math.max(250, synodic(pa, pf) || 400, synodic(pa, periodD(w, b) ?? pa) || 400));
  const e0 = epochJd(w);
  const r = search(seqOf(w, from, to, via), { t0: [e0 + earliest, e0 + earliest + span], tofs: stops.slice(1).map((q, i) => tofBounds(w, stops[i], q)) },
    burnAt(w, from), burnAt(w, to), { maxRevs: 1, pop: Math.round(12 * (stops.length) * effort), gens: Math.round(150 * effort), seed: 7,
      // Not much longer in all than three Hohmann trips, or three years.
      maxDays: Math.max(3 * hohmann(PHYS.sun.mu, radius(w, a)!, radius(w, b)!).time_d, 3 * 365) });
  if (!r) return null;
  // On whole days, as the game counts them (costed again there).
  return routeCost(w, from, to, via, Math.round(r.x[0] - e0), r.x.slice(1).map(Math.round));
}
