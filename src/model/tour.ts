// Moon tours: arriving at a planet with moons, captured into a loose orbit, then a series of moon
// flybys that reshape the orbit until the ship meets the target moon slowly enough to go into a low
// orbit round it cheaply. Planar, prograde, circular coplanar moon orbits, patched conics. The moons'
// positions are real in the sense that matters: each flyby waits until the moon is actually at the
// crossing, with small trim burns to adjust the timing, so how long a tour takes (and so what fits a
// time budget) depends on where the moons start. An experiment: nothing in the game uses it yet.

import type { Id } from '../data/schema';
import { spiralDownAt, spiralToCircle } from './spiral';

export interface TourMoon { id: Id; r: number; mu: number; R: number; n: number; P: number; vM: number; /** Closest pass allowed, km up (over the default; Titan's haze). */ passAlt?: number }
export interface Orbit { a: number; e: number; w: number; tp: number }
interface State { orb: Orbit; t: number; dv: number; capture: number; trims: number; path: string[] }

export interface TourOpts {
  muP: number; RP: number; moons: TourMoon[]; target: Id;
  /** Low orbit round the target, km above it. */
  lowAltKm: number;
  /** Capture options at the planet: periapsis and apoapsis, in planet radii. */
  capRp: number[]; capRa: number[];
  /** Closest pass at a flyby, km above the moon; most a trim burn may cost (km/s); limits on the orbit (planet radii). */
  passAltKm?: number; trimMax?: number; minRp?: number; maxRa?: number;
  /** Time budgets (days from capture) to report the best tour within; how wide the search. */
  budgetsD: number[]; beam?: number; depth?: number;
  /** Where the moons are at capture (radians, by moon). */
  phase0: Record<Id, number>;
  /**
   * How a tour ends: 'burn' (the default) meets the target and burns into low orbit round it; 'spiral'
   * stops after any flyby (or none: straight after capture) and hands over to a traction drive, which
   * spirals to the target moon's orbit, then down to the low orbit (the stretched-orbit surrogate).
   */
  finish?: 'burn' | 'spiral';
}

/** final: the burn into low orbit (finish 'burn'), or the traction drive's Δv (finish 'spiral'). */
export interface TourResult { budgetD: number; dv: number; days: number; path: string[]; capture: number; final: number; trims: number }

const DAY = 86400;
/** Turns tried at each flyby, as fractions of the most the pass can turn, either way. */
const TURNS = [-1, -0.8, -0.6, -0.4, -0.2, 0.2, 0.4, 0.6, 0.8, 1];
const wrap = (x: number) => { let y = x % (2 * Math.PI); if (y > Math.PI) y -= 2 * Math.PI; if (y <= -Math.PI) y += 2 * Math.PI; return y; };

export function tourMoon(id: Id, r: number, mu: number, R: number, muP: number, passAlt?: number): TourMoon {
  const n = Math.sqrt(muP / r ** 3);
  return { id, r, mu, R, n, P: (2 * Math.PI) / n, vM: Math.sqrt(muP / r), ...(passAlt !== undefined ? { passAlt } : {}) };
}

/** Orbit elements from a position and velocity at time t (prograde ellipses only). */
function orbitOf(mu: number, x: number, y: number, vx: number, vy: number, t: number): Orbit | null {
  const r = Math.hypot(x, y), v2 = vx * vx + vy * vy, h = x * vy - y * vx;
  if (h <= 0) return null;
  const a = 1 / (2 / r - v2 / mu);
  if (!(a > 0)) return null;
  const rv = x * vx + y * vy;
  const ex = ((v2 - mu / r) * x - rv * vx) / mu, ey = ((v2 - mu / r) * y - rv * vy) / mu, e = Math.hypot(ex, ey);
  if (e >= 1) return null;
  const w = e > 1e-9 ? Math.atan2(ey, ex) : Math.atan2(y, x);
  const nu = wrap(Math.atan2(y, x) - w);
  const E = 2 * Math.atan(Math.sqrt((1 - e) / (1 + e)) * Math.tan(nu / 2));
  const M = E - e * Math.sin(E), n = Math.sqrt(mu / a ** 3);
  return { a, e, w, tp: t - M / n };
}

/** Where (true anomaly, time after periapsis) the orbit crosses radius r, if it does. */
function crossing(mu: number, o: Orbit, r: number): { nu: number; tc: number } | null {
  const p = o.a * (1 - o.e * o.e);
  if (o.e < 1e-9) return null;
  const c = (p / r - 1) / o.e;
  if (Math.abs(c) >= 1) return null;
  const nu = Math.acos(c);
  const E = 2 * Math.atan(Math.sqrt((1 - o.e) / (1 + o.e)) * Math.tan(nu / 2));
  return { nu, tc: (E - o.e * Math.sin(E)) / Math.sqrt(mu / o.a ** 3) };
}

/** Position and velocity on the orbit at true anomaly nu. */
function stateAt(mu: number, o: Orbit, nu: number) {
  const p = o.a * (1 - o.e * o.e), r = p / (1 + o.e * Math.cos(nu)), k = Math.sqrt(mu / p);
  const vr = k * o.e * Math.sin(nu), vt = k * (1 + o.e * Math.cos(nu)), ang = o.w + nu;
  const c = Math.cos(ang), s = Math.sin(ang);
  return { x: r * c, y: r * s, vx: vr * c - vt * s, vy: vr * s + vt * c, ang };
}

/**
 * The next times the ship can meet a moon: each crossing of the moon's orbit, the moon brought there
 * on time by a trim burn at periapsis that nudges the period (cheap when spread over several orbits).
 * Up to `max` options, each with its trim cost, soonest first.
 */
function encounters(muP: number, s: State, m: TourMoon, phase0: number, trimMax: number, horizon: number, max = 3) {
  const o = s.orb, cr = crossing(muP, o, m.r);
  if (!cr) return [];
  const P = 2 * Math.PI * Math.sqrt(o.a ** 3 / muP), vp = Math.sqrt((muP * (1 + o.e)) / (o.a * (1 - o.e)));
  const out: { t: number; nu: number; trim: number }[] = [];
  const k0 = Math.floor((s.t - o.tp) / P) - 1;
  for (let k = k0; k < k0 + 400 && out.length < max; k++) {
    for (const sgn of [-1, 1]) {
      const tk = o.tp + k * P + sgn * cr.tc;
      if (tk < s.t + 2 * DAY) continue;
      if (tk - s.t > horizon) return out;
      const phi = o.w + sgn * cr.nu, theta = phase0 + m.n * tk;
      let dt = wrap(phi - theta) / m.n; // the moon is there dt later (negative: earlier)
      if (dt > m.P / 2) dt -= m.P; else if (dt < -m.P / 2) dt += m.P;
      const orbits = Math.max(1, Math.floor((tk - s.t) / P));
      const dv = (Math.abs(dt / orbits) * muP) / (3 * o.a * vp * P);
      if (dv <= trimMax) out.push({ t: tk + dt, nu: sgn * cr.nu, trim: dv });
    }
  }
  return out;
}

/** The best tour within each time budget: the cheapest total (capture, trims, the burn into low orbit round the target). */
export function bestTours(vinf: number, o: TourOpts): TourResult[] {
  const { muP, RP, moons, target } = o;
  const T = moons.find(m => m.id === target)!;
  const passAlt = o.passAltKm ?? 200, trimMax = o.trimMax ?? 0.03, minRp = (o.minRp ?? 5) * RP, maxRa = (o.maxRa ?? 250) * RP;
  const horizon = Math.max(...o.budgetsD) * DAY;
  const rLow = T.R + o.lowAltKm;
  const lowBurn = (u: number) => Math.sqrt(u * u + (2 * T.mu) / rLow) - Math.sqrt(T.mu / rLow);
  const spiral = o.finish === 'spiral';
  // The traction drive's part, from an orbit round the planet: to the target's orbit, then down to low orbit.
  const traction = (orb: Orbit) => spiralToCircle(muP, orb.a * (1 - orb.e), orb.a * (1 + orb.e), T.r) + spiralDownAt(T.mu, rLow);
  const ends: { t: number; dv: number; path: string[]; capture: number; final: number; trims: number }[] = [];
  let frontier: State[] = [];
  // Capture at the planet; the first moon met is free to time (the arrival can be aimed to meet it).
  for (const rpN of o.capRp) for (const raN of o.capRa) {
    const rp = rpN * RP, ra = raN * RP, a = (rp + ra) / 2, e = (ra - rp) / (ra + rp);
    const capture = Math.sqrt(vinf * vinf + (2 * muP) / rp) - Math.sqrt((2 * muP * ra) / (rp * (rp + ra)));
    // No tour at all: the traction drive takes over straight after the capture.
    if (spiral) { const fin = traction({ a, e, w: 0, tp: 0 }); ends.push({ t: 0, dv: capture + fin, path: [`capture ${rpN}×${raN} R`, 'spiral'], capture, final: fin, trims: 0 }); }
    for (const m of moons) {
      const cr = crossing(muP, { a, e, w: 0, tp: 0 }, m.r);
      if (!cr) continue;
      // Turn the orbit so the moon is at the first outbound crossing when the ship gets there.
      const w = o.phase0[m.id] + m.n * cr.tc - cr.nu;
      const st: State = { orb: { a, e, w, tp: 0 }, t: cr.tc - 1, dv: capture, capture, trims: 0, path: [`capture ${rpN}×${raN} R`] };
      frontier.push(...expand(st, m, { t: cr.tc, nu: cr.nu, trim: 0 }));
    }
  }
  for (let d = 0; d < (o.depth ?? 10) && frontier.length; d++) {
    const next: State[] = [];
    for (const s of frontier) for (const m of moons) for (const enc of encounters(muP, s, m, o.phase0[m.id], trimMax, horizon - s.t)) next.push(...expand(s, m, enc));
    // Keep the most promising: cheapest so far plus what it would cost to stop at the target from here.
    const score = (s: State) => { if (spiral) return s.dv + traction(s.orb); const cr = crossing(muP, s.orb, T.r); if (!cr) return s.dv + 5; const v = stateAt(muP, s.orb, cr.nu); const u = Math.hypot(v.vx + T.vM * Math.sin(v.ang), v.vy - T.vM * Math.cos(v.ang)); return s.dv + lowBurn(u); };
    next.sort((x, y) => score(x) - score(y));
    frontier = next.slice(0, o.beam ?? 120);
  }
  return o.budgetsD.map(b => {
    const ok = ends.filter(e => e.t <= b * DAY);
    const best = ok.reduce<typeof ok[number] | null>((p, e) => (!p || e.dv < p.dv ? e : p), null);
    return best ? { budgetD: b, dv: best.dv, days: best.t / DAY, path: best.path, capture: best.capture, final: best.final, trims: best.trims }
      : { budgetD: b, dv: NaN, days: NaN, path: [], capture: NaN, final: NaN, trims: NaN };
  });

  /** At an encounter with moon m: go into low orbit (if it's the target), or fly by, turning the orbit each of a few ways. */
  function expand(s: State, m: TourMoon, enc: { t: number; nu: number; trim: number }): State[] {
    const v = stateAt(muP, s.orb, enc.nu);
    const mx = -Math.sin(v.ang) * m.vM, my = Math.cos(v.ang) * m.vM; // the moon's velocity
    const ux = v.vx - mx, uy = v.vy - my, u = Math.hypot(ux, uy);
    const dv = s.dv + enc.trim, trims = s.trims + enc.trim;
    const out: State[] = [];
    if (m.id === target && !spiral) {
      const final = lowBurn(u);
      ends.push({ t: enc.t, dv: dv + final, path: [...s.path, `${m.id} (stop, v∞ ${u.toFixed(2)})`], capture: s.capture, final, trims });
    }
    const dMax = 2 * Math.asin(1 / (1 + ((m.R + (m.passAlt ?? passAlt)) * u * u) / m.mu));
    for (const f of TURNS) {
      const d = f * dMax, c = Math.cos(d), sn = Math.sin(d);
      const nx = mx + ux * c - uy * sn, ny = my + ux * sn + uy * c;
      const orb = orbitOf(muP, v.x, v.y, nx, ny, enc.t);
      if (!orb || orb.a * (1 - orb.e) < minRp || orb.a * (1 + orb.e) > maxRa) continue;
      out.push({ orb, t: enc.t, dv, capture: s.capture, trims, path: [...s.path, `${m.id} (v∞ ${u.toFixed(2)})`] });
      if (spiral) { const fin = traction(orb); ends.push({ t: enc.t, dv: dv + fin, path: [...s.path, `${m.id} (v∞ ${u.toFixed(2)})`, 'spiral'], capture: s.capture, final: fin, trims }); }
    }
    return out;
  }
}
