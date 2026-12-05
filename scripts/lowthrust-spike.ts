// How good are the game's sums for slow spirals (electric drives) and solar sails? Each case flown
// numerically (thrust integrated step by step) against the shortcut the game uses: Edelbaum's Δv
// for spirals, the slow-spiral formula for sails. Run: npx tsx scripts/lowthrust-spike.ts

import { integrate } from '../src/model/cr3bp';
import { AU_KM, PHYS, sailSpiralDays } from '../src/model/l1';
import { cr3bp, jacobi, lagrangePoints } from '../src/model/cr3bp';

const f = (x: number, d = 2) => x.toFixed(d);
const now = () => performance.now();
const vc = (mu: number, r: number) => Math.sqrt(mu / r);
const DAY = 86400;

/** Two-body flight with an extra acceleration (km/s²) given by `push`, until `done`. Returns time, final state, steps. */
function fly(mu: number, r0: number, push: (y: number[]) => [number, number], done: (y: number[]) => boolean, tMax: number) {
  const f2 = (_t: number, y: number[]) => {
    const r = Math.hypot(y[0], y[1]), k = -mu / r ** 3, [ax, ay] = push(y);
    return [y[2], y[3], k * y[0] + ax, k * y[1] + ay];
  };
  return integrate(f2, [r0, 0, 0, vc(mu, r0)], 0, tMax, { rtol: 1e-9, atol: 1e-9, maxSteps: 5e6, event: (_t, y) => (done(y) ? 1 : -1), dir: 1 });
}
const along = (a: number) => (y: number[]): [number, number] => { const v = Math.hypot(y[2], y[3]); return [(a * y[2]) / v, (a * y[3]) / v]; };
const sma = (mu: number, y: number[]) => 1 / (2 / Math.hypot(y[0], y[1]) - (y[2] ** 2 + y[3] ** 2) / mu);
const ecc = (mu: number, y: number[]) => { const r = Math.hypot(y[0], y[1]), h = y[0] * y[3] - y[1] * y[2], rv = y[0] * y[2] + y[1] * y[3]; const v2 = y[2] ** 2 + y[3] ** 2; const ex = ((v2 - mu / r) * y[0] - rv * y[2]) / mu, ey = ((v2 - mu / r) * y[1] - rv * y[3]) / mu; void h; return Math.hypot(ex, ey); };

const muE = PHYS.earth.mu, muS = PHYS.sun.mu, rLeo = PHYS.earth.radius_km + 400, rGeo = 42164;
const accels = [{ name: '0.1 mm/s² (a Chert-sized ion drive)', a: 1e-7 }, { name: '2.5 mm/s² (an Isambard VASIMR, light)', a: 2.5e-6 }];

console.log('A. LEO → GEO by slow spiral, thrust along the velocity');
for (const { name, a } of accels) {
  const t0 = now();
  const r = fly(muE, rLeo, along(a), y => sma(muE, y) >= rGeo, 1e10);
  const dv = a * r.t, ed = vc(muE, rLeo) - vc(muE, rGeo);
  console.log(`  ${name}: flown ${f(dv, 3)} km/s in ${f(r.t / DAY, 0)} d (ends with e ${f(ecc(muE, r.y), 3)}); Edelbaum ${f(ed, 3)} km/s · ${r.steps.toLocaleString()} steps, ${f(now() - t0, 0)} ms`);
}

console.log('\nB. Escaping Earth from LEO by slow spiral (the game charges LEO\'s circular speed, 7.67 km/s)');
for (const { name, a } of accels) {
  const t0 = now();
  const r = fly(muE, rLeo, along(a), y => (y[2] ** 2 + y[3] ** 2) / 2 - muE / Math.hypot(y[0], y[1]) >= 0, 1e10);
  console.log(`  ${name}: flown ${f(a * r.t, 3)} km/s in ${f(r.t / DAY, 0)} d · ${f(now() - t0, 0)} ms`);
}

console.log('\nC. LEO → LLO by slow spiral: the game\'s patched sum against the three-body energy route through L1');
{
  const sys = cr3bp(muE, PHYS.luna.mu, 384400), { mu } = sys, lp = lagrangePoints(mu);
  const CL1 = jacobi(mu, [lp.L1[0], 0, 0, 0]);
  const patched = (vc(muE, rLeo) - vc(muE, 384400)) + vc(PHYS.luna.mu, PHYS.luna.radius_km + 100);
  for (const { name, a } of accels) {
    const t0 = now();
    const aN = a / (sys.L / sys.T ** 2); // in the system's units
    // Thrust along the velocity in the rotating frame raises energy fastest (dC/dt = −2 v·a): out of
    // LEO until the Jacobi constant falls to L1's, the least energy that gets through to the Moon; and
    // the same from LLO, which, flown backwards, is the capture spiral down.
    const side = (body: 1 | 2, rKm: number) => {
      const cx = body === 1 ? -mu : 1 - mu, m = body === 1 ? 1 - mu : mu, r = rKm / sys.L, v = Math.sqrt(m / r);
      const y0 = [cx + r, 0, 0, v - r]; // prograde circular, seen in the rotating frame
      const fn = (_t: number, y: number[]) => {
        const dx1 = y[0] + mu, dx2 = y[0] - 1 + mu, r1 = Math.hypot(dx1, y[1]), r2 = Math.hypot(dx2, y[1]);
        const k1 = (1 - mu) / r1 ** 3, k2 = mu / r2 ** 3, vv = Math.hypot(y[2], y[3]);
        return [y[2], y[3], 2 * y[3] + y[0] - k1 * dx1 - k2 * dx2 + (aN * y[2]) / vv, -2 * y[2] + y[1] - k1 * y[1] - k2 * y[1] + (aN * y[3]) / vv];
      };
      const res = integrate(fn, y0, 0, 1e4, { rtol: 1e-9, atol: 1e-11, maxSteps: 5e6, event: (_t, y) => CL1 - jacobi(mu, y), dir: 1 });
      return { dv: a * res.t * sys.T, days: (res.t * sys.T) / DAY, steps: res.steps };
    };
    const out = side(1, rLeo), down = side(2, PHYS.luna.radius_km + 100);
    console.log(`  ${name}: three-body ${f(out.dv + down.dv)} km/s (${f(out.dv)} out of LEO + ${f(down.dv)} down to LLO, ${f(out.days + down.days, 0)} d of thrusting) against the patched ${f(patched)} km/s · ${(out.steps + down.steps).toLocaleString()} steps, ${f(now() - t0, 0)} ms`);
  }
}

// Round the Sun the slow-spiral shortcuts assume the ship stays on a circle, which holds only while the
// push is a few per cent of the Sun's pull. Pushing along the velocity, a stronger drive pumps up the
// orbit's size while the ship is still near 1 AU: an eccentric orbit, not Mars's circle.
const aMars = 1.5237 * AU_KM, gSun = (r: number) => (muS / r ** 2) * 1e6; // mm/s²
console.log(`\nD. Round the Sun, Earth's orbit to the size of Mars's, pushing along the velocity (the Sun pulls ${f(gSun(AU_KM))} mm/s² at 1 AU, ${f(gSun(5.2 * AU_KM), 2)} at Jupiter)`);
for (const a of [1e-7, 1e-6, 2.5e-6]) {
  const tg = fly(muS, AU_KM, along(a), y => sma(muS, y) >= aMars, 1e11);
  console.log(`  ${+(a * 1e6).toFixed(2)} mm/s² (${f((a * 1e6) / gSun(AU_KM) * 100, 0)}% of the Sun's pull): ${f(a * tg.t, 2)} km/s in ${f(tg.t / DAY, 0)} d, ending ${f(Math.hypot(tg.y[0], tg.y[1]) / AU_KM, 2)} AU from the Sun on an orbit of e ${f(ecc(muS, tg.y), 2)}; Edelbaum ${f(vc(muS, AU_KM) - vc(muS, aMars), 2)} km/s in ${f((vc(muS, AU_KM) - vc(muS, aMars)) / a / DAY, 0)} d; Hohmann ${f(5.59, 2)} km/s in 259 d`);
}
console.log('\nE. The game\'s sails against the Sun\'s pull at 1 AU');
for (const [name, aC] of [['Montgolfière (16 N on 7 t)', 2.3], ['Coracle (16 N on 5 t)', 3.2], ['an ambitious real sail', 0.3], ['IKAROS-class (flown, 2010)', 0.006]] as const)
  console.log(`  ${name}: ${aC} mm/s², ${f(aC / gSun(AU_KM) * 100, 1)}% of the Sun's pull; slow-spiral formula Earth → Mars ${f(sailSpiralDays(AU_KM, aMars, aC), 0)} d`);
