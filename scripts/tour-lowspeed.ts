// Moon tours at low arrival speeds (1–3 km/s, as from Jupiter to Saturn or back), against what the
// surrogate formula predicts from the 3–9 km/s sweep (anchor at 5 km/s, the capture-burn shift).
// Run: npx tsx scripts/tour-lowspeed.ts  → reports/tour-lowspeed.json

import { readFileSync, writeFileSync } from 'node:fs';
import type { World } from '../src/data/schema';
import { burnForExcess, orbitRadiusKm, PARKING_ALT_KM, PHYS } from '../src/model/l1';
import { bestTours, tourMoon } from '../src/model/tour';
import { moonEnds } from '../src/planner/flybys';

const w = JSON.parse(readFileSync('scenarios/starter/world.json', 'utf8')) as World;
const CFG = {
  jupiter: { tourMoons: ['europa', 'ganymede', 'callisto'], targets: ['europa', 'ganymede', 'callisto'], capRp: [6, 10, 14, 20], capRa: [60, 120, 200], minRp: 5, sweep: 'reports/tour-windows.json' },
  saturn: { tourMoons: ['enceladus', 'tethys', 'dione', 'rhea', 'titan', 'iapetus'], targets: ['enceladus', 'titan', 'iapetus'], capRp: [3, 6, 10, 20], capRa: [60, 120, 200], minRp: 3, sweep: 'reports/tour-windows-saturn.json' },
} as const;
const budgets = [120, 240, 365, 730];
const speeds = [1, 1.5, 2, 2.5, 3];
const out: { planet: string; moon: string; vinf: number; budget: number | string; dv: number; spread: number; predicted?: number }[] = [];
const r2 = (x: number) => Math.round(x * 100) / 100;

for (const [planet, cfg] of Object.entries(CFG)) {
  const mu = PHYS[planet].mu, R = PHYS[planet].radius_km;
  const moons = cfg.tourMoons.map(id => tourMoon(id, orbitRadiusKm(w.bodies.find(b => b.id === id)!)!, PHYS[id].mu, PHYS[id].radius_km, mu, id === 'titan' ? 1000 : undefined));
  const sweep = JSON.parse(readFileSync(cfg.sweep, 'utf8')).sweep as { moon: string; vinf: number; budget: number | string; dv: number }[];
  // The capture-burn shift, fitted as in the science document: the capture periapsis that makes the sweep's tours a constant above the capture burn.
  const joi = (v: number, rp: number) => Math.sqrt(v * v + (2 * mu) / (rp * R));
  for (const target of cfg.targets) {
    for (const b of budgets) {
      const pts = sweep.filter(s => s.moon === target && s.budget === b);
      let best = { err: Infinity, rp: 0, c: 0 };
      for (const rp of cfg.capRp) {
        const cs = pts.map(p => p.dv - joi(p.vinf, rp)).sort((x, y) => x - y), c = cs[cs.length >> 1];
        const err = Math.max(...cs.map(x => Math.abs(x - c)));
        if (err < best.err) best = { err, rp, c };
      }
      const t0 = performance.now();
      for (const v of speeds) {
        const runs = [0, 83, 167, 251, 331].map(d => bestTours(v, { muP: mu, RP: R, moons, target, lowAltKm: PARKING_ALT_KM[`${target}_orbit`] ?? 100, capRp: [...cfg.capRp], capRa: [...cfg.capRa], minRp: cfg.minRp,
          budgetsD: [b], phase0: Object.fromEntries(moons.map(m => [m.id, (m.n * d * 86400) % (2 * Math.PI)])), beam: 600, depth: 18 })[0].dv).filter(Number.isFinite).sort((x, y) => x - y);
        out.push({ planet, moon: target, vinf: v, budget: b, dv: r2(runs[runs.length >> 1]), spread: r2(runs[runs.length - 1] - runs[0]), predicted: r2(best.c + joi(v, best.rp)) });
      }
      process.stdout.write(`${target} ${b} d: ${((performance.now() - t0) / 1000).toFixed(0)} s\n`);
    }
    for (const v of speeds) {
      out.push({ planet, moon: target, vinf: v, budget: 'direct', dv: r2(burnForExcess(w, `${target}_orbit`, v).dv!), spread: 0 });
      out.push({ planet, moon: target, vinf: v, budget: 'single pass', dv: r2(moonEnds(w, 'leo', `${target}_orbit`).in(v).dv), spread: 0 });
    }
  }
}
writeFileSync('reports/tour-lowspeed.json', JSON.stringify(out, null, 1));
for (const o of out.filter(x => typeof x.budget === 'number')) console.log(`${o.moon} ${o.budget} v∞ ${o.vinf}: tour ${o.dv} (±${o.spread}) predicted ${o.predicted} → off by ${r2(o.dv - o.predicted!)}`);
