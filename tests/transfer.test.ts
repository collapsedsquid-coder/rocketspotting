import { describe, expect, it } from 'vitest';
import { checkPlan } from '../src/planner/walk';
import { L0Model } from '../src/model/l0';
import { validate } from '../src/data/validate';
import { couple, drayMethaneRun, voyage } from '../src/demo';
import { starter } from './helpers';
import type { Game, Op, Voyage } from '../src/data/schema';

const check = (g: Game, v: Voyage) => checkPlan(g, new L0Model(g.world), v);
const sp = (s: string) => s.replace(/ /g, ' ');

/**
 * A Dray at Ryugu doing whatever ops it is given, then home to L2. Cars are pulled off a station, so
 * any it couples it picks up at the Luna L2 station first, and flies out with.
 */
const atRyugu = (ops: Op[], movers = ['dray']): Voyage => {
  const couples = ops.filter(o => o.op === 'couple'), rest = ops.filter(o => o.op !== 'couple');
  if (!couples.length) return voyage({
    id: 'at_ryugu', movers, assumed: { day: 0, tanks: 'full' },
    setup: { phases: [{ type: 'stay', node: 'ryugu_orbit', duration_d: 1, ops }] },
    legs: [{ edge: 'ryugu_orbit-luna_l2', variant: 'sail', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [] }] }],
  });
  return voyage({
    id: 'at_ryugu', movers, assumed: { day: 0, tanks: 'full' },
    setup: { phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: couples }] },
    legs: [
      { edge: 'luna_l2-ryugu_orbit', variant: 'sail', phases: [{ type: 'stay', node: 'ryugu_orbit', duration_d: 1, ops: rest }] },
      { edge: 'ryugu_orbit-luna_l2', variant: 'sail', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [] }] },
    ],
  });
};

describe('cargo transfers away from a station', () => {
  it('fluids are pumped from another train\'s car, with no station needed', () => {
    const g = starter();
    const r = check(g, drayMethaneRun());
    expect(r.status).toBe('ok');
    const ryugu = r.stock.rows.find(x => x.label === 'stay ryugu_orbit')!;
    expect(sp(ryugu.notes.join())).toContain('pump 40 t methane from car_0031'); // the Blue Dragon's tank
  });

  it('a pump draws on what the source car holds today, and only from a car at the same place', () => {
    const g = starter();
    const tooMuch = check(g, atRyugu([{ op: 'pump', source: 'car_0031', car: 'hold', cargo: 'methane', qty: 40 }, { op: 'pump', source: 'bdr_01', car: 'hold', cargo: 'methane', qty: 0 }]));
    expect(tooMuch.hardwareProblems).toEqual([]);
    g.snapshot.cars.find(c => c.id === 'car_0031')!.contents = { methane: 10 };
    expect(sp(check(g, atRyugu([{ op: 'pump', source: 'bdr_01', car: 'hold', cargo: 'methane', qty: 40 }])).cargoNotes.join())).toContain('only 10 t methane in car_0031 to pump today');
    const elsewhere = { ...atRyugu([]), setup: { phases: [{ type: 'stay' as const, node: 'luna_l2', duration_d: 1, ops: [{ op: 'pump' as const, source: 'bdr_01', car: 'hold', cargo: 'methane', qty: 40 }] }] }, legs: [{ edge: 'luna_l2-ryugu_orbit', variant: 'sail', phases: [{ type: 'stay' as const, node: 'ryugu_orbit', duration_d: 1, ops: [] }] }] };
    expect(check(g, elsewhere).hardwareProblems.join()).toContain('car_0031 is at ryugu_orbit, not at luna_l2');
  });

  it('only fluids can be pumped, and only into something built for them', () => {
    const g = starter();
    expect(check(g, atRyugu([{ op: 'pump', source: 'bdr_01', car: 'hold', cargo: 'c_ore', qty: 10 }])).hardwareProblems.join()).toContain("carbonaceous ore isn't a fluid");
    const bulk = check(g, atRyugu([couple('bulk_100', 'b'), { op: 'pump', source: 'bdr_01', car: 'b', cargo: 'methane', qty: 10 }], ['chert']));
    expect(bulk.hardwareProblems.join()).toContain("can't hold methane");
  });

  it('someone else\'s car can\'t be pumped from', () => {
    const g = starter();
    g.snapshot.cars.find(c => c.id === 'car_0031')!.owner = 'Ixion Lines';
    expect(check(g, atRyugu([{ op: 'pump', source: 'car_0031', car: 'hold', cargo: 'methane', qty: 40 }])).hardwareProblems.join()).toContain('car_0031 belongs to Ixion Lines');
  });

  it('loose ore is scoopable: it lies anywhere, but away from a station only a scoop picks it up', () => {
    const g = starter();
    const tags = (id: string) => g.catalog.cargo_types.find(c => c.id === id)!.tags;
    expect(['m_ore', 'c_ore', 'regolith'].map(tags)).toEqual([['scoopable'], ['scoopable'], ['scoopable']]);
    expect(tags('metals')).toBeUndefined();
    const plain = check(g, atRyugu([couple('bulk_100', 'b'), { op: 'load', car: 'b', cargo: 'c_ore', qty: 20 }], ['chert']));
    expect(plain.hardwareProblems.join()).toContain('loose carbonaceous ore can only be picked up by a scoop');
    const scoop = check(g, atRyugu([couple('scoop_100', 's'), { op: 'load', car: 's', cargo: 'c_ore', qty: 20 }], ['chert']));
    expect(scoop.hardwareProblems.join()).not.toContain('scoop');
    // Anything but scoopable cargo has nothing to load from away from a station.
    expect(check(g, atRyugu([couple('bulk_100', 'b'), { op: 'load', car: 'b', cargo: 'metals', qty: 10 }], ['chert'])).hardwareProblems.join()).toContain("ryugu_orbit isn't a station, so there is nothing to load metals from");
  });

  it('the starter stores nothing but loose ore away from stations, and an unknown cargo tag is a warning', () => {
    const g = starter();
    expect(validate(g).filter(i => i.level !== 'info')).toEqual([]);
    g.snapshot.stocks.ryugu_orbit.methane = 5;
    expect(validate(g).some(i => i.level === 'warning' && i.message.includes("ryugu_orbit isn't a station") && i.message.includes('methane'))).toBe(true);
    g.catalog.cargo_types.find(c => c.id === 'water')!.tags = ['sloshy'];
    expect(validate(g).some(i => i.level === 'warning' && i.message.includes("unknown cargo tag 'sloshy'"))).toBe(true);
  });
});
