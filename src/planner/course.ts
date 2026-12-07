// The leg planner's sums: what a consist can do (Δv in hand on full tanks) and what a course of stops
// costs (Δv per leg at its best window, the windows, the time, and how often it could be flown).
// Estimates for planning, not a walk: no refuelling, no stays, no corrections beyond the model's.

import type { ArrivalPlan, CarType, Catalog, ParkingOrders, DeparturePlan, Day, Id, Leg, Mode, MoverClass, Op, Service, StayPhase, Voyage, World } from '../data/schema';
import type { PhysicsModel } from '../model/model';
import { carTypeOf, craftType, isLowThrustMode } from '../data/schema';
import { canPlace, slotsOf } from '../data/couplers';
import { isScoopable } from '../data/stations';
import { reach, trainPlumbing } from '../data/access';
import { holdsCargo, type Row } from './walk';
import type { FlybyRoute } from './flybys';
import { liveLeg } from '../model/live';
import type { FallPass } from '../model/pass';
import { crossingRule } from './services';

const G0 = 9.80665;

export interface ConsistCar { type: Id; cargo?: Id; qty: number }
/** What fills one of the mover's own spaces: a drive's tank (by mode id) or its hold. */
export interface ConsistFill { cargo?: Id; qty: number }
export interface Consist {
  mover: Id;
  /** How many of the mover, coupled together and burning together (default 1). Each brings its own
   *  couplers, tanks and hold; the tank and hold fills below are each one's. */
  count?: number;
  tanks?: Record<Id, ConsistFill>; // by mode id; a tank left out is full of its own propellant
  hold?: ConsistFill;
  cars: ConsistCar[];
}

/** A mover's own spaces, for the picker's top section: each drive's tank, then its hold. */
export interface OwnSpace { key: string; label: string; capT: number; capPersons?: number; choices: Id[]; main: boolean; tank?: Id; hold?: boolean }
export function ownSpaces(cat: Catalog, mover: MoverClass): OwnSpace[] {
  const main = primaryOf(mover);
  const out: OwnSpace[] = mover.modes.filter(m => (m.tank_t ?? 0) > 0).map(m => ({
    key: `tank:${m.id}`, tank: m.id, label: `${m.id} tank`, capT: m.tank_t!, main: m === main,
    choices: m.tank_propellants ?? (m.propellant ? [m.propellant] : []),
  }));
  if (mover.hold) out.push({ key: 'hold', hold: true, label: 'hold', capT: mover.hold.capacity_t ?? 0, capPersons: mover.hold.capacity_persons, main: false,
    choices: cat.cargo_types.filter(k => holdsCargo({ id: 'hold', kind: 'hold', dry_t: 0, ...mover.hold }, k.id, cat)).map(k => k.id) });
  return out;
}
/** What fills a mover's own space now: as set, or for a tank, full of its first propellant. */
export function ownFill(c: Consist, sp: OwnSpace): ConsistFill {
  if (sp.tank) return c.tanks?.[sp.tank] ?? { cargo: sp.choices[0], qty: sp.capT };
  return c.hold ?? { qty: 0 };
}
/** Whether a car's cargo is fuel for the main drive (a tender of its propellant). */
export function isMainFuel(cat: Catalog, mover: MoverClass | undefined, car: ConsistCar): boolean {
  const main = mover && primaryOf(mover);
  const t = cat.car_types.find(x => x.id === car.type);
  return !!main?.propellant && car.cargo === main.propellant && t?.kind === 'tender';
}

export const isLowThrust = (m: Mode) => isLowThrustMode(m);
/** How many of the consist's mover there are: 1 unless it says more. */
export const countOf = (c: Consist | undefined) => Math.max(1, Math.floor(c?.count ?? 1));
/** The couplers of n movers of a class, all together. */
const slotsOfN = (m: MoverClass, n: number) => Array.from({ length: n }, () => slotsOf(m)).flat();
const primaryOf = (c: MoverClass) => c.modes.find(m => m.primary) ?? c.modes[0];

export interface ConsistStats {
  mover?: MoverClass; mode?: Mode;
  /** How many of the mover. */
  count: number;
  dryT: number; cargoT: number; propT: number; fullT: number;
  dvKms: number; accelG: number;
  problems: string[];
}

/** A consist's masses and Δv on full tanks in its primary mode. Tenders of that mode's propellant add to its tank. */
export function consistStats(cat: Catalog, c: Consist | undefined): ConsistStats {
  const out: ConsistStats = { count: 1, dryT: 0, cargoT: 0, propT: 0, fullT: 0, dvKms: 0, accelG: 0, problems: [] };
  const mover = c && cat.mover_classes.find(m => m.id === c.mover);
  if (!c || !mover) return out;
  const mode = primaryOf(mover), n = countOf(c);
  Object.assign(out, { mover, mode, count: n });
  out.dryT = mover.dry_t * n;
  const personT = 0.1; // a person with kit, about 100 kg
  for (const sp of ownSpaces(cat, mover)) {
    const f = ownFill(c, sp);
    if (!f.cargo || f.qty <= 0) continue;
    const crew = cat.cargo_types.find(x => x.id === f.cargo)?.class === 'crew';
    const cap = crew ? sp.capPersons ?? 0 : sp.capT;
    if (!sp.choices.includes(f.cargo)) out.problems.push(`the ${sp.label} can't take ${f.cargo}`);
    else if (f.qty > cap + 1e-9) out.problems.push(`${f.qty} ${crew ? 'people' : 't'} of ${f.cargo} overfills the ${sp.label} (holds ${cap})`);
    // Each mover's tank or hold is filled the same.
    if (crew) out.cargoT += f.qty * personT * n;
    else if (sp.tank && f.cargo === mode?.propellant) out.propT += f.qty * n; // any tank of the main drive's propellant feeds it
    else out.cargoT += f.qty * n; // another drive's propellant, or the hold's cargo: carried, not burned
  }
  for (const car of c.cars) {
    // A small craft docked on a coupler of its size: it rides as cargo, with its fuel (the load).
    const craft = craftOf(cat, car.type);
    if (craft) {
      if (car.qty > craft.tankT + 1e-9) out.problems.push(`${car.qty} t overfills the ${craft.name}'s tank (holds ${craft.tankT})`);
      out.cargoT += craft.dryT + Math.max(0, car.qty);
      continue;
    }
    const t = cat.car_types.find(x => x.id === car.type);
    if (!t) { out.problems.push(`unknown car ${car.type}`); continue; }
    out.dryT += t.dry_t;
    if (!car.cargo) continue;
    if (car.qty <= 0) continue;
    const crew = cat.cargo_types.find(x => x.id === car.cargo)?.class === 'crew';
    const cap = crew ? t.capacity_persons ?? 0 : t.capacity_t ?? 0;
    if (!holdsCargo(t, car.cargo, cat)) out.problems.push(`a ${t.name ?? t.id} can't hold ${car.cargo}`);
    else if (car.qty > cap + 1e-9) out.problems.push(`${car.qty} ${crew ? 'people' : 't'} of ${car.cargo} overfills a ${t.name ?? t.id} (holds ${cap})`);
    if (crew) out.cargoT += car.qty * personT;
    else if (isMainFuel(cat, mover, car)) out.propT += car.qty;
    else out.cargoT += car.qty;
  }
  const sizes = c.cars.map(car => carTypeOf(cat, car.type)?.coupler ?? 'standard');
  if (c.cars.length > mover.max_cars * n || !canPlace(slotsOfN(mover, n), sizes)) out.problems.push(`its cars don't fit ${n > 1 ? `${n} ${mover.name}s'` : `${/^[AEIOU]/.test(mover.name) ? 'an' : 'a'} ${mover.name}'s`} couplers`);
  out.fullT = out.dryT + out.cargoT + out.propT;
  const empty = out.dryT + out.cargoT;
  if (mode?.isp_s && empty > 0) out.dvKms = mode.isp_s * G0 * Math.log(out.fullT / empty) / 1000;
  if (mode?.thrust_kn && out.fullT > 0) out.accelG = mode.thrust_kn * n / (out.fullT * G0);
  return out;
}

/** The car types that would still fit on a consist's couplers. */
/** A craft that docks: a mover class with a coupler of its own that isn't a station's (stations name their own size). */
const isCraft = (m: MoverClass) => !!m.coupler && !['station', 'installation'].includes(m.category ?? '');
/** A small craft as a consist car (its mover class id as the car type): its name, dry mass and fuel tank. */
export function craftOf(cat: Catalog, type: Id): { id: Id; name: string; dryT: number; tankT: number; propellant?: Id } | undefined {
  const m = cat.mover_classes.find(x => x.id === type && isCraft(x));
  return m && { id: m.id, name: m.name, dryT: m.dry_t, tankT: primaryOf(m)?.tank_t ?? 0, propellant: primaryOf(m)?.propellant };
}

/** The picker's groups of movers: the main categories, sailcraft apart, and everything else. */
export const MOVER_GROUPS: { key: string; label: string; has: (m: MoverClass) => boolean }[] = [
  { key: 'long-haul', label: 'Long-haul', has: m => m.category === 'long-haul' },
  { key: 'tug', label: 'Tugs', has: m => m.category === 'tug' },
  { key: 'tractor', label: 'Tractors', has: m => m.category === 'tractor' },
  { key: 'probe', label: 'Probes', has: m => m.category === 'probe' },
  { key: 'lander', label: 'Landers', has: m => m.category === 'lander' },
  { key: 'sail', label: 'Sailcraft', has: m => !!m.sail || m.modes.some(x => x.kind === 'sail') },
  { key: 'aerosled', label: 'Aerosleds', has: m => m.category === 'aerosled' },
  { key: 'slug', label: 'Slugs', has: m => m.category === 'slug' },
  { key: 'station', label: 'Stations', has: m => m.category === 'station' },
];
export const moverGroup = (m: MoverClass) => MOVER_GROUPS.find(g => g.has(m))?.key ?? 'other';

export function carsThatFit(cat: Catalog, c: Consist): Id[] {
  const mover = cat.mover_classes.find(m => m.id === c.mover), n = countOf(c);
  if (!mover || c.cars.length >= mover.max_cars * n) return [];
  const sizes = c.cars.map(car => carTypeOf(cat, car.type)?.coupler ?? 'standard');
  // Cars, and small craft that dock (a mover class with a coupler of its own).
  const candidates = [...cat.car_types, ...cat.mover_classes.filter(isCraft).map(m => craftType(cat, m.id)!)];
  return candidates.filter(t => canPlace(slotsOfN(mover, n), [...sizes, t.coupler ?? 'standard'])).map(t => t.id);
}

export interface LegPlan {
  from: Id; to: Id; edge?: Id; variant?: Id;
  dvKms: number; aerocaptureKms: number; tripDays: number; thrust: 'high' | 'low';
  /** The edge's window: how often it opens, and the next best departure. Undefined: always open. */
  windowPeriodD?: number; nextOptimum?: Day;
  options: number; // ways of flying the leg at all (the others are "creative")
  /** Where the numbers come from: the stored edge, or worked out live from the orbits. */
  source: 'stored' | 'live';
  kind?: 'local' | 'interplanetary';
  /** The burns, where they split (interplanetary, high thrust): leaving, on the way, arriving. */
  departureKms?: number; transitKms?: number; arrivalKms?: number;
  method?: string; notes?: string[];
  /** A low-thrust crossing between planets: its longer burn as a fraction of a lap round the Sun (1 or more: it spirals). */
  burnLaps?: number;
}

const dvOf = (t: { departureKms: number; transitKms: number; arrivalKms: number }) => t.departureKms + t.transitKms + t.arrivalKms;

/**
 * The plain way from one stop to the next on the consist's main drive: the "uncreative" Δv. A
 * high-thrust main drive flies the Hohmann transfer at its window (or the edge's plain burn: direct,
 * transfer, landing), never a fast, sail, low-thrust or flyby variant. A low-thrust main drive spirals
 * (its low-thrust variant), and a sail sails, falling back to the plain way where there's no such
 * variant. Engineless variants are never flown. Without a consist: a high-thrust drive.
 */
export function legPlan(w: World, model: PhysicsModel, from: Id, to: Id, now: Day, mover?: MoverClass): LegPlan {
  const e = w.edges.find(x => x.from === from && x.to === to);
  const none: LegPlan = { from, to, dvKms: NaN, aerocaptureKms: 0, tripDays: NaN, thrust: 'high', options: 0, source: 'stored' };
  if (!e) return none;
  const main = mover ? primaryOf(mover) : undefined;
  const flyable = e.variants.filter(v => !v.engineless && !v.flyby);
  const plain = flyable.filter(v => v.thrust !== 'low' && v.id !== 'sail' && v.id !== 'fast');
  const pickPlain = plain.find(v => v.id === 'hohmann') ?? plain[0];
  const v = main?.kind === 'sail' ? flyable.find(x => x.id === 'sail') ?? flyable.find(x => x.thrust === 'low') ?? pickPlain
    : main && isLowThrust(main) ? flyable.find(x => x.thrust === 'low') ?? pickPlain
    : pickPlain;
  if (!v) return { ...none, edge: e.id };
  const t = model.transfer(e.id, v.id, now);
  const win = v.window === null ? undefined : v.window ?? e.window;
  return { from, to, edge: e.id, variant: v.id, dvKms: dvOf(t), aerocaptureKms: t.aerocaptureKms, tripDays: t.tripDays, thrust: t.thrust,
    windowPeriodD: win?.period_d, nextOptimum: win ? t.departDay : undefined, options: flyable.length, source: 'stored',
    kind: e.kind, departureKms: t.departureKms, transitKms: t.transitKms, arrivalKms: t.arrivalKms };
}

export interface CycleEstimate {
  /** The loop flown: the course itself if it ends where it began, otherwise out and back the same way, or straight back to the start. */
  loop: Id[]; closed: boolean;
  firstRunD: number; // from now to the end of the first loop, waiting for windows
  periodD: number; // between starts once it settles into its windows
  dvKms: number; // Δv for one loop, each leg at its best
}

export type PlanLeg = (from: Id, to: Id, day: Day) => LegPlan;

/** The stored edges, as a PlanLeg. */
export const storedPlanner = (w: World, model: PhysicsModel, mover?: MoverClass): PlanLeg => (a, b, day) => legPlan(w, model, a, b, day, mover);

/**
 * Worked out live from the orbits (patched conics: level 2 between planets, level 1 within a system),
 * falling back to the stored edge where a place isn't modelled. A low-thrust main drive spirals.
 */
export function livePlanner(w: World, model: PhysicsModel, cat: Catalog, c: Consist | undefined, modeId?: Id): PlanLeg {
  const st = consistStats(cat, c);
  // A drive chosen for the leg in place of the main one (the leg optimizer's).
  const main = (modeId && st.mover?.modes.find(m => m.id === modeId)) || st.mode;
  const drive = { low: !!main && isLowThrust(main), thrustKn: main?.thrust_kn ? main.thrust_kn * st.count : undefined, ispS: main?.isp_s, massT: st.fullT || undefined };
  const isLpoint = (id: Id) => w.nodes.find(n => n.id === id)?.kind === 'lpoint';
  return (from, to, day) => {
    // To or from an L-point inside a planet's system, a stored edge (three-body figures) beats the
    // patched-conic stand-in. Between planets the live sums stand.
    if (isLpoint(from) || isLpoint(to)) {
      const s = legPlan(w, model, from, to, day, st.mover);
      if (s.kind === 'local' && s.variant && isFinite(s.dvKms)) return { ...s, notes: ['stored: three-body route, better than the patched-conic estimate'] };
    }
    const got = liveLeg(w, from, to, day, drive);
    const r = 'unsupported' in got || isFinite(got.dvKms) ? got : { unsupported: 'an orbit whose shape level 1 can\'t use' };
    if ('unsupported' in r) {
      const s = legPlan(w, model, from, to, day, st.mover);
      return { ...s, notes: [`stored: ${r.unsupported}`] };
    }
    return { from, to, edge: w.edges.find(e => e.from === from && e.to === to)?.id, variant: drive.low ? 'spiral' : 'hohmann',
      dvKms: r.dvKms, aerocaptureKms: 0, tripDays: r.tripDays >= 10 ? Math.round(r.tripDays) : Math.round(r.tripDays * 10) / 10, thrust: drive.low ? 'low' : 'high',
      windowPeriodD: r.departDay !== undefined && r.periodD ? Math.round(r.periodD) : undefined, nextOptimum: r.departDay !== undefined ? Math.round(r.departDay) : undefined, options: 1, source: 'live', method: r.method, notes: r.notes,
      kind: r.kind, departureKms: r.departureKms, transitKms: r.transitKms, arrivalKms: r.arrivalKms, ...(r.burnLaps !== undefined ? { burnLaps: r.burnLaps } : {}) };
  };
}

/** How long one loop takes and how often it can be flown, waiting for each leg's window. Stays take no time. */
export function cycleEstimate(course: Id[], now: Day, plan: PlanLeg, back: 'retrace' | 'direct' = 'retrace'): CycleEstimate | undefined {
  if (course.length < 2) return undefined;
  const closed = course[course.length - 1] === course[0];
  const loop = closed ? course : back === 'direct' ? [...course, course[0]] : [...course, ...course.slice(0, -1).reverse()];
  const legs = loop.slice(1).map((to, i) => [loop[i], to] as const);
  const first = legs.map(([a, b]) => plan(a, b, now));
  if (first.some(p => !p.variant || !isFinite(p.dvKms) || !isFinite(p.tripDays))) return { loop, closed, firstRunD: NaN, periodD: NaN, dvKms: NaN };
  const starts: Day[] = [];
  let t = now, firstEnd = now;
  for (let run = 0; run < 4; run++) {
    for (const [k, [a, b]] of legs.entries()) {
      const p = plan(a, b, t);
      const depart = p.nextOptimum ?? t;
      if (k === 0) starts.push(depart);
      t = depart + p.tripDays;
    }
    if (run === 0) firstEnd = t;
  }
  // Settled: the average gap between the later starts (the first may catch a window early).
  const periodD = (starts[3] - starts[1]) / 2;
  return { loop, closed, firstRunD: firstEnd - now, periodD, dvKms: first.reduce((a, p) => a + p.dvKms, 0) };
}

/**
 * Fuel a consist to just reach `needKms` on its main drive, last in, first out.
 * Short: fill the mover's own main tank; then fill its existing tenders of the main propellant, in
 * order, just enough; then add tenders on free couplers, each the smallest that carries what's still
 * missing (the biggest if none does), until it's enough or no coupler is free. Other cars are never
 * replaced, so it may still fall short.
 * Spare: the reverse: empty the tenders, last first, then the mover's tank, until the spare is gone.
 */
export function fixFuel(cat: Catalog, c: Consist, needKms: number): Consist {
  const mover = cat.mover_classes.find(m => m.id === c.mover);
  const main = mover && primaryOf(mover);
  if (!mover || !main?.propellant || !main.isp_s) return c;
  const P = main.propellant, k = Math.exp((needKms * 1.0001) / (main.isp_s * G0 / 1000)) - 1;
  // Propellant still missing (negative: spare) for the consist as it stands.
  const missing = (x: Consist) => { const s = consistStats(cat, x); return (s.fullT - s.propT) * k - s.propT; };
  const isTender = (type: Id) => { const t = cat.car_types.find(x => x.id === type); return !!t && t.kind === 'tender' && holdsCargo(t, P, cat); };
  const capOf = (type: Id) => cat.car_types.find(x => x.id === type)?.capacity_t ?? 0;
  // Loads in tenths of a tonne: rounded up when filling, so it's never just short, and down when emptying.
  const up = (q: number) => Math.ceil(q * 10 - 1e-6) / 10, down = (q: number) => Math.floor(q * 10 + 1e-6) / 10;
  let out: Consist = { ...c, tanks: { ...c.tanks }, cars: c.cars.map(x => ({ ...x })) };
  const tanks = ownSpaces(cat, mover).filter(sp => sp.main && sp.tank);
  if (missing(out) > 1e-9) {
    for (const sp of tanks) out.tanks![sp.tank!] = { cargo: P, qty: sp.capT };
    for (const car of out.cars) {
      const m = missing(out);
      if (m <= 1e-9) break;
      if (!isTender(car.type) || (car.cargo && car.cargo !== P)) continue;
      const have = car.cargo === P ? car.qty : 0;
      car.cargo = P; car.qty = Math.min(capOf(car.type), up(have + m));
    }
    for (;;) {
      const m = missing(out);
      if (m <= 1e-9) break;
      const fits = carsThatFit(cat, out).filter(isTender);
      if (!fits.length) break;
      // Each candidate's own dry mass adds to what's missing.
      const opts = fits.map(id => { const t = cat.car_types.find(x => x.id === id)!; return { id, cap: capOf(id), want: m + t.dry_t * k }; });
      const big = opts.filter(o => o.cap >= o.want).sort((a, b) => a.cap - b.cap)[0] ?? opts.sort((a, b) => b.cap - a.cap)[0];
      out = { ...out, cars: [...out.cars, { type: big.id, cargo: P, qty: Math.min(big.cap, up(big.want)) }] };
    }
    return out;
  }
  let spare = -missing(out);
  for (const car of [...out.cars].reverse()) {
    if (spare <= 1e-9) break;
    if (!isTender(car.type) || car.cargo !== P) continue;
    const q = Math.min(car.qty, down(spare));
    car.qty = Math.round((car.qty - q) * 10) / 10; spare -= q;
  }
  for (const sp of tanks) {
    if (spare <= 1e-9) break;
    const f = ownFill(out, sp);
    if (f.cargo !== P) continue;
    const q = Math.min(f.qty, down(spare));
    out.tanks![sp.tank!] = { cargo: P, qty: Math.round((f.qty - q) * 10) / 10 }; spare -= q;
  }
  return out;
}


// ---------- each leg's cost, from the walk ----------

/** One leg's cost, whole and, where it splits, the burns at each end (Δv in km/s, propellant in t). */
export interface LegCost {
  dvKms: number; propT?: number;
  /** The burn leaving and the burn arriving: an interplanetary leg's, or a local hop's two. Undefined for a leg that doesn't split. */
  departureKms?: number; arrivalKms?: number; departurePropT?: number; arrivalPropT?: number;
}

/**
 * Each leg's cost from the walk's rows, in course order, for the course map. Δv is what the leg
 * needs, the train's own and what the air or an assist gives; propellant only where the voyage has
 * movers to burn it.
 */
export function legCosts(rows: Row[], legs: number, fuel = true): LegCost[] {
  const out: LegCost[] = Array.from({ length: legs }, () => ({ dvKms: 0 }));
  for (const r of rows) {
    if (r.leg === undefined || !out[r.leg] || r.kind === 'stay') continue;
    const c = out[r.leg], dv = r.dvOwn + r.dvExt;
    c.dvKms += dv;
    if (fuel) c.propT = (c.propT ?? 0) + r.propUsed;
    if (r.kind === 'departure') { c.departureKms = dv; if (fuel) c.departurePropT = r.propUsed; }
    if (r.split) { c.departureKms = r.split.departureKms; c.arrivalKms = r.split.arrivalKms; if (fuel) { c.departurePropT = r.split.departurePropT; c.arrivalPropT = r.split.arrivalPropT; } }
    if (r.kind === 'arrival') { c.arrivalKms = dv; if (fuel) c.arrivalPropT = r.propUsed; }
  }
  return out;
}


// ---------- a course as a voyage ----------

/**
 * What the leg optimizer put in place of a leg: a flyby route; an arrival in pieces; or a crossing on
 * fixed dates (leave now, or a faster one), perhaps with an arrival in pieces (an aerocapture).
 */
export type Crossing = { name: string; departDay: number; tofD: number; revs?: number };
/**
 * The drives a leg is flown on, where the leg optimizer chose them: mode, the drive for the leg itself (an
 * impulsive one burns at the window; a low-thrust one spirals the whole way), and spiral, the low-thrust
 * mode that flies an arrival's spirals. Unset: the consist's main drive, and the walk's own pick for spirals.
 */
export interface DrivePlan { mode: Id; spiral?: Id }
export type LegRoute = FlybyRoute | { arrival?: ArrivalPlan; crossing?: Crossing; departure?: DeparturePlan; drive?: DrivePlan } | PassRoute;
/** The leg doesn't stop at its end: it passes through, on the lunar fall (see the model's FallPass). */
export type PassRoute = { pass: FallPass };
/** Not a flyby route: an arrival in pieces, a crossing on fixed dates, or both. */
export type PiecesRoute = { arrival?: ArrivalPlan; crossing?: Crossing; departure?: DeparturePlan; drive?: DrivePlan };
export const isArrival = (r: LegRoute | undefined): r is PiecesRoute => !!r && !('via' in r) && !('pass' in r);
export const isPass = (r: LegRoute | undefined): r is PassRoute => !!r && 'pass' in r;

/**
 * The Planner's course as a draft voyage: what the Planner walks for its breakdown, and what it
 * sends to Voyages. Each leg names the stored edge and variant the Planner flew it on, or, where it
 * worked the leg out live, just its two ends. The setup is a day's stay at the first stop that couples
 * the consist's cars, loads them and fuels the mover's tanks as the consist has them; each later stop
 * is a stay of no time (the walk adds waits for windows). With no consist it is a pseudovoyage: no
 * movers, a course kept to try consists on.
 */
export function courseToVoyage(cat: Catalog, w: World, course: Id[], plan: PlanLeg, now: Day, consist: Consist | undefined, id: Id, routes: Record<number, LegRoute> = {}, orders?: Orders, repeats = false, service = false, park?: ParkingOrders): Voyage {
  // With orders (the phase customizer's), each stop's ops are its orders, and the first stop is two
  // stays: the setup's (once) and the prep's; else the consist made up at the first stop in one.
  const ops: Op[] = orders && consist ? ordersToOps(cat, consist, orders[0] ?? []) : [];
  const setupOps: Op[] = orders && consist ? ordersToOps(cat, consist, orders[SETUP] ?? []) : [];
  // Repeating, the closing stay (back at the start) is the next run's prep: the prep's orders again, after its own.
  const lastK = course.length - 1;
  if (consist && !orders) {
    consist.cars.forEach((car, i) => {
      const as = `c${i + 1}`;
      ops.push({ op: 'couple', car_type: car.type, as });
      if (car.cargo && car.qty > 0) ops.push({ op: 'load', car: as, cargo: car.cargo, qty: car.qty });
    });
    // Each mover's hold ('hold', 'hold2', …) and tanks as the consist has them (full unless set, and the
    // fuel fix may trim them); a refuel's amount is for all the movers' tanks together.
    const n = countOf(consist);
    if (consist.hold?.cargo && consist.hold.qty > 0) for (let k = 0; k < n; k++) ops.push({ op: 'load', car: k ? `hold${k + 1}` : 'hold', cargo: consist.hold.cargo, qty: consist.hold.qty });
    const mover = cat.mover_classes.find(m => m.id === consist.mover);
    for (const sp of mover ? ownSpaces(cat, mover).filter(x => x.tank) : []) {
      const f = ownFill(consist, sp);
      if (f.cargo && f.qty > 0) ops.push(f.qty >= sp.capT - 1e-9 ? { op: 'refuel', cargo: f.cargo, target: 'tanks', qty: 'fill' } : { op: 'refuel', cargo: f.cargo, target: 'tanks', qty: Math.round(f.qty * n * 10) / 10 });
    }
  }
  const name = (n: Id) => w.nodes.find(x => x.id === n)?.name ?? n;
  const legs: Leg[] = course.slice(1).map((to, i) => {
    const from = course[i], l = plan(from, to, now);
    const stopOps = orders && consist ? [...ordersToOps(cat, consist, orders[i + 1] ?? []), ...(repeats && i + 1 === lastK ? ops : [])] : [];
    const stay: StayPhase = { type: 'stay', node: to, duration_d: 0, ...(stopOps.length ? { ops: stopOps } : {}) };
    // A leg the leg optimizer replaced with flybys: its planets and dates.
    const r = routes[i];
    // Into a pass: no stay there; on the pass's dates. Out of one: worked out live from it.
    const r1 = (x: number) => Math.round(x * 10) / 10;
    // In a service, a pass takes each run's best lineup, and a crossing on fixed dates becomes a rule.
    if (isPass(r)) return { from, to, pass: service ? { kind: 'fall' as const, lineup: 'best' as const } : { kind: 'fall' as const, burn_d: r1(r.pass.burnDay), tof_d: r1(r.pass.tofD) }, phases: [] };
    if (i > 0 && isPass(routes[i - 1])) return { from, to, ...(isArrival(r) && r.arrival ? { arrival: { option: r.arrival.option, name: r.arrival.name, vinf_kms: r.arrival.vinf_kms, pieces: r.arrival.pieces } } : {}), phases: [stay] };
    // An arrival in pieces: the leg as planned, arriving its own way.
    if (isArrival(r)) {
      // The plan alone, not the optimizer's extras.
      const arrival = r.arrival ? { option: r.arrival.option, name: r.arrival.name, vinf_kms: r.arrival.vinf_kms, pieces: r.arrival.pieces } : undefined;
      const departure = r.departure ? { option: r.departure.option, name: r.departure.name, assist: r.departure.assist } : undefined;
      // A drive chosen for the leg: its mode, corrections on the same drive, and the arrival's spirals on
      // the spiral drive. Then the leg is worked out live on that drive.
      const dr = r.drive;
      if (arrival && dr?.spiral) arrival.pieces = arrival.pieces.map(p => p.thrust === 'low' ? { ...p, mode: dr.spiral } : p);
      const extra = { ...(arrival ? { arrival } : {}), ...(departure ? { departure } : {}), ...(dr ? { mode: dr.mode, correction_mode: dr.spiral ?? dr.mode } : {}) };
      // A crossing on fixed dates is a live leg with its departure and trip time.
      if (r.crossing && service) {
        const rule = crossingRule(w, from, to, r.crossing.departDay, r.crossing.tofD, r.crossing.name === 'Leave now' ? r.crossing.departDay : undefined);
        if (rule) return { from, to, rule, ...(r.crossing.revs ? { revs: r.crossing.revs } : {}), ...extra, phases: [stay] };
      }
      if (r.crossing) return { from, to, depart_d: r.crossing.departDay, tof_d: r.crossing.tofD, ...(r.crossing.revs ? { revs: r.crossing.revs } : {}), ...extra, phases: [stay] };
      return !dr && l.source === 'stored' && l.edge && l.variant ? { edge: l.edge, variant: l.variant, ...extra, phases: [stay] } : { from, to, ...extra, phases: [stay] };
    }
    if (r && 'via' in r) return { from, to, via: r.via, ...(r.moonOut ? { moon_out: r.moonOut } : {}), ...(r.moonIn ? { moon_in: r.moonIn } : {}), depart_d: Math.round(r.departDay * 10) / 10, tofs_d: r.tofs.map(t => Math.round(t * 10) / 10), phases: [stay] };
    return l.source === 'stored' && l.edge && l.variant ? { edge: l.edge, variant: l.variant, phases: [stay] } : { from, to, phases: [stay] };
  });
  return {
    id, status: 'draft', ...(repeats ? { repeatable: true } : {}), movers: consist ? Array.from({ length: countOf(consist) }, () => consist.mover) : [],
    notes: `From the planner: ${course.map(name).join(' → ')}${repeats ? ', repeating' : ''}.${consist ? '' : ' No consist: a pseudovoyage.'}`,
    setup: { phases: setupOps.length
      ? [{ type: 'stay', node: course[0], duration_d: 1, ops: setupOps }, { type: 'stay', node: course[0], duration_d: 0, ops }]
      : [{ type: 'stay', node: course[0], duration_d: 1, ops }] },
    legs,
    ...(park && !repeats && consist ? { park } : {}),
  };
}

// ---------- Orders at each stop: the phase customizer ----------

/**
 * An order at a stop, as the phase customizer queues it. Cars are named by the handle their attach
 * gave them (c1, c2, …, unique over the voyage); 'tanks' and 'hold' are the movers' own (all of them,
 * with several). Loading propellant into 'tanks' is refuelling.
 */
/**
 * Whether a cargo in a car of this type only moves with the car: it can't reach the car through a
 * hatch (crew and parcels, in a car with one) or by hose (a fluid the car is plumbed for: a tender of
 * what the train's movers burn, a plumbed car, or any tank in a train with a manifold), so only a
 * shunter, or the car itself, moves it. A docked craft's hold is loaded as itself, and a scoop scoops.
 * `train`: the consist's movers and the cars in the train (for its plumbing).
 */
export const movesWithCar = (cat: Catalog, carType: Id, cargo: Id, train?: { consist: Consist; cars: Id[] }) => {
  const t = carTypeOf(cat, carType);
  if (!t || t.kind === 'mover' || (t.scoop && isScoopable(cat, cargo))) return false;
  const plumbing = trainPlumbing(cat, train ? Array(countOf(train.consist)).fill(train.consist.mover) : [], train?.cars ?? []);
  return !reach(cat, t, cargo, plumbing);
};

export type StopOrder = (
  // A car comes with what is in it: cargo that can't reach it without a shunter moves only with it (see movesWithCar).
  | { op: 'attach'; car: Id; as: string; cargo?: Id; qty?: number }
  | { op: 'detach'; car: string }
  | { op: 'load'; into: string; cargo: Id; qty: number }
  | { op: 'unload'; from: string; cargo: Id; qty: number }
) & {
  /** Which half of the stay: on arrival (start) or before leaving (end). Left out: by kind (atOf). */
  at?: 'start' | 'end';
};

/** The half of the stay an order runs in: as set, else unloads and detaches on arrival, loads and attaches before leaving. */
export const atOf = (o: StopOrder): 'start' | 'end' => o.at ?? (o.op === 'unload' || o.op === 'detach' ? 'start' : 'end');
/**
 * Each stop's orders, by its index in the course; and at the first stop two of them: -1, the setup
 * (done once, before the first run: attaching the cars), and 0, the prep (loading and fuelling, each
 * run: in a repeating voyage the closing stay does it again for the next run).
 */
export type Orders = Record<number, StopOrder[]>;
export const SETUP = -1;
export interface TrainCar { as: string; type: Id; contents: Record<Id, number> }
/** The train between orders: its cars and what they hold, the movers' tanks (by propellant) and holds. */
export interface TrainState { cars: TrainCar[]; tanks: Record<Id, number>; hold: Record<Id, number> }
/**
 * An order checked on the train: refused (ok false) only for what the train itself can't do (no room,
 * no coupler, no such car, a car not empty). What the place lacks today (no station, nothing there to
 * load) never refuses an order, since places change: it is a warning (`warn`), and the walk decides.
 */
export interface OrderCheck { ok: boolean; why?: string; warn?: string }

/** Unloads and detaches go first at a stop, then attaches and loads, as the walk does them. */
/** A stop's orders as they run: its arrival half, then its leaving half, each in the order queued. */
export const ordersInSequence = (list: StopOrder[]) => {
  const all = list.map((o, i) => ({ o, i }));
  return [...all.filter(x => atOf(x.o) === 'start'), ...all.filter(x => atOf(x.o) === 'end')];
};
const cloneTrain = (s: TrainState): TrainState => ({ cars: s.cars.map(c => ({ ...c, contents: { ...c.contents } })), tanks: { ...s.tanks }, hold: { ...s.hold } });
export const emptyTrain = (): TrainState => ({ cars: [], tanks: {}, hold: {} });

/** The room (t, or people for crew) a place in the train has for a cargo, or why it can't take it at all. */
export function roomFor(cat: Catalog, consist: Consist, s: TrainState, place: string, cargo: Id): { room: number; why?: string } {
  const mover = cat.mover_classes.find(m => m.id === consist.mover), n = countOf(consist);
  const ct = cat.cargo_types.find(k => k.id === cargo);
  if (!mover || !ct) return { room: 0, why: `no ${cargo}` };
  const crew = ct.class === 'crew';
  if (place === 'tanks') {
    const cap = mover.modes.filter(m => (m.tank_t ?? 0) > 0 && (m.tank_propellants ?? (m.propellant ? [m.propellant] : [])).includes(cargo)).reduce((a, m) => a + m.tank_t!, 0) * n;
    return cap > 0 ? { room: Math.max(0, cap - (s.tanks[cargo] ?? 0)) } : { room: 0, why: `the ${mover.name}'s tanks don't take ${ct.name ?? cargo}` };
  }
  if (place === 'hold') {
    if (!mover.hold) return { room: 0, why: `the ${mover.name} has no hold` };
    const t = { id: 'hold', kind: 'hold', dry_t: 0, ...mover.hold } as Parameters<typeof holdsCargo>[0];
    if (!holdsCargo(t, cargo, cat)) return { room: 0, why: `the ${mover.name}'s hold doesn't take ${ct.name ?? cargo}` };
    const cap = (crew ? mover.hold.capacity_persons ?? 0 : mover.hold.capacity_t ?? 0) * n;
    const used = crew ? s.hold[cargo] ?? 0 : Object.entries(s.hold).filter(([k]) => cat.cargo_types.find(x => x.id === k)?.class !== 'crew').reduce((a, [, q]) => a + q, 0);
    return { room: Math.max(0, cap - used) };
  }
  const car = s.cars.find(c => c.as === place);
  if (!car) return { room: 0, why: `no car ${place} in the train` };
  const t = carTypeOf(cat, car.type);
  if (!t || t.kind === 'mover') return { room: 0, why: `a ${t?.name ?? car.type} carries nothing` };
  if (!holdsCargo(t, cargo, cat)) return { room: 0, why: `a ${t.name ?? t.id} can't hold ${ct.name ?? cargo}` };
  const cap = crew ? t.capacity_persons ?? 0 : t.capacity_t ?? 0;
  const used = crew ? car.contents[cargo] ?? 0 : Object.entries(car.contents).filter(([k]) => cat.cargo_types.find(x => x.id === k)?.class !== 'crew').reduce((a, [, q]) => a + q, 0);
  return { room: Math.max(0, cap - used) };
}

/**
 * One order applied to the train, checked for what the hardware allows (room for a load, a free
 * coupler that fits, a station to leave a car at, an empty car to detach): not for whether the stop
 * has the cargo or car today, which is a warning (the walk with today's stock), not a block.
 */
/**
 * What a place allows: whether it is a station (cars are pulled off one and left at one), and, for a
 * load, why it can't be made there at all (away from a station: only a fluid the place holds, or loose
 * ore with a scoop). A plain function is the station test alone.
 */
export interface PlaceRules { station: (node: Id) => boolean; loadRefusal?: (node: Id, cargo: Id, into?: CarType) => string | undefined }
const rulesOf = (p: PlaceRules | ((node: Id) => boolean)): PlaceRules => (typeof p === 'function' ? { station: p } : p);

export function applyOrder(cat: Catalog, consist: Consist, s: TrainState, o: StopOrder, node: Id, place: PlaceRules | ((node: Id) => boolean)): OrderCheck {
  const { station: hasStation, loadRefusal } = rulesOf(place);
  const mover = cat.mover_classes.find(m => m.id === consist.mover), n = countOf(consist);
  if (!mover) return { ok: false, why: 'no mover' };
  if (o.op === 'attach') {
    const t = carTypeOf(cat, o.car);
    if (!t) return { ok: false, why: `no car type ${o.car}` };
    if (s.cars.some(c => c.as === o.as)) return { ok: false, why: `a car called ${o.as} is already in the train` };
    const sizes = [...s.cars.map(c => carTypeOf(cat, c.type)?.coupler ?? 'standard'), t.coupler ?? 'standard'];
    if (sizes.length > mover.max_cars * n || !canPlace(slotsOfN(mover, n), sizes)) return { ok: false, why: `no free ${t.coupler ?? 'standard'} coupler for a ${t.name ?? t.id}` };
    const contents: Record<Id, number> = {};
    if (o.cargo && (o.qty ?? 0) > 0) {
      if (t.kind === 'mover' || !holdsCargo(t, o.cargo, cat)) return { ok: false, why: `a ${t.name ?? t.id} can't hold ${o.cargo}` };
      const cap = cat.cargo_types.find(c => c.id === o.cargo)?.class === 'crew' ? t.capacity_persons ?? 0 : t.capacity_t ?? 0;
      if (o.qty! > cap + 1e-6) return { ok: false, why: `a ${t.name ?? t.id} only holds ${cap}` };
      contents[o.cargo] = o.qty!;
    }
    s.cars.push({ as: o.as, type: o.car, contents });
    return hasStation(node) ? { ok: true } : { ok: true, warn: `no station here today to pull a ${t.name ?? t.id} off` };
  }
  if (o.op === 'detach') {
    const i = s.cars.findIndex(c => c.as === o.car);
    if (i < 0) return { ok: false, why: `no car ${o.car} in the train` };
    const car = s.cars[i], t = carTypeOf(cat, car.type);
    // It leaves with whatever is in it.
    const here = t?.kind === 'mover' || hasStation(node);
    s.cars.splice(i, 1);
    return here ? { ok: true } : { ok: true, warn: `no station here today to leave it at` };
  }
  // Solid cargo moves with its car; a hold (the movers', or a docked craft's) is loaded as itself.
  const at = o.op === 'load' ? o.into : o.from;
  const inCar = at !== 'tanks' && at !== 'hold' ? s.cars.find(c => c.as === at) : undefined;
  if (inCar && movesWithCar(cat, inCar.type, o.cargo, { consist, cars: s.cars.map(c => c.type) }))
    return { ok: false, why: `it can't reach that car without a shunter (no hatch for it, or no plumbing): ${o.op === 'load' ? 'attach the car loaded' : 'detach the car with it'}` };
  if (o.op === 'load') {
    if (!(o.qty > 0)) return { ok: false, why: 'nothing to load' };
    const r = roomFor(cat, consist, s, o.into, o.cargo);
    if (r.why) return { ok: false, why: r.why };
    if (o.qty > r.room + 1e-6) return { ok: false, why: `only room for ${Math.round(r.room * 10) / 10} there` };
    const into = o.into === 'tanks' || o.into === 'hold' ? undefined : carTypeOf(cat, s.cars.find(c => c.as === o.into)!.type);
    const away = loadRefusal?.(node, o.cargo, into);
    const box = o.into === 'tanks' ? s.tanks : o.into === 'hold' ? s.hold : s.cars.find(c => c.as === o.into)!.contents;
    box[o.cargo] = (box[o.cargo] ?? 0) + o.qty;
    return away ? { ok: true, warn: `today, ${away}` } : { ok: true };
  }
  const box = o.from === 'tanks' ? undefined : o.from === 'hold' ? s.hold : s.cars.find(c => c.as === o.from)?.contents;
  if (!box) return { ok: false, why: o.from === 'tanks' ? "propellant isn't unloaded from the tanks" : `no car ${o.from} in the train` };
  const have = box[o.cargo] ?? 0;
  if (!(o.qty > 0) || have < o.qty - 1e-6) return { ok: false, why: `there's only ${Math.round(have * 10) / 10} of it there` };
  box[o.cargo] = have - o.qty;
  if (box[o.cargo] < 1e-9) delete box[o.cargo];
  return { ok: true };
}

/**
 * The orders along the course, each checked on the train as it stands then (unloads and detaches first
 * at each stop, then attaches and loads). A failing order is left out of the train. No orders at a pass.
 * The first stop runs the setup's orders, then the prep's. Repeating, the closing stay runs its own
 * orders and then the prep's again, for the next run (`mirror`, checked as they'd go).
 */
export function runOrders(cat: Catalog, consist: Consist | undefined, course: Id[], orders: Orders, hasStation: PlaceRules | ((node: Id) => boolean), repeats = false):
  { checks: Record<number, OrderCheck[]>; mirror: OrderCheck[]; after: Record<number, TrainState>; before: Record<number, TrainState> } {
  const checks: Record<number, OrderCheck[]> = {}, after: Record<number, TrainState> = {}, before: Record<number, TrainState> = {};
  let s = emptyTrain();
  const run = (node: Id, list: StopOrder[]) => {
    const out = list.map((): OrderCheck => ({ ok: true }));
    if (consist) for (const { o, i } of ordersInSequence(list)) {
      const trial = cloneTrain(s), c = applyOrder(cat, consist, trial, o, node, hasStation);
      out[i] = c;
      if (c.ok) s = trial;
    }
    return out;
  };
  let mirror: OrderCheck[] = [];
  const stops = course.length ? [SETUP, ...course.map((_, k) => k)] : [];
  for (const k of stops) {
    const node = course[Math.max(0, k)];
    // The orders don't track the propellant burnt between stops (the walk does): at a later stop the
    // tanks count as room to refuel, up to what they hold.
    if (k > 0) s.tanks = {};
    before[k] = cloneTrain(s);
    checks[k] = run(node, orders[k] ?? []);
    if (repeats && k === course.length - 1 && k > 0) mirror = run(node, orders[0] ?? []);
    after[k] = cloneTrain(s);
  }
  return { checks, mirror, after, before };
}

/** A handle for the next car attached: c1, c2, … not yet used anywhere in the orders. */
export function nextHandle(orders: Orders): string {
  const used = new Set(Object.values(orders).flat().filter((o): o is Extract<StopOrder, { op: 'attach' }> => o.op === 'attach').map(o => o.as));
  let k = 1; while (used.has(`c${k}`)) k++;
  return `c${k}`;
}

/** The consist as the first stop's orders: its cars attached (the setup, once), then loaded, its hold loaded and its tanks filled (the prep, each run). */
export function consistToSetup(cat: Catalog, consist: Consist): { setup: StopOrder[]; prep: StopOrder[] } {
  const all = consistToOrders(cat, consist);
  return { setup: all.filter(o => o.op === 'attach'), prep: all.filter(o => o.op !== 'attach') };
}
/** The consist as orders, all together: its cars attached and loaded, its hold loaded, its tanks filled. */
export function consistToOrders(cat: Catalog, consist: Consist): StopOrder[] {
  const out: StopOrder[] = [];
  const n = countOf(consist);
  // A car with solid cargo is attached loaded; one with a fluid or crew is attached, then filled.
  const solidIn = (car: ConsistCar) => !!car.cargo && car.qty > 0 && movesWithCar(cat, car.type, car.cargo, { consist, cars: consist.cars.map(c => c.type) });
  consist.cars.forEach((car, i) => out.push({ op: 'attach', car: car.type, as: `c${i + 1}`, ...(solidIn(car) ? { cargo: car.cargo, qty: car.qty } : {}) }));
  consist.cars.forEach((car, i) => {
    const as = `c${i + 1}`;
    if (car.cargo && car.qty > 0 && !solidIn(car)) out.push({ op: 'load', into: as, cargo: car.cargo, qty: car.qty });
  });
  if (consist.hold?.cargo && consist.hold.qty > 0) out.push({ op: 'load', into: 'hold', cargo: consist.hold.cargo, qty: consist.hold.qty * n });
  const mover = cat.mover_classes.find(m => m.id === consist.mover);
  const tanks: Record<Id, number> = {};
  for (const sp of mover ? ownSpaces(cat, mover).filter(x => x.tank) : []) {
    const f = ownFill(consist, sp);
    if (f.cargo && f.qty > 0) tanks[f.cargo] = (tanks[f.cargo] ?? 0) + Math.min(f.qty, sp.capT) * n;
  }
  for (const [cargo, qty] of Object.entries(tanks)) out.push({ op: 'load', into: 'tanks', cargo, qty: Math.round(qty * 1000) / 1000 });
  return out;
}

/**
 * The train as it leaves the first stop, as a consist: its movers, and the cars, hold and tanks the
 * first stop's orders gave it. What the Planner prices the legs with, the consist picker being only a
 * shortcut for those orders.
 */
export function trainConsist(cat: Catalog, consist: Consist, s: TrainState): Consist {
  const mover = cat.mover_classes.find(m => m.id === consist.mover), n = countOf(consist);
  const left = { ...s.tanks }, tanks: Record<Id, ConsistFill> = {};
  for (const sp of mover ? ownSpaces(cat, mover).filter(x => x.tank) : []) {
    const cargo = sp.choices.find(c => (left[c] ?? 0) > 1e-9) ?? sp.choices[0];
    const q = Math.min(sp.capT, (left[cargo] ?? 0) / n);
    if (cargo) left[cargo] = (left[cargo] ?? 0) - q * n;
    tanks[sp.tank!] = { cargo, qty: Math.max(0, q) };
  }
  const holdCargo = Object.keys(s.hold)[0];
  return {
    mover: consist.mover, ...(consist.count ? { count: consist.count } : {}), tanks,
    ...(holdCargo ? { hold: { cargo: holdCargo, qty: s.hold[holdCargo] / n } } : {}),
    cars: s.cars.map(c => { const k = Object.keys(c.contents)[0]; return { type: c.type, ...(k ? { cargo: k } : {}), qty: k ? c.contents[k] : 0 }; }),
  };
}

/** A stop's orders as the voyage's stay ops. */
export function ordersToOps(cat: Catalog, consist: Consist, list: StopOrder[]): Op[] {
  return ordersToOpsFrom(cat, consist, list).ops;
}

/** The same, with which order (its index in the list) each op came from. */
export function ordersToOpsFrom(cat: Catalog, consist: Consist, list: StopOrder[]): { ops: Op[]; from: number[] } {
  const n = countOf(consist), mover = cat.mover_classes.find(m => m.id === consist.mover);
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  const holds = Array.from({ length: n }, (_, k) => (k ? `hold${k + 1}` : 'hold'));
  const ops: Op[] = [], from: number[] = [];
  for (const { o, i } of ordersInSequence(list)) {
    addOps(o);
    while (from.length < ops.length) from.push(i);
  }
  return { ops, from };
  function addOps(o: StopOrder) {
    const n0 = ops.length;
    addOpsOf(o);
    for (let j = n0; j < ops.length; j++) (ops[j] as { at?: 'start' | 'end' }).at = atOf(o); // which half of the stay
  }
  function addOpsOf(o: StopOrder) {
    if (o.op === 'attach') {
      ops.push({ op: 'couple', car_type: o.car, as: o.as });
      if (o.cargo && (o.qty ?? 0) > 0) ops.push({ op: 'load', car: o.as, cargo: o.cargo, qty: o.qty! }); // it comes off loaded
    }
    else if (o.op === 'detach') ops.push({ op: 'decouple', car: o.car });
    else if (o.op === 'load' && o.into === 'tanks') {
      const cap = (mover?.modes ?? []).filter(m => (m.tank_t ?? 0) > 0 && (m.tank_propellants ?? (m.propellant ? [m.propellant] : [])).includes(o.cargo)).reduce((a, m) => a + m.tank_t!, 0) * n;
      ops.push({ op: 'refuel', cargo: o.cargo, target: 'tanks', qty: o.qty >= cap - 1e-6 ? 'fill' : r3(o.qty) });
    } else if (o.op === 'load' && o.into === 'hold') holds.forEach(h => ops.push({ op: 'load', car: h, cargo: o.cargo, qty: r3(o.qty / n) }));
    else if (o.op === 'load') ops.push({ op: 'load', car: o.into, cargo: o.cargo, qty: o.qty });
    else if (o.op === 'unload' && o.from === 'hold') holds.forEach(h => ops.push({ op: 'unload', car: h, cargo: o.cargo, qty: r3(o.qty / n) }));
    else if (o.op === 'unload') ops.push({ op: 'unload', car: o.from, cargo: o.cargo, qty: o.qty });
  }
}

/**
 * The Planner's repeating course as a service: the same plan as the voyage, its legs date-free (a pass
 * at each run's best lineup, a crossing as a rule), with one train to start. Null, with why, where a leg
 * can't repeat (a route with planetary flybys).
 */
export function courseToService(cat: Catalog, w: World, course: Id[], plan: PlanLeg, now: Day, consist: Consist | undefined, id: Id, routes: Record<number, LegRoute>, orders: Orders): Service | { error: string } {
  if (Object.values(routes).some(r => r && 'via' in r && r.via.length)) return { error: 'a route with planetary flybys is tied to its dates, and can\'t repeat' };
  const v = courseToVoyage(cat, w, course, plan, now, consist, id, routes, orders, true, true);
  return { id, notes: v.notes, movers: v.movers, setup: v.setup, legs: v.legs, trains: [{ id: 't1', status: 'draft' }] };
}

/**
 * Parking at everything, written out, for the train as it ends the course: every car offered, every car
 * type its movers' couplers take accepted, and every cargo those cars (or its hold) can hold, offered
 * and accepted.
 */
export function fullParking(cat: Catalog, consist: Consist, st: TrainState): ParkingOrders {
  const mover = cat.mover_classes.find(m => m.id === consist.mover);
  if (!mover) return { offers: { cargo: {}, cars: [] }, accepts: { cargo: [], cars: [] } };
  const slots = slotsOfN(mover, countOf(consist));
  const types = cat.car_types.filter(t => slots.some(sl => sl.n > 0 && sl.sizes.includes((t.coupler ?? 'standard') as never))).map(t => t.id);
  const holders = [...new Set([...types, ...st.cars.map(c => c.type)])].map(id => carTypeOf(cat, id)).filter((t): t is CarType => !!t);
  const hold = mover.hold;
  const cargo = cat.cargo_types.filter(k => holders.some(t => holdsCargo(t, k.id, cat) || (k.class === 'crew' && (t.capacity_persons ?? 0) > 0))
    || (hold && holdsCargo({ holds: hold.holds ?? [], kind: 'hold', id: 'hold', dry_t: 0 } as CarType, k.id, cat))).map(k => k.id);
  return { offers: { cargo: Object.fromEntries(cargo.map(k => [k, 'all' as const])), cars: st.cars.map(c => c.as) }, accepts: { cargo, cars: types } };
}
