// The direct Jupiter ↔ Saturn run: Low Callisto orbit ↔ Low Titan orbit, every departure day over
// 40 years from the epoch and every trip time from 1 to 12 years (level 2: Lambert on real orbits,
// broken-plane where it helps). Arrival either propulsive (the game's sums) or, at Titan, by
// aerocapture (the surrogate: 0.13 km/s left). Writes reports/jupiter-saturn.json and two CSVs:
// the least Δv for each trip time, and the least Δv by departure date for trips of 3 years or less.
// Run: npx tsx scripts/jupiter-saturn.ts

import { readFileSync, writeFileSync } from 'node:fs';
import type { Edge, World } from '../src/data/schema';
import { julianDay, transfer } from '../src/model/l2';

const w = JSON.parse(readFileSync('scenarios/starter/world.json', 'utf8')) as World;
const epochJd = julianDay(w.epoch ?? '2087-03-01');
const AERO_LEFT = 0.13; // the Titan aerocapture surrogate: the burn left for low Titan orbit
const r2 = (x: number) => Math.round(x * 100) / 100;
const variant = { id: 'x', time_d: 0 };
const edge = (from: string, to: string) => ({ id: `${from}-${to}`, from, to, kind: 'interplanetary', variants: [variant] }) as unknown as Edge;
const legs = [
  { name: 'Callisto → Titan', e: edge('callisto_orbit', 'titan_orbit'), aero: true },
  { name: 'Titan → Callisto', e: edge('titan_orbit', 'callisto_orbit'), aero: false },
  { name: 'LEO → Titan', e: edge('leo', 'titan_orbit'), aero: true },
  { name: 'LEO → Callisto', e: edge('leo', 'callisto_orbit'), aero: false },
];
const SPAN = 40 * 365.25, DSTEP = 15, TOFS = Array.from({ length: 67 }, (_, i) => 365 + i * 60); // 1 to 12 years

const curve: { leg: string; arrival: string; years: number; dv: number; departs: number }[] = [];
const byDate: { leg: string; arrival: string; year: number; dv: number }[] = [];
for (const L of legs) {
  const t0 = performance.now();
  const bestByTof = new Map<number, { dv: number; aero: number; day: number }>();
  const bestByDay: { day: number; dv: number; aero: number }[] = [];
  for (let day = 0; day < SPAN; day += DSTEP) {
    let fast = { dv: Infinity, aero: Infinity };
    for (const tof of TOFS) {
      const t = transfer(w, L.e, variant as never, epochJd, day, tof);
      if (!t || t.arr === null) continue;
      const dv = t.cost, aero = t.dep + t.midKms + AERO_LEFT;
      const b = bestByTof.get(tof);
      if (!b || dv < b.dv) bestByTof.set(tof, { dv, aero: Math.min(aero, b?.aero ?? Infinity), day }); else if (aero < b.aero) b.aero = aero;
      if (tof <= 3 * 365.25) { fast.dv = Math.min(fast.dv, dv); fast.aero = Math.min(fast.aero, aero); }
    }
    bestByDay.push({ day, ...fast });
  }
  for (const [tof, b] of [...bestByTof].sort((x, y) => x[0] - y[0])) {
    curve.push({ leg: L.name, arrival: 'propulsive', years: r2(tof / 365.25), dv: r2(b.dv), departs: b.day });
    if (L.aero) curve.push({ leg: L.name, arrival: 'Titan aerocapture', years: r2(tof / 365.25), dv: r2(b.aero), departs: b.day });
  }
  for (const b of bestByDay) {
    if (Number.isFinite(b.dv)) byDate.push({ leg: L.name, arrival: 'propulsive', year: r2(2087.16 + b.day / 365.25), dv: r2(b.dv) });
    if (L.aero && Number.isFinite(b.aero)) byDate.push({ leg: L.name, arrival: 'Titan aerocapture', year: r2(2087.16 + b.day / 365.25), dv: r2(b.aero) });
  }
  const c = curve.filter(x => x.leg === L.name && x.arrival === 'propulsive'), d = byDate.filter(x => x.leg === L.name && x.arrival === 'propulsive').map(x => x.dv).sort((a, b) => a - b);
  console.log(`${L.name}: least Δv ${Math.min(...c.map(x => x.dv))} km/s; at 2 y ${c.find(x => x.years >= 2)?.dv}, 3 y ${c.find(x => x.years >= 3)?.dv}, 5 y ${c.find(x => x.years >= 5)?.dv}; ≤3 y by date: best ${d[0]}, median ${d[d.length >> 1]}, worst ${d[d.length - 1]} · ${((performance.now() - t0) / 1000).toFixed(0)} s`);
}
writeFileSync('reports/jupiter-saturn.json', JSON.stringify({ curve, byDate }, null, 1));
writeFileSync('reports/jupiter-saturn-curve.csv', 'leg,arrival,years,dv\n' + curve.map(c => [c.leg, c.arrival, c.years, c.dv].join(',')).join('\n') + '\n');
writeFileSync('reports/jupiter-saturn-bydate.csv', 'leg,arrival,year,dv\n' + byDate.map(c => [c.leg, c.arrival, c.year, c.dv].join(',')).join('\n') + '\n');
