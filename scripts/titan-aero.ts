// Titan aerocapture: arriving at Saturn, dip into Titan's atmosphere to shed speed for free. Two uses:
// straight into low Titan orbit, or just enough to be caught by Saturn on an orbit that leaves Titan
// on a Hohmann transfer to another moon (Titan-aided capture). Closed-form sums over Earth's windows
// and an arrival-speed sweep, then a numerical check of the atmospheric pass itself (corridor and peak
// deceleration) in a simple exponential atmosphere. Run: npx tsx scripts/titan-aero.ts

import { readFileSync, writeFileSync } from 'node:fs';
import type { World } from '../src/data/schema';
import { orbitRadiusKm, PARKING_ALT_KM, PHYS } from '../src/model/l1';
import { liveLeg } from '../src/model/live';

const w = JSON.parse(readFileSync('scenarios/starter/world.json', 'utf8')) as World;
const muS = PHYS.saturn.mu, T = PHYS.titan, rT = orbitRadiusKm(w.bodies.find(b => b.id === 'titan')!)!, vT = Math.sqrt(muS / rT);
const EI = 1000; // entry interface, km above Titan
const rEI = T.radius_km + EI;
const PERI_ALT = 300; // periapsis left after the pass (km); raised afterwards
const r2 = (x: number) => Math.round(x * 100) / 100;

/** Speed relative to Titan far from it, at best: the ship meets Titan moving the same way, at periapsis of its Saturn orbit. */
const uIn = (vinf: number) => Math.sqrt(vinf * vinf + (2 * muS) / rT) - vT;
/** Entry speed at the interface. */
const vEntry = (u: number) => Math.sqrt(u * u + (2 * T.mu) / rEI);
/** Capture into a low circular orbit round a moon from excess speed u. */
const capture = (mu: number, r: number, u: number) => Math.sqrt(u * u + (2 * mu) / r) - Math.sqrt(mu / r);

/** Low Titan orbit after aerocapture: the pass leaves an orbit from PERI_ALT up to the target; one burn at apoapsis raises periapsis. */
const titanLow = () => { const rp = T.radius_km + PERI_ALT, ra = T.radius_km + PARKING_ALT_KM.titan_orbit, a = (rp + ra) / 2; return Math.sqrt(T.mu / ra) - Math.sqrt(T.mu * (2 / ra - 1 / a)); };

/** Titan-aided capture, then a Hohmann transfer from Titan's orbit to moon m: the speed Titan must be left at, and the capture at m. */
function viaTitan(m: string) {
  const b = w.bodies.find(x => x.id === m)!, r = orbitRadiusKm(b)!, a = (rT + r) / 2;
  const atTitan = Math.sqrt(muS * (2 / rT - 1 / a)), atMoon = Math.sqrt(muS * (2 / r - 1 / a));
  const uLeave = Math.abs(atTitan - vT), uArrive = Math.abs(atMoon - Math.sqrt(muS / r));
  const rLow = PHYS[m].radius_km + (PARKING_ALT_KM[`${m}_orbit`] ?? 100);
  return { uLeave, uArrive, capture: capture(PHYS[m].mu, rLow, uArrive), days: (Math.PI * Math.sqrt(a ** 3 / muS)) / 86400 };
}
const dests = ['enceladus', 'rhea', 'iapetus'].map(m => ({ m, ...viaTitan(m) }));
const lowTitan = titanLow();
console.log(`Low Titan orbit after aerocapture: one ${r2(lowTitan * 1000)} m/s burn at apoapsis (periapsis ${PERI_ALT} → ${PARKING_ALT_KM.titan_orbit} km)`);
for (const d of dests) console.log(`Titan-aided capture → ${d.m}: leave Titan at ${r2(d.uLeave)} km/s, arrive at ${r2(d.uArrive)} km/s, capture ${r2(d.capture)} km/s, ${r2(d.days)} d`);

// ---- over Earth's windows and an arrival-speed sweep
const windows: { k: number; vinf: number; u: number; ve: number }[] = [];
let day = 0;
for (let k = 0; k < 20; k++) {
  const l = liveLeg(w, 'leo', 'saturn_orbit', day, { low: false });
  if ('unsupported' in l || l.departDay === undefined || l.vinfIn === undefined) break;
  const u = uIn(l.vinfIn);
  windows.push({ k: k + 1, vinf: r2(l.vinfIn), u: r2(u), ve: r2(vEntry(u)) });
  day = l.departDay + (l.periodD ?? 378) / 2;
}
console.log(`windows: v∞ ${Math.min(...windows.map(x => x.vinf))}–${Math.max(...windows.map(x => x.vinf))}, entry ${Math.min(...windows.map(x => x.ve))}–${Math.max(...windows.map(x => x.ve))} km/s`);
const sweep = [3, 4, 5, 6, 7, 8, 9].map(v => { const u = uIn(v); return { vinf: v, u: r2(u), ve: r2(vEntry(u)), ...Object.fromEntries(dests.map(d => [d.m, r2(Math.max(0, d.uLeave - u) + d.capture)])), titan: r2(lowTitan) }; });
console.table(sweep);

// ---- the pass itself: exponential atmosphere, ballistic, drag only
const H = 50; // km, scale height in the upper atmosphere (N2 at ~170 K under Titan's low gravity)
const RHO300 = 1e-5; // kg/m³ at 300 km: a placeholder; it moves the corridor's altitude, hardly its width or the loads
const BETA = 100; // kg/m², ballistic coefficient
function pass(ve: number, gammaDeg: number) {
  // Titan-centred, metres and seconds.
  const mu = T.mu * 1e9, R = T.radius_km * 1e3;
  let x = rEI * 1e3, y = 0, g = (gammaDeg * Math.PI) / 180, vx = ve * 1e3 * Math.sin(g), vy = ve * 1e3 * Math.cos(g);
  let peakA = 0, minAlt = Infinity;
  const dt = 0.5;
  for (let t = 0; t < 20000; t += dt) {
    const r = Math.hypot(x, y), alt = (r - R) / 1e3, v = Math.hypot(vx, vy);
    if (alt < 0) return { crash: true, peakG: peakA / 9.81, minAlt: 0, apoAlt: NaN, uOut: NaN };
    minAlt = Math.min(minAlt, alt);
    const rho = alt > EI ? 0 : RHO300 * Math.exp(-(alt - 300) / H), drag = (0.5 * rho * v * v) / BETA;
    peakA = Math.max(peakA, drag);
    const ax = (-mu * x) / r ** 3 - (drag * vx) / v, ay = (-mu * y) / r ** 3 - (drag * vy) / v;
    vx += ax * dt; vy += ay * dt; x += vx * dt; y += vy * dt;
    if (t > 10 && alt > EI && x * vx + y * vy > 0) {
      const eps = (vx * vx + vy * vy) / 2 - mu / r, a = -mu / (2 * eps), h = x * vy - y * vx, e = Math.sqrt(Math.max(0, 1 + (2 * eps * h * h) / (mu * mu)));
      return { crash: false, peakG: peakA / 9.81, minAlt, apoAlt: eps < 0 ? (a * (1 + e) - R) / 1e3 : Infinity, uOut: eps > 0 ? Math.sqrt(2 * eps) / 1e3 : 0 };
    }
  }
  return { crash: true, peakG: peakA / 9.81, minAlt, apoAlt: NaN, uOut: NaN };
}
/** Where the path would pass closest with no air (km above Titan): the usual way to state an entry corridor. */
const vacuumPeri = (ve: number, gammaDeg: number) => { const mu = T.mu, r = rEI, g = (gammaDeg * Math.PI) / 180, h = r * ve * Math.cos(g), eps = (ve * ve) / 2 - mu / r, e = Math.sqrt(1 + (2 * eps * h * h) / (mu * mu)); return (h * h) / mu / (1 + e) - T.radius_km; };
const checks: { ve: number; target: string; corridorKm: string; widthKm: number; peakG: number; periAlt: number }[] = [];
for (const ve of [4, 5, 6, 7, 8, 9]) {
  for (const [target, ok] of [['low Titan orbit', (p: ReturnType<typeof pass>) => p.apoAlt > 1200 && p.apoAlt < 5000], ['Saturn orbit, leaving Titan at 1.2 km/s', (p: ReturnType<typeof pass>) => p.uOut > 1.0 && p.uOut < 1.5]] as const) {
    const good: { g: number; p: ReturnType<typeof pass> }[] = [];
    for (let g = -5; g >= -70; g -= 0.02) { const p = pass(ve, g); if (!p.crash && ok(p)) good.push({ g, p }); }
    if (!good.length) { checks.push({ ve, target, corridorKm: 'none', widthKm: 0, peakG: NaN, periAlt: NaN }); continue; }
    const mid = good[good.length >> 1];
    const hi = vacuumPeri(ve, good[0].g), lo = vacuumPeri(ve, good[good.length - 1].g);
    checks.push({ ve, target, corridorKm: `${Math.round(lo)}–${Math.round(hi)}`, widthKm: Math.round(hi - lo), peakG: r2(mid.p.peakG), periAlt: Math.round(mid.p.minAlt) });
  }
}
console.table(checks);
writeFileSync('reports/titan-aero.json', JSON.stringify({ lowTitan, dests, windows, sweep, checks, H, RHO300, BETA, EI, PERI_ALT }, null, 1));
