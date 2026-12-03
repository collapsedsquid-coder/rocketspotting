// A leg over its next windows: for a regular run, what matters is the typical window, not the next
// one. Each window worked out live (level 2's Lambert on real orbits) and, for a route with moon
// passes, costed with the best pass at each end on that window's arc.

import type { Day, Id, World } from '../data/schema';
import { liveLeg } from '../model/live';
import { moonEnds } from './flybys';

export interface WindowStats { n: number; dvs: number[]; days: number[]; departs: Day[]; median: number; min: number; max: number; medianDays: number }

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };

/**
 * The next `n` windows of a leg between planets, from `from` (game day), on a high-thrust drive: the
 * Δv and trip of each. With `moons`, each window's arc also takes the best moon pass at either end.
 * Null for a leg with no windows (inside a planet's system, or not modelled).
 */
export function windowStats(w: World, from: Id, to: Id, start: Day, n = 20, moons = false): WindowStats | null {
  const dvs: number[] = [], days: number[] = [], departs: Day[] = [];
  let day = start;
  const ends = moons ? moonEnds(w, from, to) : undefined;
  for (let k = 0; k < n; k++) {
    const l = liveLeg(w, from, to, day, { low: false });
    if ('unsupported' in l || l.departDay === undefined || !l.periodD || !isFinite(l.dvKms)) return k ? summary() : null;
    let dv = l.dvKms;
    // The same arc, with the best moon pass at each end in place of the plain burns there.
    if (ends && l.vinfOut !== undefined && l.vinfIn !== undefined) dv = l.dvKms - (l.departureKms ?? 0) - (l.arrivalKms ?? 0) + ends.out(l.vinfOut).dv + ends.in(l.vinfIn).dv;
    dvs.push(dv); days.push(l.tripDays); departs.push(l.departDay);
    day = l.departDay + l.periodD / 2; // on to the next window
  }
  return summary();
  function summary(): WindowStats {
    return { n: dvs.length, dvs, days, departs, median: median(dvs), min: Math.min(...dvs), max: Math.max(...dvs), medianDays: median(days) };
  }
}
