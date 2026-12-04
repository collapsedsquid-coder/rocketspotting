/**
 * Departure options for the route optimizer: assists at a leg's first stop that can throw a departing
 * train, taking up to their Δv off its departure burn (the ship burns the rest). For now, the LEO
 * momentum-exchange tether, a hypothetical test construct with no mass limit. Mass drivers serve their
 * own edges (whole throws, launch_assist) and catchers catch arrivals, so neither is offered here.
 */
import type { Catalog, DeparturePlan, Id, World } from '../data/schema';

export interface DepartureOption extends DeparturePlan { dvKms: number; hypothetical: boolean; note?: string }

export function departureOptions(w: World, cat: Catalog, from: Id): DepartureOption[] {
  return w.structures.flatMap(st => {
    const f = cat.facility_types.find(x => x.id === st.type);
    if (st.node !== from || !f || f.kind !== 'assist' || !f.dv_kms || f.site !== 'orbit' || st.serves || /catcher/.test(f.id)) return [];
    return [{ option: `assist:${st.id}`, name: `Thrown by the ${f.name ?? f.id}`, assist: st.id, dvKms: f.dv_kms, hypothetical: !!st.hypothetical, ...(st.note ? { note: st.note } : {}) }];
  });
}
