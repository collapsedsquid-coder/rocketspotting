// Moon tours at Jupiter: for Callisto and Ganymede as targets, a few arrival speeds, and many start
// days (where the moons are at capture), the best tour within each time budget, as median and spread,
// against the game's direct arrival. Run: npx tsx scripts/tour-spike.ts

import { readFileSync } from 'node:fs';
import { burnForExcess, orbitRadiusKm, PHYS, PARKING_ALT_KM } from '../src/model/l1';
import { bestTours, tourMoon } from '../src/model/tour';
import { moonEnds } from '../src/planner/flybys';
import type { World } from '../src/data/schema';

const w = JSON.parse(readFileSync('scenarios/starter/world.json', 'utf8')) as World;
const muJ = PHYS.jupiter.mu, RJ = PHYS.jupiter.radius_km;
const moon = (id: string) => tourMoon(id, orbitRadiusKm(w.bodies.find(b => b.id === id)!)!, PHYS[id].mu, PHYS[id].radius_km, muJ);
const moons = ['europa', 'ganymede', 'callisto'].map(moon);
const budgets = [120, 240, 365, 730];
const SAMPLES = Number(process.env.SAMPLES ?? 20);
const pct = (xs: number[], p: number) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))] : NaN; };
const f = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '—');

for (const target of ['callisto', 'ganymede']) {
  for (const vinf of [5.5, 6.5]) {
    const t0 = performance.now();
    const game = burnForExcess(w, `${target}_orbit`, vinf).dv!;
    const pass = moonEnds(w, 'leo', `${target}_orbit`).in(vinf); // the optimizer's single moon pass on the way in, as now
    const runs = Array.from({ length: SAMPLES }, (_, i) => {
      const startDay = (i * 37.3) % 400; // spread over a year or so of moon arrangements
      const phase0 = Object.fromEntries(moons.map(m => [m.id, (m.n * startDay * 86400) % (2 * Math.PI)]));
      return bestTours(vinf, { muP: muJ, RP: RJ, moons, target, lowAltKm: PARKING_ALT_KM[`${target}_orbit`] ?? 100,
        capRp: [6, 10, 14, 20], capRa: [60, 120, 200], budgetsD: budgets, phase0, beam: Number(process.env.BEAM ?? 300), depth: Number(process.env.DEPTH ?? 14) });
    });
    console.log(`\n${target}, arriving at Jupiter at v∞ ${vinf} km/s — the game's direct arrival into low ${target} orbit: ${f(game)} km/s; with the optimizer's single moon pass (${pass.moon}): ${f(pass.dv)} km/s (${SAMPLES} start days, ${((performance.now() - t0) / 1000).toFixed(1)} s)`);
    budgets.forEach((b, k) => {
      const dvs = runs.map(r => r[k].dv), days = runs.map(r => r[k].days);
      const med = pct(dvs, 0.5);
      console.log(`  within ${b} d: median ${f(med)} km/s (10–90%: ${f(pct(dvs, 0.1))}–${f(pct(dvs, 0.9))}), saves ${f(game - med)} on direct, ${f(pass.dv - med)} on the single pass · median ${f(pct(days, 0.5), 0)} d`);
    });
    const ex = runs[0][budgets.length - 1];
    console.log(`  e.g. (first start day, ${budgets[budgets.length - 1]} d): capture ${f(ex.capture)} + trims ${f(ex.trims)} + into low orbit ${f(ex.final)} = ${f(ex.dv)} km/s, ${f(ex.days, 0)} d: ${ex.path.join(' → ')}`);
  }
}
