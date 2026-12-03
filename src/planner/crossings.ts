/**
 * Crossing options for the route optimizer: the other direction from the arrival options, spending Δv
 * to arrive sooner. Every departure day from when the train is ready to the leg's own window, every trip
 * time from well under to a little over the leg's: the cheapest crossing arriving by each of a few
 * dates. "Leave now" (the cheapest trip leaving the day the train is ready) is always offered, however
 * bad, to show what waiting buys. Where the destination has an aerocapture and a shell in the catalog can
 * take the entry, the same again with the aerocapture doing the arriving: it is what makes a fast
 * arrival affordable.
 */
import type { Catalog, Day, Id, World } from '../data/schema';
import { fixedTransfer } from '../model/live';
import { arrivalOptions, type ArrivalOption } from './arrivals';

export interface CrossingOption {
  id: string; name: string;
  departDay: Day; tofD: number; arriveDay: Day;
  vinfIn: number;
  /** Burns: leaving, a mid-course plane change, arriving (by burn, or the aerocapture option's own burns). */
  departureKms: number; transitKms: number; arrivalKms: number;
  dvKms: number;
  /** The aerocapture it arrives by, if any (its pieces replace the arrival burn). */
  arrival?: ArrivalOption;
}

interface Point { d: Day; tof: number; arrive: Day; dep: number; mid: number; arr: number; vinf: number; aero?: ArrivalOption; aeroDv?: number }

/**
 * The options for a leg from → to whose train is ready on `ready`, against the leg as it stands
 * (leaving `baseDepart`, arriving `baseArrive`). The best rated shell in the catalog decides which
 * aerocaptures are possible.
 */
export function crossingOptions(w: World, cat: Catalog, from: Id, to: Id, ready: Day, baseDepart: Day, baseArrive: Day): CrossingOption[] {
  const baseTof = Math.max(30, baseArrive - baseDepart);
  const shellKms = Math.max(0, ...cat.car_types.filter(t => t.kind === 'aeroshell').map(t => t.max_entry_kms ?? 0));
  const pts: Point[] = [];
  const nD = 30, nT = 30, span = Math.max(0, baseDepart - ready);
  const days = span < 1 ? [ready] : Array.from({ length: nD + 1 }, (_, k) => ready + (span * k) / nD);
  for (const d of days) for (let k = 0; k <= nT; k++) {
    const tof = baseTof * (0.3 + (1.0 * k) / nT); // 30% to 130% of the leg's own trip
    const f = fixedTransfer(w, from, to, d, tof);
    if (!f) continue;
    const c = f.cost, p: Point = { d, tof, arrive: d + tof, dep: c.departureKms, mid: c.transitKms, arr: c.arrivalKms, vinf: f.vinfIn };
    const aero = arrivalOptions(w, to, f.vinfIn).filter(o => o.pieces.some(x => x.kind === 'aerocapture') && !o.needs.traction && (o.needs.aeroshellKms ?? Infinity) <= shellKms);
    const best = aero.sort((a, b) => a.impulsiveKms - b.impulsiveKms)[0];
    if (best) { p.aero = best; p.aeroDv = best.impulsiveKms; }
    pts.push(p);
  }
  if (!pts.length) return [];
  const total = (p: Point, aero: boolean) => p.dep + p.mid + (aero ? p.aeroDv! : p.arr);
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const make = (id: string, name: string, p: Point, aero: boolean): CrossingOption => ({
    id, name, departDay: Math.round(p.d), tofD: Math.round(p.tof), arriveDay: Math.round(p.d) + Math.round(p.tof), vinfIn: r2(p.vinf),
    departureKms: p.dep, transitKms: p.mid, arrivalKms: aero ? p.aeroDv! : p.arr, dvKms: r2(total(p, aero)), ...(aero ? { arrival: p.aero } : {}),
  });
  const out: CrossingOption[] = [];
  const cheapest = (ps: Point[], aero: boolean) => ps.filter(p => !aero || p.aero).reduce<Point | undefined>((b, p) => !b || total(p, aero) < total(b, aero) ? p : b, undefined);
  const hasAero = pts.some(p => p.aero);
  for (const aero of hasAero ? [false, true] : [false]) {
    const tag = aero ? ', with aerocapture' : '';
    // Leave now: the cheapest trip leaving the day the train is ready.
    const now = cheapest(pts.filter(p => Math.abs(p.d - ready) < 0.5), aero);
    if (now) out.push(make(`now${aero ? '-aero' : ''}`, `Leave now${tag}`, now, aero));
    // Sooner: the cheapest arriving by each of a few dates between when the train is ready and the leg's arrival.
    const whole = baseArrive - ready;
    for (const f of [0.15, 0.3, 0.45]) {
      const by = baseArrive - f * whole;
      const p = cheapest(pts.filter(x => x.arrive <= by), aero);
      if (p && !out.some(o => o.departDay === Math.round(p.d) && o.tofD === Math.round(p.tof) && !!o.arrival === aero)) out.push(make(`sooner-${Math.round(f * 100)}${aero ? '-aero' : ''}`, `Arrive ${Math.round(baseArrive - (p.d + p.tof))} d sooner${tag}`, p, aero));
    }
    // With aerocapture, on the leg's own dates too: no sooner, but the arrival burn mostly gone.
    if (aero) { const own = cheapest(pts.filter(p => Math.abs(p.arrive - baseArrive) < baseTof * 0.05), true); if (own) out.push(make('own-aero', 'On its own dates, with aerocapture', own, true)); }
  }
  return out;
}
