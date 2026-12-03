// Partial aerocapture at Earth, coming home from Jupiter (Low Callisto orbit) or Uranus (Low Titania
// orbit). One pass through the upper atmosphere sheds just enough speed to be caught on a long ellipse:
// its high point out at the Moon (then a burn into low lunar orbit), or lower (then burns down to LEO).
//
// 1. Arrival speeds at Earth: Lambert on real orbits (level 2), 20 windows, a few trip-time budgets,
//    each window's cheapest trip when the arrival costs nothing (the aeroshell takes it).
// 2. The pass: 2-D, drag only (no lift), a piecewise-exponential standard atmosphere, Earth's rotation
//    ignored. For each entry speed, the band of entry angles that ends on the target ellipse (stated
//    as vacuum periapsis altitude, the usual way), peak deceleration and convective heating.
// 3. The burns left, closed form.
// Run: npx tsx scripts/earth-aero.ts

import { readFileSync, writeFileSync } from 'node:fs';
import type { Edge, World } from '../src/data/schema';
import { julianDay, transfer } from '../src/model/l2';
import { PARKING_ALT_KM, PHYS } from '../src/model/l1';

const w = JSON.parse(readFileSync('scenarios/starter/world.json', 'utf8')) as World;
const epochJd = julianDay(w.epoch ?? '2087-03-01');
const r2 = (x: number) => Math.round(x * 100) / 100;
const E = PHYS.earth, M = PHYS.luna;
const R_E = 6378.1, EI = 120, rEI = R_E + EI; // entry interface, km
const vEsc = (r: number) => Math.sqrt((2 * E.mu) / r);
const vEntry = (vinf: number) => Math.sqrt(vinf * vinf + vEsc(rEI) ** 2);
const R_MOON = 384400, V_MOON = Math.sqrt(E.mu / R_MOON);
const R_LEO = R_E + PARKING_ALT_KM.leo, R_LLO = M.radius_km + PARKING_ALT_KM.llo;

// ---------- 1. arrival speeds over 20 windows ----------
const free = { id: 'x', time_d: 0, flyby: true }; // arrival costs nothing: the cheapest trip for an aeroshell
const edge = (from: string) => ({ id: `${from}-leo`, from, to: 'leo', kind: 'interplanetary', variants: [free] }) as unknown as Edge;
const sources = [
  { name: 'Jupiter', from: 'callisto_orbit', synodic: 398.9, budgets: [3.5, 2, 1.5], tofs: [300, 1300, 20] },
  { name: 'Uranus', from: 'titania_orbit', synodic: 369.7, budgets: [17, 10, 7], tofs: [1500, 6300, 100] },
];
const windows: { source: string; budgetYr: number; window: number; departDay: number; years: number; vinf: number; ve: number; dep: number }[] = [];
for (const S of sources) {
  const t0 = performance.now();
  for (const budget of S.budgets) {
    for (let k = 0; k < 20; k++) {
      let best: { day: number; tof: number; vinf: number; cost: number; dep: number } | undefined;
      for (let day = k * S.synodic; day < (k + 1) * S.synodic; day += 6) {
        for (let tof = S.tofs[0]; tof <= Math.min(S.tofs[1], budget * 365.25); tof += S.tofs[2]) {
          const t = transfer(w, edge(S.from), free as never, epochJd, day, tof);
          if (!t) continue;
          if (!best || t.cost < best.cost) best = { day, tof, vinf: t.vinf2, cost: t.cost, dep: t.dep + t.midKms };
        }
      }
      if (best) windows.push({ source: S.name, budgetYr: budget, window: k + 1, departDay: best.day, years: r2(best.tof / 365.25), vinf: r2(best.vinf), ve: r2(vEntry(best.vinf)), dep: r2(best.dep) });
    }
  }
  console.log(`${S.name}: ${Math.round(performance.now() - t0)} ms`);
}
const summary = sources.flatMap(S => S.budgets.map(b => {
  const xs = windows.filter(x => x.source === S.name && x.budgetYr === b), v = xs.map(x => x.vinf).sort((a, c) => a - c), ve = xs.map(x => x.ve).sort((a, c) => a - c);
  const yrs = xs.map(x => x.years).sort((a, c) => a - c), dep = xs.map(x => x.dep).sort((a, c) => a - c);
  return { source: S.name, budgetYr: b, vinfMedian: v[10], vinfRange: `${v[0]}–${v[v.length - 1]}`, entryMedian: ve[10], entryRange: `${ve[0]}–${ve[ve.length - 1]}`, yearsMedian: yrs[10], departMedian: dep[10] };
}));
console.table(summary);

// ---------- 2. the pass ----------
// US Standard Atmosphere 1976, km → kg/m³, interpolated log-linearly.
const ATM: [number, number][] = [[0, 1.225], [10, 4.135e-1], [20, 8.891e-2], [30, 1.841e-2], [40, 3.996e-3], [50, 1.027e-3], [60, 3.097e-4], [70, 8.283e-5],
  [80, 1.846e-5], [90, 3.416e-6], [100, 5.604e-7], [110, 9.708e-8], [120, 2.222e-8], [130, 8.152e-9], [140, 3.831e-9], [150, 2.076e-9]];
const rho = (h: number) => {
  if (h >= ATM[ATM.length - 1][0]) return 0;
  if (h <= 0) return ATM[0][1];
  const i = ATM.findIndex(([a]) => a > h) - 1, [h0, r0] = ATM[i], [h1, r1] = ATM[i + 1];
  return r0 * Math.exp(Math.log(r1 / r0) * (h - h0) / (h1 - h0));
};
const BETA = 300; // kg/m², ballistic coefficient: a large blunt aeroshell (Apollo's was about 400)
const RN = 1; // m, nose radius for the heating estimate

interface Pass { crash: boolean; escape: boolean; raKm: number; vExit: number; peakG: number; peakQ: number; loadJ: number; minAlt: number }
/** One pass from the entry interface at speed ve (km/s), flight-path angle gamma (deg, negative down). RK4. */
function pass(ve: number, gammaDeg: number, beta = BETA, rn = RN, lift = 0): Pass {
  const mu = E.mu * 1e9, R = R_E * 1e3, g = gammaDeg * Math.PI / 180;
  let s = [rEI * 1e3, 0, ve * 1e3 * Math.sin(g), ve * 1e3 * Math.cos(g)];
  let peakA = 0, peakQ = 0, load = 0, minAlt = Infinity;
  const f = (y: number[]) => {
    const r = Math.hypot(y[0], y[1]), v = Math.hypot(y[2], y[3]), d = 0.5 * rho((r - R) / 1e3) * v * v / beta;
    // Lift (lift = L/D, positive up, negative down): across the velocity, towards (or away from) space.
    let nx = -y[3] / v, ny = y[2] / v; if (nx * y[0] + ny * y[1] < 0) { nx = -nx; ny = -ny; }
    return [y[2], y[3], -mu * y[0] / r ** 3 - d * y[2] / v + lift * d * nx, -mu * y[1] / r ** 3 - d * y[3] / v + lift * d * ny];
  };
  for (let t = 0; t < 4000;) {
    const r = Math.hypot(s[0], s[1]), alt = (r - R) / 1e3, v = Math.hypot(s[2], s[3]);
    if (alt < 20) return { crash: true, escape: false, raKm: -Infinity, vExit: 0, peakG: peakA / 9.80665, peakQ, loadJ: load, minAlt: alt };
    minAlt = Math.min(minAlt, alt);
    const p = rho(alt), a = 0.5 * p * v * v / beta, q = 1.7415e-4 * Math.sqrt(p / rn) * v ** 3; // Sutton–Graves, W/m²
    peakA = Math.max(peakA, a); peakQ = Math.max(peakQ, q);
    const dt = p > 0 ? 0.05 : 2;
    const k1 = f(s), k2 = f(s.map((x, i) => x + dt / 2 * k1[i])), k3 = f(s.map((x, i) => x + dt / 2 * k2[i])), k4 = f(s.map((x, i) => x + dt * k3[i]));
    s = s.map((x, i) => x + dt / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
    load += q * dt; t += dt;
    if (t > 5 && alt > EI && s[0] * s[2] + s[1] * s[3] > 0) {
      const rr = Math.hypot(s[0], s[1]), vv = Math.hypot(s[2], s[3]), eps = vv * vv / 2 - mu / rr;
      if (eps >= 0) return { crash: false, escape: true, raKm: Infinity, vExit: vv / 1e3, peakG: peakA / 9.80665, peakQ, loadJ: load, minAlt };
      const aa = -mu / (2 * eps), h = s[0] * s[3] - s[1] * s[2], e = Math.sqrt(Math.max(0, 1 + 2 * eps * h * h / (mu * mu)));
      return { crash: false, escape: false, raKm: aa * (1 + e) / 1e3, vExit: vv / 1e3, peakG: peakA / 9.80665, peakQ, loadJ: load, minAlt };
    }
  }
  return { crash: true, escape: false, raKm: -Infinity, vExit: 0, peakG: peakA / 9.80665, peakQ, loadJ: load, minAlt };
}
/** Periapsis altitude with no air (km): how entry corridors are usually stated. */
const vacuumPeri = (ve: number, gammaDeg: number) => { const g = gammaDeg * Math.PI / 180, h = rEI * ve * Math.cos(g), eps = ve * ve / 2 - E.mu / rEI, e = Math.sqrt(1 + 2 * eps * h * h / (E.mu * E.mu)); return h * h / E.mu / (1 + e) - R_E; };
/** The entry angle whose exit apogee is raTarget (km radius): steeper means more drag, so bisect. */
function angleFor(ve: number, raTarget: number, beta = BETA, lift = 0) {
  let lo = -2, hi = -20; // shallow (skips out) .. steep (crashes)
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2, p = pass(ve, m, beta, RN, lift); if (p.raKm > raTarget) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

// Targets: an ellipse out to the Moon (then low lunar orbit), and lower ones (then down to LEO).
const targets = [
  { name: 'Moon (apogee 384,400 km)', ra: R_MOON, band: [300000, 480000] as [number, number] },
  { name: 'apogee at GEO height', ra: R_E + 35786, band: [R_E + 28000, R_E + 45000] as [number, number] },
  { name: 'apogee 5,000 km up', ra: R_E + 5000, band: [R_E + 4000, R_E + 6000] as [number, number] },
];
const corridors: Record<string, unknown>[] = [];
const VES = [11.5, 12, 12.5, 13, 13.5, 14, 14.5, 15, 16, 17, 18];
for (const T of targets) for (const ve of VES) {
  const gHi = angleFor(ve, T.band[1]), gLo = angleFor(ve, T.band[0]), gMid = angleFor(ve, T.ra);
  const p = pass(ve, gMid), pHi = pass(ve, gHi), pLo = pass(ve, gLo);
  if (p.crash || p.escape) { corridors.push({ target: T.name, ve, corridor: 'none' }); continue; }
  corridors.push({ target: T.name, ve, vinf: r2(Math.sqrt(ve * ve - vEsc(rEI) ** 2)), gammaDeg: r2(gMid), corridorKm: `${Math.round(vacuumPeri(ve, gLo))}–${Math.round(vacuumPeri(ve, gHi))}`,
    widthKm: r2(vacuumPeri(ve, gHi) - vacuumPeri(ve, gLo)), widthDeg: r2(gHi - gLo), shedKms: r2(ve - p.vExit), peakG: r2(p.peakG), peakGEdges: `${r2(pHi.peakG)}–${r2(pLo.peakG)}`,
    peakWcm2: Math.round(p.peakQ / 1e4), loadMJm2: r2(p.loadJ / 1e6), minAltKm: Math.round(p.minAlt) });
}
console.table(corridors);
// A guided aeroshell: with lift it can fly out an entry-angle error. The theoretical corridor is from
// the steepest entry that still reaches the target flying full lift up, to the shallowest flying full
// lift down (L/D 0.3, about Apollo's).
const LD = 0.3;
const guided: Record<string, unknown>[] = [];
for (const T of targets.slice(0, 2)) for (const ve of [12, 13, 14, 14.6, 15, 16, 16.2, 17, 18]) {
  const steep = angleFor(ve, T.ra, BETA, LD), shallow = angleFor(ve, T.ra, BETA, -LD);
  const pu = pass(ve, steep, BETA, RN, LD), pd = pass(ve, shallow, BETA, RN, -LD);
  guided.push({ target: T.name, ve, gammaDeg: `${r2(shallow)} to ${r2(steep)}`, widthDeg: r2(shallow - steep), widthKm: Math.round(vacuumPeri(ve, shallow) - vacuumPeri(ve, steep)),
    peakGLiftUp: r2(pu.peakG), peakGLiftDown: r2(pd.peakG), peakWcm2: `${Math.round(pd.peakQ / 1e4)}–${Math.round(pu.peakQ / 1e4)}` });
}
console.table(guided);
// For scale: Stardust's capsule (12.9 km/s at −8.2°, β ≈ 60 kg/m², nose 0.23 m) in the same model.
const sd = pass(12.9, -8.2, 60, 0.2286);
const stardust = { peakG: r2(sd.peakG), peakWcm2: Math.round(sd.peakQ / 1e4), loadMJm2: r2(sd.loadJ / 1e6), crashed: sd.crash };
console.log('Stardust in this model:', stardust);

// ---------- 3. the burns left ----------
// To the Moon: the ship rises to apogee (it left the atmosphere just past perigee, so its perigee is
// still in the air, which no longer matters) and meets the Moon there, coplanar and moving the same way;
// one burn into low lunar orbit. Its speed at apogee is small, so it meets the Moon at nearly the
// Moon's own speed.
const peri = R_E + 60; // where the pass leaves the perigee, roughly
const vApo = (rp: number, ra: number) => Math.sqrt(E.mu * (2 / ra - 2 / (rp + ra)));
const vPer = (rp: number, ra: number) => Math.sqrt(E.mu * (2 / rp - 2 / (rp + ra)));
const uMoon = V_MOON - vApo(peri, R_MOON);
const loi = Math.sqrt(uMoon * uMoon + 2 * M.mu / R_LLO) - Math.sqrt(M.mu / R_LLO);
// Down to LEO: at apogee, raise perigee out of the air to LEO's height; at perigee, circularise.
const toLeo = (ra: number) => { const raise = vApo(R_LEO, ra) - vApo(peri, ra), circ = vPer(R_LEO, ra) - Math.sqrt(E.mu / R_LEO); return { raise: r2(raise), circ: r2(circ), total: r2(raise + circ) }; };
// Apogee trims: the corridor's edges, corrected just after the pass (near perigee, cheap).
const trim = (ra0: number, ra1: number) => Math.abs(vPer(peri, ra1) - vPer(peri, ra0));
const burns = {
  moon: { uAtMoon: r2(uMoon), loi: r2(loi), trimEdges: r2(Math.max(trim(300000, R_MOON), trim(480000, R_MOON))), coastDays: r2(Math.PI * Math.sqrt(((peri + R_MOON) / 2) ** 3 / E.mu) / 86400) },
  leo: targets.slice(1).map(T => ({ target: T.name, ...toLeo(T.ra), coastHours: r2(Math.PI * Math.sqrt(((peri + T.ra) / 2) ** 3 / E.mu) / 3600) })),
};
console.log('burns left:', JSON.stringify(burns, null, 1));
// Compared with a burn: straight into LEO from v∞, and the game's LEO → LLO run on top.
const propLeo = (vinf: number) => Math.sqrt(vinf * vinf + vEsc(R_LEO) ** 2) - Math.sqrt(E.mu / R_LEO);
const sweep = [4, 6, 8, 10, 12, 14].map(v => ({ vinf: v, ve: r2(vEntry(v)), propulsiveLeo: r2(propLeo(v)), aeroToLlo: r2(loi), aeroToLeoGeo: burns.leo[0].total, aeroToLeo5000: burns.leo[1].total }));
console.table(sweep);
writeFileSync('reports/earth-aero.json', JSON.stringify({ windows, summary, corridors, guided, LD, stardust, burns, sweep, BETA, RN, EI }, null, 1));
writeFileSync('reports/earth-aero-windows.csv', 'source,budget_yr,window,years,vinf_kms,entry_kms\n' + windows.map(x => `${x.source},${x.budgetYr},${x.window},${x.years},${x.vinf},${x.ve}`).join('\n') + '\n');
