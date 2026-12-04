// Flies the climb from an airless body to a 100 km circular orbit, to find the gravity and steering
// losses at each thrust-to-weight: a 2D point mass, constant thrust (360 s, the mass falling as it
// burns), the pitch above the horizon varied linearly over the first 600 s from th0 to th1, burning
// until the top of the orbit reaches 100 km, then coasting up and circularizing. The pitch law is
// searched for the least Δv. Simple steering, so the losses are slightly high.
//
//   npx tsx scripts/ascent-sim.ts
//
// Prints each body's ideal climb, the flown one at T/W 1.5–5, and loss ÷ ideal × (T/W)² (the
// coefficient in src/model/surface.ts).
import { PHYS } from '../src/model/l1';
import { idealClimb, LOSS } from '../src/model/surface';

const G0 = 9.80665e-3;
function fly(mu: number, R: number, h: number, twr: number, isp: number, th0: number, th1: number): number | undefined {
  const g = mu / R / R, a0 = twr * g, ve = isp * G0, r2 = R + h, dt = 0.2;
  let x = 0, y = R, vx = 0, vy = 0, t = 0, dv = 0, hm = 0, ra = 0;
  for (let k = 0; k < 200000; k++) {
    const r = Math.hypot(x, y);
    if (r < R - 0.01) return undefined;
    const eps = (vx * vx + vy * vy) / 2 - mu / r;
    if (eps >= 0) return undefined;
    const a = -mu / (2 * eps);
    hm = x * vy - y * vx;
    ra = a * (1 + Math.sqrt(Math.max(0, 1 + 2 * eps * hm * hm / mu / mu)));
    if (ra >= r2) break;
    const ux = x / r, uy = y / r, tx = uy, ty = -ux;
    const th = (th0 + (th1 - th0) * Math.min(1, t / 600)) * Math.PI / 180;
    const acc = a0 / Math.exp(-dv / ve);
    vx += (acc * (Math.cos(th) * tx + Math.sin(th) * ux) - mu * x / r ** 3) * dt;
    vy += (acc * (Math.cos(th) * ty + Math.sin(th) * uy) - mu * y / r ** 3) * dt;
    x += vx * dt; y += vy * dt; dv += acc * dt; t += dt;
  }
  return dv + (Math.sqrt(mu / ra) - Math.abs(hm) / ra);
}
function best(mu: number, R: number, h: number, twr: number) {
  let out = Infinity;
  for (let th0 = 0; th0 <= 75; th0 += 3) for (let th1 = -30; th1 <= 45; th1 += 3) {
    const d = fly(mu, R, h, twr, 360, th0, th1);
    if (d !== undefined && d < out) out = d;
  }
  return out;
}
const ks: number[] = [];
for (const id of ['luna', 'europa', 'callisto']) {
  const { mu, radius_km: R } = PHYS[id], ideal = idealClimb(mu, R, 100);
  console.log(`${id}: ideal ${ideal.toFixed(3)} km/s`);
  for (const twr of [1.5, 2, 3, 5]) {
    const d = best(mu, R, 100, twr), k = (d - ideal) / ideal * twr * twr;
    ks.push(k);
    console.log(`  T/W ${twr}: ${d.toFixed(3)} km/s, loss ${(d - ideal).toFixed(3)}, k ${k.toFixed(3)}; the sum gives ${(ideal * (1 + LOSS / twr / twr)).toFixed(3)}`);
  }
}
console.log(`k: mean ${(ks.reduce((a, b) => a + b, 0) / ks.length).toFixed(3)}, ${Math.min(...ks).toFixed(3)}–${Math.max(...ks).toFixed(3)} (in use: ${LOSS})`);
