import type { CarType, Game, Id, Owner, ParkOpKind, Stock, World } from './schema';
import { ownerOf } from './schema';
import { unlimitedAt } from './hypothetical';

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

/** The cars coupled to a mover in the snapshot. */
export const carsOn = (g: Game, mover: Id) => g.snapshot.cars.filter(c => c.at?.mover === mover);

/** A station's own cars: its store, on couplers of its own size (a Birch's large ones), cradles aside,
 *  and its modules on any coupler. Other cars on its couplers are ships' cars parked there. */
export const ownCars = (g: Game, station: { id: Id; class: Id }) => {
  const size = g.catalog.mover_classes.find(c => c.id === station.class)?.coupler ?? 'standard';
  // A cradle with a lander docked in it is never store, even on a station's own size: it is a parked
  // lander. A module (a plant, a yard, a refit shop) is the station's own on any size of coupler.
  return carsOn(g, station.id).filter(c => { const t = g.catalog.car_types.find(x => x.id === c.type); return t?.kind === 'module' || ((t?.coupler ?? 'standard') === size && t?.kind !== 'cradle'); });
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

/** What a node holds: its stock plus the contents of its stations' cars. */
export function heldAt(g: Game, node: Id): Stock {
  const out: Stock = { ...(g.snapshot.stocks[node] ?? {}) };
  for (const car of stationCars(g, node)) for (const [k, q] of Object.entries(car.contents)) {
    const have = out[k];
    if (typeof have === 'number' || have === undefined) out[k] = (have ?? 0) + q;
  }
  return out;
}

/** Every node's holdings (see heldAt). */
export function heldStocks(g: Game): Record<Id, Stock> {
  const nodes = new Set([...Object.keys(g.snapshot.stocks), ...g.snapshot.movers.filter(m => typeof m.at?.node === 'string').map(m => m.at.node as Id)]);
  const out: Record<Id, Stock> = {};
  for (const n of nodes) { const h = heldAt(g, n); if (Object.keys(h).length || g.snapshot.stocks[n]) out[n] = h; }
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
export function stationRoom(g: Game, node: Id, held: Record<Id, number>, cargo: Id): number {
  const cars = stationCars(g, node).map(c => g.catalog.car_types.find(t => t.id === c.type)).filter((t): t is CarType => !!t);
  const crew = (id: Id) => g.catalog.cargo_types.find(c => c.id === id)?.class === 'crew';
  if (crew(cargo)) {
    const people = Object.entries(held).filter(([k]) => crew(k)).reduce((a, [, q]) => a + (Number.isFinite(q) ? q : 0), 0);
    return Math.max(0, cars.reduce((a, t) => a + (t.capacity_persons ?? 0), 0) - people);
  }
  const free = cars.map(t => t.capacity_t ?? 0);
  const items = Object.entries(held).filter(([k, q]) => q > 1e-9 && Number.isFinite(q) && !crew(k))
    .map(([k, q]) => ({ k, q, fits: cars.map((t, i) => (holds(g, t, k) ? i : -1)).filter(i => i >= 0) }))
    .sort((a, b) => a.fits.length - b.fits.length);
  for (const it of items) {
    let left = it.q;
    for (const i of it.fits) { const q = Math.min(left, free[i]); free[i] -= q; left -= q; if (left <= 1e-9) break; }
  }
  return cars.reduce((a, t, i) => a + (holds(g, t, cargo) ? free[i] : 0), 0);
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

/** The mover riding in a cradle car, if any. */
export const cradled = (g: Game, carId: Id) => g.snapshot.movers.find(m => m.at?.cradle === carId);

/** Where a mover is: its node, or for a lander in a cradle, wherever the cradle's car is. */
export function moverNode(g: Game, m: { at?: Record<string, unknown> }, seen = new Set<Id>()): Id | undefined {
  if (typeof m.at?.node === 'string') return m.at.node;
  const cradle = typeof m.at?.cradle === 'string' ? g.snapshot.cars.find(c => c.id === m.at!.cradle) : undefined;
  if (!cradle || seen.has(cradle.id)) return undefined;
  seen.add(cradle.id);
  if (typeof cradle.at?.node === 'string') return cradle.at.node;
  const host = typeof cradle.at?.mover === 'string' ? g.snapshot.movers.find(x => x.id === cradle.at.mover) : undefined;
  return host ? moverNode(g, host, seen) : undefined;
}
