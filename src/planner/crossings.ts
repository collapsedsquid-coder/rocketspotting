/**
 * Crossing options for the leg optimizer: the other direction from the arrival options, spending Δv
 * to arrive sooner. Every departure day from when the train is ready to the leg's own window, every trip
 * time from well under to a little over the leg's: the cheapest crossing arriving by each of a few
 * dates. "Leave now" (the cheapest trip leaving the day the train is ready) is always offered, however
 * bad, to show what waiting buys. Where the destination has an aerocapture and a shell in the catalog can
 * take the entry, the same again with the aerocapture doing the arriving: it is what makes a fast
 * arrival affordable.
 */
import type { Catalog, Day, Id, World } from '../data/schema';
import { fixedTransfer, phased, SLOW_SYNODIC_D } from '../model/live';
import { planetOfNode } from '../model/l1';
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
  /** Phasing loops: whole loops round the Sun on the way. */
  revs?: number;
}

interface Point { d: Day; tof: number; arrive: Day; dep: number; mid: number; arr: number; vinf: number; aero?: ArrivalOption; aeroDv?: number }

/**
 * The options for a leg from → to whose train is ready on `ready`, against the leg as it stands
 * (leaving `baseDepart`, arriving `baseArrive`). The best rated shell in the catalog decides which
 * aerocaptures are possible.
 */
/** The grid the searches share: every departure day from ready to the leg's window, trip times 30–130% of the leg's. */
function grid(w: World, from: Id, to: Id, ready: Day, baseDepart: Day, baseArrive: Day, each: (p: Point) => void) {
  const baseTof = Math.max(30, baseArrive - baseDepart);
  const nD = 30, nT = 30, span = Math.max(0, baseDepart - ready);
  const days = span < 1 ? [ready] : Array.from({ length: nD + 1 }, (_, k) => ready + (span * k) / nD);
  for (const d of days) for (let k = 0; k <= nT; k++) {
    const tof = baseTof * (0.3 + (1.0 * k) / nT);
    const f = fixedTransfer(w, from, to, d, tof);
    if (f) each({ d, tof, arrive: d + tof, dep: f.cost.departureKms, mid: f.cost.transitKms, arr: f.cost.arrivalKms, vinf: f.vinfIn });
  }
}

/**
 * Rebalancing a leg: the crossing (departure day and trip time, on the same grid) that burns the least
 * propellant, given how it departs (an assist taking up to assistKms off the departure burn) and how it
 * arrives (an arrival option, by id, worked out again at each crossing's arrival speed; else the plain
 * burn). Propellant is priced per km/s by each drive's exhaust speed (km/s): the main drive's for burns,
 * the traction drive's for spirals. With an assist at the start, the cheapest crossing spends more there.
 */
export function rebalance(w: World, from: Id, to: Id, ready: Day, baseDepart: Day, baseArrive: Day,
  o: { assistKms: number; arrivalOption?: string; veHigh: number; veLow?: number }): CrossingOption | undefined {
  let best: { p: Point; cost: number; opt?: ArrivalOption } | undefined;
  grid(w, from, to, ready, baseDepart, baseArrive, p => {
    const opt = o.arrivalOption ? arrivalOptions(w, to, p.vinf).find(x => x.option === o.arrivalOption) : undefined;
    if (o.arrivalOption && !opt) return;
    const high = Math.max(0, p.dep - o.assistKms) + p.mid + (opt ? opt.impulsiveKms : p.arr), low = opt?.tractionKms ?? 0;
    // (Ties, where the assist covers the whole departure, go to the earliest arrival: the free speed spent on time.)
    const cost = high / o.veHigh + (low ? low / (o.veLow ?? o.veHigh) : 0) + p.arrive * 1e-9;
    if (!best || cost < best.cost) best = { p, cost, opt };
  });
  if (!best) return undefined;
  const { p, opt } = best as { p: Point; opt?: ArrivalOption };
  return { id: 'rebalanced', name: 'Rebalanced for propellant', departDay: Math.round(p.d), tofD: Math.round(p.tof), arriveDay: Math.round(p.d) + Math.round(p.tof), vinfIn: Math.round(p.vinf * 100) / 100,
    departureKms: p.dep, transitKms: p.mid, arrivalKms: opt ? opt.impulsiveKms : p.arr, dvKms: Math.round((p.dep + p.mid + (opt ? opt.impulsiveKms + opt.tractionKms : p.arr)) * 100) / 100, ...(opt ? { arrival: opt } : {}) };
}

export function crossingOptions(w: World, cat: Catalog, from: Id, to: Id, ready: Day, baseDepart: Day, baseArrive: Day): CrossingOption[] {
  const baseTof = Math.max(30, baseArrive - baseDepart);
  const shellKms = Math.max(0, ...cat.car_types.filter(t => t.kind === 'aeroshell').map(t => t.max_entry_kms ?? 0));
  const pts: Point[] = [];
  grid(w, from, to, ready, baseDepart, baseArrive, p => {
    const aero = arrivalOptions(w, to, p.vinf).filter(o => o.pieces.some(x => x.kind === 'aerocapture') && !o.needs.traction && (o.needs.aeroshellKms ?? Infinity) <= shellKms);
    const best = aero.sort((a, b) => a.impulsiveKms - b.impulsiveKms)[0];
    if (best) { p.aero = best; p.aeroDv = best.impulsiveKms; }
    pts.push(p);
  });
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
  return [...out, ...phasingOptions(w, from, to, ready, baseDepart, baseArrive)];
}

/**
 * Phasing loops, for pairs on orbits close together (Ceres and Psyche) whose windows come decades
 * apart: rather than wait for the two to line up, the train leaves within the coming year onto an orbit
 * a little faster or slower than its own, loops the Sun a few times gaining or losing angle on the
 * target, and arrives (live.ts's phased). For each number of loops (1–4), the cheapest arriving before
 * the leg as it stands.
 */
export function phasingOptions(w: World, from: Id, to: Id, ready: Day, baseDepart: Day, baseArrive: Day): CrossingOption[] {
  const pa = planetOfNode(w, from), pb = planetOfNode(w, to);
  const period = (id?: Id) => (w.bodies.find(b => b.id === id)?.position as { period_d?: number } | undefined)?.period_d;
  const p1 = period(pa?.id), p2 = period(pb?.id);
  if (!pa || !pb || pa.id === pb.id || !p1 || !p2) return [];
  // Only for slow pairs; each must arrive before the leg as it stands (so none where it already leaves soon).
  if (1 / Math.abs(1 / p1 - 1 / p2) <= SLOW_SYNODIC_D) return [];
  const r2 = (x: number) => Math.round(x * 100) / 100;
  // Nothing far dearer than the leg as it stands (half as much again): a loop squeezed in just ahead of it is no option.
  const base = fixedTransfer(w, from, to, baseDepart, baseArrive - baseDepart);
  const cap = base ? 1.5 * (base.cost.departureKms + base.cost.transitKms + base.cost.arrivalKms) : Infinity;
  const out: CrossingOption[] = [];
  for (let n = 1; n <= 4; n++) {
    const b = phased(w, from, to, ready, n, baseArrive);
    if (!b || b.dv > cap) continue;
    out.push({ id: `phase-${n}`, name: `Phase over ${n} loop${n > 1 ? 's' : ''} round the Sun`, departDay: Math.round(b.departDay), tofD: Math.round(b.tofD), arriveDay: Math.round(b.departDay) + Math.round(b.tofD),
      vinfIn: r2(b.vinf2), departureKms: b.dep, transitKms: b.mid, arrivalKms: b.arr, dvKms: r2(b.dv), revs: n });
  }
  return out;
}
