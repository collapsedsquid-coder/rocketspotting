/**
 * The stretched-orbit spiral surrogate (Science Document, "Spirals from a stretched orbit"): a traction
 * drive finishing what a capture started, from an ellipse (periapsis rp, apoapsis ra) to a circular
 * orbit at one end of it. Inward circularises at rp (lowering the far point), outward at ra (raising the
 * near point). Its Δv is a fixed multiple of the single burn that would do the same job, set by the
 * cut-off: how picky the drive is about where on the orbit it thrusts. The time comes from the duty, the
 * fraction of the time it thrusts, by how stretched the orbit is. scripts/stretched-spiral.ts.
 */

/** The default cut-off: thrust only where at least this fraction as effective as at the best point. May change. */
export const SPIRAL_CUTOFF = 0.8;

/** Multiples of the single burn at the default cut-off (to within 3% over stretches 1.5–60). */
export const SPIRAL_MULTIPLE = { inward: 1.15, outward: 1.10 } as const;

/** Duty at the default cut-off, by stretch (ra / rp). */
const DUTY: Record<'inward' | 'outward', [number, number][]> = {
  inward: [[1.5, 0.254], [2, 0.235], [4, 0.183], [8, 0.134], [16, 0.095], [32, 0.066], [60, 0.048]],
  outward: [[1.5, 0.301], [2, 0.312], [4, 0.322], [8, 0.314], [16, 0.296], [32, 0.275], [60, 0.254]],
};

/** The duty for a stretch, interpolated in log stretch (held at the table's ends). */
export function spiralDuty(dir: 'inward' | 'outward', stretch: number): number {
  const t = DUTY[dir];
  if (stretch <= t[0][0]) return t[0][1];
  if (stretch >= t[t.length - 1][0]) return t[t.length - 1][1];
  const i = t.findIndex(([s]) => s > stretch) - 1, [s0, d0] = t[i], [s1, d1] = t[i + 1];
  return d0 + (d1 - d0) * Math.log(stretch / s0) / Math.log(s1 / s0);
}

export interface StretchedSpiral { dvKms: number; impulsiveKms: number; duty: number; thrustDays?: number; days?: number }

/**
 * The spiral from an ellipse rp × ra (km) round a body of GM mu (km³/s²) to a circle at rp (inward) or
 * ra (outward). With the drive's acceleration (m/s²), also its time: thrusting, and in all.
 */
export function stretchedSpiral(mu: number, rp: number, ra: number, dir: 'inward' | 'outward', accelMs2?: number): StretchedSpiral {
  const a = (rp + ra) / 2;
  const impulsive = dir === 'inward' ? Math.sqrt(mu * (2 / rp - 1 / a)) - Math.sqrt(mu / rp) : Math.sqrt(mu / ra) - Math.sqrt(mu * (2 / ra - 1 / a));
  const dv = SPIRAL_MULTIPLE[dir] * impulsive, duty = spiralDuty(dir, ra / rp);
  if (!accelMs2) return { dvKms: dv, impulsiveKms: impulsive, duty };
  const thrustDays = dv * 1000 / accelMs2 / 86400;
  return { dvKms: dv, impulsiveKms: impulsive, duty, thrustDays, days: thrustDays / duty };
}
