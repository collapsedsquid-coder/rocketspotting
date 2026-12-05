// Passes: a stop on a course that the train goes through without stopping, burning there. The kind
// so far is the fall: between a moon and the far planets by way of a burn at a low perigee over the
// moon's planet, where a burn buys the most (the Oberth effect). The lunar fall at LEO is the first.
//   out: a moon → (pass a low orbit) → a far planet: leave the moon onto the fall (an ellipse from the
//        moon's distance down to the low orbit's height), fall, and at perigee burn out of the system.
//   in:  a far planet → (pass a low orbit) → a moon: arrive past the planet, and at perigee burn down
//        onto the fall, which climbs to the moon; then into its orbit (or onto it, or its L-point).
// The fall's perigee points opposite where the moon is at its far end, so the moon has to be in the
// right place for the way the crossing leaves (or arrives): a lineup, about once a month of the moon's,
// a few hours wide. Level 2 for the planets (real orbits, Lambert). The Moon on a circular orbit tilted
// 5.1° to the ecliptic, at its mean longitude, as in the Oberth calculator; other moons on circular
// orbits in their planet's equator (the IAU pole), at their L0 phase. Each crossing is the cheaper of
// a single arc and a broken-plane one (a mid-course burn onto the target).
import type { Day, Id, World } from '../data/schema';
import { PARKING_ALT_KM, PHYS, atBody, burnForExcess, orbitRadiusKm, planetOfNode, vCirc, visViva, where } from './l1';
import { brokenPlane, julianDay, lambert, planetState } from './l2';
import { cross3, moonLon, moonPole, wrap } from './oberth';

const RAD = Math.PI / 180, DAY_S = 86400, OBLIQUITY = 23.439 * RAD;
const norm = (v: number[]) => Math.hypot(v[0], v[1], v[2]);
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v: number[]) => { const n = norm(v); return v.map(x => x / n); };
/** LEO's height: the lunar fall's perigee. */
export const PASS_ALT_KM = 400;
/** How far off its lineup the moon may be, in degrees of the moon's motion: about a 200–2,000 km
 *  perigee's freedom, a few hours of the Moon's orbit. */
export const LINEUP_TOLERANCE_DEG = 1.5;

/** The way each planet's regular moons go round (their orbits' pole, the planet's equator), as IAU
 *  right ascension and declination, degrees. Uranus's is the IAU north pole turned round: it spins
 *  (and its moons go) the other way. */
const MOON_POLES: Record<Id, [number, number]> = {
  mars: [317.681, 52.887], jupiter: [268.057, 64.496], saturn: [40.589, 83.537],
  uranus: [77.311, 15.175], neptune: [299.36, 43.46], pluto: [132.993, -6.163],
};
/** Moons whose orbits are retrograde or far from their planet's equator: no fall to them is modelled. */
const IRREGULAR = new Set(['triton', 'phoebe', 'himalia', 'elara', 'nereid']);
const poleVec = (ra: number, dec: number) => {
  const q = [Math.cos(dec * RAD) * Math.cos(ra * RAD), Math.cos(dec * RAD) * Math.sin(ra * RAD), Math.sin(dec * RAD)];
  return [q[0], q[1] * Math.cos(OBLIQUITY) + q[2] * Math.sin(OBLIQUITY), -q[1] * Math.sin(OBLIQUITY) + q[2] * Math.cos(OBLIQUITY)];
};

/** A moon's orbit, for lineups: its pole, where it is (an angle in its plane), and the angle in its
 *  plane of a direction. */
interface MoonFrame { pole(jd: number): number[]; at(jd: number): number; angleOf(v: number[]): number; rateDegD: number }
function moonFrame(w: World, moon: Id): MoonFrame | undefined {
  if (moon === 'luna') return { pole: moonPole, at: moonLon, angleOf: v => Math.atan2(v[1], v[0]) / RAD, rateDegD: 13.176 };
  const b = w.bodies.find(x => x.id === moon), pos = b?.position as { period_d?: number; phase0_deg?: number } | undefined;
  const pc = b?.parent ? MOON_POLES[b.parent] : undefined;
  if (!b || !pos?.period_d || !pc || IRREGULAR.has(moon)) return undefined;
  const P = poleVec(pc[0], pc[1]), e1 = unit(cross3([0, 0, 1], P)), e2 = cross3(P, e1);
  const jd0 = julianDay(w.epoch ?? '2000-01-01'), rate = 360 / pos.period_d;
  return { pole: () => P, at: jd => ((pos.phase0_deg ?? 0) + rate * (jd - jd0)) % 360, angleOf: v => Math.atan2(dot(v, e2), dot(v, e1)) / RAD, rateDegD: rate };
}

/** The low orbit a node stands for, if it's around a planet with a moon a fall can reach. */
export function passPlanet(w: World, pass: Id): Id | undefined {
  const p = where(w, pass);
  if (p.kind !== 'park' || p.body.parent !== 'sun' || PARKING_ALT_KM[pass] === undefined) return undefined;
  return w.bodies.some(b => b.parent === p.body.id && moonFrame(w, b.id)) ? p.body.id : undefined;
}
/** The moon a node is at (in orbit round it, on it, or at its L1/L2), if a fall from the pass reaches it. */
export function fallMoon(w: World, pass: Id, high: Id): Id | undefined {
  const planet = passPlanet(w, pass), p = where(w, high);
  if (!planet || !(p.kind === 'park' || p.kind === 'surface' || p.kind === 'l12')) return undefined;
  return p.body.parent === planet && moonFrame(w, p.body.id) ? p.body.id : undefined;
}

export interface Fall {
  pass: Id; high: Id; planet: Id; moon: Id;
  /** "the lunar fall", "the Callisto fall". */
  name: string;
  /** The planet's GM; the perigee's radius and height; the fall's semi-major axis; speed at perigee. */
  mu: number; rP: number; altKm: number; aFall: number; vPeri: number;
  /** Days from one end of the fall to the other. */
  days: number;
  /** The burn at the moon's end: leaving the high node onto the fall, or off the fall into it. */
  highKms: number;
}

/** The fall from a moon (its orbit, surface or L-point) down to a low orbit's height, and back up. */
export function fallOf(w: World, pass: Id, high: Id): Fall | undefined {
  const moon = fallMoon(w, pass, high);
  if (!moon) return undefined;
  const planet = passPlanet(w, pass)!, mu = PHYS[planet].mu, rP = (where(w, pass) as { r: number }).r;
  const aMoon = orbitRadiusKm(w.bodies.find(b => b.id === moon)!)!;
  const aFall = (aMoon + rP) / 2;
  const vApo = visViva(mu, aMoon, aFall), vPeri = visViva(mu, rP, aFall);
  const highKms = atBody(where(w, high), vCirc(mu, aMoon) - vApo);
  if (highKms === null) return undefined;
  const mName = w.bodies.find(b => b.id === moon)?.name ?? moon;
  return { pass, high, planet, moon, name: moon === 'luna' ? 'the lunar fall' : `the ${mName} fall`, mu, rP, altKm: rP - PHYS[planet].radius_km, aFall, vPeri,
    days: Math.PI * Math.sqrt(aFall ** 3 / mu) / DAY_S, highKms };
}

/** The lunar fall: LLO down to LEO's height. */
export const lunarFall = (w: World) => fallOf(w, 'leo', 'llo')!;

export interface FallPass {
  dir: 'out' | 'in';
  /** The far end: where the crossing goes (out) or comes from (in). */
  other: Id;
  /** The perigee burn's day, and the crossing's trip time. */
  burnDay: Day; tofD: number;
  /** Excess speed at the pass's planet, and at the far planet. */
  vinf: number; vinfOther: number;
  /** The perigee burn, impulsive, with the plane change folded in; the plane change's share. */
  perigeeKms: number; planeKms: number;
  /** A broken-plane crossing's mid-course burn (0 for a single arc). */
  midKms: number;
  /** The burn at the far end: arriving there (out), or leaving it (in). */
  otherKms: number;
  /** How far the Moon is from where the lineup needs it, degrees (0 on the lineup). */
  missDeg: number;
  /** The day the train leaves the moon (out), or reaches it again (in). */
  moonDay: Day;
}

export const passTotal = (p: FallPass) => p.perigeeKms + p.midKms + p.otherKms;

/** A fall pass on fixed dates, or undefined where the far end has no orbit in the data. */
export function fallPassAt(w: World, f: Fall, dir: 'out' | 'in', other: Id, burnDay: Day, tofD: number): FallPass | undefined {
  const planet = planetOfNode(w, other), frame = moonFrame(w, f.moon);
  if (!frame || !planet || planet.id === f.planet || !planetState(planet.id, 2451545) || !planetState(f.planet, 2451545)) return undefined;
  const mu = f.mu;
  const jd0 = julianDay(w.epoch ?? '2000-01-01');
  // The pass's planet at the burn; the far planet at the other end of the crossing.
  const jdE = jd0 + burnDay, jdO = dir === 'out' ? jdE + tofD : jdE - tofD;
  const sE = planetState(f.planet, jdE)!, sO = planetState(planet.id, jdO)!;
  const [s1, s2] = dir === 'out' ? [sE, sO] : [sO, sE];
  const arcs = [lambert(s1.r, s2.r, tofD * DAY_S), brokenPlane(s1.r as [number, number, number], s2.r as [number, number, number], tofD * DAY_S, cross3(s1.r, s1.v) as [number, number, number])];
  // The moon's day: when it's at the fall's far end (the throw, leaving; the climb's end, arriving).
  const moonJd = dir === 'out' ? jdE - f.days : jdE + f.days;
  const pole = frame.pole(moonJd);
  let best: FallPass | undefined;
  for (const l of arcs) {
    if (!l) continue;
    const mid = 'midKms' in l ? l.midKms : 0;
    const v1 = [l.v1[0] - s1.v[0], l.v1[1] - s1.v[1], l.v1[2] - s1.v[2]], v2 = [l.v2[0] - s2.v[0], l.v2[1] - s2.v[1], l.v2[2] - s2.v[2]];
    // Relative to the pass's planet: the way the crossing leaves (out) or arrives (in).
    const vi = dir === 'out' ? v1 : v2, vo = dir === 'out' ? v2 : v1;
    const vinf = norm(vi), vinfOther = norm(vo);
    const lon = frame.angleOf(vi), lat = Math.asin(dot(vi, pole) / vinf) / RAD;
    const e = 1 + f.rP * vinf * vinf / mu, theta = Math.acos(-1 / e) / RAD;
    // Prograde, in the moon's plane: leaving, the perigee is θ∞ back from the way out; arriving, θ∞
    // on from the way in, turned round. The moon is at the far end, opposite the perigee.
    const moonNeeded = dir === 'out' ? lon - theta + 180 : lon + theta;
    const missDeg = wrap(frame.at(moonJd) - moonNeeded);
    const vHyp = Math.sqrt(vinf * vinf + 2 * mu / f.rP);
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
export function fallPassBest(w: World, f: Fall, dir: 'out' | 'in', other: Id, burnDay: Day, baseTof: number): FallPass | undefined {
  let best: FallPass | undefined;
  for (let k = 0; k <= 20; k++) {
    const p = fallPassAt(w, f, dir, other, burnDay, baseTof * (0.8 + 0.02 * k));
    if (p && (!best || passTotal(p) < passTotal(best))) best = p;
  }
  return best;
}

/**
 * The lineups between two days: each day the moon is where the pass needs it, with the cheapest trip
 * time there. Scanned a day at a time on the miss angle (unwound with the moon's motion, so a moon
 * that goes round in under a day is still followed), then a few Newton steps onto each lineup.
 */
export function fallLineups(w: World, f: Fall, dir: 'out' | 'in', other: Id, fromDay: Day, toDay: Day, baseTof: number): FallPass[] {
  const rate = moonFrame(w, f.moon)?.rateDegD;
  if (!rate) return [];
  const out: FallPass[] = [];
  let prev: FallPass | undefined;
  for (let d = fromDay; d <= toDay; d += 1) {
    const cur = fallPassBest(w, f, dir, other, d, baseTof);
    if (prev && cur) {
      // The miss grows with the moon's motion; unwind the turns made in between.
      const raw = cur.missDeg - prev.missDeg, delta = raw + 360 * Math.round((rate * (cur.burnDay - prev.burnDay) - raw) / 360);
      for (let j = Math.ceil(prev.missDeg / 360); 360 * j <= prev.missDeg + delta; j++) {
        if (360 * j <= prev.missDeg && !(j === 0 && prev.missDeg === 0)) continue;
        let day = prev.burnDay + (360 * j - prev.missDeg) / delta * (cur.burnDay - prev.burnDay), c: FallPass | undefined;
        for (let i = 0; i < 6; i++) {
          c = fallPassBest(w, f, dir, other, day, baseTof);
          if (!c || Math.abs(c.missDeg) <= 0.05) break;
          day -= c.missDeg / rate;
        }
        if (c && Math.abs(c.missDeg) <= LINEUP_TOLERANCE_DEG && c.burnDay >= fromDay - 1e-9 && c.burnDay <= toDay + 1 && !out.some(x => Math.abs(x.burnDay - c!.burnDay) < 0.1)) out.push(c);
      }
    }
    prev = cur;
  }
  return out.sort((a, b) => a.burnDay - b.burnDay);
}
