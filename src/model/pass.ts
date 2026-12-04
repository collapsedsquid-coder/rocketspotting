// Passes: a stop on a course that the train goes through without stopping, burning there. The first
// kind is the lunar fall: between low lunar orbit and the far planets by way of a burn at a low Earth
// perigee, where a burn buys the most (the Oberth effect).
//   out: LLO → (pass LEO) → a far planet: leave LLO onto the fall (an ellipse from the Moon's distance
//        down to LEO's height), fall five days, and at perigee burn out of Earth's system.
//   in:  a far planet → (pass LEO) → LLO: arrive past Earth, and at perigee burn down onto the fall,
//        which climbs to the Moon in five days; then into LLO.
// The fall's perigee points opposite where the Moon is at its far end, so the Moon has to be in the
// right place for the way the crossing leaves (or arrives): a lineup, about once a lunar month, a few
// hours wide. Level 2 for the planets (real orbits, Lambert); the Moon on a circular orbit tilted
// 5.1° to the ecliptic, at its mean longitude, as in the Oberth calculator. Each crossing is the cheaper
// of a single arc and a broken-plane one (a mid-course burn onto the target).
import type { Day, Id, World } from '../data/schema';
import { PHYS, burnForExcess, escapeDv, planetOfNode, vCirc, visViva } from './l1';
import { brokenPlane, julianDay, lambert, planetState } from './l2';
import { cross3, moonLon, moonPole, wrap } from './oberth';

const RAD = Math.PI / 180, DAY_S = 86400;
const norm = (v: number[]) => Math.hypot(v[0], v[1], v[2]);
export const PASS_ALT_KM = 400;
/** How far off its lineup the Moon may be, in degrees of the Moon's motion: about a 200–2,000 km
 *  perigee's freedom, a few hours of the Moon's orbit. */
export const LINEUP_TOLERANCE_DEG = 1.5;

/** The fall: an ellipse from the Moon's distance down to a LEO-height perigee, and what it takes from LLO. */
export function lunarFall(w: World) {
  const muE = PHYS.earth.mu, muM = PHYS.luna.mu;
  const rP = PHYS.earth.radius_km + PASS_ALT_KM, rLLO = PHYS.luna.radius_km + 100;
  const moon = w.bodies.find(b => b.id === 'luna');
  const aMoon = (moon?.position as { orbit_km?: number } | undefined)?.orbit_km ?? 384400;
  const aFall = (aMoon + rP) / 2;
  const vApo = visViva(muE, aMoon, aFall), vPeri = visViva(muE, rP, aFall);
  const days = Math.PI * Math.sqrt(aFall ** 3 / muE) / DAY_S;
  const vinfMoon = vCirc(muE, aMoon) - vApo;
  return { rP, aFall, vPeri, days, lloKms: escapeDv(muM, rLLO, vinfMoon) };
}

export interface FallPass {
  dir: 'out' | 'in';
  /** The far end: where the crossing goes (out) or comes from (in). */
  other: Id;
  /** The perigee burn's day, and the crossing's trip time. */
  burnDay: Day; tofD: number;
  /** Excess speed at Earth, and at the far planet. */
  vinf: number; vinfOther: number;
  /** The perigee burn, impulsive, with the plane change folded in; the plane change's share. */
  perigeeKms: number; planeKms: number;
  /** A broken-plane crossing's mid-course burn (0 for a single arc). */
  midKms: number;
  /** The burn at the far end: arriving there (out), or leaving it (in). */
  otherKms: number;
  /** How far the Moon is from where the lineup needs it, degrees (0 on the lineup). */
  missDeg: number;
  /** The day the train leaves LLO (out), or reaches the Moon again (in). */
  moonDay: Day;
}

export const passTotal = (p: FallPass) => p.perigeeKms + p.midKms + p.otherKms;

/** A lunar-fall pass on fixed dates, or undefined where the far end has no orbit in the data. */
export function fallPassAt(w: World, dir: 'out' | 'in', other: Id, burnDay: Day, tofD: number): FallPass | undefined {
  const planet = planetOfNode(w, other);
  if (!planet || planet.id === 'earth' || !planetState(planet.id, 2451545)) return undefined;
  const f = lunarFall(w), muE = PHYS.earth.mu;
  const jd0 = julianDay(w.epoch ?? '2000-01-01');
  // Earth at the burn; the far planet at the other end of the crossing.
  const jdE = jd0 + burnDay, jdO = dir === 'out' ? jdE + tofD : jdE - tofD;
  const sE = planetState('earth', jdE)!, sO = planetState(planet.id, jdO)!;
  const [s1, s2] = dir === 'out' ? [sE, sO] : [sO, sE];
  const arcs = [lambert(s1.r, s2.r, tofD * DAY_S), brokenPlane(s1.r as [number, number, number], s2.r as [number, number, number], tofD * DAY_S, cross3(s1.r, s1.v) as [number, number, number])];
  // The Moon's day: when it's at the fall's far end (the throw, leaving; the climb's end, arriving).
  const moonJd = dir === 'out' ? jdE - f.days : jdE + f.days;
  const pole = moonPole(moonJd);
  let best: FallPass | undefined;
  for (const l of arcs) {
    if (!l) continue;
    const mid = 'midKms' in l ? l.midKms : 0;
    const v1 = [l.v1[0] - s1.v[0], l.v1[1] - s1.v[1], l.v1[2] - s1.v[2]], v2 = [l.v2[0] - s2.v[0], l.v2[1] - s2.v[1], l.v2[2] - s2.v[2]];
    // Relative to Earth: the way the crossing leaves (out) or arrives (in).
    const vi = dir === 'out' ? v1 : v2, vo = dir === 'out' ? v2 : v1;
    const vinf = norm(vi), vinfOther = norm(vo);
    const lon = Math.atan2(vi[1], vi[0]) / RAD, lat = Math.asin((vi[0] * pole[0] + vi[1] * pole[1] + vi[2] * pole[2]) / vinf) / RAD;
    const e = 1 + f.rP * vinf * vinf / muE, theta = Math.acos(-1 / e) / RAD;
    // Prograde, in the Moon's plane: leaving, the perigee is θ∞ back from the way out; arriving, θ∞
    // on from the way in, turned round. The Moon is at the far end, opposite the perigee.
    const moonNeeded = dir === 'out' ? lon - theta + 180 : lon + theta;
    const missDeg = wrap(moonLon(moonJd) - moonNeeded);
    const vHyp = Math.sqrt(vinf * vinf + 2 * muE / f.rP);
    const planeDeg = Math.asin(Math.min(1, Math.abs(Math.sin(lat * RAD)) / Math.sin(theta * RAD))) / RAD;
    const perigeeKms = Math.sqrt(f.vPeri ** 2 + vHyp ** 2 - 2 * f.vPeri * vHyp * Math.cos(planeDeg * RAD));
    const otherKms = burnForExcess(w, other, vinfOther).dv;
    if (otherKms === null) continue;
    const p: FallPass = { dir, other, burnDay, tofD, vinf, vinfOther, perigeeKms, planeKms: perigeeKms - (vHyp - f.vPeri), midKms: mid as number, otherKms, missDeg, moonDay: moonJd - jd0 };
    if (!best || passTotal(p) < passTotal(best)) best = p;
  }
  return best;
}

/** The cheapest trip time for a burn on this day, from 80% to 120% of a base trip. */
export function fallPassBest(w: World, dir: 'out' | 'in', other: Id, burnDay: Day, baseTof: number): FallPass | undefined {
  let best: FallPass | undefined;
  for (let k = 0; k <= 20; k++) {
    const p = fallPassAt(w, dir, other, burnDay, baseTof * (0.8 + 0.02 * k));
    if (p && (!best || passTotal(p) < passTotal(best))) best = p;
  }
  return best;
}

/**
 * The lineups between two days: each day the Moon is where the pass needs it, with the cheapest trip
 * time there. Scanned a day at a time on the miss angle, then a few secant steps onto the lineup.
 */
export function fallLineups(w: World, dir: 'out' | 'in', other: Id, fromDay: Day, toDay: Day, baseTof: number): FallPass[] {
  const out: FallPass[] = [];
  let prev: FallPass | undefined;
  for (let d = fromDay; d <= toDay; d += 1) {
    const cur = fallPassBest(w, dir, other, d, baseTof);
    if (prev && cur && Math.sign(prev.missDeg) !== Math.sign(cur.missDeg) && Math.abs(prev.missDeg - cur.missDeg) < 90) {
      let a = prev, b = cur;
      for (let i = 0; i < 5 && Math.abs(b.missDeg) > 0.05; i++) {
        const day = b.burnDay - b.missDeg * (b.burnDay - a.burnDay) / (b.missDeg - a.missDeg);
        const c = fallPassBest(w, dir, other, day, baseTof);
        if (!c) break;
        a = b; b = c;
      }
      if (Math.abs(b.missDeg) <= LINEUP_TOLERANCE_DEG && b.burnDay >= fromDay - 1e-9) out.push(b);
    }
    prev = cur;
  }
  return out;
}
