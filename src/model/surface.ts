// Climbing off an airless body and coming down onto it: what a landing or a liftoff costs.
//
// The floor is the ideal climb: one instant burn at the surface onto an ellipse whose top is the orbit
// wanted (or the Lagrange point), and a small one there to match it. A real climb also pays gravity and
// steering losses, more the lower the thrust-to-weight: a ship that can barely lift itself spends its
// first minutes holding itself up. scripts/ascent-sim.ts flies the climb (constant thrust, the pitch law
// searched for the least Δv) at T/W 1.5–5 from the Moon, Europa and Callisto; the losses fit
//     Δv ≈ ideal × (1 + LOSS / (T/W)²)
// with T/W against the local gravity at liftoff. The Apollo ascent stage, T/W about 2 on the Moon,
// needed about 1.85 km/s to orbit: the sum gives 1.83 to 100 km.
// A landing is the climb flown backwards, plus a margin to hover and pick the spot.
import { PHYS } from './l1';

export const LOSS = 0.23;
/** The thrust-to-weight stored routes are worked out for: a lander's design point. */
export const DESIGN_TWR = 2;
/** What a landing costs over the climb: about a minute hovering to pick the spot, against local gravity
 *  (about 0.1 km/s on the Moon, as in Apollo's budgets; next to nothing on a small body). */
export const HOVER_S = 60;
export const landingMargin = (gMs2: number) => HOVER_S * gMs2 / 1000;

const vis = (mu: number, r: number, a: number) => Math.sqrt(mu * (2 / r - 1 / a));

/** The ideal climb from the surface to a circular orbit h km up (instant burns). */
export function idealClimb(mu: number, R: number, h: number): number {
  const r2 = R + h, a = (R + r2) / 2, vp = vis(mu, R, a);
  return vp + (Math.sqrt(mu / r2) - vp * R / r2);
}

/**
 * The ideal climb from the surface to a point r km out that moves at w·r (rad/s) round the body,
 * a Lagrange point of a moon and its planet: onto an ellipse whose top is there, then matching it.
 */
export function idealClimbTo(mu: number, R: number, r: number, w: number): number {
  const a = (R + r) / 2, vp = vis(mu, R, a);
  return vp + Math.abs(w * r - vp * R / r);
}

/** Add the gravity and steering losses at a thrust-to-weight. */
export const withLosses = (ideal: number, twr = DESIGN_TWR) => ideal * (1 + LOSS / (twr * twr));

/** A moon's Hill radius (km) and the rate its Lagrange points go round it (rad/s), from its orbit. */
export function lagrange(moon: string, planet: string, orbitKm: number, periodD: number) {
  return { r: orbitKm * Math.cbrt(PHYS[moon].mu / (3 * PHYS[planet].mu)), w: 2 * Math.PI / (periodD * 86400) };
}
