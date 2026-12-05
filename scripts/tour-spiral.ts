// Moon tours that hand over to a traction drive, at Jupiter, over the windows after the epoch. For each
// Earth → Jupiter window (as tour-windows.ts) and each of Europa, Ganymede and Callisto:
//   capture + spiral: the capture burn (best of the capture orbits), then a traction drive spirals to
//     the moon's orbit and down into low orbit round it (the stretched-orbit surrogate, src/model/spiral.ts);
//   tour + spiral: capture, moon flybys, then the same spiral from wherever the tour leaves the ship,
//     the best within each time budget.
// Each split into the high-thrust part (capture and trims) and the traction part. The spiral's own time
// depends on the drive, so isn't counted here: days are the tour's. Writes reports/tour-spiral.json and a CSV.
// Run: npx tsx scripts/tour-spiral.ts   (env WINDOWS, BEAM, DEPTH)

import { readFileSync, writeFileSync } from 'node:fs';
import type { World } from '../src/data/schema';
import { orbitRadiusKm, PARKING_ALT_KM, PHYS } from '../src/model/l1';
import { liveLeg } from '../src/model/live';
import { bestTours, tourMoon } from '../src/model/tour';
import { spiralDownAt, spiralToCircle } from '../src/model/spiral';

const w = JSON.parse(readFileSync('scenarios/starter/world.json', 'utf8')) as World;
const muJ = PHYS.jupiter.mu, RJ = PHYS.jupiter.radius_km;
const capRp = [6, 10, 14, 20], capRa = [60, 120, 200];
const moon = (id: string) => tourMoon(id, orbitRadiusKm(w.bodies.find(b => b.id === id)!)!, PHYS[id].mu, PHYS[id].radius_km, muJ);
const moons = ['europa', 'ganymede', 'callisto'].map(moon);
const budgets = [120, 240, 365, 730];
const N = Number(process.env.WINDOWS ?? 20), BEAM = Number(process.env.BEAM ?? 400), DEPTH = Number(process.env.DEPTH ?? 14);
const phasesAt = (day: number) => Object.fromEntries(moons.map(m => [m.id, (m.n * day * 86400) % (2 * Math.PI)]));
const r2 = (x: number) => Math.round(x * 100) / 100;
const low = (id: string) => PHYS[id].radius_km + (PARKING_ALT_KM[`${id}_orbit`] ?? 100);

/** Capture straight into an orbit round Jupiter, then the spiral: the best capture orbit. */
function captureSpiral(vinf: number, target: string) {
  const T = moons.find(m => m.id === target)!;
  let best = { capture: Infinity, traction: Infinity, total: Infinity, orbit: '' };
  for (const rpN of capRp) for (const raN of capRa) {
    const rp = rpN * RJ, ra = raN * RJ;
    const capture = Math.sqrt(vinf * vinf + 2 * muJ / rp) - Math.sqrt(2 * muJ * ra / (rp * (rp + ra)));
    const traction = spiralToCircle(muJ, rp, ra, T.r) + spiralDownAt(T.mu, low(target));
    if (capture + traction < best.total) best = { capture, traction, total: capture + traction, orbit: `${rpN}×${raN} RJ` };
  }
  return best;
}

const windows: { k: number; arriveDay: number; vinf: number }[] = [];
let day = 0;
for (let k = 0; k < N; k++) {
  const l = liveLeg(w, 'leo', 'jupiter_low_orbit', day, { low: false });
  if ('unsupported' in l || l.departDay === undefined || l.vinfIn === undefined) break;
  windows.push({ k: k + 1, arriveDay: Math.round(l.departDay + l.tripDays), vinf: r2(l.vinfIn) });
  day = l.departDay + (l.periodD ?? 400) / 2;
}
console.log(`${windows.length} windows; arrival v∞ ${Math.min(...windows.map(x => x.vinf))}–${Math.max(...windows.map(x => x.vinf))} km/s`);

const points: { window: number; moon: string; kind: string; budget: number | ''; vinf: number; days: number; impulsive: number; traction: number; dv: number; path: string }[] = [];
const t0 = performance.now();
for (const win of windows) for (const target of moons.map(m => m.id)) {
  const cs = captureSpiral(win.vinf, target);
  points.push({ window: win.k, moon: target, kind: 'capture + spiral', budget: '', vinf: win.vinf, days: 0, impulsive: r2(cs.capture), traction: r2(cs.traction), dv: r2(cs.total), path: `capture ${cs.orbit}` });
  const res = bestTours(win.vinf, { muP: muJ, RP: RJ, moons, target, lowAltKm: PARKING_ALT_KM[`${target}_orbit`] ?? 100, capRp, capRa, minRp: 5,
    budgetsD: budgets, phase0: phasesAt(win.arriveDay), beam: BEAM, depth: DEPTH, finish: 'spiral' });
  for (const r of res) if (Number.isFinite(r.dv)) points.push({ window: win.k, moon: target, kind: 'tour + spiral', budget: r.budgetD, vinf: win.vinf, days: Math.round(r.days),
    impulsive: r2(r.capture + r.trims), traction: r2(r.final), dv: r2(r.dv), path: r.path.join(' → ') });
  process.stdout.write('.');
}
console.log(`\n${((performance.now() - t0) / 1000).toFixed(0)} s`);

// Medians by moon and kind (and budget), for the surrogate table.
const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1]; };
const summary: Record<string, unknown>[] = [];
for (const target of moons.map(m => m.id)) for (const [kind, b] of [['capture + spiral', ''], ...budgets.map(x => ['tour + spiral', x])] as [string, number | ''][]) {
  const xs = points.filter(p => p.moon === target && p.kind === kind && p.budget === b);
  if (!xs.length) continue;
  summary.push({ moon: target, kind, budget: b, dv: med(xs.map(p => p.dv)), impulsive: med(xs.map(p => p.impulsive)), traction: med(xs.map(p => p.traction)), days: med(xs.map(p => p.days)),
    range: `${Math.min(...xs.map(p => p.dv))}–${Math.max(...xs.map(p => p.dv))}`, flybys: med(xs.map(p => p.path.split(' → ').length - 2)) });
}
console.table(summary);
writeFileSync('reports/tour-spiral.json', JSON.stringify({ windows, points, summary, budgets, beam: BEAM, depth: DEPTH }, null, 1));
writeFileSync('reports/tour-spiral-points.csv', 'window,moon,kind,budget,vinf,days,impulsive,traction,dv\n' + points.map(p => [p.window, p.moon, p.kind, p.budget, p.vinf, p.days, p.impulsive, p.traction, p.dv].join(',')).join('\n') + '\n');
