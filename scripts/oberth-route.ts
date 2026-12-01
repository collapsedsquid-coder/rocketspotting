// The lunar-throw Oberth route to Callisto L2, worked out at level 2:
//   a retrograde mass driver on the Moon throws a metal pod onto an orbit that falls to LEO altitude;
//   a Liburna leaves LLO onto the same orbit and meets the pod on the way down; at perigee, already
//   moving at nearly Earth's escape speed, it burns for Jupiter, where the Oberth effect pays most.
// Planets on real orbits (level 2); the Moon on a circular orbit in the ecliptic, at its mean longitude.
// Run: npx tsx scripts/oberth-route.ts [out.md]
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadGame, isComplete } from '../src/data/load';
import { PHYS, burnForExcess, escapeDv, vCirc, visViva } from '../src/model/l1';
import { julianDay, lambert, planetState } from '../src/model/l2';

const dir = join(import.meta.dirname, '..', 'scenarios', 'starter');
const g = loadGame(['catalog', 'world', 'plans', 'snapshot'].map(n => ({ name: `${n}.json`, text: readFileSync(join(dir, `${n}.json`), 'utf8') })));
if (!isComplete(g)) throw new Error('starter incomplete');
const w = g.world;
const RAD = Math.PI / 180, DAY = 86400;
const muE = PHYS.earth.mu, muM = PHYS.luna.mu, muS = PHYS.sun.mu;
const rLEO = PHYS.earth.radius_km + 400, rLLO = PHYS.luna.radius_km + 100, Rm = PHYS.luna.radius_km;
const aMoon = 384400, vMoon = vCirc(muE, aMoon);
const epochJd = julianDay(w.epoch!);
const norm = (v: number[]) => Math.hypot(v[0], v[1], v[2]);
const wrap = (d: number) => ((d % 360) + 540) % 360 - 180;
const f2 = (n: number) => n.toFixed(2), d0 = (n: number) => Math.round(n).toLocaleString('en-US');
const date = (day: number) => new Date(new Date(`${w.epoch}T00:00:00Z`).getTime() + day * DAY * 1000).toISOString().slice(0, 10);

// ---- The fall: from the Moon's distance to LEO altitude ----
const aFall = (aMoon + rLEO) / 2;
const vApo = visViva(muE, aMoon, aFall), vPeri = visViva(muE, rLEO, aFall);
const fallDays = Math.PI * Math.sqrt(aFall ** 3 / muE) / DAY;
const vinfMoon = vMoon - vApo; // retrograde, relative to the Moon
const throwSpeed = Math.sqrt(vinfMoon ** 2 + 2 * muM / Rm); // from the surface, ignoring the Moon's rotation
const moverEscape = escapeDv(muM, rLLO, vinfMoon); // LLO onto the same outgoing path

// ---- The Jupiter departure: search the first windows for perigee dates that line up with the Moon ----
const edge = w.edges.find(e => e.id === 'leo-callisto_l2')!;
const hoh = edge.variants.find(v => v.id === 'hohmann')!;
const win = edge.window!;
const moonLon = (jd: number) => ((218.3165 + 13.17639648 * (jd - 2451545)) % 360 + 360) % 360; // mean longitude
type Try = { day: number; tof: number; vinf: number; lonInf: number; latInf: number; theta: number; moonNeeded: number; moonAt: number; miss: number; dvPeri: number; arr: number; planeDeg: number; planeDv: number };
const tryDay = (day: number): Try | null => {
  let best: Try | null = null;
  for (let k = 0; k <= 10; k++) {
    const tof = hoh.time_d * (0.9 + 0.02 * k);
    const s1 = planetState('earth', epochJd + day)!, s2 = planetState('jupiter', epochJd + day + tof)!;
    const l = lambert(s1.r, s2.r, tof * DAY);
    if (!l) continue;
    const vi = [l.v1[0] - s1.v[0], l.v1[1] - s1.v[1], l.v1[2] - s1.v[2]];
    const vinf = norm(vi), vinf2 = norm([l.v2[0] - s2.v[0], l.v2[1] - s2.v[1], l.v2[2] - s2.v[2]]);
    const lonInf = Math.atan2(vi[1], vi[0]) / RAD, latInf = Math.asin(vi[2] / vinf) / RAD;
    // The departure hyperbola from perigee at LEO altitude: its asymptote is θ beyond perigee.
    const e = 1 + rLEO * vinf * vinf / muE, theta = Math.acos(-1 / e) / RAD;
    // Perigee is opposite where the Moon was when the pod was thrown (apogee of the fall).
    const moonNeeded = ((lonInf - theta + 180) % 360 + 360) % 360;
    const moonAt = moonLon(epochJd + day - fallDays);
    const vHyp = Math.sqrt(vinf * vinf + 2 * muE / rLEO);
    // The fall is in the Moon's orbit plane (taken as the ecliptic); an asymptote out of it needs the
    // hyperbola's plane tilted by about lat / sin θ, paid at perigee.
    const planeDeg = Math.min(90, Math.abs(Math.asin(Math.min(1, Math.abs(Math.sin(latInf * RAD)) / Math.sin(theta * RAD))) / RAD));
    const dvPeri = Math.sqrt(vPeri ** 2 + vHyp ** 2 - 2 * vPeri * vHyp * Math.cos(planeDeg * RAD)); // speed and direction change in one burn
    const arr = burnForExcess(w, 'callisto_l2', vinf2).dv!;
    const t: Try = { day, tof, vinf, lonInf, latInf, theta, moonNeeded, moonAt, miss: wrap(moonAt - moonNeeded), dvPeri, arr, planeDeg, planeDv: dvPeri - (vHyp - vPeri) };
    if (!best || t.dvPeri + t.arr < best.dvPeri + best.arr) best = t;
  }
  return best;
};

const lines: string[] = [];
const results: Try[] = [];
for (let k = 0; k < 3; k++) {
  const opt = win.first_optimum_d + k * win.period_d;
  // Scan the window for the day the Moon is where it must be (the miss crosses zero), within ±half-width.
  let prev: Try | null = null;
  for (let day = opt - win.half_width_d; day <= opt + win.half_width_d; day += 0.25) {
    const t = tryDay(day);
    if (!t) continue;
    if (prev && Math.sign(prev.miss) !== Math.sign(t.miss) && Math.abs(prev.miss - t.miss) < 90) {
      // refine by interpolation
      const day0 = prev.day + (t.day - prev.day) * (prev.miss / (prev.miss - t.miss));
      const r = tryDay(day0)!;
      results.push(r);
      lines.push(`| ${k + 1} | ${d0(opt)} (${date(opt)}) | ${d0(r.day - fallDays)} (${date(r.day - fallDays)}) | ${d0(r.day)} (${date(r.day)}) | ${r.day >= opt ? '+' : ''}${(r.day - opt).toFixed(1)} | ${f2(r.vinf)} | ${f2(r.latInf)}° | ${f2(r.planeDv)} | ${f2(r.dvPeri)} | ${f2(r.arr)} | ${d0(r.tof)} |`);
    }
    prev = t;
  }
}

// ---- Totals for a Liburna with a 225 t tender and a 20 t pod ----
const ve = 900 * 9.80665e-3;
const rv = 0.05; // rendezvous on the way down: small, both on nearly the same path (an allowance, not computed)
const best = results.reduce((a, b) => (a.dvPeri + a.arr <= b.dvPeri + b.arr ? a : b));
const conv = { depart: escapeDv(muE, rLEO, best.vinf), arrive: best.arr };
const dry = 40 + 15 + 20; // Liburna, tender, loaded pod at the end
const lh2 = (dv: number) => dry * (Math.exp(dv / ve) - 1);
const oberthDv = moverEscape + rv + best.dvPeri + best.arr;
const convDv = conv.depart + conv.arrive;

// How long the perigee burn lasts on one Liburna (250 kN), against how long the stack is near perigee.
const m0 = dry * Math.exp((best.dvPeri + best.arr) / ve); // t, at perigee
const burnT = (m0 * (1 - Math.exp(-best.dvPeri / ve)) * 1000) / (250e3 / (ve * 1000)); // s
const hyp = Math.sqrt(best.vinf ** 2 + 2 * muE / rLEO);
const nearPerigee = (2 * rLEO * Math.tan(30 * RAD)) / hyp; // s within about ±30° of perigee
const md = `# The lunar-throw Oberth route to Callisto L2

A retrograde mass driver on the Moon throws a metal pod onto an orbit that falls from the Moon's
distance to LEO altitude. A Liburna leaves LLO onto the same path and meets the pod on the way down. At
perigee the pair is already moving at ${f2(vPeri)} km/s, close to Earth's escape speed (${f2(Math.sqrt(2 * muE / rLEO))}), so the
burn for Jupiter is far smaller than from LEO, where it would start from ${f2(vCirc(muE, rLEO))}. Level 2: planets on
real orbits; the Moon on a circular orbit in the ecliptic, at its mean longitude (good to a few degrees).

Generated by \`npx tsx scripts/oberth-route.ts\`.

## The fall

| | |
|---|---|
| Apogee (the Moon's distance) | ${d0(aMoon)} km, moving ${f2(vApo)} km/s |
| Perigee (LEO altitude) | ${d0(rLEO)} km, moving ${f2(vPeri)} km/s |
| Time falling | ${f2(fallDays)} d |
| The pod leaves the Moon at | ${f2(vinfMoon)} km/s retrograde, relative to the Moon |
| **Throw speed from the surface** | **${f2(throwSpeed)} km/s** (the starter's driver gives 2.4 and points farside) |
| The Liburna leaves LLO onto the same path for | ${f2(moverEscape)} km/s |

## When it lines up

The departure asymptote for Jupiter is fixed by the window. The hyperbola from LEO altitude turns about
${f2(best.theta)}° between perigee and its asymptote, and perigee is opposite where the Moon was when the
pod was thrown, so each month there is one day the Moon is in the right place. Every Jupiter window
(half-width ${win.half_width_d} d) holds at least one.

| Window | Optimum day | Throw day | Perigee burn day | Off optimum, d | v∞, km/s | Asymptote latitude | Plane change in the burn, km/s | Perigee burn, km/s | Arrival at Callisto L2, km/s | Flight, d |
|---|---|---|---|---|---|---|---|---|---|---|
${lines.join('\n')}

## The whole route against flying from LEO (best of these)

| Burn | Oberth route, km/s | From LEO with the pod, km/s |
|---|---|---|
| Liburna leaves LLO onto the fall | ${f2(moverEscape)} | — |
| Rendezvous with the pod (allowance) | ${f2(rv)} | — |
| Departure for Jupiter | ${f2(best.dvPeri)} (at perigee, from ${f2(vPeri)}) | ${f2(conv.depart)} (from LEO's ${f2(vCirc(muE, rLEO))}) |
| Arrival at Callisto L2 | ${f2(best.arr)} | ${f2(conv.arrive)} |
| **Total** | **${f2(oberthDv)}** | **${f2(convDv)}** |
| LH2 for a Liburna, 225 t tender and 20 t pod | ${d0(lh2(oberthDv))} t | ${d0(lh2(convDv))} t |

The LEO column doesn't count getting the pod and the Liburna to LEO in the first place, which the
throw does for nothing. The tanks and tender hold ${60 + 225} t of LH2.

## What it takes and what it leaves out

- A **retrograde** driver throwing **${f2(throwSpeed)} km/s**: a second driver, or the existing one upgraded and turned.
  At 20 t a pod it is one pod per Liburna; a bigger train needs a bigger driver or several pods to gather.
- The rendezvous is an allowance: both leave the Moon on nearly the same path, the Liburna timed to
  join the pod after it escapes. A real plan would phase the Liburna's LLO and its departure burn.
- The Moon's orbit is tilted about 5° to the ecliptic and slightly eccentric; here it is neither.
  The tilt adds to or subtracts from the plane change, depending on the month.
- The perigee burn is not short: about ${d0(m0)} t at perigee on one Liburna's 250 kN burns for about ${d0(burnT / 60)}
  minutes, while the stack spends only about ${d0(nearPerigee / 60)} minutes within 30° of perigee. Much of the burn
  happens higher up, where it buys less, so the real saving is smaller than the table's. Two Liburnas,
  a lighter load, or splitting the burn (first into a long elliptical Earth orbit, then the rest at
  the next perigee a few days later) would win most of it back.
- Ignored: the Sun's pull during the five-day fall.
`;
const out = process.argv[2];
if (out) writeFileSync(out, md); else process.stdout.write(md);
