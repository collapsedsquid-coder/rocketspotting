import type { Day, Id, InnerWindow, Window as EdgeWindow } from '../data/schema';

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
  lineup?: { day: Day; offDays: number }; // an inner window's lineup (the Moon, for a throw): when, and how far off it the departure is
  thrust: 'high' | 'low';
  flyby: boolean; // no arrival: the stack passes the destination
  /** A local hop of two burns (worked out live): the one leaving and the one arriving, which add up to departureKms. */
  split?: { departureKms: number; arrivalKms: number };
  /** A low-thrust crossing between planets in its three parts: days spiralling out of the first planet's
   *  space (departureKms), crossing (transitKms, a Hohmann flown with long burns, on the main drive) and
   *  spiralling into the second's (arrivalKms). They add up to tripDays. */
  spiralDays?: { out: number; cross: number; in: number };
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

/** The inner optimums (lineups) inside one outer window: k counts outer windows from the first. */
export function lineupsIn(w: EdgeWindow, iw: InnerWindow, outer: DepartureWindow): Day[] {
  const k = Math.round((outer.optimum - w.first_optimum_d) / w.period_d);
  const p = iw.period_d;
  const phase = ((((iw.first_optimum_d + k * iw.shift_per_window_d) % p) + p) % p); // 0..p, from the optimum
  const out: Day[] = [];
  for (let t = outer.optimum + phase - p * Math.ceil((outer.optimum + phase - outer.open) / p); t <= outer.close; t += p) {
    if (t >= outer.open) out.push(t);
  }
  return out;
}
