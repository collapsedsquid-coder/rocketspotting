// The CR3BP experiment: Earth–Moon Lagrange points, Lyapunov orbits round L1 and L2, their
// manifolds and the L1↔L2 connection, and point-to-point transfers to the L-points, each timed,
// against the stored edges in the starter. Run: npx tsx scripts/cr3bp-spike.ts

import { readFileSync } from 'node:fs';
import { PHYS, PARKING_ALT_KM } from '../src/model/l1';
import { bestPointTransfer, cr3bp, days, jacobi, kms, lagrangePoints, lyapunovAtC, lyapunovFamily, manifold, stability, type ManifoldPoint } from '../src/model/cr3bp';

const now = () => performance.now();
const ms = (t0: number) => `${(now() - t0).toFixed(0)} ms`;
const f = (x: number, d = 2) => x.toFixed(d);

const sys = cr3bp(PHYS.earth.mu, PHYS.luna.mu, 384400);
const { mu } = sys;
const moonR = PHYS.luna.radius_km / sys.L, earthR = PHYS.earth.radius_km / sys.L;
const crash = (y: number[]) => Math.hypot(y[0] - 1 + mu, y[1]) < moonR || Math.hypot(y[0] + mu, y[1]) < earthR;

console.log(`Earth–Moon: μ = ${mu.toFixed(6)}, time unit ${f(days(sys, 1), 3)} d, speed unit ${f(sys.V, 4)} km/s\n`);

// ---- Lagrange points
let t0 = now();
const lp = lagrangePoints(mu);
const tLp = ms(t0);
for (const k of ['L1', 'L2', 'L3', 'L4', 'L5'] as const) {
  const [x, y] = lp[k];
  const fromMoon = Math.hypot(x - 1 + mu, y) * sys.L;
  console.log(`${k}: (${f(x, 5)}, ${f(y, 5)}), ${Math.round(fromMoon).toLocaleString()} km from the Moon, C = ${f(jacobi(mu, [x, y, 0, 0]), 5)}`);
}
console.log(`  (found in ${tLp})\n`);

// ---- Lyapunov families
t0 = now();
const amps = Array.from({ length: 60 }, (_, i) => 0.002 + i * 0.0025);
const fam1 = lyapunovFamily(mu, 1, amps), fam2 = lyapunovFamily(mu, 2, amps);
console.log(`Lyapunov families: ${fam1.length} orbits round L1, ${fam2.length} round L2, in ${ms(t0)}`);
for (const [name, fam] of [['L1', fam1], ['L2', fam2]] as const) {
  for (const o of fam.filter((_, i) => i % 12 === 0)) {
    const st = stability(mu, o);
    const efold = days(sys, o.T) / Math.log(st.lambdaU);
    console.log(`  ${name}: reaches ${Math.round(o.ax * sys.L).toLocaleString()} km from the point · period ${f(days(sys, o.T), 1)} d · C ${f(o.C, 4)} · λ ${st.lambdaU.toFixed(0)} · an error grows e-fold every ${f(efold, 1)} d`);
  }
}
console.log('');

// ---- L1 → L2 through the manifolds, at a few energies
const moonX = 1 - mu;
for (const C of [3.17, 3.16, 3.15, 3.13]) {
  t0 = now();
  const o1 = lyapunovAtC(mu, 1, C, fam1), o2 = lyapunovAtC(mu, 2, C, fam2);
  if (!o1 || !o2) { console.log(`C ${C}: no orbit pair`); continue; }
  const s1 = stability(mu, o1), s2 = stability(mu, o2);
  const d = 50 / sys.L, ev = (_t: number, y: number[]) => y[0] - moonX, ab = (_t: number, y: number[]) => crash(y) || Math.hypot(y[0], y[1]) > 2;
  const wu = manifold(mu, o1, s1, 'unstable', 1, 200, d, ev, 12, ab);
  const ws = manifold(mu, o2, s2, 'stable', -1, 200, d, ev, 12, ab);
  // Match the two on the section through the Moon: same side, same height; the Δv is the velocity gap there.
  let best = { dv: Infinity, t: 0, y: 0 };
  for (const half of [1, -1]) {
    const A = wu.filter(p => Math.sign(p.y[1]) === half), B = ws.filter(p => Math.sign(p.y[1]) === half);
    for (const a of A) for (let j = 0; j < B.length; j++) {
      const b = B[j], c = B[(j + 1) % B.length];
      if (!c || Math.sign(c.y[1]) !== half) continue;
      const lo = Math.min(b.y[1], c.y[1]), hi = Math.max(b.y[1], c.y[1]);
      if (a.y[1] < lo || a.y[1] > hi || hi - lo > 0.05) continue;
      const k = hi === lo ? 0 : (a.y[1] - b.y[1]) / (c.y[1] - b.y[1]);
      const vx = b.y[2] + k * (c.y[2] - b.y[2]), vy = b.y[3] + k * (c.y[3] - b.y[3]), tt = b.t + k * (c.t - b.t);
      const dv = Math.hypot(a.y[2] - vx, a.y[3] - vy);
      if (dv < best.dv) best = { dv, t: a.t + tt, y: a.y[1] };
    }
  }
  console.log(`C ${C}: L1 orbit ${Math.round(o1.ax * sys.L).toLocaleString()} km, L2 orbit ${Math.round(o2.ax * sys.L).toLocaleString()} km · ${wu.length} + ${ws.length} manifold paths reach the Moon's section · `
    + (isFinite(best.dv) ? `best L1→L2: Δv ${f(kms(sys, best.dv) * 1000, 0)} m/s, ${f(days(sys, best.t), 1)} d coasting, crossing ${Math.round(best.y * sys.L).toLocaleString()} km from the Moon` : 'no match')
    + ` · ${ms(t0)}`);
}
console.log('');

// ---- point to point, from LEO and LLO
const world = JSON.parse(readFileSync('scenarios/starter/world.json', 'utf8')) as { edges: { from: string; to: string; variants: { dv_kms?: number; time_d?: number }[] }[] };
const stored = (a: string, b: string) => { const e = world.edges.find(x => x.from === a && x.to === b); return e ? `${e.variants[0].dv_kms} km/s, ${e.variants[0].time_d} d` : 'none'; };
const leo = { body: 1 as const, radius: (PHYS.earth.radius_km + PARKING_ALT_KM.leo) / sys.L };
const llo = { body: 2 as const, radius: (PHYS.luna.radius_km + PARKING_ALT_KM.llo) / sys.L };
const D = (d: number) => d / days(sys, 1); // days to time units
const runs: { from: string; to: keyof typeof lp; dep: typeof leo | typeof llo; v: [number, number] }[] = [
  { from: 'leo', to: 'L1', dep: leo, v: [10.5, 11.1] },
  { from: 'leo', to: 'L2', dep: leo, v: [10.5, 11.1] },
  { from: 'leo', to: 'L4', dep: leo, v: [10.5, 11.1] },
  { from: 'llo', to: 'L1', dep: llo, v: [2.0, 2.8] },
  { from: 'llo', to: 'L2', dep: llo, v: [2.0, 2.8] },
  { from: 'llo', to: 'L4', dep: llo, v: [2.0, 3.0] },
];
for (const r of runs) {
  const node = `luna_${r.to.toLowerCase()}`;
  console.log(`${r.from} → ${r.to} (stored: ${stored(r.from, node)})`);
  for (const lim of [3, 5, 8, 15]) {
    t0 = now();
    const tr = bestPointTransfer(mu, r.dep, lp[r.to], [r.v[0] / sys.V, r.v[1] / sys.V], D(lim), crash);
    console.log(`  within ${lim} d: ` + (tr
      ? `Δv ${f(kms(sys, tr.dvDepart + tr.dvArrive))} km/s (${f(kms(sys, tr.dvDepart))} leaving + ${f(kms(sys, tr.dvArrive))} stopping), ${f(days(sys, tr.tof), 1)} d`
      : 'not found') + ` · ${ms(t0)}`);
  }
}
