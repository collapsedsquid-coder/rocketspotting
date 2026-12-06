import type { CarType, Game, Id, Owner, ParkOpKind, Stock, World } from './schema';
import { carTypeOf, ownerOf } from './schema';
import { unlimitedAt } from './hypothetical';
import { accepts, canPlace, slotsOf } from './couplers';
import type { CouplerSize } from './schema';

/**
 * Stations in space are movers (stations moving to movers: see the design doc). Orbits and
 * L-points hold no structures but assists and beams (until those move onto stations too); what a
 * stock used to hold there is in the cars coupled to the station movers.
 *
 * Until the planner works station by station, a node's store is pooled: the stock there plus
 * everything in its stations' cars.
 */

/** Orbits and L-points: places in space, where a station has to be a mover. */
export const isInSpace = (w: World, node: Id) => ['orbit', 'lpoint'].includes(w.nodes.find(n => n.id === node)?.kind ?? '');

/** Facility kinds that may still stand as structures in space, for now: they move onto stations later. */
export const SPACE_STRUCTURE_KINDS = ['assist', 'beam'];

/** The station movers at a node: snapshot movers of the station category. */
export function stationMovers(g: Game, node: Id) {
  return g.snapshot.movers.filter(m => m.at?.node === node && g.catalog.mover_classes.find(c => c.id === m.class)?.category === 'station');
}

/** Small craft docked to a mover, as cars on its couplers: each a car of its own mover class, named by the craft's id. */
export const dockedCraft = (g: Game, host: Id): Game['snapshot']['cars'] =>
  g.snapshot.movers.filter(m => m.at?.docked === host).map(m => ({ id: m.id, type: m.class, owner: m.owner, at: { mover: host }, contents: {} }));

/** The cars coupled to a mover in the snapshot, docked craft included. */
export const carsOn = (g: Game, mover: Id) => [...g.snapshot.cars.filter(c => c.at?.mover === mover), ...dockedCraft(g, mover)];

/** A snapshot car by id, or a docked craft by its mover id. */
export const snapshotCar = (g: Game, id: Id): Game['snapshot']['cars'][number] | undefined => g.snapshot.cars.find(c => c.id === id)
  ?? (() => { const m = g.snapshot.movers.find(x => x.id === id && typeof x.at?.docked === 'string'); return m ? { id: m.id, type: m.class, owner: m.owner, at: { mover: m.at.docked as Id }, contents: {} } : undefined; })();

/** A station's own cars: its store, on couplers of its own size (a Birch's large ones), and its modules
 *  on any coupler. Other cars on its couplers are ships' cars parked there, and docked craft. */
export const ownCars = (g: Game, station: { id: Id; class: Id }) => {
  const size = g.catalog.mover_classes.find(c => c.id === station.class)?.coupler ?? 'standard';
  // A docked craft is never store: it is a parked lander. A module (a plant, a yard, a refit shop) is
  // the station's own on any size of coupler.
  return carsOn(g, station.id).filter(c => { const t = carTypeOf(g.catalog, c.type); return t?.kind === 'module' || ((t?.coupler ?? 'standard') === size && t?.kind !== 'mover'); });
};

/** Cars parked on a station: those on couplers other than its own size. */
export const parkedCars = (g: Game, station: { id: Id; class: Id }) => {
  const own = new Set(ownCars(g, station).map(c => c.id));
  return carsOn(g, station.id).filter(c => !own.has(c.id));
};

/** The store cars of every station at a node. */
export const stationCars = (g: Game, node: Id) => stationMovers(g, node).flatMap(m => ownCars(g, m));

/** Structures that make a node a station: any on a surface or in an atmosphere; in space, only a
 *  hypothetical one (a what-if depot), and never an assist or beam, which store nothing. */
export const storeStructures = (g: Game, node: Id) => g.world.structures.filter(s => s.node === node && (!isInSpace(g.world, node)
  || (s.hypothetical && !SPACE_STRUCTURE_KINDS.includes(g.catalog.facility_types.find(f => f.id === s.type)?.kind ?? ''))));

/** A station: a node with unlimited supplies, a station mover, or a structure that stores. Only there can cargo be stored. */
export function stationAt(g: Game, node: Id): boolean {
  return unlimitedAt(g.world, node) || stationMovers(g, node).length > 0 || storeStructures(g, node).length > 0;
}

/** A mover's park, if it has one. */
export const parkOf = (g: Game, mover: Id) => g.plans.parks?.find(p => p.mover === mover);
const listed = (list: Id[] | undefined, id: Id) => !!list?.includes(id);
/** Whether a parked mover offers a cargo, or a car, to its owner's trains: only what its park lists. */
/** How much of a cargo a parked mover offers its owner's trains: an amount, Infinity for "all", 0 if none. */
export const offeredOf = (g: Game, mover: Id, cargo: Id): number => {
  const o = parkOf(g, mover)?.offers?.cargo;
  if (!o) return 0;
  if (Array.isArray(o)) return o.includes(cargo) ? Infinity : 0;
  const q = o[cargo];
  return q === 'all' ? Infinity : typeof q === 'number' ? Math.max(0, q) : 0;
};
export const offersCargo = (g: Game, mover: Id, cargo: Id) => offeredOf(g, mover, cargo) > 0;
/** What a parked mover's cars put in the pool: what they hold of each cargo, up to what its park offers. */
export function offeredFrom(g: Game, host: Id, cars: { contents: Record<Id, number> }[]): Record<Id, number> {
  const held: Record<Id, number> = {};
  for (const c of cars) for (const [k, q] of Object.entries(c.contents)) if (q > 1e-9) held[k] = (held[k] ?? 0) + q;
  return Object.fromEntries(Object.entries(held).map(([k, q]) => [k, Math.min(q, offeredOf(g, host, k))]).filter(([, q]) => (q as number) > 1e-9));
}
/** A park offers a car if its orders list the car, or its type (any spare car of that type: cars are interchangeable). `car` may be a car id or a car type. */
export const offersCar = (g: Game, mover: Id, car: Id) => {
  const list = parkOf(g, mover)?.offers?.cars;
  const type = g.snapshot.cars.find(c => c.id === car)?.type ?? g.snapshot.movers.find(m => m.id === car)?.class ?? ''; // a docked craft: its class
  return listed(list, car) || listed(list, type);
};
/** Whether a parked mover takes in a cargo, or a car of a type, from its owner's trains: only what its park lists. */
export const acceptsCargo = (g: Game, mover: Id, cargo: Id) => listed(parkOf(g, mover)?.accepts?.cargo, cargo);
export const acceptsCar = (g: Game, mover: Id, carType: Id) => listed(parkOf(g, mover)?.accepts?.cars, carType);
/** Whether a park takes a car of this type as it is, parked with its cargo in it, instead of emptying it into its store. */
export const acceptsLoaded = (g: Game, mover: Id, carType: Id) => listed(parkOf(g, mover)?.accepts?.loaded, carType);

/**
 * A park's orders at everything, written out: every car on it (a station's parked ones; its own are its
 * store), every car type that fits a coupler it parks cars on (a station's parking couplers, a ship's
 * any), and every cargo those cars, and any car type it would take, can hold, offered and accepted.
 */
export function fullParkOrders(g: Game, mover: Id): { offers: { cargo: Record<Id, number | 'all'>; cars: Id[] }; accepts: { cargo: Id[]; cars: Id[]; loaded?: Id[] } } {
  const m = g.snapshot.movers.find(x => x.id === mover);
  const cls = m && g.catalog.mover_classes.find(c => c.id === m.class);
  if (!m || !cls) return { offers: { cargo: {}, cars: [] }, accepts: { cargo: [], cars: [] } };
  const station = cls.category === 'station';
  const cars = station ? parkedCars(g, m) : carsOn(g, m.id);
  const own = cls.coupler ?? 'standard';
  const slots = slotsOf(cls).map(sl => ({ ...sl, sizes: station ? sl.sizes.filter(z => z !== own) : sl.sizes }));
  const types = g.catalog.car_types.filter(t => accepts(slots, (t.coupler ?? 'standard') as CouplerSize)).map(t => t.id);
  const holders = [...new Set([...types, ...cars.map(c => c.type)])].map(id => g.catalog.car_types.find(t => t.id === id)).filter((t): t is CarType => !!t);
  const cargo = g.catalog.cargo_types.filter(k => holders.some(t => holds(g, t, k.id) || (k.class === 'crew' && (t.capacity_persons ?? 0) > 0))).map(k => k.id);
  const crafts = g.snapshot.movers.filter(x => (x.at as { docked?: Id }).docked === m.id).map(x => x.class);
  return { offers: { cargo: Object.fromEntries(cargo.map(k => [k, 'all' as const])), cars: [...new Set([...types, ...cars.map(c => c.type), ...crafts])] }, accepts: { cargo, cars: types } };
}

/** A car in a place's store: a station's own car, or a car of one of the owner's parked consists there. */
export interface StoreCar { car: Game['snapshot']['cars'][number]; host: Id; station: boolean }

/**
 * The cars that make up a place's store for an owner's trains: every station's own cars (whose use by
 * others is a matter for its park's allows), and, for that owner, the cars of their parked consists
 * there: the cars on their parked ships, and their cars parked on stations' couplers.
 */
export function storeCars(g: Game, node: Id, who?: Owner): StoreCar[] {
  const out: StoreCar[] = stationMovers(g, node).flatMap(m => ownCars(g, m).map(car => ({ car, host: m.id, station: true })));
  if (who === undefined) return out;
  const isSt = (m: { class: Id }) => g.catalog.mover_classes.find(c => c.id === m.class)?.category === 'station';
  for (const m of g.snapshot.movers) {
    if (m.at?.node !== node || !isParked(m)) continue;
    const cars = isSt(m) ? parkedCars(g, m) : ownerOf(m) === who ? carsOn(g, m.id) : [];
    for (const car of cars) if (ownerOf(car) === who) out.push({ car, host: m.id, station: false });
  }
  return out;
}

/** What a place holds: its stock plus its stations' cars and, for an owner, what their parked consists there offer. */
export function heldAt(g: Game, node: Id, who?: Owner): Stock {
  const out: Stock = { ...(g.snapshot.stocks[node] ?? {}) };
  const add = (k: Id, q: number) => { const have = out[k]; if (typeof have === 'number' || have === undefined) out[k] = (have ?? 0) + q; };
  const parked: Record<Id, { contents: Record<Id, number> }[]> = {};
  for (const { car, host, station } of storeCars(g, node, who)) {
    if (station) for (const [k, q] of Object.entries(car.contents)) add(k, q);
    else (parked[host] ??= []).push(car);
  }
  // A parked consist puts in what it holds, up to what its park offers.
  for (const [host, cars] of Object.entries(parked)) for (const [k, q] of Object.entries(offeredFrom(g, host, cars))) add(k, q);
  return out;
}

/** Every place's holdings (see heldAt). */
export function heldStocks(g: Game, who?: Owner): Record<Id, Stock> {
  const nodes = new Set([...Object.keys(g.snapshot.stocks), ...g.snapshot.movers.filter(m => typeof m.at?.node === 'string').map(m => m.at.node as Id)]);
  const out: Record<Id, Stock> = {};
  for (const n of nodes) { const h = heldAt(g, n, who); if (Object.keys(h).length || g.snapshot.stocks[n]) out[n] = h; }
  return out;
}

/** Cryogenic storage at a node: its depots' capacity plus its stations' cars that hold cryogenic cargo. */
export function cryoCapacity(g: Game, node: Id): number {
  const cryo = g.catalog.class_groups?.cryogenic ?? [];
  const depots = storeStructures(g, node).reduce((a, s) => a + (g.catalog.facility_types.find(f => f.id === s.type)?.cryo_capacity_t ?? 0), 0);
  const tanks = stationCars(g, node).reduce((a, c) => {
    const t = g.catalog.car_types.find(x => x.id === c.type);
    return a + ((t?.holds ?? []).some(h => h === 'cryogenic' || cryo.includes(h)) ? t?.capacity_t ?? 0 : 0);
  }, 0);
  return depots + tanks;
}

/** A mover is parked when it sits at a place and is in no voyage, stream or pool: its snapshot `at` names a node only. */
export const isParked = (m: { at?: Record<string, unknown> }) => typeof m.at?.node === 'string' && Object.keys(m.at).every(k => k === 'node');

/** Whether a car type can hold a cargo (its class, its id, or a class group with either). */
function holds(g: Game, t: CarType, cargo: Id): boolean {
  const ct = g.catalog.cargo_types.find(c => c.id === cargo);
  if (!ct) return false;
  if (ct.class === 'crew') return (t.capacity_persons ?? 0) > 0;
  const groups = g.catalog.class_groups ?? {};
  return (t.holds ?? []).some(h => h === cargo || h === ct.class || (groups[h] ?? []).includes(cargo) || (groups[h] ?? []).includes(ct.class));
}

/**
 * Room for more of a cargo in the stations at a node, given what they hold now (pooled, by cargo).
 * With a shunter, cargo moves freely between a station's cars, so capacity is pooled by kind: what is
 * held is spread over the cars that can take it (the most particular cargo first), and the room is
 * what is left in the cars that take this one. People take berths, not tonnes.
 */
export function stationRoom(g: Game, node: Id, held: Record<Id, number>, cargo: Id, who?: Owner): number {
  const store = storeCars(g, node, who);
  const types = store.map(s => g.catalog.car_types.find(t => t.id === s.car.type));
  const crew = (id: Id) => g.catalog.cargo_types.find(c => c.id === id)?.class === 'crew';
  // Room counts only in cars that take this cargo: a station's own, or a parked car whose park accepts it.
  const counts = (i: number) => !!types[i] && (store[i].station || acceptsCargo(g, store[i].host, cargo)) && holds(g, types[i]!, cargo);
  // What a parked consist keeps back (beyond what it offers) isn't in the pool, but it still fills its
  // cars: each car keeps its share of what its mover keeps of each cargo.
  const keptShare: Record<Id, Record<Id, number>> = {};
  for (const host of new Set(store.filter(x => !x.station).map(x => x.host))) {
    const cars = store.filter(x => x.host === host).map(x => x.car), offered = offeredFrom(g, host, cars), held: Record<Id, number> = {};
    for (const c of cars) for (const [k, q] of Object.entries(c.contents)) held[k] = (held[k] ?? 0) + q;
    keptShare[host] = Object.fromEntries(Object.entries(held).map(([k, q]) => [k, q > 1e-9 ? Math.max(0, q - (offered[k] ?? 0)) / q : 0]));
  }
  const kept = (i: number, f: (k: Id) => boolean) => store[i].station ? 0 : Object.entries(store[i].car.contents)
    .filter(([k]) => f(k)).reduce((a, [k, q]) => a + q * (keptShare[store[i].host]?.[k] ?? 0), 0);
  if (crew(cargo)) {
    const people = Object.entries(held).filter(([k]) => crew(k)).reduce((a, [, q]) => a + (Number.isFinite(q) ? q : 0), 0);
    const berths = types.reduce((a, t, i) => a + (counts(i) ? (t?.capacity_persons ?? 0) - kept(i, crew) : 0), 0);
    return Math.max(0, berths - people);
  }
  const free = types.map((t, i) => Math.max(0, (t?.capacity_t ?? 0) - kept(i, k => !crew(k))));
  const items = Object.entries(held).filter(([k, q]) => q > 1e-9 && Number.isFinite(q) && !crew(k))
    .map(([k, q]) => ({ k, q, fits: types.map((t, i) => (t && holds(g, t, k) ? i : -1)).filter(i => i >= 0) }))
    .sort((a, b) => a.fits.length - b.fits.length);
  for (const it of items) {
    let left = it.q;
    // First where it actually is (the cars holding it today), then wherever there's room.
    for (const i of it.fits) { const q = Math.min(left, free[i], store[i].car.contents[it.k] ?? 0); free[i] -= q; left -= q; }
    for (const i of it.fits) { if (left <= 1e-9) break; const q = Math.min(left, free[i]); free[i] -= q; left -= q; }
  }
  return types.reduce((a, _, i) => a + (counts(i) ? free[i] : 0), 0);
}

/** What a park lets an owner do with a parked mover: its owner anything, others what it allows. */
export function parkAllows(g: Game, mover: Id, who: Owner, op: ParkOpKind, cargo?: Id): boolean {
  const m = g.snapshot.movers.find(x => x.id === mover);
  if (!m || ownerOf(m) === who) return true;
  const pk = g.plans.parks?.find(p => p.mover === mover);
  return !!pk?.allows?.some(a => a.owner === who && a.ops.includes(op) && (!a.cargo || !cargo || a.cargo.includes(cargo)));
}

/**
 * Why an owner may not use the store at a node, or null if they may. The store at a node with
 * station movers is theirs: someone else needs one of them to allow the order. Surface structures
 * have no owner for now, so anyone may use them.
 */
export function storeRefusal(g: Game, node: Id, who: Owner, op: ParkOpKind, cargo?: Id): string | null {
  const stations = stationMovers(g, node);
  if (!stations.length || unlimitedAt(g.world, node)) return null;
  if (stations.some(m => parkAllows(g, m.id, who, op, cargo))) return null;
  const names = stations.map(m => `${m.id} (${ownerOf(m)}'s)`).join(', ');
  return `the station${stations.length > 1 ? 's' : ''} here, ${names}, ${stations.length > 1 ? "don't" : "doesn't"} allow ${who} to ${op}${cargo ? ` ${cargo}` : ''}`;
}

/** A docked craft, by the car standing for it (whose id is the craft's own). */
export const docked = (g: Game, carId: Id) => g.snapshot.movers.find(m => m.id === carId && typeof m.at?.docked === 'string');

/** Where a mover is: its node, or for a docked craft, wherever the mover it is docked to is. */
export function moverNode(g: Game, m: { at?: Record<string, unknown> }, seen = new Set<Id>()): Id | undefined {
  if (typeof m.at?.node === 'string') return m.at.node;
  const hostId = typeof m.at?.docked === 'string' ? m.at.docked : undefined;
  if (!hostId || seen.has(hostId)) return undefined;
  seen.add(hostId);
  const host = g.snapshot.movers.find(x => x.id === hostId);
  return host ? moverNode(g, host, seen) : undefined;
}

/** What a parked mover offers and has room for, as its park says (all it holds, and room in all its cars, by default). */
export interface ParkSummary {
  mover: Id; node: Id; station: boolean;
  offering: Record<Id, number>; offeredCars: Id[]; keptCars: Id[];
  /** Free room by what the cars hold ("cryogenic", "bulk/parcel/special", or one cargo when the park lists what it accepts). */
  accepting: Record<string, number>; berths: number;
  /** The cargo its orders accept, where that is less than everything its cars could take. */
  acceptsOnly?: Id[];
  /** How many more cars of each size it has room to have left on it (a station: its parking couplers), and the car types its orders accept. */
  freeCouplers: Record<string, number>; carTypesAccepted: number;
  allows: string[]; operation?: string; notes?: string;
}

export function parkSummary(g: Game, mover: Id): ParkSummary | undefined {
  const m = g.snapshot.movers.find(x => x.id === mover);
  if (!m || !isParked(m)) return undefined;
  const station = g.catalog.mover_classes.find(c => c.id === m.class)?.category === 'station';
  const own = station ? ownCars(g, m) : [];
  const cars = station ? [...own, ...parkedCars(g, m)] : carsOn(g, m.id);
  const pk = parkOf(g, mover);
  const crew = (id: Id) => g.catalog.cargo_types.find(c => c.id === id)?.class === 'crew';
  const full = fullParkOrders(g, mover);
  const cls = g.catalog.mover_classes.find(c => c.id === m.class)!;
  const slots = slotsOf(cls), used = carsOn(g, m.id).map(c => (carTypeOf(g.catalog, c.type)?.coupler ?? 'standard') as CouplerSize);
  const freeCouplers: Record<string, number> = {};
  for (const size of [...new Set(slots.flatMap(s => s.sizes))]) {
    if (station && size === (cls.coupler ?? 'standard')) continue; // its own size carries its store
    let n = 0; while (n < 64 && canPlace(slots, [...used, ...Array(n + 1).fill(size)])) n++;
    if (n) freeCouplers[size] = n;
  }
  const out: ParkSummary = { mover, node: m.at.node as Id, station, offering: {}, offeredCars: [], keptCars: [], accepting: {}, berths: 0,
    acceptsOnly: full.accepts.cargo.every(k => pk?.accepts?.cargo?.includes(k)) ? undefined : pk?.accepts?.cargo ?? [],
    freeCouplers, carTypesAccepted: (pk?.accepts?.cars ?? []).length, allows: (pk?.allows ?? []).map(a => `${a.owner}: ${a.ops.join(', ')}${a.cargo ? ` (${a.cargo.join(', ')})` : ''}`), operation: pk?.operation, notes: pk?.notes };
  for (const car of cars) {
    const isOwn = own.includes(car);
    if (isOwn) for (const [k, q] of Object.entries(car.contents)) if (q > 1e-9) out.offering[k] = (out.offering[k] ?? 0) + q;
    if (!isOwn) (offersCar(g, mover, car.id) ? out.offeredCars : out.keptCars).push(car.id);
    const t = g.catalog.car_types.find(x => x.id === car.type);
    if (!t) continue;
    const people = Object.entries(car.contents).filter(([k]) => crew(k)).reduce((a, [, q]) => a + q, 0);
    if ((t.capacity_persons ?? 0) > 0 && (isOwn || acceptsCargo(g, mover, 'crew'))) out.berths += Math.max(0, t.capacity_persons! - people);
    const free = Math.max(0, (t.capacity_t ?? 0) - Object.entries(car.contents).filter(([k]) => !crew(k)).reduce((a, [, q]) => a + q, 0));
    if (free <= 1e-9 || !t.holds?.length) continue;
    if (!isOwn && pk?.accepts?.cargo) {
      for (const k of pk.accepts.cargo) if (!crew(k) && holds(g, t, k)) out.accepting[k] = (out.accepting[k] ?? 0) + free;
    } else out.accepting[t.holds.join('/')] = (out.accepting[t.holds.join('/')] ?? 0) + free;
  }
  // Its parked (not own) cars: what they hold, up to what its park offers.
  for (const [k, q] of Object.entries(offeredFrom(g, mover, cars.filter(c => !own.includes(c))))) out.offering[k] = (out.offering[k] ?? 0) + q;
  return out;
}

/** Every parked mover, stations first, by node. */
export const parkedMovers = (g: Game) => g.snapshot.movers.filter(isParked)
  .map(m => parkSummary(g, m.id)!)
  .sort((a, b) => a.node.localeCompare(b.node) || Number(b.station) - Number(a.station) || a.mover.localeCompare(b.mover));

/** Loose cargo that a scoop can pick up away from a station: ore. */
export const isScoopable = (cat: Game['catalog'], id: Id) => !!cat.cargo_types.find(c => c.id === id)?.tags?.includes('scoopable');
/** A fluid can be pumped between trains anywhere: a propellant, or a cryogenic cargo. */
export const isFluidCargo = (cat: Game['catalog'], id: Id) => (cat.class_groups?.cryogenic ?? []).includes(id) || (cat.class_groups?.liquid ?? []).includes(id)
  || cat.car_types.some(c => c.kind === 'tender' && c.holds?.includes(id))
  || cat.mover_classes.some(m => m.modes.some(md => md.propellant === id));

/**
 * Why a load can't be made here at all (not whether there is enough today): away from a station there
 * is nothing to load from but a fluid in the place's stock, pumped, or loose ore, which takes a scoop.
 * `here` is how much of the cargo the place holds; `into` the car loaded (none: tanks or a hold).
 */
export function loadRefusal(g: Game, node: Id, cargo: Id, here: number, into?: CarType): string | undefined {
  if (stationAt(g, node) || (isFluidCargo(g.catalog, cargo) && here > 0)) return undefined;
  const k = g.catalog.cargo_types.find(c => c.id === cargo), nm = k?.abbr ?? k?.name ?? cargo;
  if (!isScoopable(g.catalog, cargo)) return `${g.world.nodes.find(n => n.id === node)?.name ?? node} isn't a station, so there is nothing to load ${nm} from${isFluidCargo(g.catalog, cargo) ? '; pump it from another train\'s car instead' : ''}`;
  if (!into?.scoop) return `away from a station, loose ${nm} can only be picked up by a scoop`;
  return undefined;
}

/** How much of a cargo a place's stock lists (an unlimited one: Infinity). */
export const stockHere = (g: Game, node: Id, cargo: Id): number => {
  const q = g.snapshot.stocks[node]?.[cargo];
  return typeof q === 'number' ? q : q ? Infinity : 0;
};
