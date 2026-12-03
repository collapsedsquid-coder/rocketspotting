// Low-thrust spirals from a stretched (elliptical) orbit to a circular one: the step after a capture
// (an aerocapture or a moon pass leaves a long ellipse) when a traction drive finishes the job.
// Two cases, both from an ellipse of periapsis rp and apoapsis ra:
//   inward:  circular at rp (lower the far point; the impulsive way is one burn at periapsis)
//   outward: circular at ra (raise the near point; one burn at apoapsis)
// Planar two-body, thrust along the velocity (or against it), steered by a simple rule: thrust in the
// direction that best closes the gap to the target orbit, but only where that is at least a fraction η
// (the cut-off) as effective as at the orbit's best point. η = 0 thrusts all the time; η near 1 only near
// periapsis (inward) or apoapsis (outward), approaching the impulsive cost but taking longer. (η = 0
// isn't worth having: the steering flips sign and fights itself, costing many times the impulsive Δv.)
// Units: μ = 1 and the target radius = 1, so speeds are in circular speeds at the target and thrust
// ε in the target orbit's local gravity: the results hold for any planet. Run: npx tsx scripts/stretched-spiral.ts

import { writeFileSync } from 'node:fs';

const r3 = (x: number) => Math.round(x * 1000) / 1000;

interface Run { dv: number; time: number; thrustTime: number; orbits: number; ok: boolean }

/** One spiral. rp, ra of the start (target radius 1, at rp for inward, ra for outward); ε thrust; η cut-off. */
function spiral(rp: number, ra: number, eps: number, eta: number, maxSteps = 6e6): Run {
  const a0 = (rp + ra) / 2, vp = Math.sqrt(2 / rp - 1 / a0);
  let x = rp, y = 0, vx = 0, vy = vp; // start at periapsis
  let dv = 0, t = 0, tt = 0, orbits = 0, lastY = 0;
  // Effect per unit tangential thrust on J = (ra - 1)² + (rp - 1)², at true anomaly nu, by Gauss's equations.
  const coef = (a: number, e: number, nu: number) => {
    const p = a * (1 - e * e), r = p / (1 + e * Math.cos(nu)), v = Math.sqrt(2 / r - 1 / a);
    const da = 2 * a * a * v, de = 2 * (e + Math.cos(nu)) / v;
    const dra = da * (1 + e) + a * de, drp = da * (1 - e) - a * de;
    const Ra = a * (1 + e), Rp = a * (1 - e);
    return 2 * (Ra - 1) * dra + 2 * (Rp - 1) * drp;
  };
  const acc = (s: number[], on: number) => {
    const r = Math.hypot(s[0], s[1]), v = Math.hypot(s[2], s[3]), g = -1 / (r * r * r);
    return [s[2], s[3], g * s[0] + on * eps * s[2] / v, g * s[1] + on * eps * s[3] / v];
  };
  for (let i = 0; i < maxSteps; i++) {
    const r = Math.hypot(x, y), v2 = vx * vx + vy * vy, en = v2 / 2 - 1 / r, a = -1 / (2 * en);
    const h = x * vy - y * vx, ex = (vy * h) - x / r, ey = (-vx * h) - y / r, e = Math.hypot(ex, ey);
    const Ra = a * (1 + e), Rp = a * (1 - e);
    if (Math.abs(Ra - 1) < 0.005 && Math.abs(Rp - 1) < 0.005) return { dv, time: t, thrustTime: tt, orbits, ok: true };
    const nu = Math.atan2(x * ey - y * ex, x * ex + y * ey) * -1; // true anomaly (sign irrelevant: cos only)
    const c = coef(a, e, nu), best = Math.max(Math.abs(coef(a, e, 0)), Math.abs(coef(a, e, Math.PI)), 1e-12);
    const on = Math.abs(c) >= eta * best ? -Math.sign(c) : 0;
    const dt = (2 * Math.PI / 600) * Math.pow(r, 1.5);
    const s = [x, y, vx, vy];
    const k1 = acc(s, on), k2 = acc(s.map((q, j) => q + dt / 2 * k1[j]), on), k3 = acc(s.map((q, j) => q + dt / 2 * k2[j]), on), k4 = acc(s.map((q, j) => q + dt * k3[j]), on);
    [x, y, vx, vy] = s.map((q, j) => q + dt / 6 * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]));
    t += dt; if (on) { dv += eps * dt; tt += dt; }
    if (lastY < 0 && y >= 0) orbits++;
    lastY = y;
  }
  return { dv, time: t, thrustTime: tt, orbits, ok: false };
}

// Reference costs, in circular speeds at the target.
const vc = (r: number) => Math.sqrt(1 / r);
const impulsive = (rp: number, ra: number, inward: boolean) => inward ? Math.sqrt(2 / rp - 2 / (rp + ra)) - vc(rp) : vc(ra) - Math.sqrt(2 / ra - 2 / (rp + ra));
// The circular-orbit (Edelbaum) proxy: treat the ellipse as the circle of its semi-major axis.
const proxy = (rp: number, ra: number, inward: boolean) => Math.abs(vc(inward ? rp : ra) - vc((rp + ra) / 2));

const RATIOS = [1.5, 2, 4, 8, 16, 32, 60];
const ETAS = [0.3, 0.5, 0.7, 0.8, 0.9, 0.95];
const EPS = [1e-2, 1e-3, 1e-4];
const rows: Record<string, number | string | boolean>[] = [];
for (const inward of [true, false]) for (const R of RATIOS) for (const eps of EPS) for (const eta of ETAS) {
  if (eps === 1e-4 && R > 16) continue; // slow, and ε = 1e-3 already shows convergence there
  // Scaled so the target radius is 1: inward rp = 1, ra = R; outward ra = 1, rp = 1/R.
  const rp = inward ? 1 : 1 / R, ra = inward ? R : 1;
  const t0 = performance.now();
  const s = spiral(rp, ra, eps, eta);
  const imp = impulsive(rp, ra, inward), px = proxy(rp, ra, inward);
  rows.push({ case: inward ? 'inward' : 'outward', R, eps, eta, ok: s.ok, dv: r3(s.dv), impulsive: r3(imp), proxy: r3(px), vsImpulsive: r3(s.dv / imp), vsProxy: r3(s.dv / px),
    duty: r3(s.thrustTime / s.time), orbits: s.orbits, ms: Math.round(performance.now() - t0) });
  const last = rows[rows.length - 1];
  console.log(JSON.stringify(last));
}
writeFileSync('reports/stretched-spiral.json', JSON.stringify(rows, null, 1));
writeFileSync('reports/stretched-spiral.csv', 'case,ratio,eps,eta,ok,dv,impulsive,proxy,vs_impulsive,vs_proxy,duty,orbits\n'
  + rows.map(r => [r.case, r.R, r.eps, r.eta, r.ok, r.dv, r.impulsive, r.proxy, r.vsImpulsive, r.vsProxy, r.duty, r.orbits].join(',')).join('\n') + '\n');
