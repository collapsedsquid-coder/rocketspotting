// The route optimizer's flyby search: for one leg between planets, sequences of planets that might
// be worth flying past, each searched for its cheapest dates; and a found route costed again (for the
// walk) on its dates. Patched conics on level 2's planetary orbits (src/model/mga.ts).

import type { Day, Id, World } from '../data/schema';
import { burnForExcess, hohmann, orbitRadiusKm, PHYS, planetOfNode, synodic, where } from '../model/l1';
import { julianDay } from '../model/l2';
import { planet, search, tripCost, type Body, type End } from '../model/mga';

/** The planets a flyby may use, and the lowest pass allowed (km above the cloud tops or surface). */
const PASS_ALT: Record<Id, number> = { venus: 300, earth: 300, mars: 300, jupiter: 200000, saturn: 80000 };
export const FLYBY_PLANETS = Object.keys(PASS_ALT);

export interface FlybyRoute {
  via: Id[];
  /** A moon of the first planet passed on the way out, and one of the last planet's passed on the way in, before the burn there. */
  moonOut?: Id; moonIn?: Id;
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
  // Straight there, but past a moon at either end.
  const moonsAtEnds = bigMoons(w, a).length > 0 || bigMoons(w, b).some(m => m !== moonOfNode(w, to));
  // Planetary flybys are irregular (they need three planets lined up, which recurs only now and then)
  // and long, where the game is about regular runs: switched off, kept for a sandbox or calculator.
  return [...(moonsAtEnds ? [[]] : []), ...(PLANETARY_FLYBYS ? [...singles, ...chains] : [])];
}

/** Planetary flybys in the optimizer: off (see candidates). */
export const PLANETARY_FLYBYS = false;

// ---------- moon flybys at either end ----------

/** Moons heavy enough to be worth passing (GM over 100 km³/s²: the Moon, the Galilean moons, Titan, Rhea, Iapetus). */
export function bigMoons(w: World, planet: Id): Id[] {
  return w.bodies.filter(b => b.parent === planet && (PHYS[b.id]?.mu ?? 0) > 100 && orbitRadiusKm(b)).map(b => b.id);
}
const MOON_PASS_ALT = 200; // km above the moon

/**
 * The most a moon's pass can change a ship's speed relative to the planet, at the moon's distance: the
 * ship on a prograde orbit in the moon's plane through periapsis rp, the moon met wherever it needs to
 * be (moons go round in days, so a few hours' change of timing finds it). `faster` for leaving, slower
 * for arriving. Returns the new speed.
 */
function moonPass(planet: Id, moon: Id, rMoon: number, v: number, rp: number, faster: boolean): number {
  const muP = PHYS[planet].mu, m = PHYS[moon], vM = Math.sqrt(muP / rMoon);
  const vp2 = v * v + 2 * muP * (1 / rp - 1 / rMoon);
  if (vp2 <= 0 || rp >= rMoon) return v;
  const cosG = Math.min(1, (rp * Math.sqrt(vp2)) / (rMoon * v)), sinG = Math.sqrt(1 - cosG * cosG);
  let best = v;
  for (const radial of [1, -1]) { // outbound or inbound at the moon's distance
    const sv = [v * cosG, radial * v * sinG]; // along the moon's motion, and outwards
    const rel = [sv[0] - vM, sv[1]], u = Math.hypot(rel[0], rel[1]);
    const dMax = 2 * Math.asin(1 / (1 + ((m.radius_km + MOON_PASS_ALT) * u * u) / m.mu));
    for (let k = -20; k <= 20; k++) {
      const d = (k / 20) * dMax, c = Math.cos(d), sn = Math.sin(d);
      const out = Math.hypot(rel[0] * c - rel[1] * sn + vM, rel[0] * sn + rel[1] * c);
      if (faster ? out > best : out < best) best = out;
    }
  }
  return best;
}

/** The burn at one end of a leg, with the best moon pass there if any helps (or none). */
function endWithMoons(w: World, node: Id, leaving: boolean, skip?: Id): { burn: (vinf: number) => number; moon: (vinf: number) => Id | undefined; with: (vinf: number, moon: Id) => number } {
  const planet = planetOfNode(w, node)!.id, muP = PHYS[planet]?.mu;
  const at = where(w, node);
  const plain = (v: number) => burnForExcess(w, node, v).dv ?? Infinity;
  // Leaving: only from an orbit of the planet itself, passing a moon further out. Arriving: any moon but the one bound for.
  const rp0 = at.kind === 'park' || at.kind === 'surface' ? at.r : at.kind === 'ellipse' ? at.rp : undefined;
  const moons = !muP ? [] : bigMoons(w, planet).filter(m => m !== skip && (!leaving || (at.kind !== 'unknown' && at.body.id === planet && rp0 !== undefined && orbitRadiusKm(w.bodies.find(b => b.id === m)!)! > rp0)));
  const withMoon = (v: number, moon: Id) => {
    const r = orbitRadiusKm(w.bodies.find(b => b.id === moon)!)!, R = PHYS[planet].radius_km;
    const vAt = Math.sqrt(v * v + (2 * muP) / r);
    let vEff: number;
    if (leaving) {
      // The speed to leave with, so that after the pass it's what the route needs.
      let pre = vAt;
      for (let k = 0; k < 6; k++) pre = Math.max(0, vAt - (moonPass(planet, moon, r, pre, rp0!, true) - pre));
      vEff = Math.sqrt(Math.max(0, pre * pre - (2 * muP) / r));
    } else {
      // Arriving: the periapsis is free; take the pass that slows it most.
      let after = vAt;
      for (const f of [1.1, 1.5, 2, 3, 5, 8, 13]) { const rp = R * f; if (rp < r * 0.95) after = Math.min(after, moonPass(planet, moon, r, vAt, rp, false)); }
      vEff = Math.sqrt(Math.max(0, after * after - (2 * muP) / r));
    }
    return plain(vEff);
  };
  const pick = (v: number) => { let best: { c: number; m?: Id } = { c: plain(v) }; for (const m of moons) { const c = withMoon(v, m); if (c < best.c - 1e-6) best = { c, m }; } return best; };
  return { burn: v => pick(v).c, moon: v => pick(v).m, with: (v, m) => (moons.includes(m) ? withMoon(v, m) : plain(v)) };
}

/** The burns at a leg's two ends with the best moon pass at each (or none), from the excess speeds there. */
export function moonEnds(w: World, from: Id, to: Id) {
  const out = endWithMoons(w, from, true), inn = endWithMoons(w, to, false, moonOfNode(w, to));
  return { out: (v: number) => ({ dv: out.burn(v), moon: out.moon(v) }), in: (v: number) => ({ dv: inn.burn(v), moon: inn.moon(v) }) };
}

/** One end's burn with a given moon pass (or none), for costing a found route again. */
function endFixed(w: World, node: Id, leaving: boolean, moon: Id | undefined, skip?: Id): (vinf: number) => number {
  if (!moon) return v => burnForExcess(w, node, v).dv ?? Infinity;
  const e = endWithMoons(w, node, leaving, skip);
  return v => e.with(v, moon);
}

/** The moon a node is at, if it's at one (not to be "flown past" on arrival there). */
const moonOfNode = (w: World, node: Id) => { const b = w.bodies.find(x => x.id === w.nodes.find(n => n.id === node)?.body); return b && b.parent && b.parent !== 'sun' ? b.id : undefined; };
const burnAt = (w: World, node: Id, leaving: boolean, moons: boolean): End => ({ kind: 'burn', burn: moons ? endWithMoons(w, node, leaving, moonOfNode(w, node)).burn : v => burnForExcess(w, node, v).dv ?? Infinity });
const seqOf = (w: World, from: Id, to: Id, via: Id[]): Body[] => [planet(planetOfNode(w, from)!.id, 0), ...via.map(p => planet(p, PASS_ALT[p] ?? 300)), planet(planetOfNode(w, to)!.id, 0)];
const epochJd = (w: World) => julianDay(w.epoch ?? '2000-01-01');

/** A route on given dates: the burns leaving, at each flyby and arriving. Null where no arc fits. */
export function routeCost(w: World, from: Id, to: Id, via: Id[], departDay: Day, tofs: number[], moons?: { out?: Id; in?: Id } | 'best'): FlybyRoute | null {
  // 'best': whichever moon pass at each end helps most (or none); otherwise the ones given.
  const skipIn = moonOfNode(w, to);
  const dep: End = moons === 'best' ? burnAt(w, from, true, true) : { kind: 'burn', burn: endFixed(w, from, true, moons?.out) };
  const arr: End = moons === 'best' ? burnAt(w, to, false, true) : { kind: 'burn', burn: endFixed(w, to, false, moons?.in, skipIn) };
  const t = tripCost(seqOf(w, from, to, via), epochJd(w) + departDay, tofs, dep, arr, 1);
  if (!t || !isFinite(t.total)) return null;
  const e = t.encounters;
  const mo = moons === 'best' ? { out: endWithMoons(w, from, true).moon(t.launchVinf), in: endWithMoons(w, to, false, skipIn).moon(t.arrivalVinf) } : moons;
  return {
    via, ...(mo?.out ? { moonOut: mo.out } : {}), ...(mo?.in ? { moonIn: mo.in } : {}), departDay, tofs, departKms: e[0].dv, flybyKms: e.slice(1, -1).map(x => x.dv), arriveKms: e[e.length - 1].dv, dvKms: t.total,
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
    burnAt(w, from, true, true), burnAt(w, to, false, true), { maxRevs: 1, pop: Math.round(12 * (stops.length) * effort), gens: Math.round(150 * effort), seed: 7,
      // Not much longer in all than three Hohmann trips, or three years.
      maxDays: Math.max(3 * hohmann(PHYS.sun.mu, radius(w, a)!, radius(w, b)!).time_d, 3 * 365) });
  if (!r) return null;
  // On whole days, as the game counts them (costed again there).
  return routeCost(w, from, to, via, Math.round(r.x[0] - e0), r.x.slice(1).map(Math.round), 'best');
}
