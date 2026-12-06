import type { ArrivalPlan, CarRef, DeparturePlan, PassPlan, CarType, Catalog, Day, Game, Id, MoverClass, Op, StayPhase, Voyage, World } from '../data/schema';
import { carTypeOf, craftType, isLowThrustMode, isTractionMode, ownerOf } from '../data/schema';
import { accepts, canPlace, couplerWord, slotsOf } from '../data/couplers';
import type { CouplerSize, ParkOpKind } from '../data/schema';
import type { PhysicsModel, TransferCost } from '../model/model';
import { closingStay, placeTransfer, structureProblems } from '../data/voyage';
import { fmtMass } from '../format';
import { unlimitedAt } from '../data/hypothetical';
import { fixedTransfer, liveTransfer } from '../model/live';
import { floatRadius, PARKING_ALT_KM, PHYS } from '../model/l1';
import { routeCost } from './flybys';
import { fallMoon, fallOf, fallPassAt, LINEUP_TOLERANCE_DEG } from '../model/pass';
import { resolvePass, resolveRule } from './services';
import { finiteBurn } from '../model/oberth';
import { carsOn, docked, snapshotCar, cryoCapacity, heldStocks, ownCars, storeCars, storeStructures, acceptsCar, acceptsLoaded, offersCar, offersCargo, parkAllows, parkedCars, stationAt as stationIn, stationMovers, stationRoom, storeRefusal, isScoopable, isFluidCargo, isInSpace, isParked } from '../data/stations';
import { reach, trainPlumbing } from '../data/access';

// Walks a voyage segment by segment: stack mass, Δv from the physics model,
// propellant drawn from tenders (in consist order) then mover tanks, and the
// operations at each stay. Implements the rulebook's level-0 rules.
//
// A plan is walked twice (rulebook, Viability):
//  - hardware: every refuel and load gets what it asks for. Problems here block activation.
//  - stock: against today's stocks. A fuel shortfall means that leg will scrub (warning, needs
//    confirmation); a cargo shortfall just means less is carried (note).

export const G0_KMS = 0.00980665; // km/s per second of Isp

export type RowKind = 'stay' | 'departure' | 'transit' | 'arrival' | 'escape' | 'local';
export type WalkMode = 'hardware' | 'stock';
export type StartFrom = 'assumed' | 'empty' | 'previous run';
export type Run = 'first' | 'later';
export type Flows = Record<Id, { takes: Record<Id, number>; gives: Record<Id, number> }>;
export type ProblemKind = 'hardware' | 'fuel' | 'cargo' | 'loss';

/** Mass by role, for the breakdown bar. Tare is the dry mass of cars that carry things. */
export type MassCat = 'movers' | 'propellant' | 'cargo' | 'tare' | 'enablers' | 'modules' | 'other';
export type MassCats = Record<MassCat, number>;

/** One line of a mass breakdown: a mover class (dry), a thing carried (with the payload itself in contents), or a car that carries nothing. */
export interface MassPart { label: string; t: number; contents?: Record<Id, number> }

export interface Problem {
  kind: ProblemKind; message: string;
  /** A load short of what it asked for: also reported, by its op, in `shorts`. */
  short?: boolean;
  /** A refusal of a stay op: also reported, by its op, in `refusals`. */
  op?: boolean;
  /** A scrub: the leg (from 1; 0 in the setup) and the propellant it is short of. */
  scrub?: { leg: number; propellant: Id };
}

/**
 * A stay op that got less than it asked for, with today's stock: by stop (-1 the setup, 0 the prep,
 * k the stay ending leg k) and the op's index in that stay's ops.
 */
/** A stay op the hardware refuses, by stop and op as in ShortOp. */
export interface RefusedOp { stop: number; op: number; why: string }

export interface ShortOp { stop: number; op: number; cargo: Id; got: number; want: number; /** an attach with no such car on offer */ car?: Id }

export interface Row {
  setup?: boolean; // part of the setup, done once before the first run
  prep?: boolean; // the stay before the first departure: the setup's last stay, or on later runs the closing stay
  closing?: boolean; // the closing stay, run in full at the end of the first run
  marker?: boolean; // a later run's last row: back to the start, where the closing stay begins the next run
  kind: RowKind;
  /** A piece of an arrival the leg optimizer chose (ArrivalPiece's kind): a tour, a spiral, an aerocapture… */
  piece?: string;
  /** A burn at a pass: the node passed (the lunar fall's perigee at LEO). */
  pass?: Id;
  label: string;
  day: number; // day the phase starts
  durationD: number;
  waitD?: number; // days waited for a launch window: on a stay, the part of it spent waiting; on a departure, the wait before it
  dvOwn: number;
  dvExt: number;
  propUsed: number; // total, all propellants
  propUsedBy: Record<Id, number>; // by propellant
  massAfter: number;
  propLeft: Record<Id, number>; // by propellant, tanks + tenders
  massParts: MassPart[]; // what the mass after is made of
  massCats: MassCats; // the same mass by role, for the bar
  consist: Id[]; // car type ids after this phase, in order
  notes: string[];
  scrub?: boolean; // in a stock walk: this burn can't be completed with the fuel aboard, so its leg scrubs
  waits?: boolean; // in a stock walk: the stay where a scrubbed leg sits, waiting for fuel
  short?: boolean; // in a hardware walk: this burn runs out even with full tanks and tenders, so the plan can't fly
  variant?: Id; // the edge variant flown (local and transit rows); 'live' for a leg worked out live
  flyby?: { body: Id; passKm: number }; // a flyby on a route the Planner found: the planet, and how close it passes (km above it)
  leg?: number; // which leg it belongs to, from 0; undefined in the setup
  /** A local hop of two burns: the burn leaving and the one arriving (Δv, and the propellant each burns). */
  split?: { departureKms: number; arrivalKms: number; departurePropT?: number; arrivalPropT?: number };
  bestCase?: string[]; // stay operations reported at their best case because this run moves less (shown as warnings)
  node?: Id; // on a stay: where
  crew?: number; // people aboard after the phase
  crewMid?: number; // on a stay: people aboard between its start operations (unloads, shuttles down) and its end ones
}

/** People put down at (q > 0) or taken from (q < 0) a place, at the start or end of the stay in rows[row]. */
export interface CrewEvent { node: Id; q: number; row: number; end: boolean }

/** The train at one moment: what a state row in the phases-and-states view shows. */
export interface TrainState { day: number; mass: number; massParts: MassPart[]; massCats: MassCats; consist: Id[]; propLeft: Record<Id, number> }

/**
 * A change the run makes to the world, in order: what a dev tool applies to the snapshot as if the
 * run had flown. Cargo taken from or put in a place's store (as asked: whether it was there, or had
 * room, is the applier's business), cars and docked craft taken or left, fluid pumped from a car.
 */
export type WorldEvent =
  | { k: 'take'; node: Id; cargo: Id; q: number }
  | { k: 'put'; node: Id; cargo: Id; q: number }
  | { k: 'deliver'; node: Id; cargo: Id; q: number; request?: Id }
  | { k: 'carOut'; node: Id; type: Id; id?: Id }
  | { k: 'carIn'; node: Id; type: Id; contents: Record<Id, number>; onto?: Id; to?: string }
  | { k: 'craftIn'; node: Id; cls: Id; handle?: string; tanks: Record<Id, number> }
  | { k: 'pump'; node: Id; source: Id; cargo: Id; q: number };

export interface WalkResult {
  voyage: Id;
  /** The run's changes to the world, in order (see WorldEvent). */
  events: WorldEvent[];
  /** The train as the run ends, after its last stay, and where. */
  final: Contents;
  finalNode?: Id;
  // Propellant burned after each refuel that takes only what is needed (-1: the legs' head, for a closing refuel).
  refuelUse?: Record<number, Record<Id, number>>;
  mode: WalkMode;
  initial: TrainState; // before the opening stay
  /** Where the initial state comes from: the draft's assumption, nothing (empty), or the previous run of a loop. */
  startFrom: StartFrom;
  end?: Contents; // as the train gets home, before its closing stay
  /** What this run takes from and gives to unlimited hypothetical stations. */
  flows: Flows;
  /** What this run takes from and gives to every place it stops at. */
  ledger: Flows;
  /** When people are put down and picked up, for counting posts kept and tours. */
  crewEvents: CrewEvent[];
  rows: Row[];
  problems: Problem[];
  shorts: ShortOp[];
  refusals: RefusedOp[];
  advisories: string[]; // drive tags and the like: worth knowing, never blocking
  hypotheticals: string[];
  totals: { dvOwn: number; dvExt: number; propUsed: number; propUsedBy: Record<Id, number>; days: number };
}

export type PlanStatus = 'blocked' | 'confirm' | 'ok';

export interface PlanCheck {
  voyage: Id;
  structure: string[];
  hardware: WalkResult;
  stock: WalkResult;
  /** A repeatable voyage's later runs, which skip the setup and start as the previous run leaves the train. */
  later?: { hardware: WalkResult; stock: WalkResult };
  hardwareProblems: string[]; // block activation (first run, then later runs)
  fuelWarnings: string[]; // legs that will scrub: confirm before activating
  cargoNotes: string[]; // less cargo than asked: no confirmation
  advisories: string[]; // advice, such as a drive used for what its tags say it isn't for: no confirmation
  lossWarnings: string[]; // cargo that would be lost for want of storage: confirm before activating
  hypotheticals: string[]; // draft only
  status: PlanStatus;
  activatable: boolean; // not blocked and nothing hypothetical (may still need confirmation)
}

/** A car; a docked craft is a car that is a mover (its tanks travel fuelled; its hold is empty in transit). */
interface Car { type: CarType; handle?: string; freight?: boolean; contents: Record<Id, number>; carried?: { cls: MoverClass; tanks: Record<Id, number> } }
/** A tender that feeds the movers: not one coupled as freight (cargo, even if the movers could burn it). */
const feeds = (c: Car) => c.type.kind === 'tender' && !c.freight;
interface Tank { mover: number; mode: Id; propellant: Id; accepts: Id[]; capacity: number; amount: number }

const carriedMass = (c: Car) => (c.carried ? c.carried.cls.dry_t + Object.values(c.carried.tanks).reduce((a, b) => a + b, 0) : 0);
const isCrew = (catalog: Catalog, id: Id) => catalog.cargo_types.find(c => c.id === id)?.class === 'crew';
/** "24 crew" for people, tonnes or kilograms for everything else. */
/** A cargo's display name: its abbreviation (LH2, Ar), else its name, else its id with spaces. */
export const cargoLabel = (catalog: Catalog, id: Id) => { const ct = catalog.cargo_types.find(c => c.id === id); return ct?.abbr ?? ct?.name ?? id.replace(/_/g, ' '); };
export const fmtQty = (catalog: Catalog, id: Id, q: number) => (isCrew(catalog, id) ? `${Math.round(q)}\u00a0crew` : `${fmtMass(q)} ${cargoLabel(catalog, id)}`);

const r1 = (x: number) => Math.round(x * 10) / 10;

/**
 * The speed a train hits the atmosphere at when it aerocaptures into a parking orbit, from the burn it
 * would otherwise make there (km/s): its speed at the orbit's height on the way in, close enough to the
 * speed at the top of the atmosphere. Undefined where the body's size or the orbit's height isn't known.
 */
export function entrySpeed(w: World, node: Id, arrivalKms: number): number | undefined {
  const body = w.nodes.find(n => n.id === node)?.body, p = body ? PHYS[body] : undefined, alt = PARKING_ALT_KM[node];
  if (!p || alt === undefined) return undefined;
  return arrivalKms + Math.sqrt(p.mu / (p.radius_km + alt));
}
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const rnd = (o: Record<Id, number>) => Object.fromEntries(Object.entries(o).map(([k, q]) => [k, r3(q)]));

class Stack {
  movers: MoverClass[];
  cars: Car[];
  tanks: Tank[];
  // The movers' built-in holds, as cars that can never be decoupled: 'hold' for the first mover
  // with one, then 'hold2', 'hold3'. Not counted against the movers' car limit, not in the consist.
  holds: Car[];
  private catalog: Catalog;
  constructor(movers: MoverClass[], cars: Car[], catalog: Catalog, tanksFull: boolean) {
    this.movers = movers;
    this.cars = cars;
    this.catalog = catalog;
    this.tanks = [];
    this.holds = movers.filter(m => m.hold).map((m, i) => ({
      type: { id: `${m.id}_hold`, name: `${m.name} hold`, kind: 'hold', dry_t: 0, ...(m.coupler ? { coupler: m.coupler } : {}), capacity_t: m.hold!.capacity_t, capacity_persons: m.hold!.capacity_persons, holds: m.hold!.holds, ...(m.hold!.access ? { access: m.hold!.access } : {}), ...(m.hold!.plumbed ? { plumbed: m.hold!.plumbed } : {}) },
      handle: i === 0 ? 'hold' : `hold${i + 1}`,
      contents: {},
    }));
    movers.forEach((m, i) => m.modes.forEach(md => {
      if (md.propellant && md.tank_t) this.tanks.push({ mover: i, mode: md.id, propellant: md.propellant, accepts: md.tank_propellants ?? [md.propellant], capacity: md.tank_t, amount: tanksFull ? md.tank_t : 0 });
    }));
  }
  cargoMass(contents: Record<Id, number>) {
    let t = 0;
    for (const [k, q] of Object.entries(contents)) {
      const ct = this.catalog.cargo_types.find(c => c.id === k);
      t += ct?.class === 'crew' ? q * (ct.t_per_unit ?? 0.1) : q;
    }
    return t;
  }
  mass() {
    let m = 0;
    for (const mv of this.movers) m += mv.dry_t;
    for (const t of this.tanks) m += t.amount;
    for (const c of this.cars) m += c.type.dry_t + this.cargoMass(c.contents) + carriedMass(c);
    for (const h of this.holds) m += this.cargoMass(h.contents);
    return m;
  }
  /** Propellants the voyage's own movers can burn. Anything else aboard (a cargo tender of another
   *  propellant, a carried mover's tanks) is cargo, not voyage propellant. */
  usable(): Set<Id> {
    return new Set(this.movers.flatMap(m => m.modes).map(md => md.propellant).filter((p): p is Id => !!p));
  }
  /** Voyage propellant left: the movers' tanks plus tenders of a propellant they can burn. */
  propLeft(): Record<Id, number> {
    const out: Record<Id, number> = {};
    const usable = this.usable();
    for (const t of this.tanks) out[t.propellant] = (out[t.propellant] ?? 0) + t.amount;
    for (const c of this.cars) if (feeds(c) && usable.has(c.type.holds?.[0] ?? '')) for (const [k, q] of Object.entries(c.contents)) out[k] = (out[k] ?? 0) + q;
    return out;
  }
  /** Burn dv with a mode. Returns propellant used and any shortfall. */
  burn(dv: number, modeId: Id): { used: number; short: number; propellant?: Id } {
    const mode = this.movers.flatMap(m => m.modes).find(md => md.id === modeId);
    if (!mode || !mode.isp_s || !mode.propellant || dv <= 0) return { used: 0, short: 0 };
    const ve = mode.isp_s * G0_KMS;
    let need = this.mass() * (1 - Math.exp(-dv / ve));
    const want = need;
    for (const c of this.cars) {
      if (!feeds(c) || c.type.holds?.[0] !== mode.propellant) continue;
      const take = Math.min(need, c.contents[mode.propellant] ?? 0);
      c.contents[mode.propellant] = (c.contents[mode.propellant] ?? 0) - take;
      need -= take;
    }
    for (const t of this.tanks) {
      if (!this.sharesTank(t, modeId)) continue;
      const take = Math.min(need, t.amount);
      t.amount -= take;
      need -= take;
    }
    // Short by: the extra propellant the stack would have to bring. Not just what the burn lacks:
    // the extra propellant is itself mass to push, so it is that lack times the burn's mass ratio.
    // (Bringing X more: (m + X) / (m - aboard) = e^(dv/ve), so X = e^(dv/ve) × (need - aboard).)
    return { used: want - need, short: need > 1e-9 ? need * Math.exp(dv / ve) : 0, propellant: mode.propellant };
  }
  /** Propellant a mode can draw on: matching tenders plus that mode's tanks. */
  availableFor(modeId: Id): number {
    const mode = this.movers.flatMap(m => m.modes).find(md => md.id === modeId);
    if (!mode?.propellant) return 0;
    let t = 0;
    for (const c of this.cars) if (feeds(c) && c.type.holds?.[0] === mode.propellant) t += c.contents[mode.propellant] ?? 0;
    for (const tk of this.tanks) if (this.sharesTank(tk, modeId)) t += tk.amount;
    return t;
  }
  /** A mover's tank feeds every mode of that mover that burns its propellant (a Galea's two nuclear modes share one). */
  private sharesTank(t: Tank, modeId: Id): boolean {
    const md = this.movers[t.mover]?.modes.find(m => m.id === modeId);
    return !!md && md.propellant === t.propellant;
  }
  /**
   * What it takes to carry each thing: movers dry, then for each propellant or cargo the
   * tonnes it costs to carry (contents plus the dry mass of the cars holding it; a mover's own
   * tanks add only their contents). Cars that hold nothing (aeroshells, instrument pods) are
   * listed by what they are. A car holding several kinds splits its dry mass by content.
   */
  breakdown(): MassPart[] {
    const order: string[] = [];
    const parts = new Map<string, MassPart>();
    const add = (key: string, label: string, t: number, cargo?: Id, q?: number) => {
      let p = parts.get(key);
      if (!p) { p = { label, t: 0 }; parts.set(key, p); order.push(key); }
      p.t += t;
      if (cargo !== undefined) p.contents = { ...p.contents, [cargo]: (p.contents?.[cargo] ?? 0) + (q ?? 0) };
    };
    const name = (id: Id) => cargoLabel(this.catalog, id);
    const counts = new Map<MoverClass, number>();
    for (const m of this.movers) counts.set(m, (counts.get(m) ?? 0) + 1);
    for (const [m, n] of counts) add(`mover:${m.id}`, n > 1 ? `${n} × ${m.name}` : m.name, m.dry_t * n);
    for (const t of this.tanks) if (t.amount > 1e-9) add(`cargo:${t.propellant}`, name(t.propellant), t.amount, t.propellant, t.amount);
    // A built-in hold weighs nothing of its own (it is part of the mover): just what is in it.
    for (const h of this.holds) for (const [k, q] of Object.entries(h.contents)) if (q > 1e-9) add(`cargo:${k}`, name(k), this.cargoMass({ [k]: q }), k, this.cargoMass({ [k]: q }));
    for (const c of this.cars) {
      const items = Object.entries(c.contents).filter(([, q]) => q > 1e-9);
      if (c.carried) {
        // Like freight: what it takes to carry the craft, the craft itself in brackets.
        add(`carried:${c.carried.cls.id}`, `${c.carried.cls.name} (carried)`, c.type.dry_t + c.carried.cls.dry_t, c.carried.cls.id, c.carried.cls.dry_t);
        for (const [k, q] of Object.entries(c.carried.tanks)) if (q > 1e-9) add(`cargo:${k}`, name(k), q, k, q);
        for (const [k, q] of items) add(`cargo:${k}`, name(k), this.cargoMass({ [k]: q }), k, this.cargoMass({ [k]: q }));
      } else if (c.type.kind === 'mover') {
        // A carried mover: its dry mass on its own line (like the voyage's movers), its fuel with that propellant.
        add(`carried:${c.type.id}`, `${c.type.name ?? c.type.id} (carried)`, c.type.dry_t);
        for (const [k, q] of items) add(`cargo:${k}`, name(k), q, k, q);
      } else if (items.length) {
        const total = items.reduce((a, [k, q]) => a + this.cargoMass({ [k]: q }), 0);
        for (const [k, q] of items) {
          const m = this.cargoMass({ [k]: q });
          // A tender coupled as freight is listed apart from the same propellant as fuel.
          const [key, label] = c.freight ? [`freight:${k}`, `${name(k)} (freight)`] : [`cargo:${k}`, name(k)];
          add(key, label, m + c.type.dry_t * (m / total), k, m); // contents in tonnes (crew converted)
        }
      } else {
        // An empty car (tender, freight or otherwise) is listed as the car itself.
        const what = c.type.name ?? c.type.id.replace(/_/g, ' ');
        add(`car:${what}`, what, c.type.dry_t);
      }
    }
    return order.map(k => { const p = parts.get(k)!; return { ...p, t: r3(p.t), contents: p.contents && Object.fromEntries(Object.entries(p.contents).map(([k2, q]) => [k2, r3(q)])) }; });
  }
  /**
   * Mass by role. Movers: the voyage's movers dry. Propellant: what they can burn (their tanks and
   * tenders of it). Cargo: everything carried for delivery, including other propellants, crew and
   * carried movers (docked craft) with their fuel. Tare: the dry mass of tenders, freight cars and
   * sleepers. Enablers and modules: those cars' dry mass. Other: nothing for now.
   */
  categories(): MassCats {
    const c: MassCats = { movers: 0, propellant: 0, cargo: 0, tare: 0, enablers: 0, modules: 0, other: 0 };
    const usable = this.usable();
    for (const m of this.movers) c.movers += m.dry_t;
    for (const t of this.tanks) c.propellant += t.amount;
    for (const h of this.holds) c.cargo += this.cargoMass(h.contents);
    for (const car of this.cars) {
      const k = car.type.kind;
      const load = this.cargoMass(car.contents);
      if (k === 'mover') { c.cargo += car.type.dry_t + load + carriedMass(car); continue; }
      if (k === 'tender') { if (feeds(car) && usable.has(car.type.holds?.[0] ?? '')) c.propellant += load; else c.cargo += load; c.tare += car.type.dry_t; continue; }
      if (k === 'aeroshell' || k === 'enabler') { c.enablers += car.type.dry_t; c.cargo += load; continue; }
      if (['cargo', 'tank', 'parcel', 'crew', 'cradle'].includes(k)) c.tare += car.type.dry_t;
      else c.modules += car.type.dry_t;
      c.cargo += load;
    }
    for (const key of Object.keys(c) as MassCat[]) c[key] = r3(c[key]);
    return c;
  }
  hasAeroshell() { return this.cars.some(c => c.type.kind === 'aeroshell') || this.movers.some(m => m.aeroshell) }
  /**
   * Whether an aeroshell aboard can take a pass: entering at entryKms (undefined: not known, not
   * checked) with massT behind it, itself included. A shell built into a mover is fit for its own job.
   * Why not, when there is a shell but none is rated for it.
   */
  aeroshellFor(entryKms: number | undefined, massT: number): { ok: boolean; why?: string } {
    const built = this.movers.filter(m => m.aeroshell);
    if (built.some(m => entryKms === undefined || entryKms <= (m.aeroshell_max_entry_kms ?? Infinity))) return { ok: true };
    if (built.length && !this.cars.some(c => c.type.kind === 'aeroshell')) return { ok: false, why: `the ${built[0].name ?? built[0].id}'s shell can't take this pass: it enters at ${r1(entryKms!)} km/s, over its ${built[0].aeroshell_max_entry_kms} km/s rating` };
    const shells = this.cars.filter(c => c.type.kind === 'aeroshell');
    if (!shells.length) return { ok: false };
    const fast = (t: CarType) => entryKms === undefined || entryKms <= (t.max_entry_kms ?? Infinity);
    const big = (t: CarType) => massT <= (t.max_protected_t ?? Infinity);
    if (shells.some(c => fast(c.type) && big(c.type))) return { ok: true };
    const t = shells[0].type, why: string[] = [];
    if (!fast(t)) why.push(`it enters at ${r1(entryKms!)} km/s, over its ${t.max_entry_kms} km/s rating`);
    if (!big(t)) why.push(`it shields ${Math.round(massT)} t, over its ${t.max_protected_t} t`);
    return { ok: false, why: `the ${t.name ?? t.id} can't take this pass: ${why.join(', and ')}` };
  }
}

type StockMap = Record<Id, Record<Id, number>>; // Infinity = unlimited

function stockCopy(g: Game, who: Id): StockMap {
  const out: StockMap = {};
  for (const [node, st] of Object.entries(heldStocks(g, who))) {
    out[node] = {};
    for (const [k, v] of Object.entries(st)) out[node][k] = typeof v === 'number' ? v : Infinity;
  }
  return out;
}

/**
 * What a car can hold. A cradle holds what its mover's hold takes (never people: they don't ride in
 * a lander in transit), so cargo can ride down in the lander it will be landed by.
 */
function holdOf(car: Car): CarType {
  const h = car.carried?.cls.hold;
  return h ? { ...car.type, holds: h.holds, capacity_t: h.capacity_t, capacity_persons: 0, access: h.access, plumbed: h.plumbed } : car.type;
}

export function holdsCargo(car: CarType, cargoId: Id, catalog: Catalog): boolean {
  const ct = catalog.cargo_types.find(c => c.id === cargoId);
  if (!ct) return false;
  if (ct.class === 'crew') return (car.capacity_persons ?? 0) > 0; // people ride in cars with berths
  const groups = catalog.class_groups ?? {};
  return (car.holds ?? []).some(h => h === cargoId || h === ct.class || (groups[h] ?? []).includes(cargoId) || (groups[h] ?? []).includes(ct.class));
}

function nodeIsHypothetical(world: World, node: Id): string | null {
  const n = world.nodes.find(x => x.id === node);
  if (n?.hypothetical) return `node ${node}`;
  const here = world.structures.filter(s => s.node === node);
  const hyp = here.filter(s => s.hypothetical);
  if (hyp.length > 0 && hyp.length === here.length) return hyp.map(s => `structure ${s.id}`).join(', ');
  return null;
}

/** What a train holds: each car's contents (and a cradled mover's tanks), and the voyage movers' tanks. */
export interface Contents { cars: { type: Id; handle?: string; freight?: boolean; contents: Record<Id, number>; carried?: Record<Id, number> }[]; tanks: number[]; tankPropellants?: Id[]; holds?: Record<Id, number>[] }

/**
 * Walks a voyage, one run at a time.
 *  - run 'first' (default): from the initial state (the draft's `assumed`, empty by default),
 *    the setup (its last stay is the prep), the legs and the closing stay.
 *  - run 'later': a repeatable voyage's later runs. The closing stay is the prep, then the legs,
 *    back to the start. The train starts as the previous run leaves it: walked until that repeats.
 *    Null when the voyage doesn't repeat, or comes home with different cars.
 */
export function walk(game: Game, model: PhysicsModel, voyage: Voyage, mode: WalkMode = 'stock', run: Run = 'first'): WalkResult {
  if (run === 'later') return laterRuns(game, model, voyage, mode) ?? walkOnce(game, model, voyage, mode, 'first');
  return walkOnce(game, model, voyage, mode, 'first');
}

/** A repeatable voyage's later runs, starting as the previous run left the train, until that repeats. */
export function laterRuns(game: Game, model: PhysicsModel, voyage: Voyage, mode: WalkMode): WalkResult | null {
  if (!voyage.repeatable) return null;
  let r = walkOnce(game, model, voyage, mode, 'first');
  for (let i = 0; i < 5; i++) {
    const end = r.end; // as the train gets home, before the closing stay
    if (!end) return null;
    const next = walkOnce(game, model, voyage, mode, 'later', end);
    // A loop has to come home with the cars it left with.
    if (next.end?.cars.map(c => c.type).join() !== end.cars.map(c => c.type).join()) return null;
    r = { ...next, startFrom: 'previous run' };
    if (JSON.stringify(next.end) === JSON.stringify(end)) break;
  }
  return r;
}

/** Propellant a train needs after each refuel, until the next one: by refuel (in walk order), then propellant. */
type RefuelCaps = Record<number, Record<Id, number>>;
const isLow = (m: { kind: string; tags?: string[] }) => isLowThrustMode(m);
const PHYS_RADIUS: Record<Id, number> = Object.fromEntries(Object.entries(PHYS).map(([k, v]) => [k, v.radius_km]));
const REFUEL_MARGIN = 1.05; // take 5% more than the route burns

/**
 * A refuel with no qty takes only what the route needs, not a full load: carrying propellant you
 * won't burn costs propellant to push. What's needed depends on the mass, which depends on what's
 * taken, so walk the voyage a few times: first full, then each time with what the last walk burned
 * after each refuel. If taking less leaves a burn short that a full load flew, take a full load.
 */
function walkOnce(game: Game, model: PhysicsModel, voyage: Voyage, mode: WalkMode, run: Run, start?: Contents): WalkResult {
  const full = walkInner(game, model, voyage, mode, run, start);
  const worse = (x: WalkResult) => x.problems.filter(p => p.kind === 'hardware' || p.kind === 'fuel').length;
  if (!full.refuelUse) return full;
  const capsFrom = (r: WalkResult): RefuelCaps => Object.fromEntries(Object.entries(r.refuelUse!).map(([i, u]) => [i, Object.fromEntries(Object.entries(u).map(([k, q]) => [k, q * REFUEL_MARGIN]))]));
  let caps = capsFrom(full);
  let r = full;
  for (let i = 0; i < 6; i++) {
    r = walkInner(game, model, voyage, mode, run, start, caps);
    const next = capsFrom(r);
    const moved = Object.keys({ ...caps, ...next }).some(i => Object.keys({ ...caps[+i], ...next[+i] }).some(k => Math.abs((caps[+i]?.[k] ?? 0) - (next[+i]?.[k] ?? 0)) > 0.01));
    caps = next;
    if (!moved) break;
  }
  // Taking less can fix a shortfall (less to push) or make one; keep whichever is better, and when
  // both come up short, take everything there is.
  const w = worse(r), wf = worse(full);
  if (w !== wf) return w < wf ? r : full;
  if (wf === 0) return r;
  // Both short in as many places: show the smaller shortfall.
  const shortT = (x: WalkResult) => x.problems.reduce((a, p) => { const m = p.message.match(/short by ([\d.,]+)\s?(kg|t)/); return a + (m ? Number(m[1].replace(/,/g, '')) / (m[2] === 'kg' ? 1000 : 1) : 0); }, 0);
  return shortT(r) < shortT(full) ? r : full;
}

function walkInner(game: Game, model: PhysicsModel, voyage: Voyage, mode: WalkMode, run: Run, start?: Contents, caps?: RefuelCaps): WalkResult {
  const walkMode = mode;
  // Propellant burned after each refuel that takes only what is needed, until the next refuel.
  const refuelUse: Record<number, Record<Id, number>> = {};
  let refuelNo = -1; // the last needs-only refuel done (-1: none yet)
  let refuels = 0;
  let legsHead: Record<Id, number> | null = null; // burned from the first leg to the first refuel after it
  let closingRefuel: number | null = null;
  let legsHeadSeen: Record<Id, number> | null = null;
  let inClosing = false;
  const addUse = (prop: Id, q: number) => {
    if (q <= 0) return;
    if (refuelNo >= 0) { refuelUse[refuelNo] ??= {}; refuelUse[refuelNo][prop] = (refuelUse[refuelNo][prop] ?? 0) + q; }
    if (legsHead) legsHead[prop] = (legsHead[prop] ?? 0) + q;
  };
  const { catalog, world } = game;
  const problems: Problem[] = [];
  const shorts: ShortOp[] = [];
  const events: WorldEvent[] = [];
  let finalNode: Id | undefined;
  const refusals: RefusedOp[] = [];
  let opCtx: { stop: number; op: number } | undefined; // the stay op being run, for refusals
  const hyps = new Set<string>();
  const rows: Row[] = [];
  // A hardware problem also marks the phase it belongs to (the next row pushed), so the walk never
  // reads as if that phase could happen. Burns that can't fly mark themselves (cantFly) instead.
  const pendingHw: string[] = [];
  const hw = (message: string, mark = true) => {
    problems.push({ kind: 'hardware', message, ...(opCtx ? { op: true } : {}) });
    if (opCtx) refusals.push({ ...opCtx, why: message.replace(/^[^:]*: /, '') });
    if (mark) pendingHw.push(`can't: ${message.replace(/^[^:]*: /, '')}`);
  };
  const advisories: string[] = [];
  const advise = (message: string) => { if (!advisories.includes(message)) advisories.push(message); };
  const nm = (id: Id | undefined) => (id ? cargoLabel(catalog, id) : id);

  if (voyage.movers.length === 0) hw('a pseudovoyage: a course with no consist, so nothing can be checked; give it movers to try it', false);
  const movers = voyage.movers.map(id => {
    const m = catalog.mover_classes.find(x => x.id === id);
    if (!m) throw new Error(`unknown mover class ${id}`);
    return m;
  });
  const carType = (id: Id): CarType => {
    const c = catalog.car_types.find(x => x.id === id);
    if (c) return c;
    // A mover class in the consist is a mover carried as a car (a small craft docked on a coupler of
    // its size, or a mover delivered): the craft rides with its own tanks, not flying the voyage.
    const m = craftType(catalog, id);
    if (m) return m;
    throw new Error(`unknown car type ${id}`);
  };
  const assumed = voyage.assumed ?? {};
  // The movers' tanks start as the draft says, empty by default.
  const tanksFull = assumed.tanks === 'full';
  // A voyage starts with its movers only; the setup couples the cars. A later run starts with the
  // cars the previous run came home with.
  const cradleOf = (type: CarType) => (type.carries?.[0] ? catalog.mover_classes.find(m => m.id === type.carries![0]) : undefined);
  const cars: Car[] = (start?.cars ?? []).map(c => {
    const type = carType(c.type);
    const cls = cradleOf(type);
    return { type, ...(c.handle ? { handle: c.handle } : {}), ...(c.freight ? { freight: true } : {}), contents: { ...c.contents }, ...(cls ? { carried: { cls, tanks: { ...(c.carried ?? {}) } } } : {}) };
  });
  const stack = new Stack(movers, cars, catalog, tanksFull);
  const crewAboard = () => [...stack.cars, ...stack.holds].reduce((a, c) => a + Object.entries(c.contents).filter(([k]) => isCrew(catalog, k)).reduce((b, [, q]) => b + q, 0), 0);
  if (start) stack.tanks.forEach((t, i) => { t.amount = start.tanks[i] ?? 0; if (start.tankPropellants?.[i]) t.propellant = start.tankPropellants[i]; });
  if (start?.holds) stack.holds.forEach((h, i) => { h.contents = { ...(start.holds![i] ?? {}) }; });
  const stocks = stockCopy(game, ownerOf(voyage));
  const startLeft = stack.propLeft();
  for (const k of Object.keys(startLeft)) startLeft[k] = r3(startLeft[k]);
  const initial: TrainState = { day: voyage.assumed?.day ?? game.snapshot.now_d, mass: r3(stack.mass()), massParts: stack.breakdown(), massCats: stack.categories(), consist: stack.cars.map(c => c.type.id), propLeft: startLeft };
  const maxCars = movers.reduce((a, m) => a + m.max_cars, 0);
  const primary = movers[0]?.modes.find(m => m.primary)?.id ?? movers[0]?.modes[0]?.id;
  const startDay = assumed.day ?? game.snapshot.now_d;
  let day = startDay;
  let scrubAt = ''; // node of the stay the current leg departs from
  let inSetup = false; // rows pushed while walking the setup are marked as such
  let curLeg: number | undefined; // the leg being walked, from 0, for the rows pushed
  let inPrep = false; // and the stay before the first departure
  // What the run takes from and gives to each place (loads, refuels and shuttles up; unloads,
  // deliveries, cars left and shuttles down), by node and cargo. The unlimited hypothetical
  // stations' share is reported on its own as flows.
  const ledger: Flows = {};
  const crewEvents: CrewEvent[] = [];
  let opEnd = false; // whether the stay operation being run is one done at the end of the stay
  const flow = (node: Id, dir: 'takes' | 'gives', k: Id, q: number) => {
    if (q <= 1e-9) return;
    if (isCrew(catalog, k)) crewEvents.push({ node, q: dir === 'gives' ? q : -q, row: rows.length, end: opEnd });
    const f = (ledger[node] ??= { takes: {}, gives: {} });
    f[dir][k] = r3((f[dir][k] ?? 0) + q);
  };
  let pendingShort: string | null = null; // a hardware shortfall, for the next row pushed (its burn)
  const cantFly = (note: string) => { pendingShort = pendingShort ? `${pendingShort}; ${note}` : note; };

  // Landing and lifting off: the thrust has to beat the weight on the ground with a margin (the
  // world's min_surface_twr), however much fuel there is. Checked at the mass on the ground: at
  // touchdown for a landing, at lift-off for an ascent.
  const minTwr = world.rules?.min_surface_twr ?? 1.2;
  const surfaceOf = (nodeId: Id) => {
    const n = world.nodes.find(x => x.id === nodeId);
    const b = n && world.bodies.find(x => x.id === n.body);
    // A float zone: the weight a craft lifts off with is the gravity at the float level.
    const fr = n?.kind === 'atmosphere' && b ? floatRadius(b.id) : undefined;
    if (fr && b) return { g: PHYS[b.id].mu / (fr * fr) * 1000, name: n!.name ?? b.name ?? b.id };
    if (n?.kind !== 'surface') return undefined;
    return b?.surface_g_ms2 ? { g: b.surface_g_ms2, name: b.name ?? b.id } : undefined;
  };
  /** A message if thrustKn can't land or lift massT at nodeId, else null. */
  const twrShort = (nodeId: Id, massT: number, thrustKn: number | undefined, verb: 'land' | 'lift off') => {
    const s = surfaceOf(nodeId);
    if (!s || !thrustKn) return null;
    const twr = thrustKn / (massT * s.g);
    if (twr >= minTwr - 1e-9) return null;
    return { twr, msg: `can't ${verb} ${verb === 'land' ? 'on' : 'from'} ${s.name}: thrust-to-weight ${twr.toFixed(2)} with ${fmtMass(massT)} on the ground (${Math.round(thrustKn)} kN against ${Math.round(massT * s.g)} kN of weight), needs ${minTwr}` };
  };

  const checkCars = (where: string) => {
    if (stack.cars.length > maxCars) hw(`${where}: ${stack.cars.length} cars but the movers can take only ${maxCars}`);
  };
  checkCars('start');

  const push = (kind: RowKind, label: string, durationD: number, dvOwn: number, dvExt: number, used: { used: number; prop?: Id } | number, notes: string[], waitD?: number, scrub?: boolean) => {
    const propUsed = typeof used === 'number' ? used : used.used;
    const propUsedBy: Record<Id, number> = typeof used !== 'number' && used.prop && used.used > 0 ? { [used.prop]: r3(used.used) } : {};
    if (typeof used !== 'number' && used.prop) addUse(used.prop, used.used);
    const left = stack.propLeft();
    for (const k of Object.keys(left)) left[k] = r3(left[k]);
    if (pendingShort) { notes = [pendingShort, ...notes]; }
    if (pendingHw.length) { notes = [...pendingHw, ...notes]; }
    rows.push({ ...(pendingShort || pendingHw.length ? { short: true } : {}), ...(inSetup ? { setup: true } : {}), ...(curLeg !== undefined ? { leg: curLeg } : {}), ...(inPrep ? { prep: true } : {}), kind, label, day, durationD, waitD, dvOwn, dvExt, propUsed: r3(propUsed), propUsedBy, massAfter: r3(stack.mass()), propLeft: left, massParts: stack.breakdown(), massCats: stack.categories(), consist: stack.cars.map(c => c.type.id), notes, scrub, crew: crewAboard() });
    pendingShort = null;
    pendingHw.length = 0;
  };

  // In a stock walk a shortfall means the leg scrubs and waits for fuel; the walk then carries
  // on as if the fuel arrived, so later legs are still checked.
  const doBurn = (label: string, legNo: number, edgeId: Id, dv: number, modeId: Id) => {
    const b = stack.burn(dv, modeId);
    let scrub = false;
    if (b.short > 1e-6) {
      if (mode === 'hardware') {
        hw(`${label}: short by ${fmtMass(b.short)} of ${nm(b.propellant)} even with full tanks and tenders (needs ${fmtMass(b.used + b.short)})`, false);
        // Marked on the phase itself, so the walk never reads as if it flew.
        cantFly(`can't fly: short by ${fmtMass(b.short)} of ${nm(b.propellant)}`);
      }
      else {
        // The train sits at the last stay before the burn, where it could take on fuel.
        let k = rows.length - 1;
        while (k >= 0 && rows[k].kind !== 'stay') k--;
        const hold = rows[k];
        if (hold && !hold.waits) { hold.waits = true; hold.notes.push('scrub: waits here for fuel'); }
        const at = hold?.node ?? scrubAt;
        problems.push({ kind: 'fuel', scrub: { leg: legNo ?? 0, propellant: b.propellant ?? '' }, message: `${legNo ? `leg ${legNo}` : 'setup'} (${edgeId}) will scrub at ${at}: ${label} is short by ${fmtMass(b.short)} of ${nm(b.propellant)} with today's stock` });
        scrub = true;
      }
    }
    return { used: b.used + (mode === 'stock' ? b.short : 0), scrub, prop: b.propellant };
  };

  /**
   * Put cargo into a node's stock, as an unload or as the contents of a car left behind (left cars are
   * always emptied into the stock). Stations take bulk, parcels and other cargo without limit (for
   * now); cryogenic cargo is limited by their depots' and station tanks' cryo capacity. Whatever can't be
   * stored is lost, and the stock walk warns about it.
   */
  const storeAt = (node: Id, cargo: Id, q: number, label: string): number => {
    if (q <= 1e-9) return 0;
    events.push({ k: 'put', node, cargo, q });
    if (unlimitedAt(world, node)) { flow(node, 'gives', cargo, q); return q; }
    const kept = storeKept(node, cargo, q, label);
    flow(node, 'gives', cargo, kept);
    return kept;
  };
  const storeKept = (node: Id, cargo: Id, q: number, label: string): number => {
    stocks[node] ??= {};
    const st = stocks[node];
    const station = stationAt(node);
    const surface = storeStructures(game, node).length > 0 || unlimitedAt(world, node);
    const cars_ = storeCars(game, node, ownerOf(voyage));
    const movers_ = !surface && cars_.length > 0;
    // Scoopable cargo (ore) can be left loose anywhere: it survives the middle of nowhere, and a scoop picks it up again.
    let room = station || scoopable(cargo) ? Infinity : 0;
    const cryo = (catalog.class_groups?.cryogenic ?? []).includes(cargo);
    // In space the store is cars, pooled by kind: the stations' own and the owner's parked consists'.
    // Room is what those that take this cargo have left. Away from a station only fluids move (by hose).
    if (movers_) {
      room = station || isFluid(cargo) ? stationRoom(game, node, st, cargo, ownerOf(voyage)) : 0;
      if (scoopable(cargo)) room = Infinity;
    } else if (cryo && station) {
      const cap = cryoCapacity(game, node);
      const used = (catalog.class_groups?.cryogenic ?? []).reduce((a, k) => a + (st[k] ?? 0), 0);
      room = Number.isFinite(used) ? Math.max(0, cap - used) : Infinity;
    }
    const kept = Math.min(q, room);
    st[cargo] = (st[cargo] ?? 0) + kept;
    if (kept < q - 1e-9 && walkMode === 'stock') {
      problems.push({ kind: 'loss', message: `${label}: risk of cargo loss: ${fmtQty(catalog, cargo, q - kept)} can't be stored at ${node} (${movers_ ? (station ? 'no room left in the station\'s cars, or your parked cars here, that take it' : 'no room left in your parked cars here that take it') : station ? 'cryogenic storage full' : 'no station there'}) and would be lost` });
    }
    return kept;
  };

  /** A station: a station mover, a structure on a surface (or a hypothetical one), or unlimited supplies. Only there can cargo be stored. */
  const stationAt = (node: Id) => stationIn(game, node);
  const scoopable = (id: Id) => isScoopable(catalog, id);
  /** A fluid can be pumped between trains anywhere: a propellant, or a cryogenic cargo. */
  const isFluid = (id: Id) => isFluidCargo(catalog, id);
  // What each snapshot car has given up to pumps on this walk.
  const pumped = new Map<Id, number>();
  // Cars this walk has left on stations' parking couplers, by station and coupler size.
  const parkedInWalk = new Map<Id, CouplerSize[]>();
  const leaveOn = (m: Id, size: CouplerSize) => parkedInWalk.set(m, [...(parkedInWalk.get(m) ?? []), size]);
  // Cars left at a station in this walk: its spare cars from then on, interchangeable with its own,
  // taken again by type (a car left loaded, as is, keeps what is in it).
  const sparesInWalk: { node: Id; host: Id; type: Id; size: CouplerSize; contents: Record<Id, number> }[] = [];
  // Snapshot cars this walk has coupled into the train (named, or taken off a station's parking).
  const takenInWalk = new Set<Id>();
  /** The train's plumbing as it is now: its movers' fuels (docked craft's too), and its modules' and manifolds'. */
  const plumbing = () => trainPlumbing(catalog, [...stack.movers.map(m => m.id), ...stack.cars.filter(c => c.carried).map(c => c.carried!.cls.id)], stack.cars.map(c => c.type.id));
  /**
   * Whether a mover parked here (a station, or a ship) has a coupler of this size, its own size
   * included, free or not: what a shunter needs to take a car, or a mover for its hold, for a quick
   * swap of its cargo. (A car can't hang around unheld, but it doesn't vanish the moment it's let go.)
   */
  const couplerFor = (node: Id, size: CouplerSize): boolean => world.structures.some(x => x.node === node && x.hypothetical) // a depot handles it
    || game.snapshot.movers.some(m => {
    if (m.at.node !== node || !isParked(m)) return false;
    const cls = catalog.mover_classes.find(c => c.id === m.class);
    return !!cls && accepts(slotsOf(cls), size);
  });
  /** A snapshot docked craft: its class and fuel, as the walk carries them. */
  const landerIn = (carId: Id, type: CarType): Car['carried'] => {
    const cls = cradleOf(type);
    const m = docked(game, carId);
    if (!cls || !m || m.class !== cls.id) return cls ? { cls, tanks: {} } : undefined;
    const tanks: Record<Id, number> = {};
    for (const md of cls.modes) if (md.propellant && md.tank_t && m.tanks[md.id]) tanks[md.propellant] = (tanks[md.propellant] ?? 0) + m.tanks[md.id];
    return { cls, tanks };
  };
  /** A snapshot car's contents leave the place's pool when a train takes the car or pumps from it,
   *  if the pool counted them (a station's own car, or one of the owner's parked cars offering them). */
  const outOfPool = (node: Id, carId: Id, only?: { cargo: Id; q: number }) => {
    if (walkMode !== 'stock') return;
    const sc = storeCars(game, node, ownerOf(voyage)).find(x => x.car.id === carId);
    if (!sc) return;
    const st = (stocks[node] ??= {});
    for (const [k, q] of Object.entries(sc.car.contents)) {
      if (only && k !== only.cargo) continue;
      if (!sc.station && !offersCargo(game, sc.host, k)) continue;
      if (Number.isFinite(st[k] ?? 0)) st[k] = Math.max(0, (st[k] ?? 0) - (only ? only.q : q));
    }
  };
  const isStation = (m: { class: Id }) => catalog.mover_classes.find(c => c.id === m.class)?.category === 'station';
  const sizeOfType = (t: Id): CouplerSize => carTypeOf(catalog, t)?.coupler ?? 'standard';
  /** Whether a car of this size can be left on a mover parked here, as things stand in this walk (less
   *  the cars taken off it, plus those left on it). A station's own size is its store, not parking. */
  const freeOn = (m: { id: Id; class: Id }, size: CouplerSize, without?: Id): boolean => {
    const cls = catalog.mover_classes.find(c => c.id === m.class);
    if (!cls) return false;
    if (isStation(m) && (cls.coupler ?? 'standard') === size) return false;
    const on = carsOn(game, m.id).filter(c => !takenInWalk.has(c.id) && c.id !== without).map(c => sizeOfType(c.type));
    return canPlace(slotsOf(cls), [...on, ...(parkedInWalk.get(m.id) ?? []), size]);
  };
  /** Whether the train's movers can take one more car of this size (beside the cars in the train, less one). */
  const trainFits = (size: CouplerSize, less?: Car): { ok: boolean; any: boolean; n: number } => {
    const slots = movers.flatMap(m => slotsOf(m));
    // Cars no coupler could take (already a hardware problem) don't crowd out the rest.
    const sizes = stack.cars.filter(c => c !== less).map(c => (c.type.coupler ?? 'standard') as CouplerSize).filter(z => accepts(slots, z));
    return { ok: canPlace(slots, [...sizes, size]), any: accepts(slots, size), n: slots.filter(x => x.sizes.includes(size)).reduce((a, x) => a + x.n, 0) };
  };

  /**
   * A cradle's mover ferries cargo between a car and the stock at a node one local hop away, as many
   * round trips as it takes. Before each trip it fills its tanks from the train's tenders of its
   * propellant (cargo tenders, as far as the voyage is concerned). Returns days spent and a note.
   */
  /** A car reference: a handle, or a position in the train now. -1 if there is no such car. */
  const carAt = (ref: CarRef | 'hold' | undefined): number =>
    typeof ref === 'number' ? (ref >= 0 && ref < stack.cars.length ? ref : -1)
    : typeof ref === 'string' && ref !== 'hold' ? stack.cars.findIndex(c => c.handle === ref)
    : -1;
  const carName = (ref: CarRef | 'hold' | undefined) => (typeof ref === 'string' ? `'${ref}'` : `car ${ref}`);
  /** A built-in hold by its handle ('hold', 'hold2'), if the movers have it. */
  const holdAt = (ref: CarRef | 'hold' | undefined): Car | undefined => (typeof ref === 'string' ? stack.holds.find(h => h.handle === ref) : undefined);

  const runShuttle = (o: Op, label: string, node: Id) => {
    const cradle = stack.cars[carAt(o.car)];
    const hop = cradle?.carried;
    const mother = stack.cars[carAt(o.with_car)];
    if (!hop || !cradle) { hw(`${label}: shuttle needs a docked craft (car ${o.car})`); return null; }
    if (!mother || !o.cargo || !o.node) { hw(`${label}: shuttle needs with_car, cargo and node`); return null; }
    const down = world.edges.find(e => e.kind === 'local' && e.from === node && e.to === o.node);
    const up = world.edges.find(e => e.kind === 'local' && e.from === o.node && e.to === node);
    if (!down || !up) { hw(`${label}: no local route between ${node} and ${o.node} for the ${hop.cls.name}`); return null; }
    const mode = hop.cls.modes.find(m => m.primary) ?? hop.cls.modes[0];
    if (!mode?.isp_s || !mode.propellant) { hw(`${label}: the ${hop.cls.name} has no drive to shuttle with`); return null; }
    const hold = hop.cls.hold;
    const crew = isCrew(catalog, o.cargo);
    const ct = { holds: hold?.holds ?? [], kind: 'hold', id: 'hold', dry_t: 0 } as CarType;
    const perTrip = crew ? hold?.capacity_persons ?? 0 : hold?.capacity_t ?? 0;
    if (!holdsCargo(ct, o.cargo, catalog) && !(crew && perTrip > 0) || perTrip <= 0) { hw(`${label}: the ${hop.cls.name} can't carry ${o.cargo}`); return null; }
    const fq = (q: number) => fmtQty(catalog, o.cargo!, q);
    // Between a car of the train and the docked craft, away from a station's shunter, the cargo crosses
    // docked: through hatches at both ends (crew and parcels), or by hose with both ends plumbed.
    if (mother !== cradle && !stationAt(node)) {
      const p = plumbing(), a = reach(catalog, mother.type, o.cargo, p), b = reach(catalog, holdOf(cradle), o.cargo, p);
      if (!a || a !== b) { hw(`${label}: shuttle: ${nm(o.cargo)} can't cross from the ${mother.type.name ?? mother.type.id} to the ${hop.cls.name} away from a station: ${!a ? `the car has no ${isFluid(o.cargo) ? 'plumbing' : 'hatch'} for it` : `the ${hop.cls.name}'s hold has no ${a === 'hatch' ? 'hatch' : 'plumbing'} for it`}`); return null; }
    }
    // How much to move.
    const aboard = mother.contents[o.cargo] ?? 0;
    const mt = holdOf(mother); // the cradle itself, when the lander carries its own load down
    const roomInMother = crew ? (mt.capacity_persons ?? 0) - aboard : (mt.capacity_t ?? 0) - stack.cargoMass({ [o.cargo]: aboard });
    let amount: number;
    if (o.dir === 'back') {
      const want = o.qty === 'fill' || o.qty === 'all' || o.qty === undefined ? roomInMother : Math.min(Number(o.qty), roomInMother);
      const remote = stocks[o.node]?.[o.cargo] ?? 0;
      const unl = unlimitedAt(world, o.node);
      amount = walkMode === 'hardware' || unl ? want : Math.min(want, remote);
      flow(o.node, 'takes', o.cargo, amount);
      if (amount > 1e-9) events.push({ k: 'take', node: o.node, cargo: o.cargo, q: amount });
      if (amount < want - 1e-9) problems.push({ kind: 'cargo', message: `${label}: only ${fq(amount)} of ${fq(want)} waiting at ${o.node}` });
    } else {
      amount = o.qty === 'all' || o.qty === undefined ? aboard : Math.min(Number(o.qty), aboard);
    }
    const trips = Math.ceil(amount / perTrip - 1e-9);
    const ve = mode.isp_s * G0_KMS;
    const dvDown = down.variants[0].dv_kms ?? 0, dvUp = up.variants[0].dv_kms ?? 0;
    const tankCap = hop.cls.modes.filter(m => m.propellant === mode.propellant).reduce((a, m) => a + (m.tank_t ?? 0), 0);
    let used = 0, short = 0, left = amount;
    let worst: { twr: number; msg: string } | null = null;
    for (let i = 0; i < trips; i++) {
      // Top up from the train's tenders of this propellant.
      let need = tankCap - (hop.tanks[mode.propellant] ?? 0);
      for (const c of stack.cars) {
        if (need <= 1e-9) break;
        if (!feeds(c) || c.type.holds?.[0] !== mode.propellant) continue;
        const q = Math.min(need, c.contents[mode.propellant] ?? 0);
        c.contents[mode.propellant] = (c.contents[mode.propellant] ?? 0) - q;
        hop.tanks[mode.propellant] = (hop.tanks[mode.propellant] ?? 0) + q;
        addUse(mode.propellant, q);
        need -= q;
      }
      const load = Math.min(perTrip, left);
      const payload = stack.cargoMass({ [o.cargo]: load });
      // Down then up; the payload rides down on 'out' trips and up on 'back' trips.
      let m = hop.cls.dry_t + (hop.tanks[mode.propellant] ?? 0) + (o.dir === 'back' ? 0 : payload);
      const b1 = m * (1 - Math.exp(-dvDown / ve));
      // On the ground: touching down with what came down, lifting off with what goes up.
      for (const [g, verb] of [[m - b1, 'land'], [m - b1 - (o.dir === 'back' ? -payload : payload), 'lift off']] as const) {
        const t = twrShort(o.node!, g, mode.thrust_kn, verb);
        if (t && (!worst || t.twr < worst.twr)) worst = t;
      }
      m -= b1 + (o.dir === 'back' ? -payload : payload);
      const b2 = m * (1 - Math.exp(-dvUp / ve));
      const burn = b1 + b2;
      const inTank = hop.tanks[mode.propellant] ?? 0;
      if (burn > inTank + 1e-9) short += burn - inTank;
      hop.tanks[mode.propellant] = Math.max(0, inTank - burn);
      used += burn;
      left -= load;
    }
    // Move the cargo.
    if (o.dir === 'back') {
      mother.contents[o.cargo] = aboard + amount;
      if (walkMode === 'stock' && !unlimitedAt(world, o.node)) stocks[o.node][o.cargo] = (stocks[o.node][o.cargo] ?? 0) - amount;
    } else {
      mother.contents[o.cargo] = aboard - amount;
      flow(o.node, 'gives', o.cargo, amount);
      if (amount > 1e-9) events.push({ k: 'put', node: o.node, cargo: o.cargo, q: amount });
      if (!unlimitedAt(world, o.node)) {
        stocks[o.node] ??= {};
        stocks[o.node][o.cargo] = (stocks[o.node][o.cargo] ?? 0) + amount;
      }
    }
    if (short > 1e-6) {
      const msg = `${label}: the ${hop.cls.name} runs ${fmtMass(short)} of ${nm(mode.propellant)} short over ${trips} trips (needs ${fmtMass(used)})`;
      if (walkMode === 'hardware') hw(msg); else problems.push({ kind: 'fuel', message: msg });
    }
    if (worst && walkMode === 'hardware') hw(`${label}: the ${hop.cls.name} ${worst.msg}`);
    const days = trips * ((down.variants[0].time_d ?? 0) + (up.variants[0].time_d ?? 0));
    const dirWord = o.dir === 'back' ? `up from ${o.node}` : `down to ${o.node}`;
    return { days, note: `${hop.cls.name}: ${fq(amount)} ${dirWord} in ${trips} trip${trips === 1 ? '' : 's'}, ${fmtMass(used)} ${nm(mode.propellant)}, ${trips === 0 ? 0 : days} d` };
  };

  const runStay = (st: StayPhase, label: string) => {
    const notes: string[] = [];
    const best_: string[] = [];
    const node = st.node;
    finalNode = node;
    scrubAt = node;
    stocks[node] ??= {};
    const stock = stocks[node];
    const unlimited = unlimitedAt(world, node);
    const have = (k: Id) => (mode === 'hardware' || unlimited ? Infinity : stock[k] ?? 0);
    const take = (k: Id, q: number) => {
      flow(node, 'takes', k, q);
      if (q > 1e-9) events.push({ k: 'take', node, cargo: k, q });
      if (!unlimited && mode === 'stock') stock[k] = (stock[k] ?? 0) - q;
    };
    const ops = st.ops ?? [];
    const stopNo = inSetup && !inPrep ? -1 : inPrep ? 0 : (curLeg ?? -1) + 1;
    const shortOf = (o: Op, cargo: Id, got: number, want: number) => { if (got < want - 1e-9) shorts.push({ stop: stopNo, op: ops.indexOf(o), cargo, got, want }); };
    const when = (o: Op) => o.at ?? (['unload', 'deliver', 'decouple'].includes(o.op) || (o.op === 'shuttle' && o.dir !== 'back') ? 'start' : 'end');
    let shuttleDays = 0;
    const ordered = [...ops.filter(o => when(o) === 'start'), ...ops.filter(o => when(o) === 'end')];
    let crewMid: number | undefined;
    // Movers left here in this stay (carried as cars and decoupled), which later cars can be handed to.
    const dropped = new Map<string, { cls: MoverClass; cars: string[] }>();
    const coupledHere = new Set<Car>(); // cars coupled in this stay: they come off a shunter already loaded
    for (const o of ordered) {
      opCtx = { stop: stopNo, op: ops.indexOf(o) };
      opEnd = when(o) === 'end';
      if (opEnd && crewMid === undefined) crewMid = crewAboard();
      const carIdx = carAt(o.car);
      const hold = carIdx < 0 ? holdAt(o.car) : undefined;
      const car = carIdx >= 0 ? stack.cars[carIdx] : hold;
      const what = hold ? `the ${hold.type.name}` : `car ${carIdx}`;
      if (o.car !== undefined && !car && o.op !== 'couple') {
        hw(`${label}: ${o.op}: ${typeof o.car === 'string' && /^hold\d*$/.test(o.car) ? `no built-in hold called '${o.car}' on the movers` : `no ${carName(o.car)} in the train`}`);
        continue;
      }
      if (hold && o.op === 'decouple') { hw(`${label}: the ${hold.type.name} is built in: it can't be decoupled`); continue; }
      // A station's store is its owner's: anyone else needs the station's park to allow the order.
      const parkOp = ({ load: 'load', unload: 'unload', refuel: 'refuel', couple: 'couple', decouple: 'decouple' } as Record<string, ParkOpKind>)[o.op];
      if (parkOp && !(o.op === 'decouple' && (o.to !== undefined || o.onto !== undefined)) && !(o.op === 'couple' && o.take !== undefined)) {
        const why = storeRefusal(game, node, ownerOf(voyage), parkOp, o.cargo);
        if (why) { hw(`${label}: ${o.op}: ${why}`); continue; }
      }
      // Away from a station there is nothing to load from but loose scoopable cargo (ore), which takes a scoop.
      if (o.op === 'load' && o.cargo && car && !stationAt(node) && !(isFluid(o.cargo) && (stock[o.cargo] ?? 0) > 0)) {
        if (!scoopable(o.cargo)) { hw(`${label}: ${node} isn't a station, so there is nothing to load ${nm(o.cargo)} from${isFluid(o.cargo) ? '; pump it from another train\'s car instead' : ''}`); continue; }
        if (!car.type.scoop) { hw(`${label}: away from a station, loose ${nm(o.cargo)} can only be picked up by a scoop, not ${hold ? what : `${what} (${car.type.name ?? car.type.id})`}`); continue; }
      }
      // Solid cargo moves only by a station's shunter: the car (or, for its hold, the mover itself) goes on
      // a coupler of its size here, briefly, has its cargo swapped, and comes back. Fluids go by hose, crew
      // walk, and a surface yard handles anything.
      // What can't reach this car or hold through a hatch or by hose needs the shunter.
      const part = car ? (car.carried ? holdOf(car) : car.type) : undefined;
      const solid = (k: Id) => !part || !reach(catalog, part, k, plumbing());
      const solidHere = o.op === 'load' ? !!o.cargo && solid(o.cargo) && !(car?.carried && car.carried.cls.modes.some(md => md.propellant === o.cargo))
        : o.op === 'unload' && !!car && (o.cargo ? solid(o.cargo) : Object.keys(car.contents).some(solid));
      if (solidHere && car && !coupledHere.has(car) && stationAt(node) && isInSpace(world, node)) {
        const size = (car.type.coupler ?? 'standard') as CouplerSize;
        if (!couplerFor(node, size)) { hw(`${label}: ${o.op}: nothing here with a ${couplerWord(size)} to take ${hold ? what : `${what} (${car.type.name ?? car.type.id})`} onto while its cargo is swapped`); continue; }
      }
      if (o.op === 'load' && car?.carried && o.cargo && car.carried.cls.modes.some(md => md.propellant === o.cargo)) {
        // Loading a docked craft with its propellant fills its tanks.
        const hop = car.carried;
        const cap = hop.cls.modes.filter(md => md.propellant === o.cargo).reduce((a, md) => a + (md.tank_t ?? 0), 0);
        const room = cap - (hop.tanks[o.cargo] ?? 0);
        const want = o.qty === 'fill' || o.qty === undefined ? room : Math.min(Number(o.qty), room);
        const q = Math.min(want, have(o.cargo));
        if (q < want - 1e-9) problems.push({ kind: 'cargo', short: true, message: `${label}: only ${fmtMass(q)} of ${fmtMass(want)} ${nm(o.cargo)} for the ${hop.cls.name} at ${node}` });
        shortOf(o, o.cargo, q, want);
        hop.tanks[o.cargo] = (hop.tanks[o.cargo] ?? 0) + q;
        take(o.cargo, q);
        notes.push(`fuel ${hop.cls.name} ${fmtMass(q)} ${nm(o.cargo)}`);
      } else if (o.op === 'load' && car && o.cargo) {
        const ht = holdOf(car);
        if (!holdsCargo(ht, o.cargo, catalog)) { hw(`${label}: ${hold ? what : `${what} (${car.type.name ?? car.type.id})`} can't hold ${o.cargo}`); continue; }
        const crew = isCrew(catalog, o.cargo);
        const room = crew
          ? (ht.capacity_persons ?? 0) - Object.entries(car.contents).filter(([k]) => isCrew(catalog, k)).reduce((a, [, q]) => a + q, 0)
          : (ht.capacity_t ?? 0) - stack.cargoMass(Object.fromEntries(Object.entries(car.contents).filter(([k]) => !isCrew(catalog, k))));
        // A cargo that comes in pieces (a satellite, a driller) loads whole pieces only.
        const piece = catalog.cargo_types.find(c => c.id === o.cargo)?.piece_t;
        const whole = (x: number) => piece ? Math.floor(x / piece + 1e-9) * piece : x;
        const fill = o.qty === 'fill' || o.qty === undefined;
        const want = fill ? whole(room) : Number(o.qty);
        const fq = (q: number) => fmtQty(catalog, o.cargo!, q);
        if (piece && !fill && Math.abs(want - whole(want)) > 1e-9) hw(`${label}: ${nm(o.cargo)} comes in whole ${fmtMass(piece)} pieces; ${fq(want)} isn't a whole number of them`);
        if (piece && fill && room + 1e-9 < piece) hw(`${label}: a ${fmtMass(piece)} ${nm(o.cargo)} doesn't fit ${what} (room for ${fq(room)})`);
        if (want > room + 1e-9) hw(`${label}: ${fq(want)} doesn't fit ${what} (room for ${fq(room)})`);
        const q = whole(Math.min(want, room, have(o.cargo)));
        if (q < whole(Math.min(want, room)) - 1e-9) problems.push({ kind: 'cargo', short: true, message: `${label}: only ${fq(q)} of ${fq(whole(Math.min(want, room)))} at ${node}; leaves with ${fq(q)}` });
        shortOf(o, o.cargo, q, whole(Math.min(want, room)));
        car.contents[o.cargo] = (car.contents[o.cargo] ?? 0) + q;
        take(o.cargo, q);
        notes.push(`load ${fq(q)}`);
        const h = nodeIsHypothetical(world, node); if (h) hyps.add(h);
      } else if ((o.op === 'unload' || o.op === 'deliver') && car) {
        const keys = o.cargo ? [o.cargo] : Object.keys(car.contents);
        for (const k of keys) {
          const inCar = car.contents[k] ?? 0;
          const q = o.qty === 'all' || o.qty === undefined ? inCar : Math.min(Number(o.qty), inCar);
          car.contents[k] = inCar - q;
          if (o.op === 'unload') storeAt(node, k, q, label);
          else { flow(node, 'gives', k, q); if (q > 1e-9) events.push({ k: 'deliver', node, cargo: k, q, ...(o.request ? { request: o.request } : {}) }); } // delivered to a request there
          // Best case: the most this order could move (the car full of it, or the amount asked).
          const ht = holdOf(car);
          const cap = !holdsCargo(ht, k, catalog) ? 0 : isCrew(catalog, k) ? ht.capacity_persons ?? 0 : ht.capacity_t ?? 0;
          const best = o.qty === 'all' || o.qty === undefined ? cap : Math.min(Number(o.qty), cap);
          const verb = o.op === 'deliver' ? `deliver to ${o.request}` : 'unload';
          // Only a repeating voyage has later runs that might bring more; a one-way walk is exact.
          if (q + 1e-9 < best && voyage.repeatable) best_.push(`${verb} ${fmtQty(catalog, k, best)}`);
          else notes.push(`${verb} ${fmtQty(catalog, k, q)}`);
        }
      } else if (o.op === 'refuel') {
        // Away from a station, only a propellant the place's stock holds can be taken on (pumped).
        if (!stationAt(node) && !(o.cargo ? [o.cargo] : [...stack.usable()]).some(k => (stock[k] ?? 0) > 0)) { hw(`${label}: ${node} isn't a station, so there is nothing to refuel${o.cargo ? ` ${nm(o.cargo)}` : ''} from; pump it from another train's car instead`); continue; }
        const target = o.target ?? 'all';
        let budget = typeof o.qty === 'number' ? o.qty : Infinity;
        let total = 0;
        let wanted = 0;
        // With no qty, a refuel takes only what the route needs until the next refuel (see walkOnce);
        // "fill" takes a full load.
        const needsOnly = o.qty === undefined;
        const me = needsOnly ? refuels++ : -1;
        if (needsOnly) {
          // The legs' head ends at their first refuel (or at the closing stay).
          if (legsHead) { legsHeadSeen = { ...legsHead }; legsHead = null; }
          refuelNo = me;
          if (inClosing) closingRefuel = me;
        }
        const aboard = stack.propLeft();
        const perProp: Record<Id, number> = {};
        const askedBy: Record<Id, { got: number; want: number }> = {};
        if (needsOnly && caps) {
          // A repeatable voyage's closing stay is the next run's prep: it takes what the next run
          // burns before its first refuel (the head of the legs, kept under -1).
          const cap = (inClosing ? caps[-1] : caps[me]) ?? {};
          for (const k of stack.usable()) perProp[k] = Math.max(0, (cap[k] ?? 0) - (aboard[k] ?? 0));
        }
        const fill = (prop: Id, room: number, apply: (q: number) => void) => {
          if (o.cargo && prop !== o.cargo) return; // a refuel naming a propellant fills only that one
          const want = Math.min(room, budget, needsOnly && caps ? perProp[prop] ?? 0 : Infinity);
          wanted += want;
          const q = Math.min(want, have(prop));
          const a = (askedBy[prop] ??= { got: 0, want: 0 }); a.got += Math.max(0, q); a.want += want;
          if (q <= 0) return;
          apply(q);
          take(prop, q);
          budget -= q;
          if (needsOnly && caps) perProp[prop] = (perProp[prop] ?? 0) - q;
          total += q;
        };
        if (target !== 'tenders') for (const t of stack.tanks) {
          // A tank that takes more than one propellant switches to the one named, if it is empty.
          if (o.cargo && o.cargo !== t.propellant && t.accepts.includes(o.cargo)) {
            if (t.amount > 1e-9) { notes.push(`the ${movers[t.mover].name} tank still holds ${fmtMass(t.amount)} ${nm(t.propellant)}: it takes ${nm(o.cargo)} only when empty`); continue; }
            t.propellant = o.cargo;
          }
          fill(t.propellant, t.capacity - t.amount, q => { t.amount += q });
        }
        const usable = stack.usable();
        if (target !== 'tanks') for (const c of stack.cars) {
          if (!feeds(c) || !usable.has(c.type.holds![0])) continue; // cargo tenders (another propellant, or coupled as freight) are filled by loading
          const prop = c.type.holds![0];
          fill(prop, (c.type.capacity_t ?? 0) - (c.contents[prop] ?? 0), q => { c.contents[prop] = (c.contents[prop] ?? 0) + q });
        }
        for (const [k, a] of Object.entries(askedBy)) shortOf(o, k, a.got, a.want);
        notes.push(total < wanted - 1e-9 ? `refuel ${fmtMass(total)} of ${fmtMass(wanted)}` : `refuel ${fmtMass(total)}`);
        if (total > 0) { const h = nodeIsHypothetical(world, node); if (h) hyps.add(h); }
      } else if (o.op === 'shuttle') {
        const r = runShuttle(o, label, node);
        if (r) { shuttleDays += r.days; notes.push(r.note); }
      } else if (o.op === 'couple' && o.take !== undefined) {
        // A real car, by its id, off a mover parked here, with whatever it holds.
        const snap = game.snapshot;
        const src = snapshotCar(game, o.take);
        if (!src) { hw(`${label}: couple: no car ${o.take}`); continue; }
        if (takenInWalk.has(src.id)) { hw(`${label}: couple: ${src.id} is already in this train`); continue; }
        const hostId = typeof src.at.mover === 'string' ? src.at.mover : undefined;
        if (o.off !== undefined && hostId !== o.off) { hw(`${label}: couple: ${src.id} isn't on ${o.off}${hostId ? ` (it is on ${hostId})` : ''}`); continue; }
        const host = hostId ? snap.movers.find(m => m.id === hostId) : undefined;
        const where = host ? host.at.node : src.at.node;
        if (where !== node) { hw(`${label}: couple: ${src.id} is ${typeof where === 'string' ? `at ${where}` : 'not at a place'}, not at ${node}`); continue; }
        if (host && stationMovers(game, node).some(m => m.id === host.id) && ownCars(game, host).some(c => c.id === src.id)) { hw(`${label}: couple: ${src.id} is one of ${host.id}'s own cars, part of its store, not a parked car`); continue; }
        const who = ownerOf(voyage);
        if (ownerOf(src) !== who && !(host && ownerOf(host) === ownerOf(src) && parkAllows(game, host.id, who, 'couple'))) {
          hw(`${label}: couple: ${src.id} belongs to ${ownerOf(src)}${host && ownerOf(host) === ownerOf(src) ? `, and ${host.id}'s park doesn't allow ${who} to couple` : ''}`); continue;
        }
        if (host && ownerOf(src) === who && !offersCar(game, host.id, src.id)) { hw(`${label}: couple: ${host.id}'s park doesn't offer ${src.id}`); continue; }
        const type = carType(src.type);
        if (o.car_type && o.car_type !== src.type) hw(`${label}: couple: ${src.id} is a ${type.name ?? src.type}, not a ${o.car_type}`);
        if (o.as && stack.cars.some(c => c.handle === o.as)) hw(`${label}: two cars called '${o.as}' in the train`);
        const size = (type.coupler ?? 'standard') as CouplerSize;
        const fit = trainFits(size);
        if (!fit.any) hw(`${label}: the ${type.name ?? type.id} ${size === 'extra_small' ? 'mounts on a hardpoint, and no mover in the train has one' : `has ${size.replace('_', '-')} couplers, and no mover in the train has`}`);
        else if (!fit.ok) hw(`${label}: no free ${couplerWord(size)} for the ${type.name ?? type.id}: the movers have ${fit.n} that take it`);
        // Its contents come with it, less anything this voyage pumped out of it first.
        const contents: Record<Id, number> = {};
        for (const [k, q] of Object.entries(src.contents)) { const left = q - (pumped.get(src.id) && isFluid(k) ? pumped.get(src.id)! : 0); if (left > 1e-9) contents[k] = left; }
        takenInWalk.add(src.id);
        outOfPool(node, src.id);
        events.push({ k: 'carOut', node, type: src.type, id: src.id });
        const carried = landerIn(src.id, type);
        stack.cars.push({ type, ...(o.as ? { handle: o.as } : {}), ...(o.freight ? { freight: true } : {}), contents, ...(carried ? { carried } : {}) });
        coupledHere.add(stack.cars[stack.cars.length - 1]);
        const held = Object.entries(contents).map(([k, q]) => fmtQty(catalog, k, q));
        notes.push(`${type.kind === 'mover' ? 'dock' : 'couple'} ${type.name ?? src.type} ${src.id} off ${hostId ?? node}${held.length ? `, holding ${held.join(', ')}` : ''}`);
        checkCars(label);
      } else if (o.op === 'swap') {
        // Our car for theirs, in one go: each goes on the coupler the other leaves free.
        if (!car || hold || o.take === undefined) { hw(`${label}: swap needs a car from the train and a car to take`); continue; }
        if (car.type.kind === 'mover') { hw(`${label}: swap: a mover carried as a car can't be swapped`); continue; }
        const snap = game.snapshot;
        const src = snapshotCar(game, o.take);
        if (!src) { hw(`${label}: swap: no car ${o.take}`); continue; }
        if (takenInWalk.has(src.id)) { hw(`${label}: swap: ${src.id} is already in this train`); continue; }
        const hostId = typeof src.at.mover === 'string' ? src.at.mover : undefined;
        const host = hostId ? snap.movers.find(m => m.id === hostId) : undefined;
        if (!host) { hw(`${label}: swap: ${src.id} isn't on a mover to swap with`); continue; }
        if (o.off !== undefined && host.id !== o.off) { hw(`${label}: swap: ${src.id} isn't on ${o.off} (it is on ${host.id})`); continue; }
        if (host.at?.node !== node) { hw(`${label}: swap: ${host.id} is ${typeof host.at?.node === 'string' ? `at ${host.at.node}` : 'not parked at a place'}, not at ${node}`); continue; }
        if (isStation(host) && ownCars(game, host).some(c => c.id === src.id)) { hw(`${label}: swap: ${src.id} is one of ${host.id}'s own cars, part of its store, not a parked car`); continue; }
        const who = ownerOf(voyage);
        if (ownerOf(src) !== who && !(ownerOf(host) === ownerOf(src) && parkAllows(game, host.id, who, 'couple'))) { hw(`${label}: swap: ${src.id} belongs to ${ownerOf(src)}, and ${host.id}'s park doesn't allow ${who} to couple`); continue; }
        if (ownerOf(host) !== who && !parkAllows(game, host.id, who, 'decouple')) { hw(`${label}: swap: ${host.id} belongs to ${ownerOf(host)}, and its park doesn't allow ${who} to leave cars`); continue; }
        if (ownerOf(src) === who && !offersCar(game, host.id, src.id)) { hw(`${label}: swap: ${host.id}'s park doesn't offer ${src.id}`); continue; }
        const type = carType(src.type);
        const ours = (car.type.coupler ?? 'standard') as CouplerSize;
        const theirs = (type.coupler ?? 'standard') as CouplerSize;
        // The host gets our car on the coupler theirs leaves; the train gets theirs on the coupler ours leaves.
        if (!freeOn(host, ours, src.id)) { hw(`${label}: swap: ${host.id} has no ${ours.replace('_', '-')} coupler for the ${car.type.name ?? car.type.id}`); continue; }
        if (!trainFits(theirs, car).ok) { hw(`${label}: swap: the train has no ${theirs.replace('_', '-')} coupler for the ${type.name ?? type.id}`); continue; }
        const contents: Record<Id, number> = {};
        for (const [k, q] of Object.entries(src.contents)) { const left = q - (pumped.get(src.id) && isFluid(k) ? pumped.get(src.id)! : 0); if (left > 1e-9) contents[k] = left; }
        takenInWalk.add(src.id);
        outOfPool(node, src.id);
        leaveOn(host.id, ours);
        events.push({ k: 'carOut', node, type: src.type, id: src.id }, { k: 'carIn', node, type: car.type.id, contents: { ...car.contents }, onto: host.id });
        const handle = o.as ?? car.handle;
        const carried = landerIn(src.id, type);
        stack.cars.splice(carIdx, 1, { type, ...(handle ? { handle } : {}), contents, ...(carried ? { carried } : {}) });
        const show = (c: Record<Id, number>) => { const h = Object.entries(c).filter(([, q]) => q > 1e-9).map(([k, q]) => fmtQty(catalog, k, q)); return h.length ? ` (${h.join(', ')})` : ' (empty)'; };
        notes.push(`swap ${car.type.name ?? car.type.id}${show(car.contents)} for ${type.name ?? src.type} ${src.id}${show(contents)} on ${host.id}`);
      } else if (o.op === 'couple' && o.car_type) {
        // Coupled empty; a docked craft comes with its tanks empty. Loads and refuels fill them.
        const type = carType(o.car_type);
        // A car is pulled off a station, so there must be one here.
        // (Reported, and coupled anyway, so what follows is checked as planned.)
        if (!stationAt(node)) hw(`${label}: ${node} isn't a station, so there is no ${type.name ?? type.id} to attach`);
        if (o.as && stack.cars.some(c => c.handle === o.as)) hw(`${label}: two cars called '${o.as}' in the train`);
        // A car couples only to a mover with couplers of its size.
        const size = (type.coupler ?? 'standard') as CouplerSize;
        const fit = trainFits(size);
        if (!fit.any) hw(`${label}: the ${type.name ?? type.id} ${size === 'extra_small' ? 'mounts on a hardpoint, and no mover in the train has one' : `has ${size.replace('_', '-')} couplers, and no mover in the train has`}`);
        else if (!fit.ok) hw(`${label}: no free ${couplerWord(size)} for the ${type.name ?? type.id}: the movers have ${fit.n} that take it`);
        const cls = cradleOf(type);
        stack.cars.push({ type, ...(o.as ? { handle: o.as } : {}), ...(o.freight ? { freight: true } : {}), contents: {}, ...(cls ? { carried: { cls, tanks: {} } } : {}) });
        coupledHere.add(stack.cars[stack.cars.length - 1]);
        // At a station, a car of this type parked there by the voyage's owner is the one taken, which frees its coupler.
        const fromPark = stationMovers(game, node).flatMap(m => parkedCars(game, m).map(c => ({ m, c })))
          .find(({ m, c }) => c.type === type.id && ownerOf(c) === ownerOf(voyage) && !takenInWalk.has(c.id) && offersCar(game, m.id, c.id));
        if (fromPark) { takenInWalk.add(fromPark.c.id); outOfPool(node, fromPark.c.id); }
        events.push({ k: 'carOut', node, type: type.id, ...(fromPark ? { id: fromPark.c.id } : {}) });
        // Else one left here earlier in the walk, which frees its coupler (cars are interchangeable).
        // (An empty one first, so an attach that then loads it gets a clean car.)
        const spareOk = (x: (typeof sparesInWalk)[number]) => x.node === node && x.type === type.id && offersCar(game, x.host, type.id);
        const emptyI = fromPark ? -1 : sparesInWalk.findIndex(x => spareOk(x) && !Object.values(x.contents).some(q => q > 1e-9));
        const spareI = fromPark ? -1 : emptyI >= 0 ? emptyI : sparesInWalk.findIndex(spareOk);
        if (spareI >= 0) {
          const [sp] = sparesInWalk.splice(spareI, 1);
          const sizes = parkedInWalk.get(sp.host) ?? [];
          sizes.splice(sizes.indexOf(sp.size), 1);
          Object.assign(stack.cars[stack.cars.length - 1].contents, sp.contents);
        }
        // With today's stock, the car has to be one on offer here: parked on a station, offered by its park.
        else if (spareI < 0 && walkMode === 'stock' && !unlimitedAt(world, node)) {
          problems.push({ kind: 'cargo', short: true, message: `${label}: no ${type.name ?? type.id} on offer at ${node} today` });
          shorts.push({ stop: stopNo, op: ops.indexOf(o), car: type.id, cargo: '', got: 0, want: 1 });
        }
        notes.push(`couple ${type.name ?? o.car_type}${o.freight ? ' (as freight)' : ''}${fromPark ? ` (${fromPark.c.id}, off ${fromPark.m.id})` : ''}`);
        checkCars(label);
      } else if (o.op === 'decouple' && car) {
        if (o.to !== undefined) {
          const host = dropped.get(o.to);
          if (!host) { hw(`${label}: decouple to '${o.to}': no mover called that was left here earlier in this stay`); continue; }
          if (car.type.kind === 'mover') { hw(`${label}: a mover can't be handed to another mover`); continue; }
          if (!accepts(slotsOf(host.cls), (car.type.coupler ?? 'standard') as CouplerSize)) { hw(`${label}: the ${car.type.name ?? car.type.id} has ${(car.type.coupler ?? 'standard').replace('_', '-')} couplers, and the ${host.cls.name} doesn't`); continue; }
          if (host.cars.length >= host.cls.max_cars) { hw(`${label}: the ${host.cls.name} '${o.to}' has ${host.cls.max_cars} coupler${host.cls.max_cars === 1 ? '' : 's'}, all in use`); continue; }
        }
        if (o.onto !== undefined) {
          // Left on a particular mover parked here, still holding what it holds.
          const host = game.snapshot.movers.find(m => m.id === o.onto);
          if (!host) { hw(`${label}: decouple onto ${o.onto}: no such mover`); continue; }
          if (host.at?.node !== node) { hw(`${label}: decouple onto ${o.onto}: it is ${typeof host.at?.node === 'string' ? `at ${host.at.node}` : 'not parked at a place'}, not at ${node}`); continue; }
          if (car.type.kind === 'mover' && !car.type.coupler) { hw(`${label}: a mover can't be left on another mover`); continue; }
          const who = ownerOf(voyage);
          if (ownerOf(host) !== who && !parkAllows(game, host.id, who, 'decouple')) { hw(`${label}: decouple onto ${host.id}: it belongs to ${ownerOf(host)}, and its park doesn't allow ${who} to leave cars`); continue; }
          if (ownerOf(host) === who && !acceptsCar(game, host.id, car.type.id)) { hw(`${label}: decouple onto ${host.id}: its park doesn't accept a ${car.type.name ?? car.type.id}`); continue; }
          const size = (car.type.coupler ?? 'standard') as CouplerSize;
          if (!freeOn(host, size)) { hw(`${label}: decouple onto ${host.id}: no free ${couplerWord(size)}${isStation(host) ? ' for parking' : ''}`); continue; }
          stack.cars.splice(carIdx, 1);
          leaveOn(host.id, size);
          events.push(car.type.kind === 'mover' ? { k: 'craftIn', node, cls: car.type.id, tanks: { ...(car.carried?.tanks ?? {}) } } : { k: 'carIn', node, type: car.type.id, contents: { ...car.contents }, onto: host.id });
          const held = Object.entries(car.contents).filter(([, q]) => q > 1e-9).map(([k, q]) => fmtQty(catalog, k, q));
          notes.push(`leave ${car.type.name ?? car.type.id} on ${host.id}${held.length ? `, holding ${held.join(', ')}` : ''}`);
          continue;
        }
        stack.cars.splice(carIdx, 1);
        if (car.type.kind === 'mover' && car.handle) {
          const cls = catalog.mover_classes.find(m => m.id === car.type.id);
          if (cls) dropped.set(car.handle, { cls, cars: [] });
        }
        if (car.type.kind === 'mover') events.push({ k: 'craftIn', node, cls: car.type.id, ...(car.handle ? { handle: car.handle } : {}), tanks: { ...(car.carried?.tanks ?? {}) } });
        if (o.to !== undefined) {
          const host = dropped.get(o.to)!;
          host.cars.push(car.type.name ?? car.type.id);
          events.push({ k: 'carIn', node, type: car.type.id, contents: { ...car.contents }, to: o.to });
          notes.push(`hand ${car.type.name ?? car.type.id} to the ${host.cls.name} '${o.to}' (coupled, working)`);
          continue;
        }
        // A mover carried as a car can be left anywhere: it is parked where it is. A car can't be left on
        // its own away from a station: it stays on the train, or is handed to a mover left here ("to").
        if (car.type.kind !== 'mover' && !stationAt(node)) {
          hw(`${label}: decouple: there is no station at ${node}, and a car can't be left on its own; keep it on the train, or hand it to a mover left here ("to")`);
          continue;
        }
        // At a station in space a car is left on one of its parking couplers, which must be free.
        let parkedOn = '';
        let hostId: Id | undefined; // the station it is left on
        const stations = car.type.kind === 'mover' ? [] : stationMovers(game, node);
        if (stations.length) {
          const size = (car.type.coupler ?? 'standard') as CouplerSize;
          // Your own station takes it only if its park accepts the type.
          const takes = (m: (typeof stations)[number]) => ownerOf(m) !== ownerOf(voyage) || acceptsCar(game, m.id, car.type.id);
          if (!stations.some(takes)) { hw(`${label}: decouple: the station here doesn't accept a ${car.type.name ?? car.type.id}`); continue; }
          const free = stations.filter(takes).map(m => ({ m, ok: freeOn(m, size) })).find(x => x.ok);
          if (!free) { hw(`${label}: decouple: no free ${size === 'extra_small' ? 'parking hardpoint' : `${size.replace('_', '-')} parking coupler`} on the station here to leave the ${car.type.name ?? car.type.id} on`); continue; }
          leaveOn(free.m.id, size);
          parkedOn = ` on ${free.m.id}`;
          hostId = free.m.id;
        }
        // At a station a car left behind is emptied into the stock, unless the station's park takes that
        // type as it is: then it parks loaded. A carried mover keeps the fuel in its own tanks: it is a
        // vehicle, not a parked car.
        const stored: string[] = [];
        const asIs = hostId !== undefined && acceptsLoaded(game, hostId, car.type.id);
        if (car.type.kind !== 'mover') events.push({ k: 'carIn', node, type: car.type.id, contents: asIs ? { ...car.contents } : {}, ...(hostId ? { onto: hostId } : {}) });
        if (hostId !== undefined) sparesInWalk.push({ node, host: hostId, type: car.type.id, size: (car.type.coupler ?? 'standard') as CouplerSize, contents: asIs ? { ...car.contents } : {} });
        if (asIs) { const inIt = Object.entries(car.contents).filter(([, q]) => q > 1e-9).map(([k, q]) => fmtQty(catalog, k, q)); if (inIt.length) stored.push(`${inIt.join(', ')} left in it`); }
        else if (car.type.kind !== 'mover') for (const [k, q] of Object.entries(car.contents)) {
          if (q <= 1e-9) continue;
          const kept = storeAt(node, k, q, label);
          if (kept > 1e-9) stored.push(fmtQty(catalog, k, kept));
          car.contents[k] = 0;
        }
        notes.push(`leave ${car.type.name ?? car.type.id}${parkedOn}${stored.length ? ` (${stored.join(', ')}${asIs ? '' : ' put in store'})` : ''}`);
      } else if (o.op === 'pump') {
        // A fluid from another train's car here, by hose: no station needed.
        if (!o.cargo || !o.source || !car) { hw(`${label}: pump needs a cargo, a source and a car to pump into`); continue; }
        if (!isFluid(o.cargo)) { hw(`${label}: ${nm(o.cargo)} isn't a fluid: only propellants and cryogenic cargo can be pumped`); continue; }
        const ht = holdOf(car);
        if (!holdsCargo(ht, o.cargo, catalog)) { hw(`${label}: ${hold ? what : `${what} (${car.type.name ?? car.type.id})`} can't hold ${o.cargo}`); continue; }
        const snap = game.snapshot;
        const onMover = (c: (typeof snap.cars)[number]) => (typeof c.at.mover === 'string' ? c.at.mover : undefined);
        let src = snap.cars.find(c => c.id === o.source);
        if (!src && snap.movers.some(m => m.id === o.source)) src = snap.cars.find(c => onMover(c) === o.source && holdsCargo(carType(c.type), o.cargo!, catalog));
        if (!src) { hw(`${label}: pump: no car ${o.source}, or no car of ${o.source}'s that holds ${nm(o.cargo)}`); continue; }
        if (takenInWalk.has(src.id)) { hw(`${label}: pump: ${src.id} is already in this train`); continue; }
        const m = onMover(src);
        const srcNode = m ? snap.movers.find(x => x.id === m)?.at.node : src.at.node;
        if (srcNode !== node) { hw(`${label}: pump: ${src.id} is ${typeof srcNode === 'string' ? `at ${srcNode}` : 'not at a place'}, not at ${node}`); continue; }
        // Someone else's tank can be pumped from only if it is on their parked mover, and its park allows it.
        const host = m ? snap.movers.find(x => x.id === m) : undefined;
        if (ownerOf(src) !== ownerOf(voyage) && !(host && ownerOf(host) === ownerOf(src) && parkAllows(game, host.id, ownerOf(voyage), 'pump', o.cargo))) {
          hw(`${label}: pump: ${src.id} belongs to ${ownerOf(src)}${host && ownerOf(host) === ownerOf(src) ? `, and ${host.id}'s park doesn't allow ${ownerOf(voyage)} to pump ${nm(o.cargo)}` : ''}`); continue;
        }
        // A hose needs hookups at both ends: this car or hold plumbed for the fluid (or the train's tanks and
        // tenders, for what its movers burn, or a manifold), and the source likewise on its mover's train
        // (a station's own cars: its shunter sees to it).
        const here = plumbing();
        if (reach(catalog, holdOf(car), o.cargo, here) !== 'hose') { hw(`${label}: pump: ${hold ? what : `the ${car.type.name ?? car.type.id}`} isn't plumbed for ${nm(o.cargo)} (a tender takes by hose only what this train's movers burn; a cryo manifold plumbs a train for cryogenics)`); continue; }
        const srcMover = host ? catalog.mover_classes.find(c => c.id === host.class) : undefined;
        if (!(srcMover?.category === 'station')) {
          const there = trainPlumbing(catalog, host ? [host.class] : [], host ? snap.cars.filter(c => onMover(c) === host.id).map(c => c.type) : []);
          if (reach(catalog, carType(src.type), o.cargo, there) !== 'hose') { hw(`${label}: pump: ${src.id} (${carType(src.type).name ?? src.type}) isn't plumbed for ${nm(o.cargo)}${host ? ` on ${host.id}` : ''}`); continue; }
        }
        const room = (ht.capacity_t ?? 0) - stack.cargoMass(car.contents);
        const fill = o.qty === 'fill' || o.qty === undefined || o.qty === 'all';
        const want = fill ? room : Number(o.qty);
        const fq = (q: number) => fmtQty(catalog, o.cargo!, q);
        if (want > room + 1e-9) hw(`${label}: ${fq(want)} doesn't fit ${what} (room for ${fq(room)})`);
        const avail = walkMode === 'hardware' ? Infinity : Math.max(0, (src.contents[o.cargo] ?? 0) - (pumped.get(src.id) ?? 0));
        const q = Math.min(want, room, avail);
        if (q < Math.min(want, room) - 1e-9) problems.push({ kind: 'cargo', message: `${label}: only ${fq(q)} in ${src.id} to pump today; leaves with ${fq(q)}` });
        pumped.set(src.id, (pumped.get(src.id) ?? 0) + q);
        if (q > 1e-9) events.push({ k: 'pump', node, source: src.id, cargo: o.cargo, q });
        outOfPool(node, src.id, { cargo: o.cargo, q });
        car.contents[o.cargo] = (car.contents[o.cargo] ?? 0) + q;
        notes.push(`pump ${fq(q)} from ${src.id}`);
      } else {
        notes.push(`${o.op} (not simulated yet)`);
      }
    }
    opCtx = undefined;
    let duration = st.duration_d;
    if (shuttleDays > duration) { notes.push(`stay stretched to ${duration = shuttleDays} d by shuttling`); }
    // One note for all the cars coupled here: "couple 2 × 60 t LH2 tender, 100 t bulk car".
    const coupled = notes.filter(n => n.startsWith('couple ')).map(n => n.slice(7));
    if (coupled.length > 1) {
      const counts = new Map<string, number>();
      for (const c of coupled) counts.set(c, (counts.get(c) ?? 0) + 1);
      const merged = `couple ${[...counts].map(([c, n]) => (n > 1 ? `${n} × ${c}` : c)).join(', ')}`;
      const first = notes.findIndex(n => n.startsWith('couple '));
      notes.splice(0, notes.length, ...notes.filter((n, k) => k === first || !n.startsWith('couple ')).map((n, k) => (k === first ? merged : n)));
    }
    opEnd = false;
    push('stay', label, duration, 0, 0, 0, notes);
    rows[rows.length - 1].crewMid = crewMid ?? crewAboard();
    rows[rows.length - 1].node = node;
    if (best_.length) rows[rows.length - 1].bestCase = best_;
    day += duration;
  };

  // Corrections use the most accurate drive that has enough propellant (ties: the leg's mode).
  // Δv is the edge's correction at accuracy 1 divided by the drive's accuracy. If no drive
  // has enough, the leg's own mode takes it (and comes up short).
  const pickCorrectionMode = (dv1: number, legMode: Id, chosen?: Id) => {
    const all = movers.flatMap(m => m.modes).filter(m => m.propellant && m.isp_s);
    const acc = (m: { accuracy?: number }) => m.accuracy ?? 1;
    // The player's choice wins, even a poor one; no fallback.
    const pick = chosen ? all.find(m => m.id === chosen) : undefined;
    if (pick) return { mode: pick, dv: dv1 / acc(pick), fallback: false, chosen: true };
    const ranked = [...all].sort((a, b) => acc(b) - acc(a) || (a.id === legMode ? -1 : b.id === legMode ? 1 : 0));
    for (const m of ranked) {
      const dv = dv1 / acc(m);
      const need = stack.mass() * (1 - Math.exp(-dv / (m.isp_s! * G0_KMS)));
      if (stack.availableFor(m.id) >= need - 1e-9) return { mode: m, dv, fallback: m !== ranked[0], chosen: false };
    }
    const m = all.find(x => x.id === legMode) ?? ranked[0];
    // No movers (a pseudovoyage): the Δv at accuracy 1, on no drive.
    if (!m) return { mode: undefined, dv: dv1, fallback: false, chosen: false };
    return { mode: m, dv: dv1 / acc(m), fallback: true, chosen: false };
  };

  /** A leg thrown by an assist, the whole train at once (a Pappus off a mass driver): no burn of its own. */
  const thrown = (edge: World['edges'][number], v: World['edges'][number]['variants'][number], leg: { variant: Id; launch_assist?: Id; launch_mode?: Id }, legNo: number) => {
    const label = `leg ${legNo} (${edge.id})`;
    const need = v.departure_kms ?? v.dv_kms ?? 0;
    const st = world.structures.find(x => x.id === leg.launch_assist);
    const f = st && catalog.facility_types.find(x => x.id === st.type);
    let how = '';
    if (!st) hw(`${label}: no assist ${leg.launch_assist} to throw the train`);
    else {
      if (st.node !== edge.from) hw(`${label}: ${st.id} is at ${st.node}, not ${edge.from}, so it can't throw the train`);
      if (st.hypothetical) hyps.add(`structure ${st.id} (throws ${voyage.id})`);
      else if (game.snapshot.structures?.[st.id]?.active === false) hw(`${label}: ${st.id} isn't active`);
      if (f?.kind !== 'assist') hw(`${label}: ${st.id} (${st.type}) isn't an assist`);
      else {
        if (v.heading && st.heading !== v.heading) hw(`${label}: ${st.id} ${st.heading ? `points ${st.heading}` : 'has no heading'}, but this route needs a ${v.heading} throw`);
        let dv = f.dv_kms ?? 0;
        if (f.modes?.length || leg.launch_mode) {
          const m = leg.launch_mode ? f.modes?.find(x => x.id === leg.launch_mode) : f.modes![0];
          if (!m) hw(`${label}: ${st.id} has no ${leg.launch_mode} mode`);
          else {
            dv = m.dv_kms; how = ` in ${m.id} mode`;
            const aboard = new Set([...stack.cars, ...stack.holds].flatMap(c => Object.keys(c.contents)));
            for (const id of aboard) {
              const ct = catalog.cargo_types.find(c => c.id === id);
              if (ct?.max_g !== undefined && m.g !== undefined && m.g > ct.max_g + 1e-9) hw(`${label}: ${st.id}'s ${m.id} mode throws at ${r1(m.g)} g, more than ${ct.abbr ?? ct.id} can take (${r1(ct.max_g)} g)`);
            }
          }
        }
        if (dv < need - 1e-9) hw(`${label}: ${st.id} gives ${r1(dv)} km/s${how}, but the throw needs ${need.toFixed(2)}`);
        if (f.max_t !== undefined && stack.mass() > f.max_t + 1e-9) hw(`${label}: the train is ${r1(stack.mass())} t, over ${st.id}'s ${f.max_t} t limit`);
      }
    }
    const cost: TransferCost = model.transfer(edge.id, leg.variant, day);
    // Thrown down through an atmosphere: the air takes off entry_kms, given a shell, and a parachute lands it.
    const entry = v.entry_kms ?? 0, notes = [`thrown by ${leg.launch_assist}${how}`];
    let entryExt = 0;
    if (entry > 0) {
      const body = world.bodies.find(x => x.id === world.nodes.find(n => n.id === edge.to)?.body);
      if (!body?.atmosphere) hw(`${label}: an entry needs an atmosphere, and ${body?.name ?? edge.to} has none`);
      const fit = stack.aeroshellFor(undefined, stack.mass());
      if (fit.ok) { entryExt = entry; notes.push(`atmospheric entry at ${r1(entry)} km/s, landing under a parachute`); }
      else hw(`${label}: ${fit.why ?? `entering at ${r1(entry)} km/s needs an aeroshell, a car or one built into a mover`}`);
    }
    // What the train burns of its own on the way: corrections, steering through the entry.
    const own = v.own_kms ?? 0;
    const b = own > 0 ? doBurn(`${edge.id} corrections`, legNo, edge.id, own, primary!) : undefined;
    if (own > 0) notes.push(`${Math.round(own * 1000)} m/s of its own: corrections${entry > 0 ? ' and steering through the entry' : ''}`);
    push('local', `${edge.from} → ${edge.to}`, cost.tripDays, own, need + entryExt, b ?? 0, b?.scrub ? [...notes, 'cannot complete: insufficient propellant'] : notes, undefined, b?.scrub);
    rows[rows.length - 1].variant = leg.variant;
    day += cost.tripDays;
    const arrival = v.arrival_kms ?? 0;
    if (arrival > 1e-9) hw(`${label}: nothing catches a thrown train at ${edge.to}: its ${r1(arrival)} km/s arrival needs a catcher, and thrown trains can't use one yet`);
  };

  /**
   * Flies an arrival in pieces (ArrivalPlan): burns on an impulsive drive, spirals on a traction drive
   * (taking Δv × mass ÷ thrust ÷ duty), an aerocapture on an aeroshell rated for it, coasts and tours for
   * their days. A piece the train has no drive for (or no shell) is a hardware problem; with no movers
   * (a pseudovoyage) it is costed as Δv alone.
   */
  const flyArrival = (plan: ArrivalPlan, edgeId: Id, legNo: number, legMode: Id) => {
    const all = movers.flatMap(m => m.modes), low = isLowThrustMode, traction = isTractionMode;
    for (const p of plan.pieces) {
      const label = `leg ${legNo} (${edgeId}), ${plan.name}: ${p.label}`;
      if (p.thrust === 'none') {
        const notes: string[] = [];
        if (p.kind === 'aerocapture') {
          const fit = stack.aeroshellFor(p.entry_kms, stack.mass());
          if (!fit.ok) hw(`${label}: ${fit.why ?? `needs an aeroshell rated for ${r1(p.entry_kms ?? 0)} km/s`}`);
          notes.push(`aerocapture, entering at ${r1(p.entry_kms ?? 0)} km/s${p.peak_g ? `; peak deceleration about ${r1(p.peak_g)} g` : ''}`);
        }
        push(p.days ? 'transit' : 'arrival', p.label, p.days ?? 0, 0, p.ext_kms ?? 0, 0, notes);
        rows[rows.length - 1].piece = p.kind;
        day += p.days ?? 0;
        continue;
      }
      let m: (typeof all)[number] | undefined;
      if (p.thrust === 'high') {
        const lm = all.find(x => x.id === (p.mode ?? legMode));
        m = lm && !low(lm) ? lm : all.find(x => !low(x));
        if (!m && movers.length) hw(`${label}: needs an impulsive (high-thrust) drive`);
      } else {
        m = (p.mode ? all.find(x => x.id === p.mode) : undefined) ?? all.find(x => traction(x) && x.tags?.includes('traction')) ?? all.find(traction);
        if (!m && movers.length) hw(`${label}: needs a traction drive`);
      }
      const before = stack.mass();
      const b = doBurn(p.label, legNo, edgeId, p.dv_kms, m?.id ?? legMode);
      let dur = p.days ?? 0;
      const notes: string[] = [];
      if (p.thrust === 'low' && m?.thrust_kn) {
        const thrustN = m.thrust_kn * 1000 * movers.filter(x => x.modes.some(md => md.id === m!.id)).length;
        const avgKg = ((before + stack.mass()) / 2) * 1000, duty = p.duty ?? 1;
        dur = Math.max(dur, Math.ceil((p.dv_kms * 1000 * avgKg) / thrustN / 86400 / duty));
        notes.push(`spiral on ${m.id}: thrusting ${Math.round(duty * 100)}% of the time`);
      } else if (m) notes.push(`on ${m.id}`);
      if (b.scrub) notes.push('cannot complete: insufficient propellant');
      push(dur > 0 ? 'transit' : 'arrival', p.label, dur, p.dv_kms, 0, b, notes, undefined, b.scrub);
      rows[rows.length - 1].piece = p.kind;
      day += dur;
    }
  };

  /**
   * The Δv an assist gives a departure (DeparturePlan): it must be an assist standing at the leg's
   * first stop, active; a hypothetical one makes the voyage draft-only. 0, and a hardware problem, if not.
   */
  const assistDv = (d: DeparturePlan, node: Id, legNo: number, edgeId: Id): number => {
    const label = `leg ${legNo} (${edgeId}), ${d.name}`;
    const st = world.structures.find(x => x.id === d.assist), f = st && catalog.facility_types.find(x => x.id === st.type);
    if (!st || !f) { hw(`${label}: no assist ${d.assist}`); return 0; }
    if (st.node !== node) { hw(`${label}: ${st.id} is at ${st.node}, not ${node}`); return 0; }
    if (f.kind !== 'assist' || !f.dv_kms) { hw(`${label}: ${st.id} (${st.type}) doesn't throw`); return 0; }
    if (st.hypothetical) hyps.add(`structure ${st.id} (throws ${voyage.id})`);
    else if (game.snapshot.structures?.[st.id]?.active === false) { hw(`${label}: ${st.id} isn't active`); return 0; }
    return f.dv_kms;
  };

  /** Flies one edge: waits for its window, then the burns. legNo 0 is the setup. */
  const flyEdge = (edge: World['edges'][number], leg: { variant: Id; mode?: Id; correction_mode?: Id; depart_d?: Day; launch_assist?: Id; launch_mode?: Id; arrival?: ArrivalPlan; departure?: DeparturePlan }, legNo: number, waitWhy = 'for the window', costAt?: (d: Day) => TransferCost) => {
      const modeId = leg.mode ?? primary!;
      const modeObj = movers.flatMap(m => m.modes).find(m => m.id === modeId);
      const variant = edge.variants.find(x => x.id === leg.variant);
      if (variant?.engineless) {
        if (leg.launch_assist) { thrown(edge, variant, leg, legNo); scrubAt = edge.to; return; }
        hw(`leg ${legNo} (${edge.id}): the ${leg.variant} variant is thrown by an assist: a voyage flies it only if the leg names a launch_assist to throw the train`);
      }
      const cost: TransferCost = (costAt ?? (d => model.transfer(edge.id, leg.variant, d)))(Math.max(day, leg.depart_d ?? day));
      const wait = cost.departDay - day;
      day = cost.departDay;
      // Waiting for a window is shown as a longer stay before the departure.
      const prev = rows[rows.length - 1];
      if (wait > 0 && prev?.kind === 'stay') {
        prev.durationD += wait;
        prev.waitD = (prev.waitD ?? 0) + wait;
        prev.notes.push(`incl. ${r1(wait).toLocaleString('en-US')} d waiting ${waitWhy}`);
      }
      const lowMode = modeObj && isLowThrustMode(modeObj);
      if (cost.thrust === 'low' && !lowMode) hw(`leg ${legNo} (${edge.id}): the ${leg.variant} variant needs a low-thrust mode, not ${modeId}`);
      if (modeObj?.tags?.includes('premium')) advise(`leg ${legNo} (${edge.id}): ${modeId} is a premium mode, probably too good for this craft: it works better, but its propellant is dear or scarce; consider whether the job needs it`);
      if (modeObj?.tags?.includes('offspec')) advise(`leg ${legNo} (${edge.id}): ${modeId} is off spec for this drive: it works, but not as well as on the propellant the drive was built for`);
      if (cost.thrust === 'low' && modeObj?.tags?.includes('correction')) advise(`leg ${legNo} (${edge.id}): ${modeId} is a correction drive, meant for correcting transits; it will likely have trouble spiralling`);
      if (cost.thrust === 'high' && lowMode) hw(`leg ${legNo} (${edge.id}): the ${leg.variant} variant needs a high-thrust mode, not ${modeId}`);
      const offNote = cost.offOptimumDays ? [`${r1(cost.offOptimumDays)} d off optimum`] : [];
      if (cost.lineup) offNote.push(cost.lineup.offDays > 1e-9 ? `${r1(cost.lineup.offDays)} d past the Moon's lineup` : 'on the Moon\'s lineup');
      if (cost.kind === 'local') {
        const before = stack.mass();
        // Entry: the air takes off entry_kms if the train has a shell, and a parachute lands it.
        const entry = variant?.entry_kms ?? 0;
        let entryExt = 0;
        if (entry > 0) {
          const body = world.bodies.find(x => x.id === world.nodes.find(n => n.id === edge.to)?.body);
          if (!body?.atmosphere) hw(`leg ${legNo} (${edge.id}): an entry needs an atmosphere, and ${body?.name ?? edge.to} has none`);
          const fit = stack.aeroshellFor(undefined, stack.mass());
          if (fit.ok) entryExt = entry;
          else hw(`leg ${legNo} (${edge.id}): ${fit.why ?? `entering at ${r1(entry)} km/s needs an aeroshell, a car or one built into a mover`}`);
        }
        const b = doBurn(`${edge.id} burn`, legNo, edge.id, cost.departureKms, modeId);
        if (mode === 'hardware' && entry <= 0) {
          const thrust = modeObj?.thrust_kn ? modeObj.thrust_kn * movers.filter(m => m.modes.some(md => md.id === modeId)).length : undefined;
          const t = twrShort(edge.to, stack.mass(), thrust, 'land') ?? twrShort(edge.from, before, thrust, 'lift off');
          if (t) { hw(`${edge.id} burn: ${t.msg}`, false); cantFly(`can't fly: T/W ${t.twr.toFixed(2)} on the ground, needs ${minTwr}`); }
        }
        // A low-thrust spiral takes at least Δv × mass ÷ thrust (average mass over the burn).
        let trip = cost.tripDays;
        const notes = [...offNote];
        if (cost.thrust === 'low' && modeObj?.thrust_kn) {
          const thrustN = modeObj.thrust_kn * 1000 * movers.filter(m => m.modes.some(md => md.id === modeId)).length;
          const avgKg = ((before + stack.mass()) / 2) * 1000;
          const byThrust = Math.ceil((cost.departureKms * 1000 * avgKg) / thrustN / 86400);
          if (byThrust > trip) { notes.push(`spiral time set by thrust: ${byThrust.toLocaleString('en-US')} d`); trip = byThrust; }
        }
        if (entryExt) notes.push(`atmospheric entry at ${r1(entryExt)} km/s, landing under a parachute${cost.departureKms ? `; ${Math.round(cost.departureKms * 1000)} m/s of corrections and steering` : ''}`);
        if (b.scrub) notes.push('cannot complete: insufficient propellant');
        push('local', `${edge.from} → ${edge.to}`, trip, cost.departureKms, entryExt, b, notes, wait || undefined, b.scrub);
        rows[rows.length - 1].variant = leg.variant;
        if (cost.split) {
          // The two burns' propellant, by the rocket equation: the first from the mass before, the rest after.
          const ve = modeObj?.isp_s ? modeObj.isp_s * G0_KMS : 0;
          const dep = ve ? Math.min(b.used, before * (1 - Math.exp(-cost.split.departureKms / ve))) : undefined;
          rows[rows.length - 1].split = { ...cost.split, ...(dep !== undefined ? { departurePropT: r3(dep), arrivalPropT: r3(b.used - dep) } : {}) };
        }
        day += trip;
      } else {
        const m0 = stack.mass();
        // A departure helped by an assist at the first stop (a tether): it takes up to its Δv off the burn.
        const tetherKms = leg.departure ? assistDv(leg.departure, edge.from, legNo, edge.id) : 0;
        const ext = Math.min(tetherKms, cost.departureKms), ownDep = r3(cost.departureKms - ext);
        // A low-thrust crossing in three parts: a spiral out of the first planet's space, the crossing, and a
        // spiral into the second's, each on the main drive and each taking at least its burn time at the
        // train's mass then (Δv × the average mass ÷ the thrust).
        const placeName = (id: Id) => world.nodes.find(n => n.id === id)?.name ?? id;
        const sp = cost.spiralDays && cost.thrust === 'low' && modeObj?.thrust_kn && modeObj.isp_s ? cost.spiralDays : undefined;
        const spThrustN = sp ? modeObj!.thrust_kn! * 1000 * movers.filter(m => m.modes.some(md => md.id === modeId)).length : 0;
        const spDays = (planned: number, mBefore: number, mAfter: number, dv: number, notes: string[], what: string) => {
          const byThrust = Math.ceil((dv * 1000 * ((mBefore + mAfter) / 2) * 1000) / spThrustN / 86400);
          if (byThrust > planned) { notes.push(`${what} time set by thrust: ${byThrust.toLocaleString('en-US')} d`); return byThrust; }
          return planned;
        };
        const b1 = doBurn(`${edge.id} departure`, legNo, edge.id, ownDep, modeId);
        const depNotes = [...offNote, ...(ext > 0 ? [`thrown by ${leg.departure!.assist} for ${r1(ext)} km/s; the ship burns the rest`] : []), ...(b1.scrub ? ['cannot complete: insufficient propellant'] : [])];
        if (sp) {
          const dOut = spDays(sp.out, m0, stack.mass(), ownDep, depNotes, 'spiral');
          push('departure', `spiral out of ${placeName(edge.from)}`, dOut, ownDep, r3(ext), b1, depNotes, wait || undefined, b1.scrub);
          rows[rows.length - 1].variant = leg.variant; rows[rows.length - 1].piece = 'spiral';
          day += dOut;
          const m1 = stack.mass();
          const b2 = doBurn(`${edge.id} crossing`, legNo, edge.id, cost.transitKms, modeId);
          const cNotes = [`a Hohmann flown with long burns, on ${modeId}`, ...(b2.scrub ? ['cannot complete: insufficient propellant'] : [])];
          const dCross = spDays(sp.cross, m1, stack.mass(), cost.transitKms, cNotes, 'crossing');
          push('transit', `${edge.from} → ${edge.to}`, dCross, r3(cost.transitKms), 0, b2, cNotes, undefined, b2.scrub);
          rows[rows.length - 1].variant = leg.variant; rows[rows.length - 1].piece = 'crossing';
          day += dCross;
          const m2 = stack.mass();
          const b3 = doBurn(`${edge.id} arrival`, legNo, edge.id, cost.arrivalKms, modeId);
          const aNotes = b3.scrub ? ['cannot complete: insufficient propellant'] : [];
          const dIn = spDays(sp.in, m2, stack.mass(), cost.arrivalKms, aNotes, 'spiral');
          push('arrival', `spiral into ${placeName(edge.to)}`, dIn, r3(cost.arrivalKms), 0, b3, aNotes, undefined, b3.scrub);
          rows[rows.length - 1].piece = 'spiral';
          day += dIn;
          scrubAt = edge.to;
          return;
        }
        push('departure', `leave ${edge.from}`, 0, ownDep, r3(ext), b1, depNotes, wait || undefined, b1.scrub);
        // A stored edge's transit Δv is its corrections at accuracy 1, scaled by the drive's accuracy; a
        // live leg's is a mid-course plane change, the same on any drive.
        const c0 = pickCorrectionMode(cost.transitKms, modeId, leg.correction_mode);
        const c = costAt ? { ...c0, dv: cost.transitKms } : c0;
        const b2 = doBurn(`${edge.id} ${costAt ? 'plane change' : 'corrections'}`, legNo, edge.id, c.dv, c.mode?.id ?? modeId);
        const cNotes = c.dv > 0 && c.mode ? [costAt ? `plane change on ${c.mode.id}` : `corrections on ${c.mode.id}${c.chosen ? ' (chosen)' : c.fallback ? ' (fallback)' : ''}, accuracy ${c.mode.accuracy ?? 1}`] : [];
        // A low-thrust crossing on an electric drive takes at least its Δv × the average mass ÷ the
        // thrust, as a spiral does (a sail's push changes with distance from the Sun, so not sails).
        let trip = cost.tripDays;
        if (cost.thrust === 'low' && modeObj?.thrust_kn && modeObj.kind !== 'sail' && modeObj.isp_s) {
          const thrustN = modeObj.thrust_kn * 1000 * movers.filter(m => m.modes.some(md => md.id === modeId)).length;
          const mEnd = stack.mass() * Math.exp(-cost.arrivalKms / (modeObj.isp_s * G0_KMS));
          const byThrust = Math.ceil(((cost.departureKms + cost.arrivalKms) * 1000 * ((m0 + mEnd) / 2) * 1000) / thrustN / 86400);
          if (byThrust > trip) { cNotes.push(`crossing time set by thrust: ${byThrust.toLocaleString('en-US')} d`); trip = byThrust; }
        }
        push('transit', `${edge.from} → ${edge.to}`, trip, r3(c.dv), 0, b2, b2.scrub ? [...cNotes, 'cannot complete: insufficient propellant'] : cNotes, undefined, b2.scrub);
        rows[rows.length - 1].variant = leg.variant;
        day += trip;
        if (cost.flyby) {
          const body = world.nodes.find(n => n.id === edge.to)?.body ?? edge.to;
          // A flyby ending: the train escapes past the body and is gone. Nothing is reported after it.
          push('escape', `escape past ${body.charAt(0).toUpperCase() + body.slice(1)}`, 0, 0, 0, 0, ['flyby: one-way, the voyage ends here']);
          scrubAt = edge.to;
          return;
        }
        // An arrival the leg optimizer chose: its pieces, in place of the capture burn.
        if (leg.arrival) { flyArrival(leg.arrival, edge.id, legNo, modeId); scrubAt = edge.to; return; }
        // Aerocapture, with a shell rated for the pass: fast enough, and big enough for what it shields.
        let aero = 0;
        if (cost.aerocaptureKms > 0 && stack.hasAeroshell()) {
          const fit = stack.aeroshellFor(entrySpeed(world, edge.to, cost.arrivalKms), stack.mass());
          if (fit.ok) aero = Math.min(cost.aerocaptureKms, cost.arrivalKms);
          else hw(`leg ${legNo} (${edge.id}): no aerocapture, so the whole arrival is burned: ${fit.why}`);
        }
        const own = Math.max(0, cost.arrivalKms - aero);
        const b3 = doBurn(`${edge.id} arrival`, legNo, edge.id, own, modeId);
        const notes = [...(aero ? ['aerocapture'] : []), ...(b3.scrub ? ['cannot complete: insufficient propellant'] : [])];
        push('arrival', `arrive ${edge.to}`, 0, r1(own), aero, b3, notes, undefined, b3.scrub);
      }
      scrubAt = edge.to;
  };

  /**
   * Flies a route with flybys, as the Planner's leg optimizer found it: it leaves on its day (the
   * route is tied to its dates), burns to leave, passes each planet (a burn at closest approach where
   * the pass alone can't turn it), and burns to arrive.
   */
  const flyVia = (from: Id, to: Id, leg: Voyage['legs'][number], legNo: number) => {
    const via = leg.via!, tofs = leg.tofs_d!, planned = leg.depart_d ?? day;
    const label = `leg ${legNo} (${from} → ${to}${via.length ? ` by way of ${via.join(', ')}` : ''})`;
    if (day > planned + 0.5) hw(`${label}: the train is ready on day ${r1(day)}, after the route's departure on day ${r1(planned)}; optimize the leg again`, false);
    const modeId = leg.mode ?? primary!;
    const modeObj = movers.flatMap(m => m.modes).find(m => m.id === modeId);
    if (modeObj && isLow(modeObj)) hw(`${label}: a route with flybys needs a high-thrust drive, not ${modeId}`);
    const dep = Math.max(day, planned);
    const tr = routeCost(world, from, to, via, dep, tofs, { out: leg.moon_out, in: leg.moon_in });
    if (!tr) { hw(`${label}: no way to fly this route on these dates`); push('local', `${from} → ${to}`, 0, 0, 0, 0, ['flyby route: no way to fly it on these dates']); return; }
    const wait = dep - day;
    const prev = rows[rows.length - 1];
    if (wait > 0 && prev?.kind === 'stay') { prev.durationD += wait; prev.waitD = (prev.waitD ?? 0) + wait; prev.notes.push(`incl. ${r1(wait).toLocaleString('en-US')} d waiting for the route's departure`); }
    day = dep;
    const nameOf = (b: Id) => world.bodies.find(x => x.id === b)?.name ?? b;
    const b1 = doBurn(`${label} departure`, legNo, `${from}-${to}`, tr.departKms, modeId);
    const passes = [...(leg.moon_out ? [nameOf(leg.moon_out)] : []), ...via.map(nameOf), ...(leg.moon_in ? [nameOf(leg.moon_in)] : [])];
    push('departure', `leave ${from}`, 0, Math.round(tr.departKms * 100) / 100, 0, b1, [`by way of ${passes.join(', ')}`], wait || undefined, b1.scrub);
    // A moon passed on the way out: hours after leaving, no burn (it lowered the burn leaving).
    const moonRow = (m: Id) => { push('transit', `flyby ${nameOf(m)}`, 0, 0, 0, 0, ['lowers the burn at this end']); rows[rows.length - 1].flyby = { body: m, passKm: 200 }; };
    if (leg.moon_out) moonRow(leg.moon_out);
    const stops = [from, ...via.map(nameOf), to];
    tofs.forEach((t, k) => {
      push('transit', `${stops[k]} → ${stops[k + 1]}`, t, 0, 0, 0, []);
      rows[rows.length - 1].variant = 'flyby route';
      day += t;
      if (k < via.length) {
        const b = doBurn(`${label} flyby of ${nameOf(via[k])}`, legNo, `${from}-${to}`, tr.flybyKms[k], modeId);
        const up = Math.round(tr.passKm[k] - (PHYS_RADIUS[via[k]] ?? 0));
        push('transit', `flyby ${nameOf(via[k])}`, 0, Math.round(tr.flybyKms[k] * 100) / 100, 0, b, b.scrub ? ['cannot complete: insufficient propellant'] : [], undefined, b.scrub);
        rows[rows.length - 1].flyby = { body: via[k], passKm: up };
      }
    });
    if (leg.moon_in) moonRow(leg.moon_in);
    const b3 = doBurn(`${label} arrival`, legNo, `${from}-${to}`, tr.arriveKms, modeId);
    push('arrival', `arrive ${to}`, 0, Math.round(tr.arriveKms * 100) / 100, 0, b3, b3.scrub ? ['cannot complete: insufficient propellant'] : [], undefined, b3.scrub);
    scrubAt = to;
  };

  /**
   * A leg into or out of a pass (the leg optimizer's fall). The pass is on the leg into it (`into`);
   * the leg after leaves from it (`outOf`, the pass of the leg before). Leaving a moon's side (the moon
   * → pass, then pass → a far planet): off the moon onto the fall, down to the low orbit's height, and
   * at perigee the burn out of the planet's system, the crossing, and the arrival there. Coming the other
   * way (a far planet → pass, then pass → the moon): the departure there, the crossing, the perigee burn
   * down onto the fall, the climb, and into the moon's orbit (or onto it, or its L-point). Tied to its
   * dates: the moon must be lined up on the burn day, and a train late for it can't make the pass. The
   * perigee burn can't be split over orbits (the fall passes perigee once), so it costs what a finite
   * burn at the train's thrust costs.
   */
  // Each pass's lineup this run, where a service leaves it to the run (by leg index).
  const resolvedPass = new Map<number, PassPlan>();
  const flyPass = (leg: Voyage['legs'][number], from: Id, to: Id, legNo: number, into?: PassPlan, outOf?: PassPlan) => {
    const p0 = (into ?? outOf)!;
    const label = `leg ${legNo} (${from} → ${to}${into ? `, passing ${to}` : `, from the pass at ${from}`})`;
    const id = `${from}-${to}`;
    const modeId = leg.mode ?? primary!;
    const modeObj = movers.flatMap(m => m.modes).find(m => m.id === modeId);
    if (modeObj && isLow(modeObj)) hw(`${label}: a pass needs a high-thrust drive, not ${modeId}: the burns there take minutes`);
    // Which way: the moon's end is the first leg's start, leaving, or the second leg's end, arriving.
    const passNode = into ? to : from;
    const before = into ? from : voyage.legs[legNo - 2]?.from, after = into ? voyage.legs[legNo]?.to : to;
    const leaving = !!before && !!fallMoon(world, passNode, before);
    const high = leaving ? before : after, other = leaving ? after : before;
    const f = high ? fallOf(world, passNode, high) : undefined;
    if (!f || !other) { hw(`${label}: a pass at ${passNode} runs between a moon above it (its orbit, surface or L1/L2) and a far planet`); return; }
    // In a service, the lineup is this run's: the cheapest around the window, from when the train is ready.
    if (into && p0.lineup === 'best' && before && after) {
      const res = resolvePass(world, before, passNode, after, day);
      if (res) resolvedPass.set(legNo - 1, res);
    }
    const p = into ? resolvedPass.get(legNo - 1) ?? p0 : resolvedPass.get(legNo - 2) ?? p0;
    if (p.burn_d === undefined || p.tof_d === undefined) { hw(`${label}: no lineup for the pass around the window`); return; }
    const burnD = p.burn_d, tofD = p.tof_d;
    const fp = fallPassAt(world, f, leaving ? 'out' : 'in', other, burnD, tofD);
    if (!fp) { hw(`${label}: no way to work out the pass to ${other}`); return; }
    const moonName = world.bodies.find(b => b.id === f.moon)?.name ?? f.moon, the = f.moon === 'luna' ? 'the Moon' : moonName;
    const where = (n: Id) => world.nodes.find(x => x.id === n)?.name ?? n;
    // The perigee burn at the train's thrust: what it costs over the impulsive one.
    const perigee = () => {
      const n = movers.filter(m => m.modes.some(md => md.id === modeId)).length;
      if (!modeObj?.thrust_kn || !modeObj.isp_s || isLow(modeObj)) return { dv: fp.perigeeKms, notes: [] as string[] };
      const fb = finiteBurn(f.rP, f.aFall, fp.vinf, stack.mass(), modeObj.thrust_kn * n, modeObj.isp_s * G0_KMS, f.mu);
      const planar = Math.sqrt(fp.vinf ** 2 + 2 * f.mu / f.rP) - f.vPeri;
      const loss = Math.max(0, fb.dvKms - planar);
      return { dv: fp.perigeeKms + loss, notes: [`at ${Math.round(f.altKm).toLocaleString('en-US')} km, moving ${r1(f.vPeri)} km/s on the fall: the burn buys the most there (Oberth)`,
        ...(fp.planeKms > 0.005 ? [`${r3(fp.planeKms)} km/s of it turns the plane`] : []),
        `about ${Math.round(fb.seconds / 60)} min on ${modeId}: ${r3(loss)} km/s more than an instant burn (it can't be split: the fall passes perigee once)`] };
    };
    const lineup = Math.abs(fp.missDeg) <= LINEUP_TOLERANCE_DEG ? `${the} lined up` : `${the} ${r1(Math.abs(fp.missDeg))}° off its lineup`;
    if (Math.abs(fp.missDeg) > LINEUP_TOLERANCE_DEG) hw(`${label}: ${the} isn't lined up for the pass on day ${r1(burnD)} (${r1(Math.abs(fp.missDeg))}° off); optimize the leg again`);
    // When this leg sets out: the first leg of a pass leaves on its dates; the second follows on from it.
    const start = into ? (leaving ? burnD - f.days : burnD - tofD) : day;
    if (into) {
      if (day > start + 0.25) hw(`${label}: the train is ready on day ${r1(day)}, after it must set out for the pass (day ${r1(start)}); optimize the leg again`, false);
      const wait = Math.max(0, start - day), prev = rows[rows.length - 1];
      if (wait > 0 && prev?.kind === 'stay') { prev.durationD += wait; prev.waitD = (prev.waitD ?? 0) + wait; prev.notes.push(`incl. ${r1(wait).toLocaleString('en-US')} d waiting for ${the} to line up for the pass`); }
      day = Math.max(day, start);
    }
    const burn = (kind: RowKind, lbl: string, dv: number, notes: string[], dur = 0) => {
      const b = doBurn(`${label} ${lbl}`, legNo, id, dv, modeId);
      push(kind, lbl, dur, r3(dv), 0, b, b.scrub ? [...notes, 'cannot complete: insufficient propellant'] : notes, undefined, b.scrub);
      day += dur;
    };
    const coast = (lbl: string, dur: number, notes: string[]) => { push('transit', lbl, dur, 0, 0, 0, notes); day += dur; };
    const span = `from ${moonName}'s distance down to ${where(passNode)}'s height`;
    if (leaving && into) {
      burn('departure', `leave ${from} onto ${f.name}`, f.highKms, [`timed for ${lineup} at perigee on day ${r1(burnD)}`]);
      coast(`fall to perigee, passing ${where(to)}`, f.days, [`${f.name}: ${span}`]);
    } else if (leaving) {
      const pg = perigee();
      burn('departure', `burn at perigee, passing ${where(from)}`, pg.dv, [lineup, ...pg.notes]);
      rows[rows.length - 1].pass = from;
      if (fp.midKms > 0.005) burn('transit', `${from} → ${to}`, fp.midKms, ['plane change on the way'], tofD);
      else coast(`${from} → ${to}`, tofD, []);
      if (leg.arrival) { flyArrival(leg.arrival, id, legNo, modeId); return; }
      burn('arrival', `arrive ${to}`, fp.otherKms, []);
    } else if (into) {
      burn('departure', `leave ${from}`, fp.otherKms, [`timed for ${lineup} at ${the} on day ${r1(fp.moonDay)}`]);
      if (fp.midKms > 0.005) burn('transit', `${from} → ${to}`, fp.midKms, ['plane change on the way'], tofD);
      else coast(`${from} → ${to}`, tofD, []);
      const pg = perigee();
      burn('arrival', `burn at perigee onto ${f.name}, passing ${where(to)}`, pg.dv, [lineup, ...pg.notes]);
      rows[rows.length - 1].pass = to;
    } else {
      coast(`climb ${f.name} to ${the}`, f.days, [`from ${where(from)}'s height up to ${moonName}'s distance`]);
      burn('arrival', `into ${to}`, f.highKms, []);
    }
  };

  /** Meets the pods a stream threw onto the orbit this leg passes through, and couples them, full. */
  const pickUp = (leg: Voyage['legs'][number], edge: World['edges'][number], legNo: number) => {
    if (!leg.pickup) return;
    const label = `leg ${legNo} (${edge.id}) pickup`;
    const s = (game.plans?.streams ?? []).find(x => x.id === leg.pickup!.stream);
    if (!s) { hw(`${label}: no stream ${leg.pickup.stream}`); return; }
    const se = world.edges.find(e => e.id === s.edge);
    if (se && se.to !== edge.to) hw(`${label}: stream ${s.id} throws its pods to ${se.to}, not ${edge.to}`);
    if (!world.nodes.find(n => n.id === edge.to)?.pass_through) hw(`${label}: pods are picked up on the way through an orbit trains pass through; anywhere else, couple them at a stay`);
    if (s.meets !== voyage.id) hw(`${label}: stream ${s.id} isn't timed to meet this voyage (${s.meets ? `it meets ${s.meets}` : 'it runs on its own schedule'}), so nothing would be there to pick up`);
    if (!s.pod) { hw(`${label}: stream ${s.id} throws no pods`); return; }
    // The voyage leans on whatever is hypothetical about the stream that feeds it.
    const assist = world.structures.find(x => x.id === s.launch_assist);
    if (assist?.hypothetical) hyps.add(`structure ${assist.id} (throws for ${s.id})`);
    if (se?.hypothetical) hyps.add(`edge ${se.id} (${s.id})`);
    const type = carType(s.pod);
    const n = s.pods_per_pass ?? 1;
    const base = leg.pickup.as ?? 'pod';
    for (let i = 0; i < n; i++) {
      const handle = i === 0 ? base : `${base}${i + 1}`;
      if (stack.cars.some(c => c.handle === handle)) hw(`${label}: two cars called '${handle}' in the train`);
      stack.cars.push({ type, handle, contents: s.load ? { [s.load.cargo]: s.load.qty } : {} });
    }
    // The phase ends with the pods aboard: its state row shows them.
    const last = rows[rows.length - 1];
    if (last) Object.assign(last, { massAfter: r3(stack.mass()), massParts: stack.breakdown(), massCats: stack.categories(), consist: stack.cars.map(c => c.type.id) });
    last?.notes.push(`picks up ${n === 1 ? 'one' : n} ${type.name ?? type.id}${n === 1 ? '' : 's'} from ${s.id}${s.load ? ` (${fmtQty(catalog, s.load.cargo, s.load.qty)} each)` : ''}`);
    checkCars(label);
  };

  // A run's end state is taken as the train gets home, before the closing stay: the closing stay
  // belongs to the next run (its prep) as much as to this one.
  let home: Contents | undefined;
  const snapshot = (): Contents => ({
    cars: stack.cars.map(c => ({ type: c.type.id, ...(c.handle ? { handle: c.handle } : {}), ...(c.freight ? { freight: true } : {}), contents: rnd(c.contents), ...(c.carried ? { carried: rnd(c.carried.tanks) } : {}) })),
    tanks: stack.tanks.map(t => r3(t.amount)),
    tankPropellants: stack.tanks.map(t => t.propellant),
    ...(stack.holds.length ? { holds: stack.holds.map(h => rnd(h.contents)) } : {}),
  });
  const closer = closingStay(voyage);
  const lastLeg = voyage.legs.length - 1;

  if (run === 'first') {
    // Setup: once, before the first run. Its last stay is the prep.
    inSetup = true;
    const ph = voyage.setup?.phases ?? [];
    ph.forEach((p, k) => {
      if (p.type === 'stay') {
        if (!scrubAt) scrubAt = p.node;
        inPrep = k === ph.length - 1;
        runStay(p, inPrep ? `stay ${p.node}` : `setup stay ${p.node}`);
        inPrep = false;
        return;
      }
      const edge = world.edges.find(e => e.id === p.edge);
      if (!edge) return; // reported by the structure check
      if (edge.hypothetical) hyps.add(`edge ${edge.id}`);
      if (!scrubAt) scrubAt = edge.from;
      flyEdge(edge, p, 0);
    });
    inSetup = false;
  } else if (closer) {
    // A later run: the closing stay, where the last run ended, is this run's prep.
    scrubAt = closer.node;
    inPrep = true;
    runStay(closer, `stay ${closer.node}`);
    inPrep = false;
  }

  legsHead = {};
  voyage.legs.forEach((anyLeg, li) => {
    curLeg = li;
    let edge: World['edges'][number] | undefined;
    let costAt: ((d: Day) => TransferCost) | undefined;
    let liveMethod = '';
    // A live leg flies as the variant 'live'; the voyage itself is left as it is.
    let leg = (anyLeg.edge ? anyLeg : { ...anyLeg, variant: 'live' }) as typeof anyLeg & { variant: Id };
    const viaRoute = !anyLeg.edge && anyLeg.via !== undefined;
    // Into a pass, or out of one: flown by flyPass, on the pass's dates.
    const outOf = li > 0 ? voyage.legs[li - 1].pass : undefined;
    const passLeg = !anyLeg.edge && !viaRoute && (!!anyLeg.pass || !!outOf);
    if (passLeg) {
      edge = { id: `${anyLeg.from}-${anyLeg.to}`, from: anyLeg.from!, to: anyLeg.to!, kind: 'interplanetary', variants: [{ id: 'live', time_d: 0 }] };
      liveMethod = 'a fall pass: Lambert on real orbits (level 2), the moon on a circular orbit (the Moon at its mean longitude)';
    } else if (viaRoute) {
      // A route with flybys: flown by flyVia at the transfer, on the route's own dates.
      edge = { id: `${anyLeg.from}-${anyLeg.to}`, from: anyLeg.from!, to: anyLeg.to!, kind: 'interplanetary', variants: [{ id: 'live', time_d: 0 }] };
    } else if (!anyLeg.edge) {
      // A live leg: worked out from the orbits as the planner does, flown like a stored edge.
      const from = anyLeg.from!, to = anyLeg.to!;
      const modeId = anyLeg.mode ?? primary;
      const md = movers.flatMap(m => m.modes).find(m => m.id === modeId);
      const n = Math.max(1, movers.filter(m => m.modes.some(x => x.id === modeId)).length);
      const drive = (massT: number) => ({ low: !!md && isLow(md), thrustKn: md?.thrust_kn ? md.thrust_kn * n : undefined, ispS: md?.isp_s, massT: massT || undefined });
      // A crossing on fixed dates (the leg optimizer's): leaves when asked (or when ready), takes tof_d days.
      // In a service, a rule: this run's dates worked out from when the train is ready.
      const ruled = anyLeg.rule ? resolveRule(world, from, to, day, anyLeg.rule) : undefined;
      if (anyLeg.rule && !ruled) {
        hw(`leg ${li + 1}: no window from ${from} to ${to} to work the crossing's rule out on`);
        push('local', `${from} → ${to}`, 0, 0, 0, 0, ['no window for the rule']);
        for (const ph of anyLeg.phases ?? []) if (ph.type === 'stay') runStay(ph, `stay ${ph.node}`);
        return;
      }
      if (anyLeg.tof_d !== undefined || ruled) {
        const tof = ruled?.tof ?? anyLeg.tof_d!, revs = anyLeg.revs ?? 0, at = (d: Day) => fixedTransfer(world, from, to, d, tof, revs);
        const dep = ruled?.depart ?? anyLeg.depart_d;
        if (ruled) leg = { ...leg, depart_d: ruled.depart };
        const f0 = at(Math.max(day, dep ?? day));
        if (!f0) {
          hw(`leg ${li + 1}: no crossing from ${from} to ${to} taking ${Math.round(tof)} d on these dates`);
          push('local', `${from} → ${to}`, 0, 0, 0, 0, ['no crossing on these dates']);
          for (const ph of anyLeg.phases ?? []) if (ph.type === 'stay') runStay(ph, `stay ${ph.node}`);
          return;
        }
        if (!ruled && anyLeg.depart_d !== undefined && day > anyLeg.depart_d + 0.5) advise(`leg ${li + 1}: the train is ready on day ${r1(day)}, after the crossing's planned departure on day ${r1(anyLeg.depart_d)}; it leaves then, on the same trip time`);
        liveMethod = `on fixed dates: ${Math.round(tof)} d${revs ? `, looping the Sun ${revs} time${revs > 1 ? 's' : ''} on the way (phasing)` : ''}, Lambert on real orbits, level 2`;
        edge = { id: `${from}-${to}`, from, to, kind: 'interplanetary', variants: [{ id: 'live', time_d: tof }] };
        costAt = d => at(d)?.cost ?? f0.cost;
      } else {
      const first = liveTransfer(world, from, to, Math.max(day, anyLeg.depart_d ?? day), drive(stack.mass()));
      if ('unsupported' in first) {
        // Shown as a row with nothing flown, so the table still reads stop to stop; its stays still run.
        hw(`leg ${li + 1}: ${from} → ${to} can't be worked out live (${first.unsupported}), and has no stored edge`);
        push('local', `${from} → ${to}`, 0, 0, 0, 0, [`not modelled: ${first.unsupported}`]);
        for (const ph of anyLeg.phases ?? []) if (ph.type === 'stay') runStay(ph, `stay ${ph.node}`);
        return;
      }
      liveMethod = first.method;
      edge = { id: `${from}-${to}`, from, to, kind: first.cost.kind, variants: [{ id: 'live', time_d: first.cost.tripDays, ...(first.cost.thrust === 'low' ? { thrust: 'low' as const } : {}) }] };
      costAt = d => { const r = liveTransfer(world, from, to, d, drive(stack.mass())); return 'unsupported' in r ? first.cost : r.cost; };
      }
    } else {
      edge = world.edges.find(e => e.id === leg.edge);
      if (!edge) { hw(`leg ${li + 1}: unknown edge ${leg.edge}`); return; }
      if (edge.hypothetical) hyps.add(`edge ${edge.id}`);
    }
    if (!scrubAt) scrubAt = edge.from;
    const rowsBefore = rows.length;
    for (const ph of placeTransfer(leg.phases, edge.to)) {
      if (ph.type === 'stay') {
        if (li === lastLeg && ph === closer) {
          home = snapshot();
          if (run === 'later') { push('stay', `back to ${ph.node}`, 0, 0, 0, 0, []); rows[rows.length - 1].marker = true; continue; }
        }
        inClosing = li === lastLeg && ph === closer && !!voyage.repeatable;
        if (inClosing && legsHead) { legsHeadSeen = { ...legsHead }; legsHead = null; }
        runStay(ph, `stay ${ph.node}`);
        inClosing = false;
        if (li === lastLeg && ph === closer) rows[rows.length - 1].closing = true;
        continue;
      }
      // Into an orbit the train only passes through: it can't wait there, so it leaves late enough
      // to arrive as the next leg's window opens, and the wait falls on the stay before.
      const next = voyage.legs[li + 1];
      const passNode = world.nodes.find(n => n.id === edge.to);
      if (!costAt && !viaRoute && passNode?.pass_through && next?.edge && next.variant && world.edges.some(e => e.id === next.edge)) {
        const here = model.transfer(edge.id, leg.variant, Math.max(day, leg.depart_d ?? day));
        const arrive = here.departDay + here.tripDays;
        const there = model.transfer(next.edge, next.variant, Math.max(arrive, next.depart_d ?? arrive));
        if (there.departDay > arrive + 1e-9) {
          flyEdge(edge, { ...leg, depart_d: Math.max(leg.depart_d ?? 0, there.departDay - here.tripDays) }, li + 1, `to pass ${edge.to} as leg ${li + 2}'s window opens`);
          pickUp(leg, edge, li + 1);
          continue;
        }
      }
      if (passLeg) { flyPass(anyLeg, edge.from, edge.to, li + 1, anyLeg.pass, outOf); continue; }
      if (viaRoute) { flyVia(edge.from, edge.to, anyLeg, li + 1); continue; }
      flyEdge(edge, leg, li + 1, undefined, costAt);
      if (!costAt) pickUp(leg, edge, li + 1);
    }
    // Say where a live leg's numbers come from, on its first burn.
    if (liveMethod) rows.slice(rowsBefore).find(r => r.kind !== 'stay')?.notes.unshift(`worked out live: ${liveMethod}`);
  });
  curLeg = undefined;

  const totals = {
    dvOwn: r1(rows.reduce((a, r) => a + r.dvOwn, 0)),
    dvExt: r1(rows.reduce((a, r) => a + r.dvExt, 0)),
    propUsed: r3(rows.reduce((a, r) => a + r.propUsed, 0)),
    propUsedBy: rows.reduce<Record<Id, number>>((a, r) => { for (const [k, q] of Object.entries(r.propUsedBy)) a[k] = r3((a[k] ?? 0) + q); return a; }, {}),
    days: day - startDay,
  };
  const end = home ?? snapshot();
  const startFrom: StartFrom = run === 'later' ? 'previous run' : assumed.tanks ? 'assumed' : 'empty';
  const flows: Flows = Object.fromEntries(Object.entries(ledger).filter(([n]) => unlimitedAt(world, n)));
  // The closing refuel's need is the next run's head: what is burned from the first leg to the first refuel.
  // A repeatable voyage carries on into its next run: what that run burns before its first refuel
  // (the head of the legs) is the closing refuel's need, or, if the closing stay doesn't refuel,
  // part of the last refuel's.
  const head = legsHeadSeen ?? legsHead;
  if (voyage.repeatable && head) {
    const closerRefuels = !!closer?.ops?.some(o => o.op === 'refuel' && o.qty === undefined);
    if (closingRefuel !== null) refuelUse[-1] = head;
    else if (!closerRefuels && refuelNo >= 0) for (const [k, q] of Object.entries(head)) { refuelUse[refuelNo] ??= {}; refuelUse[refuelNo][k] = (refuelUse[refuelNo][k] ?? 0) + q; }
  }
  return { voyage: voyage.id, events, final: snapshot(), ...(finalNode ? { finalNode } : {}), mode, initial, rows, problems, shorts, refusals, advisories, hypotheticals: [...hyps], totals, end, startFrom, flows, ledger, crewEvents, ...(refuels > 0 ? { refuelUse } : {}) };
}

/** The rulebook's two checks plus the voyage structure, combined into one verdict. */
export function checkPlan(game: Game, model: PhysicsModel, voyage: Voyage): PlanCheck {
  const structure = structureProblems(game.world, voyage);
  const hardware = walk(game, model, voyage, 'hardware');
  const stock = walk(game, model, voyage, 'stock');
  // A repeatable voyage's later runs must fly too.
  const lh = laterRuns(game, model, voyage, 'hardware');
  const ls = laterRuns(game, model, voyage, 'stock');
  const later = lh && ls ? { hardware: lh, stock: ls } : undefined;
  // What can't happen at all can't happen with today's stock either: mark it there too.
  const carry = (from: WalkResult, to: WalkResult) => from.rows.forEach((r, i) => {
    const t = to.rows[i];
    if (!r.short || !t || t.label !== r.label || t.kind !== r.kind) return;
    t.short = true;
    const marks = r.notes.filter(n => n.startsWith("can't"));
    t.notes = [...marks.filter(m => !t.notes.includes(m)), ...t.notes];
  });
  carry(hardware, stock);
  if (later) carry(later.hardware, later.stock);
  if (voyage.repeatable && !later && structure.length === 0) structure.push('a repeatable voyage has to come home with the cars it left with');
  const firstMsgs = new Set(hardware.problems.map(p => p.message));
  const laterHw = (later?.hardware.problems ?? []).filter(p => !firstMsgs.has(p.message)).map(p => `later runs: ${p.message}`);
  const hardwareProblems = [...structure, ...hardware.problems.map(p => p.message), ...laterHw];
  const fuelWarnings = stock.problems.filter(p => p.kind === 'fuel').map(p => p.message);
  const cargoNotes = stock.problems.filter(p => p.kind === 'cargo').map(p => p.message);
  const lossWarnings = stock.problems.filter(p => p.kind === 'loss').map(p => p.message);
  const hypotheticals = [...new Set([...hardware.hypotheticals, ...stock.hypotheticals])];
  const status: PlanStatus = hardwareProblems.length ? 'blocked' : fuelWarnings.length || lossWarnings.length ? 'confirm' : 'ok';
  return { voyage: voyage.id, structure, hardware, stock, later, hardwareProblems, fuelWarnings, cargoNotes, advisories: hardware.advisories, lossWarnings, hypotheticals, status, activatable: status !== 'blocked' && hypotheticals.length === 0 };
}
