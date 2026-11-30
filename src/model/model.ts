import type { Day, Id, Window as EdgeWindow } from '../data/schema';

// The one place physics fidelity changes. Everything above asks these questions
// and never looks at coordinates directly. L0 answers from the world's authored
// tables; L1 will compute the same answers from circular coplanar orbits.

export interface Vec2 { x: number; y: number }

export interface TransferCost {
  kind: 'local' | 'interplanetary';
  departureKms: number; // for local edges: the whole burn
  transitKms: number;
  arrivalKms: number;
  aerocaptureKms: number; // how much of arrival an aeroshell can cover
  tripDays: number;
  departDay: Day; // actual departure (may be later than requested, to reach a window)
  offOptimumDays: number;
  thrust: 'high' | 'low';
  flyby: boolean; // no arrival: the stack passes the destination
}

export interface DepartureWindow { optimum: Day; open: Day; close: Day }

export interface PhysicsModel {
  level: number;
  position(body: Id, t: Day): Vec2;
  /** Cost of flying an edge variant, departing as soon as possible on or after `earliest`. */
  transfer(edge: Id, variant: Id, earliest: Day): TransferCost;
  windows(edge: Id, variant: Id, range: [Day, Day]): DepartureWindow[];
}

export function windowsIn(w: EdgeWindow, range: [Day, Day]): DepartureWindow[] {
  const out: DepartureWindow[] = [];
  const k0 = Math.floor((range[0] - w.half_width_d - w.first_optimum_d) / w.period_d);
  for (let k = Math.max(0, k0); ; k++) {
    const opt = w.first_optimum_d + k * w.period_d;
    if (opt - w.half_width_d > range[1]) break;
    if (opt + w.half_width_d >= range[0]) out.push({ optimum: opt, open: opt - w.half_width_d, close: opt + w.half_width_d });
  }
  return out;
}
