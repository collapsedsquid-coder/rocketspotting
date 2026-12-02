import { describe, expect, it } from 'vitest';
import { checkPlan } from '../src/planner/walk';
import { L0Model } from '../src/model/l0';
import { validate } from '../src/data/validate';
import { couple, voyage } from '../src/demo';
import { starter } from './helpers';
import { cryoCapacity, heldAt, isInSpace, isParked, stationAt, stationRoom } from '../src/data/stations';
import type { Game, Op, Voyage } from '../src/data/schema';
import { couplersOf } from '../src/data/schema';

const check = (g: Game, v: Voyage) => checkPlan(g, new L0Model(g.world), v);
const hop = (movers: string[], car: string): Voyage => voyage({
  id: 'couple_test', movers, assumed: { day: 0, tanks: 'full' },
  setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [couple(car, 'c')] }] },
  legs: [{ edge: 'leo-luna_l2', variant: 'direct', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [] }] }],
});
const errorsAt = (g: Game, where: string) => validate(g).filter(i => i.where.startsWith(where));

describe('coupler sizes', () => {
  it('a car couples only to a mover with couplers of its size: the probe and its modules are extra-small, the rest standard', () => {
    const g = starter();
    const size = (id: string) => (g.catalog.mover_classes.find(m => m.id === id) ?? g.catalog.car_types.find(c => c.id === id))!.coupler ?? 'standard';
    expect(['plumbatae', 'microtender_hx_850', 'trd_pod'].map(size)).toEqual(['extra_small', 'extra_small', 'extra_small']);
    expect(['liburna', 'bulk_100'].map(size)).toEqual(['standard', 'standard']);
    expect(check(g, hop(['liburna'], 'bulk_100')).hardwareProblems.join()).not.toContain('couplers');
    expect(check(g, hop(['liburna'], 'trd_pod')).hardwareProblems.join()).toContain('the radiation detector pod has extra-small couplers, and no mover in the train has');
    expect(check(g, hop(['plumbatae'], 'bulk_100')).hardwareProblems.join()).toContain('the 100 t bulk has standard couplers, and no mover in the train has');
  });

  it('an unknown coupler size is an error', () => {
    const g = starter();
    g.catalog.car_types.find(c => c.id === 'bulk_100')!.coupler = 'jumbo' as never;
    expect(errorsAt(g, 'catalog.car_types[bulk_100].coupler').map(i => i.level)).toEqual(['error']);
  });
});

describe('small bodies and stations', () => {
  it('structures can\'t stand on a small body; Ryugu is one, Psyche (with its mine) isn\'t', () => {
    const g = starter();
    const body = (id: string) => g.world.bodies.find(b => b.id === id)!;
    expect(body('ryugu').small_body).toBe(true);
    expect(body('psyche').small_body).toBeUndefined();
    g.world.structures.push({ id: 'ryugu_depot', type: 'depot', node: 'ryugu_orbit' });
    expect(errorsAt(g, 'world.structures[ryugu_depot]')[0].message).toContain("162173 Ryugu is a small body: structures can't stand there");
  });

  it('a park records a parked mover\'s standing orders: what each other owner may do with it', () => {
    const g = starter();
    expect(g.catalog.facility_types.find(f => f.id === 'cargo_shunter')!.kind).toBe('shunter');
    expect(validate(g).filter(i => i.where.startsWith('plans.parks'))).toEqual([]);
    // Unknown orders and cargo are errors; store orders on a mover with no shunter are worth a look.
    g.plans.parks = [
      { id: 'bad', mover: 'leo_station_1', allows: [{ owner: 'Ixion Lines', ops: ['teleport' as never], cargo: ['unobtainium'] }] },
      { id: 'lib', mover: 'lib_01', allows: [{ owner: 'Ixion Lines', ops: ['load', 'pump'] }] },
      { id: 'lib2', mover: 'lib_01' },
      { id: 'ghost', mover: 'nobody' },
    ];
    const issues = validate(g).filter(i => i.where.startsWith('plans.parks') || i.where.startsWith('snapshot.movers[')).map(i => `${i.level}: ${i.message}`);
    expect(issues).toEqual(expect.arrayContaining([
      'error: unknown order "teleport" (known: load, unload, pump, refuel, couple, decouple)',
      'error: unknown cargo "unobtainium"',
      'warning: lib_01 has no cargo shunter, so it has no store to load from',
      'error: lib_01 already has a park',
      'error: no mover "nobody" in the snapshot',
      // The L2 and Callisto stations lost their parks here: a station with none allows nothing.
      'warning: the station l2_station_1 has no park in the plans, so it allows other owners nothing',
    ]));
    expect(isParked(g.snapshot.movers.find(m => m.id === 'lib_01')!)).toBe(true);
    expect(isParked({ at: { voyage: 'v', leg: 0 } })).toBe(false);
  });
});

describe('stations in space are movers', () => {
  it('the orbital stations became station movers holding their stock in large cars, and Rebis Station One an installation', () => {
    const g = starter();
    const where = (cls: string) => g.snapshot.movers.filter(m => m.class === cls).map(m => m.at.node);
    expect(where('birch')).toEqual(['leo', 'luna_l2', 'callisto_l2']);
    expect(where('solar_power_station')).toEqual(['geo']);
    expect(g.snapshot.requests!.find(r => r.id === 'rebis_station_expansion')!.from).toBe('rebis_station_one');
    // Nothing stands in space but assists and beams, and nothing lies in store there outside a station's cars.
    const inSpace = g.world.structures.filter(s => isInSpace(g.world, s.node) && !s.hypothetical);
    expect(inSpace.map(s => s.type).sort()).toEqual(['mass_catcher', 'orbital_tug']);
    expect(Object.keys(g.snapshot.stocks).filter(n => isInSpace(g.world, n))).toEqual([]);
    expect(heldAt(g, 'leo')).toMatchObject({ lh2: 500, hydrolox: 5, methalox: 80, xenon: 40, argon: 60, sail_film: 3, electronics: 10 });
    expect(heldAt(g, 'callisto_l2')).toMatchObject({ water: 340, crew: 6, food: 12.5 });
    // LEO lets Ixion Lines, which bases its Liburna there, use its store; the others allow nobody else anything.
    expect(g.plans.parks!.map(s => [s.mover, s.allows!.map(a => a.owner)])).toEqual([['leo_station_1', ['Ixion Lines']], ['l2_station_1', []], ['callisto_station_1', []]]);
    // The station core is gone.
    expect(g.catalog.cargo_types.some(c => c.id === 'station_core')).toBe(false);
    expect(g.catalog.facility_types.some(f => f.id === 'orbital_depot_small')).toBe(false);
  });

  it('a structure in space that isn\'t an assist or beam is an error; a hypothetical one is a what-if, allowed', () => {
    const g = starter();
    g.world.structures.push({ id: 'l2_depot', type: 'depot', node: 'luna_l2' }, { id: 'l2_dump', type: 'depot', node: 'luna_l2', hypothetical: true });
    const issues = validate(g).filter(i => i.where.startsWith('world.structures[l2_'));
    expect(issues.map(i => `${i.where} ${i.level}: ${i.message}`)).toEqual(['world.structures[l2_depot] error: luna_l2 is in space, where stations are movers: a depot goes on a station, as a car or as equipment']);
  });

  it('stock in space is a warning: it belongs in a station\'s cars', () => {
    const g = starter();
    g.snapshot.stocks.luna_l2 = { metals: 5 };
    expect(validate(g).filter(i => i.where === 'snapshot.stocks[luna_l2]').map(i => i.level)).toEqual(['warning']);
  });

  it('a coupled car must fit its mover\'s couplers and count, and what a car holds must fit it', () => {
    const g = starter();
    const car = (id: string) => g.snapshot.cars.find(c => c.id === id)!;
    car('car_0007').at = { mover: 'l2_station_1' }; // a standard bulk car parked on a Birch's standard couplers: fine
    g.snapshot.cars.push({ id: 'pod', type: 'trd_pod', owner: 'player', at: { mover: 'l2_station_1' }, contents: {} }); // a probe module: no couplers for it
    car('car_0045').contents = { lh2: 600 }; // more than the tank holds
    car('car_0047').contents.metals = 5; // metals in a propellant tank
    const errs = validate(g).filter(i => i.level === 'error').map(i => i.message);
    expect(errs).toEqual(expect.arrayContaining([
      "a extra-small car can't be coupled to l2_station_1, which has no extra-small couplers",
      '600 t in a 500 t station cryo tank that holds 500 t',
      "a 200 t station propellant tank can't hold metals",
    ]));
    expect(errs.join()).not.toContain('car_0007');
    for (let i = 0; i < 6; i++) g.snapshot.cars.push({ id: `extra_${i}`, type: 'station_hold_500', owner: 'player', at: { mover: 'l2_station_1' }, contents: {} });
    expect(validate(g).map(i => i.message)).toContain('13 large cars coupled, but a Birch has 12 large couplers');
  });

  it('a station\'s cryogenic store is pooled across its cryo tanks, and a node with only a catcher stores nothing', () => {
    const g = starter();
    expect(cryoCapacity(g, 'leo')).toBe(1000);
    expect(stationAt(g, 'luna_l4')).toBe(false); // hypothetical catcher and laser only, both limited
    g.snapshot.movers = g.snapshot.movers.filter(m => m.id !== 'leo_station_1');
    expect(stationAt(g, 'leo')).toBe(false); // the tug alone doesn't make LEO a station
  });
});

describe('the planner at stations (phase 3)', () => {
  const at = (node: string, ops: Op[], movers = ['liburna'], owner?: string): Voyage => voyage({
    id: 'station_test', movers, ...(owner ? { owner } : {}), assumed: { day: 0, tanks: 'full' },
    setup: { phases: [{ type: 'stay', node, duration_d: 1, ops }] },
    legs: [{ edge: node === 'leo' ? 'leo-luna_l2' : 'luna_l2-leo', variant: 'direct', phases: [{ type: 'stay', node: node === 'leo' ? 'luna_l2' : 'leo', duration_d: 1, ops: [] }] }],
  });

  it('a station\'s capacity is pooled by kind across its cars: room is what its cars that take a cargo have left', () => {
    const g = starter();
    const held = heldAt(g, 'luna_l2') as Record<string, number>;
    // Two 500 t cryo tanks holding 300 t LH2 and 160 t hydrolox: 540 t of cryogenic room, shared.
    expect(stationRoom(g, 'luna_l2', held, 'lh2')).toBe(540);
    expect(stationRoom(g, 'luna_l2', held, 'methane')).toBe(540);
    // The 500 t hold has 116 t in it; the storable-propellant tank 180 t of 200.
    expect(stationRoom(g, 'luna_l2', held, 'water')).toBe(384);
    expect(stationRoom(g, 'luna_l2', held, 'argon')).toBe(20);
    // Berths: a 24-berth habitat, nobody in it.
    expect(stationRoom(g, 'luna_l2', held, 'crew')).toBe(24);
    expect(stationRoom(g, 'callisto_l2', heldAt(g, 'callisto_l2') as Record<string, number>, 'crew')).toBe(18);
  });

  it('unloading more than the station\'s cars can take risks losing the rest', () => {
    const g = starter();
    const r = check(g, at('leo', [couple('bulk_100', 'b'), { op: 'load', car: 'b', cargo: 'metals', qty: 100 }, { op: 'decouple', car: 'b' }]));
    expect(r.lossWarnings).toEqual([]);
    // Fill the LEO hold to 450 t first: then only 50 of the 100 t fit.
    g.snapshot.cars.find(c => c.id === 'car_0043')!.contents.metals = 437;
    const unload = voyage({ id: 'unload_test', movers: ['liburna'], assumed: { day: 0, tanks: 'full' },
      setup: { phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [couple('bulk_100', 'b'), { op: 'load', car: 'b', cargo: 'metals', qty: 60 }] }] },
      legs: [{ edge: 'luna_l2-leo', variant: 'direct', phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [{ op: 'unload', car: 'b', cargo: 'metals', qty: 'all' }] }] }] });
    const msgs = check(g, unload).lossWarnings.join().replace(/\u00a0/g, ' ');
    expect(msgs).toContain("10 t metals can't be stored at leo (no room left in the station's cars that take it)");
  });

  it('someone else may use a station\'s store only as far as its park allows', () => {
    const g = starter();
    const ixion = (node: string, ops: Op[]) => check(g, at(node, ops, ['liburna'], 'Ixion Lines')).hardwareProblems.join();
    // LEO's park lets Ixion Lines load, refuel and couple; L2's lets them do nothing.
    expect(ixion('leo', [couple('tender_lh2_60', 't'), { op: 'refuel' }])).not.toContain('allow');
    expect(ixion('luna_l2', [{ op: 'refuel' }])).toContain("refuel: the station here, l2_station_1 (player's), doesn't allow Ixion Lines to refuel");
    g.plans.parks!.find(p => p.mover === 'l2_station_1')!.allows = [{ owner: 'Ixion Lines', ops: ['refuel'], cargo: ['hydrolox'] }];
    expect(ixion('luna_l2', [{ op: 'refuel', cargo: 'hydrolox' }])).not.toContain('allow');
    expect(ixion('luna_l2', [{ op: 'refuel', cargo: 'lh2' }])).toContain("doesn't allow Ixion Lines to refuel lh2");
    // The player owns the stations, so the player's own voyages need no park.
    expect(check(g, at('luna_l2', [{ op: 'refuel' }])).hardwareProblems).toEqual([]);
  });

  it('a pump from someone else\'s parked mover needs its park to allow it', () => {
    const g = starter();
    const ryugu = (owner?: string) => voyage({ id: 'pump_test', movers: ['montgolfiere'], ...(owner ? { owner } : {}), assumed: { day: 0, tanks: 'full' },
      setup: { phases: [{ type: 'stay', node: 'ryugu_orbit', duration_d: 1, ops: [{ op: 'pump', source: 'bdr_01', car: 'hold', cargo: 'methane', qty: 40 }] }] },
      legs: [{ edge: 'ryugu_orbit-luna_l2', variant: 'sail', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [] }] }] });
    expect(check(g, ryugu('Ixion Lines')).hardwareProblems.join()).toContain("car_0031 belongs to player, and bdr_01's park doesn't allow Ixion Lines to pump methane");
    g.plans.parks!.push({ id: 'dragon', mover: 'bdr_01', allows: [{ owner: 'Ixion Lines', ops: ['pump'], cargo: ['methane'] }] });
    expect(check(g, ryugu('Ixion Lines')).hardwareProblems.join()).not.toContain('pump');
  });

  it('a Birch has large couplers for its own cars and standard ones for parking; each car takes a coupler of its size', () => {
    const g = starter();
    const birch = g.catalog.mover_classes.find(m => m.id === 'birch')!;
    expect(couplersOf(birch)).toEqual({ large: 12, standard: 12 });
    expect(birch.max_cars).toBe(24);
    expect(couplersOf(g.catalog.mover_classes.find(m => m.id === 'liburna')!)).toEqual({ standard: 4 });
    // Five 60 t tenders on a four-coupler Liburna: the fifth has no free coupler.
    const five = Array.from({ length: 5 }, (_, i) => couple('tender_lh2_60', `t${i}`));
    expect(check(g, at('leo', five)).hardwareProblems.join()).toContain('no free standard coupler for the 60 t LH2 tender: the movers have 4');
  });
});
