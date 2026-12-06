// What moves without a shunter. Cargo reaches a car or hold one of two ways: through a hatch (crew and
// parcels: what a person or a forklift can carry, in a pressurized car docked to another), or by hose
// (a fluid, where both ends are plumbed for it). Everything else moves only by a station's shunter, or
// with its car (coupler to coupler, anywhere there is someone to hand off to).
import type { Access, Catalog, Id } from './schema';
import { isFluidCargo } from './stations';

/** Whether a list of cargo ids, classes or class groups covers a cargo. */
const covers = (cat: Catalog, list: Id[] | undefined, cargo: Id) => {
  const cls = cat.cargo_types.find(c => c.id === cargo)?.class;
  return !!list?.some(x => x === cargo || x === cls || (cat.class_groups?.[x] ?? []).includes(cargo));
};

/** Crew and parcels: what goes through a hatch. */
export const isHatchCargo = (cat: Catalog, cargo: Id) => {
  const cls = cat.cargo_types.find(c => c.id === cargo)?.class;
  return cls === 'crew' || (cat.class_groups?.parcel ?? []).includes(cargo);
};

/** A train's plumbing: the propellants its movers burn (its tanks' and tenders' hookups), and what its modules and manifold cars plumb it for. */
export interface Plumbing { fuels: Set<Id>; plumbed: Id[] }

export function trainPlumbing(cat: Catalog, moverClasses: Id[], carTypes: Id[]): Plumbing {
  const fuels = new Set<Id>();
  for (const id of moverClasses) for (const md of cat.mover_classes.find(m => m.id === id)?.modes ?? []) {
    if (md.propellant) fuels.add(md.propellant);
    for (const p of md.tank_propellants ?? []) fuels.add(p);
  }
  const plumbed = carTypes.flatMap(id => { const t = cat.car_types.find(c => c.id === id); return t && t.kind === 'module' ? t.plumbed ?? [] : []; });
  return { fuels, plumbed };
}

/**
 * How a cargo can reach a part of a train without a shunter: "hatch", "hose", or undefined (only a
 * shunter, or with its car). A part is the movers' tanks, or a car type or hold (with its access and
 * plumbing, and for a car its kind and what it holds).
 */
export function reach(cat: Catalog, part: 'tanks' | (Access & { kind?: string; holds?: Id[] }), cargo: Id, train: Plumbing): 'hatch' | 'hose' | undefined {
  const fluid = isFluidCargo(cat, cargo);
  if (part === 'tanks') return fluid && train.fuels.has(cargo) ? 'hose' : undefined;
  if (part.access === 'hatch' && isHatchCargo(cat, cargo)) return 'hatch';
  if (!fluid) return undefined;
  if (part.kind === 'tender' && train.fuels.has(cargo)) return 'hose';
  if (covers(cat, part.plumbed, cargo)) return 'hose';
  if (covers(cat, train.plumbed, cargo)) return 'hose'; // a manifold, or a module, plumbs the whole train
  return undefined;
}
