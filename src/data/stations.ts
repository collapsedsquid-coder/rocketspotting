import type { Game, Id, Stock, World } from './schema';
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

/** The cars of every station at a node. */
export const stationCars = (g: Game, node: Id) => stationMovers(g, node).flatMap(m => carsOn(g, m.id));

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
