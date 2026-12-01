import { AU_KM, PHYS, sailSpiralDays, vCirc } from './l1';

// Laser sails, level 1. A beam pushes a sail with 2P/c whatever its distance from the Sun, as long as
// the beam's spot is smaller than the sail; past that range it spreads and the push falls away (taken
// here as stopping). A beam station in Earth space helps a sail in three places:
//   1. spiralling out of (or into) Earth's well, on every orbit, like sunlight, part of each orbit;
//   2. the first stretch of the trip between the planets, while the sail is still near Earth and
//      ahead of it, so that a push away from Earth is a push along its orbit;
//   3. not the long cruise, and not the heliocentric approach home: an inbound sail comes in ahead of
//      Earth, where a push away from Earth is prograde and works against its spiral inward.

const DAY_S = 86400;
const C_MS = 299792458;

/** The push of a beam of `gw` gigawatts on a perfect mirror, in newtons (about 6.7 N per GW). */
export const beamForceN = (gw: number) => (2 * gw * 1e9) / C_MS;

/** How far (km) a beam's spot stays smaller than a sail of diameter `sailKm`: diffraction spreads it to
 *  2.44·λ·d/D across at distance d, for wavelength λ and aperture D. */
export const beamRangeKm = (sailKm: number, apertureM: number, wavelengthUm: number) =>
  (sailKm * 1000 * apertureM) / (2.44 * wavelengthUm * 1e-6) / 1000;

/** Inside a planet's well a push from one direction (the Sun, or a beam station far off) helps on
 *  only part of each orbit: the sail feathers where it would slow and takes the component along its
 *  motion where it helps, which averages 1/π of the push. */
export const USEFUL_IN_ORBIT = 1 / Math.PI;

/** Days to spiral between circular orbits r1 and r2 (km; Infinity for escape) around a body of GM mu,
 *  with sunlight and a beam (both m/s², taken as constant over the spiral, both used 1/π of the time). */
export function wellSpiralDays(mu: number, r1: number, r2: number, aSun: number, aBeam = 0) {
  const v = (r: number) => (isFinite(r) ? vCirc(mu, r) : 0);
  const dv = Math.abs(v(r1) - v(r2)) * 1000; // m/s
  return dv / (USEFUL_IN_ORBIT * (aSun + aBeam)) / DAY_S;
}

export interface SpiralResult { days: number; beamDays: number; beamDv_kms: number; beamEnded?: 'range' | 'behind' | 'enough'; coastDays?: number; extraDays?: number }

/** A sail leaving Earth's neighbourhood for an orbit of radius r2 (km). While the beam reaches it, the
 *  sail is flown step by step around the Sun (sunlight at the best angle, plus the beam's push from
 *  Earth while the sail is in range and the push adds energy). A strong beam acts like a departure
 *  burn, faster than a slow spiral can follow, so it stops once the orbit reaches out to r2: more would
 *  only overshoot. Then the sail coasts out to r2 while sunlight raises its low point, and anything
 *  sunlight couldn't finish on the way is finished at r2. If the beam runs out first, the sail spirals
 *  the rest of the way from an orbit of the same energy. The sail starts `startKm` ahead of Earth, at
 *  Earth's speed, having just escaped. Accelerations in mm/s². */
export function departureSpiral(r2: number, aSun1AU: number, aBeam: number, rangeKm: number, startKm = 1e6): SpiralResult {
  const mu = PHYS.sun.mu;
  const vE = vCirc(mu, AU_KM), nE = vE / AU_KM;
  if (!(aBeam > 0)) return { days: sailSpiralDays(AU_KM, r2, aSun1AU), beamDays: 0, beamDv_kms: 0 };
  const cosA = Math.sqrt(2 / 3), sinA = Math.sqrt(1 / 3); // the best cone angle, about 35°
  const earth = (t: number) => [AU_KM * Math.cos(nE * t), AU_KM * Math.sin(nE * t)];
  let x = AU_KM, y = startKm, vx = 0, vy = vE; // Earth starts on the x axis moving +y; the sail just ahead
  let t = 0, beamDv = 0;
  let ended: SpiralResult['beamEnded'];
  const dt = 600;
  const accel = (px: number, py: number, qx: number, qy: number, tt: number, beamOn: boolean) => {
    const r = Math.hypot(px, py), rx = px / r, ry = py / r;
    const tx = -ry, ty = rx; // prograde
    const s = aSun1AU * 1e-6 * (AU_KM / r) ** 2 * cosA * cosA;
    let ax = -mu * px / r ** 3 + s * (cosA * rx + sinA * tx), ay = -mu * py / r ** 3 + s * (cosA * ry + sinA * ty);
    if (beamOn) {
      const [ex, ey] = earth(tt), dx = px - ex, dy = py - ey, d = Math.hypot(dx, dy);
      ax += aBeam * 1e-6 * dx / d; ay += aBeam * 1e-6 * dy / d;
    }
    void qx; void qy;
    return [ax, ay];
  };
  while (!ended && t < 400 * DAY_S) {
    const [ex, ey] = earth(t), d = Math.hypot(x - ex, y - ey);
    const ux = (x - ex) / d, uy = (y - ey) / d;
    if (d > rangeKm) { ended = 'range'; break; }
    if (ux * vx + uy * vy <= 0) { ended = 'behind'; break; } // a push away from Earth would no longer add energy
    { // far enough: the orbit already reaches r2
      const r = Math.hypot(x, y), v2 = vx * vx + vy * vy, a = -mu / (2 * (v2 / 2 - mu / r));
      const h = x * vy - y * vx, e = Math.sqrt(Math.max(0, 1 - (h * h) / (mu * a)));
      if (a > 0 && a * (1 + e) >= r2) { ended = 'enough'; break; }
    }
    // RK4
    const f = (px: number, py: number, qx: number, qy: number, tt: number) => { const [ax, ay] = accel(px, py, qx, qy, tt, true); return [qx, qy, ax, ay]; };
    const k1 = f(x, y, vx, vy, t);
    const k2 = f(x + k1[0] * dt / 2, y + k1[1] * dt / 2, vx + k1[2] * dt / 2, vy + k1[3] * dt / 2, t + dt / 2);
    const k3 = f(x + k2[0] * dt / 2, y + k2[1] * dt / 2, vx + k2[2] * dt / 2, vy + k2[3] * dt / 2, t + dt / 2);
    const k4 = f(x + k3[0] * dt, y + k3[1] * dt, vx + k3[2] * dt, vy + k3[3] * dt, t + dt);
    x += (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]) * dt / 6; y += (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]) * dt / 6;
    vx += (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]) * dt / 6; vy += (k1[3] + 2 * k2[3] + 2 * k3[3] + k4[3]) * dt / 6;
    t += dt;
    beamDv += aBeam * 1e-6 * dt;
  }
  const r = Math.hypot(x, y), v2 = vx * vx + vy * vy;
  const a = -mu / (2 * (v2 / 2 - mu / r));
  if (ended !== 'enough') {
    // The beam ran out first: spiral on from an orbit of the same energy.
    const rest = a > 0 && a < r2 ? sailSpiralDays(a, r2, aSun1AU) : 0;
    return { days: t / DAY_S + rest, beamDays: t / DAY_S, beamDv_kms: beamDv, beamEnded: ended };
  }
  // Coast out to r2 on the ellipse (Kepler's equation from here to where it crosses r2), while
  // sunlight works on raising the low point; then whatever is left of matching r2's circular speed.
  const h = x * vy - y * vx, e = Math.sqrt(Math.max(0, 1 - (h * h) / (mu * a)));
  const E = (rr: number) => Math.acos(Math.max(-1, Math.min(1, (1 - rr / a) / e)));
  const M = (EE: number) => EE - e * Math.sin(EE);
  const coast = (M(E(Math.min(r2, a * (1 + e)))) - M(E(r))) / Math.sqrt(mu / a ** 3);
  const vAt = Math.sqrt(mu * (2 / r2 - 1 / a)), need = (vCirc(mu, r2) - vAt * (h / (r2 * vAt))) * 1000; // m/s, tangential part
  const k = 0.385, rMid = (r + r2) / 2;
  const capacity = k * aSun1AU * 1e-3 * (AU_KM / rMid) ** 2 * coast; // m/s sunlight can add on the way
  const extra = need > capacity ? (need - capacity) / (k * aSun1AU * 1e-3 * (AU_KM / r2) ** 2) : 0;
  return { days: (t + coast + extra) / DAY_S, beamDays: t / DAY_S, beamDv_kms: beamDv, beamEnded: ended, coastDays: coast / DAY_S, extraDays: extra / DAY_S };
}
