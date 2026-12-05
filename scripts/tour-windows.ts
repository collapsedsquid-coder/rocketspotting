// Moon tours at Jupiter over the windows after the epoch: for each Earth → Jupiter window (LEO
// departure, level 2), the arrival speed and day at Jupiter, then for Europa, Ganymede and Callisto
// the best tour within each time budget (moons placed as they would be on that arrival day), with
// the game's direct arrival and the single moon pass beside it. Then a sweep over arrival speed, for
// fitting. Writes reports/tour-windows.json and two CSVs for the science document.
// Run: npx tsx scripts/tour-windows.ts   (env WINDOWS, BEAM, DEPTH)

import { readFileSync, writeFileSync } from 'node:fs';
import type { World } from '../src/data/schema';
import { burnForExcess, orbitRadiusKm, PARKING_ALT_KM, PHYS } from '../src/model/l1';
import { liveLeg } from '../src/model/live';
import { bestTours, tourMoon } from '../src/model/tour';
import { moonEnds } from '../src/planner/flybys';

const w = JSON.parse(readFileSync('scenarios/starter/world.json', 'utf8')) as World;
// Each planet: the moons a tour may fly past, the destinations, the capture options and the lowest
// periapsis allowed (planet radii; Jupiter's radiation, Saturn's rings), the node a voyage arrives at.
const PLANETS: Record<string, { tourMoons: string[]; targets: string[]; capRp: number[]; capRa: number[]; minRp: number; arrive: string; realPhases: boolean; out: string }> = {
  jupiter: { tourMoons: ['europa', 'ganymede', 'callisto'], targets: ['europa', 'ganymede', 'callisto'], capRp: [6, 10, 14, 20], capRa: [60, 120, 200], minRp: 5, arrive: 'jupiter_low_orbit', realPhases: false, out: 'tour-windows' },
  saturn: { tourMoons: ['enceladus', 'tethys', 'dione', 'rhea', 'titan', 'iapetus'], targets: ['enceladus', 'titan', 'iapetus'], capRp: [3, 6, 10, 20], capRa: [60, 120, 200], minRp: 3, arrive: 'saturn_orbit', realPhases: true, out: 'tour-windows-saturn' },
};
const PLANET = process.env.PLANET ?? 'jupiter', cfg = PLANETS[PLANET];
const muJ = PHYS[PLANET].mu, RJ = PHYS[PLANET].radius_km;
const moon = (id: string) => tourMoon(id, orbitRadiusKm(w.bodies.find(b => b.id === id)!)!, PHYS[id].mu, PHYS[id].radius_km, muJ, id === 'titan' ? 1000 : undefined); // Titan: passes above its haze
const moons = cfg.tourMoons.map(moon);
const targets = cfg.targets;
const budgets = [120, 240, 365, 730];
const N = Number(process.env.WINDOWS ?? 20), BEAM = Number(process.env.BEAM ?? 600), DEPTH = Number(process.env.DEPTH ?? 18);
// Where the moons are on a day: from the world's phases at the epoch (or from zero, as the first Jupiter run had it).
const phase0 = (id: string) => cfg.realPhases ? (((w.bodies.find(b => b.id === id)?.position as { phase0_deg?: number })?.phase0_deg ?? 0) * Math.PI) / 180 : 0;
const phasesAt = (day: number) => Object.fromEntries(moons.map(m => [m.id, (phase0(m.id) + m.n * day * 86400) % (2 * Math.PI)]));
const tours = (vinf: number, target: string, day: number) => bestTours(vinf, { muP: muJ, RP: RJ, moons, target, lowAltKm: PARKING_ALT_KM[`${target}_orbit`] ?? 100,
  capRp: cfg.capRp, capRa: cfg.capRa, minRp: cfg.minRp, budgetsD: budgets, phase0: phasesAt(day), beam: BEAM, depth: DEPTH });
const r2 = (x: number) => Math.round(x * 100) / 100;

// ---- the windows
const windows: { k: number; departDay: number; arriveDay: number; vinf: number }[] = [];
let day = 0;
for (let k = 0; k < N; k++) {
  const l = liveLeg(w, 'leo', cfg.arrive, day, { low: false });
  if ('unsupported' in l || l.departDay === undefined || l.vinfIn === undefined) break;
  windows.push({ k: k + 1, departDay: Math.round(l.departDay), arriveDay: Math.round(l.departDay + l.tripDays), vinf: r2(l.vinfIn) });
  day = l.departDay + (l.periodD ?? 400) / 2;
}
console.log(`${windows.length} windows; arrival v∞ ${Math.min(...windows.map(x => x.vinf))}–${Math.max(...windows.map(x => x.vinf))} km/s`);

const points: { window: number; moon: string; kind: 'tour' | 'direct' | 'single pass'; budget: number | ''; vinf: number; days: number; dv: number; path: string }[] = [];
const t0 = performance.now();
for (const win of windows) for (const target of targets) {
  const direct = burnForExcess(w, `${target}_orbit`, win.vinf).dv!;
  const pass = moonEnds(w, 'leo', `${target}_orbit`).in(win.vinf);
  points.push({ window: win.k, moon: target, kind: 'direct', budget: '', vinf: win.vinf, days: 0, dv: r2(direct), path: 'capture at the moon' });
  points.push({ window: win.k, moon: target, kind: 'single pass', budget: '', vinf: win.vinf, days: 0, dv: r2(pass.dv), path: `past ${pass.moon ?? 'none'}` });
  const res = tours(win.vinf, target, win.arriveDay);
  for (const r of res) if (Number.isFinite(r.dv)) points.push({ window: win.k, moon: target, kind: 'tour', budget: r.budgetD, vinf: win.vinf, days: Math.round(r.days), dv: r2(r.dv), path: r.path.join(' → ') });
}
console.log(`windows: ${((performance.now() - t0) / 1000).toFixed(0)} s, ${points.length} points`);

// ---- arrival speed sweep: median over five moon arrangements, per target and budget
const sweep: { moon: string; vinf: number; budget: number | string; dv: number; spread: number; days: number }[] = [];
const t1 = performance.now();
for (const target of targets) for (const vinf of [3, 4, 5, 6, 7, 8, 9]) {
  const runs = [0, 83, 167, 251, 331].map(d => tours(vinf, target, d));
  budgets.forEach((b, i) => {
    const dvs = runs.map(r => r[i].dv).filter(Number.isFinite).sort((a, c) => a - c), ds = runs.map(r => r[i].days).filter(Number.isFinite).sort((a, c) => a - c);
    if (dvs.length) sweep.push({ moon: target, vinf, budget: b, dv: r2(dvs[dvs.length >> 1]), spread: r2(dvs[dvs.length - 1] - dvs[0]), days: Math.round(ds[ds.length >> 1]) });
  });
  sweep.push({ moon: target, vinf, budget: 'direct', dv: r2(burnForExcess(w, `${target}_orbit`, vinf).dv!), spread: 0, days: 0 });
  sweep.push({ moon: target, vinf, budget: 'single pass', dv: r2(moonEnds(w, 'leo', `${target}_orbit`).in(vinf).dv), spread: 0, days: 0 });
}
console.log(`sweep: ${((performance.now() - t1) / 1000).toFixed(0)} s`);

writeFileSync(`reports/${cfg.out}.json`, JSON.stringify({ windows, points, sweep, budgets, beam: BEAM, depth: DEPTH }, null, 1));
writeFileSync(`reports/${cfg.out}-points.csv`, 'window,moon,kind,budget,vinf,days,dv\n' + points.map(p => [p.window, p.moon, p.kind, p.budget, p.vinf, p.days, p.dv].join(',')).join('\n') + '\n');
writeFileSync(`reports/${cfg.out}-sweep.csv`, 'moon,vinf,budget,dv,spread,days\n' + sweep.map(p => [p.moon, p.vinf, p.budget, p.dv, p.spread, p.days].join(',')).join('\n') + '\n');
