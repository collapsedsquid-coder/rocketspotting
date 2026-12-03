// Multiple gravity assists (MGA), patched conics on the real planetary orbits of level 2: a chain of
// Lambert arcs between planet encounters, each flyby turning the ship's velocity relative to the
// planet without changing its size, and a burn at closest approach where the two don't match. An
// experiment: nothing in the game uses it yet.
//
// Dates are Julian days. Speeds km/s, distances km.

import type { Id } from '../data/schema';
import { PHYS } from './l1';
import { planetState } from './l2';

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3) => Math.sqrt(dot(a, a));
const MU_SUN = PHYS.sun.mu;
const DAY_S = 86400;

// ---------- Lambert, with whole revolutions ----------

function C(z: number) { return z > 1e-8 ? (1 - Math.cos(Math.sqrt(z))) / z : z < -1e-8 ? (Math.cosh(Math.sqrt(-z)) - 1) / -z : 0.5 - z / 24; }
function S(z: number) {
  if (z > 1e-8) { const s = Math.sqrt(z); return (s - Math.sin(s)) / s ** 3; }
  if (z < -1e-8) { const s = Math.sqrt(-z); return (Math.sinh(s) - s) / s ** 3; }
  return 1 / 6 - z / 120;
}

export interface Arc { v1: V3; v2: V3; revs: number }

/**
 * Every prograde transfer from r1 to r2 in dt seconds going round the Sun up to `maxRevs` whole times
 * on the way (universal variables). With no whole revolution there is at most one; with N there are
 * two, a quick and a slow one, if dt is long enough. Solved by bisection: slow, but it never wanders.
 */
export function lambertAll(r1: V3, r2: V3, dt: number, maxRevs = 0, mu = MU_SUN): Arc[] {
  const r1n = norm(r1), r2n = norm(r2);
  let dth = Math.acos(Math.max(-1, Math.min(1, dot(r1, r2) / (r1n * r2n))));
  if (cross(r1, r2)[2] < 0) dth = 2 * Math.PI - dth;
  const A = Math.sin(dth) * Math.sqrt((r1n * r2n) / (1 - Math.cos(dth)));
  if (!isFinite(A) || Math.abs(A) < 1e-9) return [];
  const y = (z: number) => r1n + r2n + (A * (z * S(z) - 1)) / Math.sqrt(C(z));
  const tof = (z: number) => { const yz = y(z); return yz < 0 ? NaN : ((yz / C(z)) ** 1.5 * S(z) + A * Math.sqrt(yz)) / Math.sqrt(mu); };
  const solve = (lo: number, hi: number, rising: boolean) => {
    // Regula falsi, Illinois variant, on tof(z) − dt (one-signed at each end of the bracket): far
    // fewer steps than bisection, and it never leaves the bracket.
    const g = (z: number) => { const t = tof(z); return Number.isNaN(t) ? (rising ? -dt : dt) : t - dt; };
    let a = lo, b = hi, fa = g(a), fb = g(b), side = 0;
    if (!isFinite(fa)) fa = rising ? -dt : dt;
    if (!isFinite(fb)) fb = rising ? dt : -dt;
    let z = (a + b) / 2;
    for (let k = 0; k < 80; k++) {
      z = (a * fb - b * fa) / (fb - fa);
      if (!isFinite(z) || z <= Math.min(a, b) || z >= Math.max(a, b)) z = (a + b) / 2;
      const fz = g(z);
      if (Math.abs(fz) < 1e-6 * dt || Math.abs(b - a) < 1e-12 * Math.max(1, Math.abs(z))) break;
      if (Math.sign(fz) === Math.sign(fb)) { b = z; fb = fz; if (side === -1) fa /= 2; side = -1; }
      else { a = z; fa = fz; if (side === 1) fb /= 2; side = 1; }
    }
    const yz = y(z);
    if (yz <= 0 || !isFinite(yz)) return null;
    const f = 1 - yz / r1n, gg = A * Math.sqrt(yz / mu), gdot = 1 - yz / r2n;
    return { v1: mul(sub(r2, mul(r1, f)), 1 / gg), v2: mul(sub(mul(r2, gdot), r1), 1 / gg) };
  };
  const out: Arc[] = [];
  // No whole revolution: time rises with z on (zLow, 4π²); zLow is where y turns positive.
  let lo = -4 * Math.PI ** 2, hi = 4 * Math.PI ** 2 - 1e-6;
  while (y(lo) < 0 && lo < hi) lo += 0.05;
  if (tof(lo) < dt && tof(hi) > dt) { const s = solve(lo, hi, true); if (s) out.push({ ...s, revs: 0 }); }
  // N revolutions: z in ((2πN)², (2π(N+1))²), where the time falls to a least value then rises again.
  for (let N = 1; N <= maxRevs; N++) {
    const a = (2 * Math.PI * N) ** 2 + 1e-6, b = (2 * Math.PI * (N + 1)) ** 2 - 1e-6;
    let p = a, q = b;
    const g = (Math.sqrt(5) - 1) / 2;
    for (let k = 0; k < 45; k++) {
      const c = q - g * (q - p), d = p + g * (q - p);
      const tc = tof(c), td = tof(d);
      if ((Number.isNaN(tc) ? Infinity : tc) < (Number.isNaN(td) ? Infinity : td)) q = d; else p = c;
    }
    const zMin = (p + q) / 2, tMin = tof(zMin);
    if (!(tMin < dt)) continue;
    const s1 = solve(a, zMin, false), s2 = solve(zMin, b, true);
    if (s1) out.push({ ...s1, revs: N });
    if (s2) out.push({ ...s2, revs: N });
  }
  return out;
}

// ---------- the flyby ----------

/**
 * A flyby of a planet: in at v∞ `vin`, out at v∞ `vout` (vectors relative to the planet). Unpowered,
 * it turns the velocity without changing its size, by more the closer it passes. Powered, a burn at
 * closest approach makes up a difference in size. Where it can't turn far enough even at the closest
 * safe pass, a burn turns the rest (dear, as it should be). Returns the Δv and the closest approach.
 */
export function flyby(vin: V3, vout: V3, mu: number, rpMin: number): { dv: number; rp: number } {
  const a = norm(vin), b = norm(vout);
  const delta = Math.acos(Math.max(-1, Math.min(1, dot(vin, vout) / (a * b))));
  // Total turn of a passage at rp: half of it on the way in, half on the way out.
  const turn = (rp: number) => Math.asin(1 / (1 + (rp * a * a) / mu)) + Math.asin(1 / (1 + (rp * b * b) / mu));
  const burn = (rp: number) => Math.abs(Math.sqrt(b * b + (2 * mu) / rp) - Math.sqrt(a * a + (2 * mu) / rp));
  if (turn(rpMin) < delta) return { dv: burn(rpMin) + 2 * b * Math.sin((delta - turn(rpMin)) / 2), rp: rpMin };
  let lo = rpMin, hi = rpMin;
  while (turn(hi) > delta && hi < 1e12) hi *= 2;
  for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (turn(m) > delta) lo = m; else hi = m; }
  const rp = (lo + hi) / 2;
  return { dv: burn(rp), rp };
}

// ---------- a whole sequence ----------

export interface Body { id: Id; mu: number; radius: number; rpMin: number }
export const planet = (id: Id, minAltKm: number): Body => ({ id, mu: PHYS[id].mu, radius: PHYS[id].radius_km, rpMin: PHYS[id].radius_km + minAltKm });

/** How the trip starts and ends: v∞ itself (a launch's excess speed, as the benchmarks count it), or a burn from or into an orbit. */
export type End = { kind: 'vinf' } | { kind: 'orbit'; rp: number; e: number } | { kind: 'none' } | { kind: 'burn'; burn: (vinf: number) => number };
const endBurn = (end: End, vinf: number, mu: number) => {
  if (end.kind === 'none') return 0;
  if (end.kind === 'burn') return end.burn(vinf);
  if (end.kind === 'vinf') return vinf;
  // From or into an orbit of periapsis rp and eccentricity e: the burn at periapsis.
  return Math.sqrt(vinf * vinf + (2 * mu) / end.rp) - Math.sqrt((mu * (1 + end.e)) / end.rp);
};

export interface Encounter { body: Id; jd: number; vinfIn?: number; vinfOut?: number; dv: number; rp?: number }
export interface Trip { total: number; encounters: Encounter[]; legs: { tofD: number; revs: number }[]; launchVinf: number; arrivalVinf: number }

/**
 * The cost of a sequence of encounters on given dates: launch at t0 (Julian day), then legs of the
 * given lengths in days. Each leg may take any of its Lambert arcs (up to maxRevs whole revolutions);
 * the cheapest combination is found by dynamic programming, since each flyby's cost depends only on
 * the arcs either side of it.
 */
export function tripCost(seq: Body[], t0: number, tofs: number[], depart: End, arrive: End, maxRevs = 1): Trip | null {
  const jds = [t0];
  for (const t of tofs) jds.push(jds[jds.length - 1] + t);
  const st = seq.map((b, i) => planetState(b.id, jds[i]));
  if (st.some(s => !s)) return null;
  const arcs = tofs.map((t, i) => lambertAll(st[i]!.r, st[i + 1]!.r, t * DAY_S, maxRevs));
  if (arcs.some(a => a.length === 0)) return null;
  // DP over the arcs: best[i][k] = cheapest cost up to the start of leg i taking its arc k.
  const n = tofs.length;
  let best = arcs[0].map(a => ({ cost: endBurn(depart, norm(sub(a.v1, st[0]!.v)), seq[0].mu), path: [a] as Arc[] }));
  for (let i = 1; i < n; i++) {
    const p = seq[i], v = st[i]!.v;
    best = arcs[i].map(a => {
      let b = { cost: Infinity, path: [] as Arc[] };
      for (const prev of best) {
        const fb = flyby(sub(prev.path[prev.path.length - 1].v2, v), sub(a.v1, v), p.mu, p.rpMin);
        const c = prev.cost + fb.dv;
        if (c < b.cost) b = { cost: c, path: [...prev.path, a] };
      }
      return b;
    });
  }
  const last = seq[n], vEnd = st[n]!.v;
  let win: { cost: number; path: Arc[] } | null = null;
  for (const b of best) {
    const c = b.cost + endBurn(arrive, norm(sub(b.path[n - 1].v2, vEnd)), last.mu);
    if (!win || c < win.cost) win = { cost: c, path: b.path };
  }
  if (!win || !isFinite(win.cost)) return null;
  // Lay out the encounters for the report.
  const path = win.path;
  const enc: Encounter[] = seq.map((b, i) => {
    const v = st[i]!.v;
    const vin = i > 0 ? sub(path[i - 1].v2, v) : undefined, vout = i < n ? sub(path[i].v1, v) : undefined;
    let dv = 0, rp: number | undefined;
    if (i === 0) dv = endBurn(depart, norm(vout!), b.mu);
    else if (i === n) dv = endBurn(arrive, norm(vin!), b.mu);
    else { const fb = flyby(vin!, vout!, b.mu, b.rpMin); dv = fb.dv; rp = fb.rp; }
    return { body: b.id, jd: jds[i], vinfIn: vin && norm(vin), vinfOut: vout && norm(vout), dv, rp };
  });
  return { total: win.cost, encounters: enc, legs: tofs.map((t, i) => ({ tofD: t, revs: path[i].revs })), launchVinf: norm(sub(path[0].v1, st[0]!.v)), arrivalVinf: norm(sub(path[n - 1].v2, vEnd)) };
}

// ---------- the search: differential evolution, then a local polish ----------

export interface Bounds { t0: [number, number]; tofs: [number, number][] }

function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }

/** Searches launch date and leg lengths for the cheapest trip: differential evolution, then Nelder–Mead from the best. */
export function search(seq: Body[], bounds: Bounds, depart: End, arrive: End, o: { pop?: number; gens?: number; seed?: number; maxRevs?: number; maxDays?: number } = {}): { trip: Trip; x: number[]; evals: number } | null {
  const lo = [bounds.t0[0], ...bounds.tofs.map(b => b[0])], hi = [bounds.t0[1], ...bounds.tofs.map(b => b[1])];
  const D = lo.length, NP = o.pop ?? 20 * D, G = o.gens ?? 400, rand = rng(o.seed ?? 1);
  let evals = 0;
  const f = (x: number[]) => {
    evals++;
    const t = tripCost(seq, x[0], x.slice(1), depart, arrive, o.maxRevs ?? 1);
    if (!t) return 1e9;
    const days = x.slice(1).reduce((a, b) => a + b, 0);
    return t.total + (o.maxDays && days > o.maxDays ? (days - o.maxDays) * 0.01 : 0);
  };
  const clamp = (x: number[]) => x.map((v, i) => Math.min(hi[i], Math.max(lo[i], v)));
  let pop = Array.from({ length: NP }, () => lo.map((l, i) => l + rand() * (hi[i] - l)));
  let fit = pop.map(f);
  for (let g = 0; g < G; g++) {
    for (let i = 0; i < NP; i++) {
      let a, b, c; do a = Math.floor(rand() * NP); while (a === i); do b = Math.floor(rand() * NP); while (b === i || b === a); do c = Math.floor(rand() * NP); while (c === i || c === a || c === b);
      const F = 0.5 + 0.3 * rand(), CR = 0.9, jr = Math.floor(rand() * D);
      const trial = clamp(pop[i].map((v, j) => (rand() < CR || j === jr ? pop[a][j] + F * (pop[b][j] - pop[c][j]) : v)));
      const ft = f(trial);
      if (ft <= fit[i]) { pop[i] = trial; fit[i] = ft; }
    }
  }
  let bi = fit.indexOf(Math.min(...fit));
  // Nelder–Mead polish.
  let simplex = [pop[bi], ...lo.map((_, j) => { const x = pop[bi].slice(); x[j] += (hi[j] - lo[j]) * 0.01; return clamp(x); })];
  let fs = simplex.map(f);
  for (let k = 0; k < 2000; k++) {
    const order = fs.map((_, i) => i).sort((p, q) => fs[p] - fs[q]);
    simplex = order.map(i => simplex[i]); fs = order.map(i => fs[i]);
    const cen = simplex.slice(0, D).reduce((acc, x) => acc.map((v, j) => v + x[j] / D), new Array(D).fill(0));
    const worst = simplex[D];
    const refl = clamp(cen.map((v, j) => v + (v - worst[j]))), fr = f(refl);
    if (fr < fs[0]) { const ex = clamp(cen.map((v, j) => v + 2 * (v - worst[j]))), fe = f(ex); if (fe < fr) { simplex[D] = ex; fs[D] = fe; } else { simplex[D] = refl; fs[D] = fr; } }
    else if (fr < fs[D - 1]) { simplex[D] = refl; fs[D] = fr; }
    else {
      const con = clamp(cen.map((v, j) => v + 0.5 * (worst[j] - v))), fc = f(con);
      if (fc < fs[D]) { simplex[D] = con; fs[D] = fc; }
      else for (let i = 1; i <= D; i++) { simplex[i] = clamp(simplex[i].map((v, j) => simplex[0][j] + 0.5 * (v - simplex[0][j]))); fs[i] = f(simplex[i]); }
    }
  }
  bi = fs.indexOf(Math.min(...fs));
  const x = simplex[bi];
  const trip = tripCost(seq, x[0], x.slice(1), depart, arrive, o.maxRevs ?? 1);
  return trip ? { trip, x, evals } : null;
}
