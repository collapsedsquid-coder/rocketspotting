import { describe, expect, it } from 'vitest';
import { checkPlan } from '../src/planner/walk';
import { L0Model } from '../src/model/l0';
import { validate } from '../src/data/validate';
import { couple, voyage } from '../src/demo';
import { starter, setPark } from './helpers';
import { carsOn, docked, moverNode, cryoCapacity, heldAt, stationCars, isInSpace, isParked, ownCars, parkedCars, stationAt, stationRoom, parkedMovers, parkSummary } from '../src/data/stations';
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
    expect(check(g, hop(['liburna'], 'trd_pod')).hardwareProblems.join()).not.toContain('couplers'); // a Liburna has four hardpoints
    expect(check(g, hop(['weevil'], 'trd_pod')).hardwareProblems.join()).toContain('the radiation detector pod mounts on a hardpoint, and no mover in the train has one');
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
    expect(where('birch')).toEqual(['leo', 'luna_l2', 'callisto_l2', 'callisto_l2']); // Callisto's second Birch is bare
    expect(where('solar_power_station')).toEqual(['geo']);
    expect(g.snapshot.requests!.find(r => r.id === 'rebis_station_expansion')!.from).toBe('rebis_station_one');
    // Nothing stands in space but assists and beams, and nothing lies in store there outside a station's cars.
    const inSpace = g.world.structures.filter(s => isInSpace(g.world, s.node) && !s.hypothetical);
    expect(inSpace.map(s => s.type).sort()).toEqual(['mass_catcher', 'orbital_tug']);
    expect(Object.keys(g.snapshot.stocks).filter(n => isInSpace(g.world, n))).toEqual([]);
    expect(heldAt(g, 'leo')).toMatchObject({ lh2: 500, hydrolox: 5, methalox: 80, xenon: 40, argon: 60, sail_film: 3, electronics: 10 });
    expect(heldAt(g, 'callisto_l2')).toMatchObject({ ice: 340, crew: 6, food: 12.5 });
    // LEO lets Ixion Lines, which bases its Liburna there, use its store; the others allow nobody else anything.
    expect(g.plans.parks!.filter(s => s.allows?.length).map(s => [s.mover, s.allows!.map(a => a.owner)])).toEqual([['leo_station_1', ['Ixion Lines']]]);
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

  it('stock in space is an error: it belongs in a station\'s cars; a car can\'t stand on its own anywhere but a surface station\'s yard', () => {
    const g = starter();
    g.snapshot.stocks.luna_l2 = { metals: 5 };
    expect(validate(g).filter(i => i.where === 'snapshot.stocks[luna_l2]').map(i => i.level)).toEqual(['error']);
    g.snapshot.cars.find(c => c.id === 'car_0007')!.at = { node: 'leo' };
    expect(validate(g).find(i => i.where === 'snapshot.cars[car_0007].at')!.message).toBe("a car can't be left on its own at leo: couple it to a mover (a station's parking couplers, or a ship's)");
    // The satellite fairings stand in the Moon's yard: a surface station.
    expect(validate(g).some(i => i.where === 'snapshot.cars[car_0026].at')).toBe(false);
    // Every idle car is on a mover; the spare ore pod at Psyche is gone.
    const s = starter();
    expect(s.snapshot.cars.filter(c => typeof c.at.node === 'string').map(c => `${c.id} ${c.at.node}`)).toEqual(['car_0026 luna_surface', 'car_0027 luna_surface']);
    expect(s.snapshot.cars.some(c => c.id === 'car_0013')).toBe(false);
  });

  it('a station\'s store is its own cars; ships\' cars parked on its other couplers aren\'t part of it, and a voyage coupling a car of a parked type takes that one', () => {
    const g = starter();
    const leo = g.snapshot.movers.find(m => m.id === 'leo_station_1')!;
    expect(parkedCars(g, leo).map(c => c.id)).toEqual(['car_0007', 'car_0008', 'car_0009', 'car_0010', 'car_0011', 'car_0012', 'car_0019', 'car_0021']);
    expect(ownCars(g, leo).map(c => c.type)).not.toContain('bulk_100');
    const r = check(g, voyage({ id: 'take', movers: ['liburna'], assumed: { day: 0, tanks: 'full' },
      setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [couple('bulk_100', 'b'), couple('mail_10', 'm')] }] },
      legs: [{ edge: 'leo-luna_l2', variant: 'direct', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [] }] }] }));
    expect(r.hardware.rows[0].notes.join()).toContain('couple 100 t bulk (car_0007, off leo_station_1)');
  });

  it('a coupled car must fit its mover\'s couplers and count, and what a car holds must fit it', () => {
    const g = starter();
    const car = (id: string) => g.snapshot.cars.find(c => c.id === id)!;
    car('car_0007').at = { mover: 'l2_station_1' }; // a standard bulk car parked on a Birch's standard couplers: fine
    g.snapshot.cars.push({ id: 'pod', type: 'trd_pod', owner: 'player', at: { mover: 'cor_001' }, contents: {} }); // a probe module on a Coracle: no hardpoints for it
    car('car_0045').contents = { lh2: 600 }; // more than the tank holds
    car('car_0047').contents.metals = 5; // metals in a propellant tank
    const errs = validate(g).filter(i => i.level === 'error').map(i => i.message);
    expect(errs).toEqual(expect.arrayContaining([
      "a hardpoint car can't mount on cor_001, which has no hardpoints",
      '600 t in a 500 t station cryo tank that holds 500 t',
      "a 200 t station propellant tank can't hold metals",
    ]));
    expect(errs.filter(e => !/isn't a car on/.test(e)).join()).not.toContain('car_0007'); // (the LEO park still lists it, now it's gone: an error of its own)
    for (let i = 0; i < 7; i++) g.snapshot.cars.push({ id: `extra_${i}`, type: 'station_hold_500', owner: 'player', at: { mover: 'l2_station_1' }, contents: {} });
    expect(validate(g).map(i => i.message)).toContain("its cars don't all fit a Birch's couplers (12 large, 12 standard, 6 small, 2 aeroshell couplers and 12 hardpoints)");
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
    expect(stationRoom(g, 'luna_l2', held, 'ice')).toBe(384);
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
    // By default the player's bulk cars parked on the LEO station take the overflow.
    expect(check(g, unload).lossWarnings).toEqual([]);
    // With the station's parked cars refusing metals (its park accepts nothing for them), 10 t is lost.
    g.plans.parks!.find(p => p.mover === 'leo_station_1')!.accepts = { cargo: [] };
    const msgs = check(g, unload).lossWarnings.join().replace(/\u00a0/g, ' ');
    expect(msgs).toContain("10 t metals can't be stored at leo (no room left in the station's cars, or your parked cars here, that take it)");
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
    const ryugu = (owner?: string) => voyage({ id: 'pump_test', movers: ['dray'], ...(owner ? { owner } : {}), assumed: { day: 0, tanks: 'full' },
      setup: { phases: [{ type: 'stay', node: 'ryugu_orbit', duration_d: 1, ops: [{ op: 'pump', source: 'bdr_01', car: 'hold', cargo: 'methane', qty: 40 }] }] },
      legs: [{ edge: 'ryugu_orbit-luna_l2', variant: 'sail', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [] }] }] });
    expect(check(g, ryugu('Ixion Lines')).hardwareProblems.join()).toContain("car_0031 belongs to player, and bdr_01's park doesn't allow Ixion Lines to pump methane");
    g.plans.parks = g.plans.parks!.filter(p => p.mover !== 'bdr_01');
    g.plans.parks.push({ id: 'dragon', mover: 'bdr_01', allows: [{ owner: 'Ixion Lines', ops: ['pump'], cargo: ['methane'] }] });
    expect(check(g, ryugu('Ixion Lines')).hardwareProblems.join()).not.toContain('pump');
  });

  it('a Birch has large couplers for its own cars and standard ones for parking; each car takes a coupler of its size', () => {
    const g = starter();
    const birch = g.catalog.mover_classes.find(m => m.id === 'birch')!;
    expect(couplersOf(birch)).toEqual({ large: 12, standard: 12, small: 6, extra_small: 12, aeroshell: 2 });
    expect(birch.max_cars).toBe(44);
    // A long-hauler's aeroshell coupler comes on top of its others, and takes only an aeroshell.
    expect(couplersOf(g.catalog.mover_classes.find(m => m.id === 'liburna')!)).toEqual({ standard: 4, small: 1, extra_small: 4, aeroshell: 1 });
    expect(check(g, at('leo', [couple('earth_aeroshell', 'sh'), ...Array.from({ length: 4 }, (_, i) => couple('tender_lh2_60', `t${i}`))])).hardwareProblems.join()).not.toContain('no free');
    expect(check(g, at('leo', [couple('earth_aeroshell', 'sh'), couple('aeroshell', 'sh2')])).hardwareProblems.join()).toContain('no free aeroshell coupler');
    // Five 60 t tenders on a four-coupler Liburna: the fifth has no free coupler.
    const five = Array.from({ length: 5 }, (_, i) => couple('tender_lh2_60', `t${i}`));
    expect(check(g, at('leo', five)).hardwareProblems.join()).toContain('no free standard coupler for the 60 t LH2 tender: the movers have 4 that take it');
  });
});

const stationCarIds = (g: Game, node: string) => stationCars(g, node).map(c => c.id);

describe('the Spruce, a bootstrap station', () => {
  it('makes do with ordinary standard cars for its store, has one large coupler and six hardpoints; it and its yard go up from Earth in one heavy lift each', () => {
    const g = starter();
    const spruce = g.catalog.mover_classes.find(m => m.id === 'spruce')!;
    expect(spruce).toMatchObject({ category: 'station', coupler: 'standard', equipment: ['cargo_shunter'] });
    expect(couplersOf(spruce)).toEqual({ standard: 5, large: 1, small: 2, extra_small: 6, aeroshell: 1 });
    // The bootstrap yard builds the first Birch.
    expect(g.catalog.mover_classes.find(m => m.id === 'birch')!.build?.at).toBe('bootstrap_shipyard');
    const yard = g.catalog.car_types.find(c => c.id === 'bootstrap_yard_module')!;
    expect(yard.coupler ?? 'standard').toBe('standard');
    expect(g.catalog.facility_types.find(f => f.id === yard.equipment![0])!.kind).toBe('shipyard');
    const lift = g.catalog.facility_types.find(f => f.id === 'heavy_lift')!.payload_t!;
    expect(spruce.dry_t).toBeLessThanOrEqual(lift);
    expect(yard.dry_t).toBeLessThanOrEqual(lift);
    // One at LEO: its yard, four standard cars as its store, a large section on the large coupler and a probe module on an extra-small one.
    g.snapshot.movers.push({ id: 'spruce_1', class: 'spruce', owner: 'player', tanks: {}, at: { node: 'leo' } });
    const put = (id: string, type: string, contents: Record<string, number> = {}) => g.snapshot.cars.push({ id, type, owner: 'player', at: { mover: 'spruce_1' }, contents });
    put('yard_1', 'bootstrap_yard_module'); put('t1', 'cryo_tank_40', { lh2: 40 }); put('t2', 'tender_mx_40', { methalox: 40 }); put('b1', 'bulk_100', { metals: 50 });
    put('big', 'station_cryo_500'); put('probe', 'trd_pod');
    setPark(g, { id: 'spruce_park', mover: 'spruce_1' });
    expect(validate(g).filter(i => i.level === 'error')).toEqual([]);
    // Its store is its standard cars: the large section and the probe module aren't part of it.
    expect(stationCarIds(g, 'leo')).toEqual(expect.arrayContaining(['yard_1', 't1', 't2', 'b1']));
    expect(stationCarIds(g, 'leo')).not.toContain('big');
    // The probe module takes one of its six hardpoints; five standard cars fit, a sixth doesn't.
    g.snapshot.cars = g.snapshot.cars.filter(c => c.id !== 'big');
    put('b2', 'bulk_100');
    expect(validate(g).filter(i => i.level === 'error')).toEqual([]);
    put('b3', 'bulk_100');
    expect(validate(g).map(i => i.message)).toContain("its cars don't all fit a Spruce's couplers (5 standard, 1 large, 2 small, 1 aeroshell couplers and 6 hardpoints)");
    g.snapshot.cars = g.snapshot.cars.filter(c => c.id !== 'b3');
    expect(validate(g).filter(i => i.level === 'error')).toEqual([]);
  });

  it('an Isambard hauls a large car on its hybrid standard-or-large coupler', () => {
    const g = starter();
    const v = voyage({ id: 'haul_large', movers: ['isambard'], assumed: { day: 0, tanks: 'full' },
      setup: { phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [couple('station_cryo_500', 'tank'), couple('tender_ar_20', 'ar'), { op: 'refuel' }] }] },
      legs: [{ edge: 'luna_l2-leo', variant: 'direct', phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [] }] }] });
    expect(check(g, v).hardwareProblems.filter(p => /coupler/.test(p))).toEqual([]);
    // A Liburna has no large coupler.
    const lib = { ...v, movers: ['liburna'] };
    expect(check(g, lib).hardwareProblems.join()).toContain('the 500 t station cryo tank has large couplers, and no mover in the train has');
    // The Isambard's hybrid coupler takes the large car or a third standard one, not both.
    const both = { ...v, setup: { phases: [{ type: 'stay' as const, node: 'luna_l2', duration_d: 1, ops: [couple('station_cryo_500', 'tank'), couple('tender_ar_20', 'ar'), couple('tender_ar_20', 'ar2'), couple('tender_ar_20', 'ar3')] }] } };
    expect(check(g, both).hardwareProblems.join()).toContain('no free standard coupler for the 20 t argon tender: the movers have 3 that take it');
  });
});

describe('taking a real car off a mover, and leaving one on a mover', () => {
  const at = (ops: Op[], owner?: string, legOps: Op[] = []): Voyage => voyage({
    id: 'take_test', movers: ['liburna'], ...(owner ? { owner } : {}), assumed: { day: 0, tanks: 'full' },
    setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops }] },
    legs: [{ edge: 'leo-luna_l2', variant: 'direct', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: legOps }] }],
  });
  const notes = (r: ReturnType<typeof check>) => r.stock.rows.flatMap(x => x.notes).join(' | ').replace(/ /g, ' ');

  it('takes the named car with what it holds, off the mover it is on, and counts that fuel', () => {
    const g = starter();
    const r = check(g, at([{ op: 'couple', take: 'car_0005', off: 'lib_01', as: 'lh2' }, { op: 'couple', take: 'car_0006', as: 'lh2b' }]));
    expect(r.hardwareProblems).toEqual([]);
    expect(notes(r)).toContain('couple 225 t LH2 tender car_0005 off lib_01, holding 225 t LH2');
    expect(notes(r)).toContain('225 t LH2 tender car_0006 off lib_01, holding 225 t LH2');
    // 450 t of LH2 aboard before any refuel.
    expect(r.stock.rows[0].propLeft.lh2).toBeCloseTo(60 + 450, 3); // the Liburna's full tank and both tenders
  });

  it('refuses a car that isn\'t where it says, isn\'t here, is taken twice, is a station\'s own, or isn\'t yours', () => {
    const g = starter();
    const hw = (ops: Op[], owner?: string) => check(g, at(ops, owner)).hardwareProblems.join(' | ');
    expect(hw([{ op: 'couple', take: 'car_0005', off: 'lib_02' }])).toContain("couple: car_0005 isn't on lib_02 (it is on lib_01)");
    expect(hw([{ op: 'couple', take: 'car_0045' }])).toContain('couple: car_0045 is at luna_l2, not at leo');
    expect(hw([{ op: 'couple', take: 'car_0005' }, { op: 'couple', take: 'car_0005' }])).toContain('car_0005 is already in this train');
    expect(hw([{ op: 'couple', take: 'car_0040' }])).toContain("car_0040 is one of leo_station_1's own cars, part of its store, not a parked car");
    expect(hw([{ op: 'couple', take: 'car_0028' }])).toContain("couple: car_0028 belongs to Ixion Lines, and lib_04's park doesn't allow player to couple");
    // Ixion Lines can take its own.
    expect(hw([{ op: 'couple', take: 'car_0028' }], 'Ixion Lines')).not.toContain('couple');
    // A park can allow it.
    setPark(g, { id: 'ixion_liburna', mover: 'lib_04', allows: [{ owner: 'player', ops: ['couple'] }] });
    expect(hw([{ op: 'couple', take: 'car_0028' }])).not.toContain('couple');
  });

  it('a car taken off a station\'s parking frees its coupler, and one left onto a mover keeps what it holds', () => {
    const g = starter();
    // L2's parking is empty: leave the bulk car there, still full, on the station.
    const r = check(g, at([{ op: 'couple', take: 'car_0010', off: 'leo_station_1', as: 's' }, { op: 'load', car: 's', cargo: 'electronics', qty: 3 }], undefined, [{ op: 'decouple', car: 's', onto: 'l2_station_1' }]));
    expect(r.hardwareProblems).toEqual([]);
    expect(notes(r)).toContain('leave 24-berth sleeper on l2_station_1, holding 3 t electronics');
    // Onto a Liburna parked here with no free coupler: lib_03 at LEO has four tenders on four couplers.
    const full = check(g, at([couple('bulk_100', 'b'), { op: 'decouple', car: 'b', onto: 'lib_03', at: 'end' }]));
    expect(full.hardwareProblems.join()).toContain('decouple onto lib_03: no free standard coupler');
    // Taking one of lib_03's tenders first frees a coupler for the bulk car.
    const swap = check(g, at([couple('bulk_100', 'b'), { op: 'couple', take: 'car_0001', as: 't' }, { op: 'decouple', car: 'b', onto: 'lib_03', at: 'end' }]));
    expect(swap.hardwareProblems).toEqual([]);
    // Nobody else's mover without its park allowing it; and not a station's large couplers.
    expect(check(g, at([couple('bulk_100', 'b'), { op: 'decouple', car: 'b', onto: 'lib_04', at: 'end' }])).hardwareProblems.join()).toContain("decouple onto lib_04: it belongs to Ixion Lines, and its park doesn't allow player to leave cars");
    expect(check(g, at([couple('bulk_100', 'b')], undefined, [{ op: 'decouple', car: 'b', onto: 'leo_station_1' }])).hardwareProblems.join()).toContain('decouple onto leo_station_1: it is at leo, not at luna_l2');
  });

  it('validation flags a take of a car that doesn\'t exist, or of the wrong type', () => {
    const g = starter();
    g.plans.voyages.push(at([{ op: 'couple', take: 'car_9999' }, { op: 'couple', take: 'car_0005', car_type: 'bulk_100' }]));
    const msgs = validate(g).filter(i => i.where === 'plans.voyages[take_test]').map(i => `${i.level}: ${i.message}`);
    expect(msgs).toEqual(expect.arrayContaining(['warning: couple at leo: no car "car_9999" in the snapshot to take', 'error: couple at leo: car_0005 is a tender_lh2_225, not a bulk_100']));
  });
});

describe('swapping cars between single-coupler movers', () => {
  // A parked Chert at Psyche with a full ore pod in place of its rig.
  const world = () => {
    const g = starter();
    g.snapshot.cars = g.snapshot.cars.filter(c => c.id !== 'car_0024');
    g.snapshot.cars.push({ id: 'pod_full', type: 'ore_pod_40', owner: 'player', at: { mover: 'cht_01' }, contents: { m_ore: 40 } });
    const pk = g.plans.parks!.find(p => p.mover === 'cht_01')!;
    pk.offers!.cars = [...pk.offers!.cars!.filter(c => c !== 'car_0024'), 'pod_full'];
    return g;
  };
  const run = (ops: Op[], owner?: string): Voyage => voyage({
    id: 'swap_test', movers: ['chert'], ...(owner ? { owner } : {}), assumed: { day: 0, tanks: 'full' },
    setup: { phases: [{ type: 'stay', node: 'psyche_orbit', duration_d: 1, ops: [couple('ore_pod_40', 'pod'), ...ops] }] },
    legs: [{ edge: 'psyche_orbit-leo', variant: 'hohmann', phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [] }] }],
  });
  const swapProblems = (g: Game, v: Voyage) => check(g, v).hardwareProblems.filter(p => /swap|coupler/.test(p));

  it('trades its empty pod for the parked Chert\'s full one, in one go, and flies home with 40 t of ore', () => {
    const g = world();
    // Without a swap it deadlocks: neither Chert has a free coupler.
    expect(check(g, run([{ op: 'couple', take: 'pod_full', as: 'full' }])).hardwareProblems.join()).toContain('no free standard coupler for the 40 t ore pod: the movers have 1 that take it');
    expect(check(g, run([{ op: 'decouple', car: 'pod', onto: 'cht_01', at: 'end' }])).hardwareProblems.join()).toContain('decouple onto cht_01: no free standard coupler');
    const r = check(g, run([{ op: 'swap', car: 'pod', take: 'pod_full', off: 'cht_01' }]));
    expect(swapProblems(g, run([{ op: 'swap', car: 'pod', take: 'pod_full', off: 'cht_01' }]))).toEqual([]);
    expect(r.stock.rows[0].notes.join().replace(/ /g, ' ')).toContain('swap 40 t ore pod (empty) for 40 t ore pod pod_full (40 t metallic ore) on cht_01');
    // The new car keeps the handle 'pod', and carries the ore.
    expect(r.stock.rows[0].massParts.find(p => p.contents?.m_ore)?.contents?.m_ore).toBe(40);
  });

  it('needs the other car to be on a mover here, and yours or allowed', () => {
    const g = world();
    expect(swapProblems(g, run([{ op: 'swap', car: 'pod', take: 'pod_full', off: 'cor_001' }])).join()).toContain("swap: pod_full isn't on cor_001 (it is on cht_01)");
    expect(swapProblems(g, run([{ op: 'swap', car: 'pod', take: 'car_0005' }])).join()).toContain('swap: lib_01 is at leo, not at psyche_orbit');
    g.snapshot.cars.find(c => c.id === 'pod_full')!.owner = 'Ixion Lines';
    g.snapshot.movers.find(m => m.id === 'cht_01')!.owner = 'Ixion Lines';
    expect(swapProblems(g, run([{ op: 'swap', car: 'pod', take: 'pod_full' }])).join()).toContain("swap: pod_full belongs to Ixion Lines, and cht_01's park doesn't allow player to couple");
    setPark(g, { id: 'ixion_chert', mover: 'cht_01', allows: [{ owner: 'player', ops: ['couple', 'decouple'] }] });
    expect(swapProblems(g, run([{ op: 'swap', car: 'pod', take: 'pod_full' }]))).toEqual([]);
  });
});

describe('the Spruce in low lunar orbit', () => {
  it('holds methalox in two tenders and a sleeper, with a Rockhopper and an Isopod docked on its small couplers, fuelled', () => {
    const g = starter();
    expect(stationAt(g, 'llo')).toBe(true);
    expect(heldAt(g, 'llo')).toEqual({ methalox: 80 });
    expect(stationRoom(g, 'llo', heldAt(g, 'llo') as Record<string, number>, 'crew')).toBe(24);
    expect(g.snapshot.cars.filter(c => c.at.mover === 'llo_spruce_1').map(c => c.type)).toEqual(['tender_mx_40', 'tender_mx_40', 'crew_24']);
    // The landers are docked craft on its small couplers, not store.
    expect(carsOn(g, 'llo_spruce_1').map(c => c.id)).toEqual(['car_0059', 'car_0060', 'car_0061', 'rkh_01', 'iso_01']);
    expect(stationCarIds(g, 'llo')).toEqual(['car_0059', 'car_0060', 'car_0061']);
    expect(docked(g, 'rkh_01')).toMatchObject({ id: 'rkh_01', class: 'rockhopper', tanks: { chem: 12 } });
    expect(moverNode(g, docked(g, 'iso_01')!)).toBe('llo');
    expect(g.snapshot.movers.filter(m => m.at.node === 'llo').map(m => m.id)).toEqual(['llo_spruce_1']);
  });

  it('a docked craft must dock to a mover there is, with a coupler of its size free', () => {
    const g = starter();
    g.snapshot.movers.push({ id: 'rkh_02', class: 'rockhopper', owner: 'player', tanks: {}, at: { docked: 'llo_spruce_1' } });
    expect(validate(g).map(i => i.message).join()).toContain("its cars don't all fit a Spruce's couplers");
    g.snapshot.movers.pop();
    g.snapshot.movers.find(m => m.id === 'iso_01')!.at = { docked: 'nowhere_1' };
    expect(validate(g).map(i => i.message)).toContain('no mover "nowhere_1" to be docked to');
    g.snapshot.movers.find(m => m.id === 'iso_01')!.at = { docked: 'llo_spruce_1' };
    g.snapshot.movers.push({ id: 'lib_09', class: 'liburna', owner: 'player', tanks: {}, at: { docked: 'llo_spruce_1' } });
    expect(validate(g).map(i => i.message).join()).toContain("a Liburna can't dock");
  });

  it('taking a docked Rockhopper off the Spruce brings it fuelled, so it can shuttle at once', () => {
    const g = starter();
    const v = voyage({ id: 'take_hopper', movers: ['liburna'], assumed: { day: 0, tanks: 'full' },
      setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [couple('coach_8', 'coach'), couple('tender_lh2_225', 'lh2'), { op: 'refuel', qty: 'fill' }] }, { type: 'local', edge: 'leo-llo', variant: 'direct' }, { type: 'stay', node: 'llo', duration_d: 3, ops: [
        { op: 'couple', take: 'rkh_01', off: 'llo_spruce_1', as: 'hopper' },
        { op: 'shuttle', car: 'hopper', with_car: 'coach', cargo: 'crew', qty: 8, node: 'luna_surface', dir: 'back' }] }] },
      legs: [{ edge: 'llo-leo', variant: 'direct', phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [] }] }] });
    const r = check(g, v);
    expect(r.hardwareProblems).toEqual([]);
    const notes = r.stock.rows.find(x => x.label === 'stay llo')!.notes.join(' | ').replace(/\u00a0/g, ' ');
    expect(notes).toContain('dock Rockhopper rkh_01 off llo_spruce_1');
    expect(notes).toContain('Rockhopper: 8 crew up from luna_surface in 1 trip');
  });
});

describe('small couplers', () => {
  it('small craft dock on small couplers: the Liburna has one, the Galea two, the tugs one, the Isambard a three-way hybrid', () => {
    const g = starter();
    const cls = (id: string) => g.catalog.mover_classes.find(m => m.id === id)!;
    expect([cls('rockhopper').coupler, cls('isopod').coupler]).toEqual(['small', 'small']);
    expect(['liburna', 'galea', 'kestrel', 'heron', 'isambard', 'spruce', 'birch'].map(id => couplersOf(cls(id)).small ?? 0)).toEqual([1, 2, 1, 1, 0, 2, 6]);
    expect(couplersOf(cls('isambard'))['small|standard|large']).toBe(1);
    expect(g.catalog.car_types.some(c => c.kind === 'cradle')).toBe(false);
    // A Weevil has no small coupler: no lander rides on it.
    const bare = voyage({ id: 'bare_hopper', movers: ['weevil'], assumed: { day: 0, tanks: 'full' },
      setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [couple('rockhopper', 'hop')] }] },
      legs: [{ edge: 'leo-llo', variant: 'direct', phases: [{ type: 'stay', node: 'llo', duration_d: 1, ops: [] }] }] });
    expect(check(g, bare).hardwareProblems.join()).toContain('the Rockhopper has small couplers, and no mover in the train has');
    // The Galea takes a Rockhopper and a small methalox tender side by side.
    const galea = voyage({ id: 'galea_hopper', movers: ['galea'], assumed: { day: 0, tanks: 'full' },
      setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [couple('rockhopper', 'hop'), couple('tender_mx_12', 'mx')] }] },
      legs: [{ edge: 'leo-llo', variant: 'direct', phases: [{ type: 'stay', node: 'llo', duration_d: 1, ops: [] }] }] });
    expect(check(g, galea).hardwareProblems.join()).not.toContain('coupler');
  });
});

describe('light station modules', () => {
  it('the methalox plant, ice cracker and sail refit modules are standard cars, and still the station\'s own, not parked', () => {
    const g = starter();
    for (const id of ['station_methalox_module', 'station_cracker_module', 'station_refit_module']) expect(g.catalog.car_types.find(c => c.id === id)!.coupler ?? 'standard').toBe('standard');
    expect(g.catalog.car_types.find(c => c.id === 'station_yard_module')!.coupler).toBe('large');
    const leo = g.snapshot.movers.find(m => m.id === 'leo_station_1')!;
    expect(ownCars(g, leo).map(c => c.type)).toContain('station_refit_module');
    expect(parkedCars(g, leo).map(c => c.type)).not.toContain('station_refit_module');
    // It takes one of LEO's twelve standard couplers: seven ships' cars and the module leave four (the
    // aeroshell parked there has a coupler of its own).
    const hw = (n: number) => check(g, voyage({ id: 'park_many', movers: ['liburna'], assumed: { day: 0, tanks: 'full' },
      setup: { phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: Array.from({ length: n }, (_, i) => couple('mail_10', `m${i}`)) }] },
      legs: [{ edge: 'luna_l2-leo', variant: 'direct', phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: Array.from({ length: n }, (_, i) => ({ op: 'decouple' as const, car: `m${i}` })) }] }] })).hardwareProblems.join();
    expect(hw(4)).not.toContain('parking coupler');
    expect(hw(5)).toContain('no free standard parking coupler');
    // A module can't be taken off like a parked car.
    expect(check(g, voyage({ id: 'take_module', movers: ['liburna'], assumed: { day: 0, tanks: 'full' },
      setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [{ op: 'couple', take: 'car_0044' }] }] },
      legs: [{ edge: 'leo-luna_l2', variant: 'direct', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [] }] }] })).hardwareProblems.join()).toContain("car_0044 is one of leo_station_1's own cars");
  });
});

describe('parked consists and their orders', () => {
  it('by default an owner\'s parked consists offer everything they hold and take anything their cars can hold', () => {
    const g = starter();
    // LEO for the player: the station's 500 t of LH2, and the 690 t in the parked Liburnas' tenders.
    expect((heldAt(g, 'leo', 'player') as Record<string, number>).lh2).toBe(500 + 450 + 240);
    expect((heldAt(g, 'leo') as Record<string, number>).lh2).toBe(500); // the station alone
    // Ixion Lines sees its own parked tender, not the player's.
    expect((heldAt(g, 'leo', 'Ixion Lines') as Record<string, number>).lh2).toBe(500 + 225);
    // Room for LH2: the station's 1,000 t of cryo tanks less 505, and lib_02's two empty 40 t cryo tanks.
    expect(stationRoom(g, 'leo', heldAt(g, 'leo', 'player') as Record<string, number>, 'lh2', 'player')).toBe(495 + 80);
  });

  it('the parking list shows each parked mover with what it offers and has room for', () => {
    const g = starter();
    const list = parkedMovers(g);
    expect(list.some(p => p.mover === 'lib_01' && p.node === 'leo')).toBe(true);
    const leo = list.find(p => p.station && p.node === 'leo')!;
    expect(leo.offering.lh2).toBe(500);
    expect(leo.accepting.cryogenic).toBe(495); // 1,000 t of cryo tanks, 505 t in them
    const lib1 = list.find(p => p.mover === 'lib_01')!;
    expect(lib1.offering.lh2).toBe(450);
    expect(lib1.offeredCars.length).toBeGreaterThan(0);
    setPark(g, { id: 'lib_01_park', mover: 'lib_01', offers: { cargo: [], cars: [] }, accepts: { cargo: ['lh2'] } });
    const kept = parkSummary(g, 'lib_01')!;
    expect(kept.offering).toEqual({});
    expect(kept.offeredCars).toEqual([]);
    expect(kept.keptCars.length).toBe(lib1.offeredCars.length);
    expect(Object.keys(kept.accepting).every(k => k === 'lh2')).toBe(true);
  });

  it('a park can offer less, keep cars back, or accept less', () => {
    const g = starter();
    setPark(g, { id: 'lib_01_park', mover: 'lib_01', offers: { cargo: [], cars: [] } });
    expect((heldAt(g, 'leo', 'player') as Record<string, number>).lh2).toBe(500 + 240);
    // Offered by amount: 100 t of lib_01's 450 t of LH2 goes in the pool, and the rest still fills its tenders.
    setPark(g, { id: 'lib_01_park', mover: 'lib_01', offers: { cargo: { lh2: 100 }, cars: [] } });
    expect((heldAt(g, 'leo', 'player') as Record<string, number>).lh2).toBe(500 + 240 + 100);
    expect(parkSummary(g, 'lib_01')!.offering).toEqual({ lh2: 100 });
    setPark(g, { id: 'lib_01_park', mover: 'lib_01', offers: { cargo: [], cars: [] } });
    const take = voyage({ id: 'take_kept', movers: ['liburna'], assumed: { day: 0, tanks: 'full' },
      setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [{ op: 'couple', take: 'car_0005' }] }] },
      legs: [{ edge: 'leo-luna_l2', variant: 'direct', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [] }] }] });
    expect(check(g, take).hardwareProblems.join()).toContain("couple: lib_01's park doesn't offer car_0005");
    setPark(g, { id: 'lib_02_park', mover: 'lib_02', accepts: { cargo: ['methane'] } });
    expect(stationRoom(g, 'leo', heldAt(g, 'leo', 'player') as Record<string, number>, 'lh2', 'player')).toBe(495);
    expect(stationRoom(g, 'leo', heldAt(g, 'leo', 'player') as Record<string, number>, 'methane', 'player')).toBe(495 + 80);
    // Orders name real cargo, and cars on that mover.
    setPark(g, { id: 'bad', mover: 'lib_03', offers: { cargo: ['unobtainium'], cars: ['car_0005'] } });
    expect(validate(g).filter(i => i.where.startsWith('plans.parks[lib_03_park]')).map(i => i.message)).toEqual(['unknown cargo "unobtainium" in its orders', "car_0005 isn't a car type, or a car on lib_03"]);
  });

  it('away from a station, fluids a parked consist offers can be loaded (by hose), and nothing is counted twice', () => {
    const g = starter();
    const run = (ops: Op[]) => check(g, voyage({ id: 'ryugu_load', movers: ['dray'], assumed: { day: 0, tanks: 'full' },
      setup: { phases: [{ type: 'stay', node: 'ryugu_orbit', duration_d: 1, ops }] },
      legs: [{ edge: 'ryugu_orbit-luna_l2', variant: 'sail', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [] }] }] }));
    // The Blue Dragon's 40 t of methane, offered by default: a load works like a pump.
    const r = run([{ op: 'load', car: 'hold', cargo: 'methane', qty: 40 }]);
    expect(r.hardwareProblems).toEqual([]);
    expect(r.cargoNotes).toEqual([]);
    // Pump 30 t by name, then load: only 10 t is left to load.
    const both = run([{ op: 'pump', source: 'bdr_01', car: 'hold', cargo: 'methane', qty: 30 }, { op: 'load', car: 'hold', cargo: 'methane', qty: 10 }]);
    expect(both.cargoNotes).toEqual([]);
    const twice = run([{ op: 'pump', source: 'bdr_01', car: 'hold', cargo: 'methane', qty: 30 }, { op: 'load', car: 'hold', cargo: 'methane', qty: 'fill' }]);
    expect(twice.stock.rows[0].notes.join().replace(/ /g, ' ')).toContain('load 10 t');
    // Solids still need a station: carbonaceous ore takes a scoop, not a load into a hold.
    expect(run([{ op: 'load', car: 'hold', cargo: 'metals', qty: 1 }]).hardwareProblems.join()).toContain("ryugu_orbit isn't a station");
  });
});

describe('the Acacia', () => {
  it('is a Birch cut in half, six large and six standard couplers given way to one extra-large, and counts as large itself', () => {
    const g = starter();
    const acacia = g.catalog.mover_classes.find(m => m.id === 'acacia')!;
    expect(acacia).toMatchObject({ category: 'station', coupler: 'large', max_cars: 32 });
    expect(couplersOf(acacia)).toEqual({ large: 6, standard: 6, extra_large: 1, small: 6, extra_small: 12, aeroshell: 1 });
    expect(validate(g).filter(i => i.where.includes('acacia') && i.level === 'error')).toEqual([]);
  });
});

describe('solid cargo moves by a shunter: the car, or the mover for its hold, on a coupler of its size', () => {
  const load = (ops: Op[], at = 'leo') => voyage({ id: 'swap_hold', movers: ['coracle'], assumed: { day: 0, tanks: 'full' },
    setup: { phases: [{ type: 'stay', node: at, duration_d: 1, ops }] },
    legs: [{ edge: 'leo-luna_l2', variant: 'direct', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [] }] }] });
  const swap = (g: Game, v: Voyage) => checkPlan(g, new L0Model(g.world), v).hardwareProblems.filter(p => /while its cargo is swapped/.test(p));
  it('a hold is swapped with the mover held, briefly, on a coupler of its size (a Coracle: standard), free or not', () => {
    const g = starter();
    expect(swap(g, load([{ op: 'load', car: 'hold', cargo: 'metals', qty: 10 }]))).toEqual([]);
    // Every standard coupler at LEO taken: a quick swap still goes.
    for (const m of g.snapshot.movers.filter(x => x.at.node === 'leo')) for (let i = 0; i < 40; i++) g.snapshot.cars.push({ id: `fill_${m.id}_${i}`, type: 'bulk_100', owner: 'player', at: { mover: m.id }, contents: {} });
    expect(swap(g, load([{ op: 'load', car: 'hold', cargo: 'metals', qty: 10 }]))).toEqual([]);
    // Nothing at LLO but a Spruce: has it a standard coupler? If not, the hold can't be swapped there.
    const spruce = g.catalog.mover_classes.find(c => c.id === 'spruce')!;
    const hasStd = Object.keys(couplersOf(spruce)).some(k => k.split('|').includes('standard'));
    expect(swap(g, load([{ op: 'load', car: 'hold', cargo: 'metals', qty: 10 }], 'llo')).length).toBe(hasStd ? 0 : 1);
  });
});

describe('a station yard: cars are interchangeable', () => {
  const swapAtL2 = () => voyage({ id: 'yard', movers: ['liburna'], assumed: { day: 0, tanks: 'full' },
    setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [couple('bulk_100', 'w'), { op: 'load', car: 'w', cargo: 'ice', qty: 50 }] }] },
    legs: [{ edge: 'leo-luna_l2', variant: 'direct', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [
      { op: 'decouple', car: 'w' }, couple('bulk_100', 'm'), { op: 'load', car: 'm', cargo: 'metals', qty: 10 }] }] }] });
  it('a car left at a station is one of its spare cars from then on, and the next attach of that type takes it', () => {
    const g = starter();
    const r = checkPlan(g, new L0Model(g.world), swapAtL2());
    expect(r.cargoNotes.filter(n => n.includes('luna_l2') && n.includes('on offer'))).toEqual([]);
    expect(r.hardware.rows.find(x => x.label === 'stay luna_l2')!.notes.join(' | ').replace(/\u00a0/g, ' ')).toMatch(/leave 100 t bulk on l2_station_1 \(50 t ice put in store\)/);
    // A station whose park doesn't offer bulk cars keeps it.
    setPark(g, { id: 'l2', mover: 'l2_station_1', offers: { cargo: g.plans.parks!.find(p => p.mover === 'l2_station_1')!.offers!.cargo, cars: [] } });
    expect(checkPlan(g, new L0Model(g.world), swapAtL2()).cargoNotes.join()).toContain('no 100 t bulk on offer at luna_l2 today');
  });
  it('a park can take a car as it is, parked with its cargo in it', () => {
    const g = starter();
    const pk = g.plans.parks!.find(p => p.mover === 'l2_station_1')!;
    pk.accepts!.loaded = ['bulk_100'];
    const r = checkPlan(g, new L0Model(g.world), swapAtL2());
    expect(r.hardware.rows.find(x => x.label === 'stay luna_l2')!.notes.join(' | ').replace(/\u00a0/g, ' ')).toMatch(/leave 100 t bulk on l2_station_1 \(50 t ice left in it\)/);
  });
});

describe('what moves without a shunter: hatches and plumbing', () => {
  it('crew and parcels go through a hatch; fluids by hose where both ends are plumbed', async () => {
    const { reach, trainPlumbing } = await import('../src/data/access');
    const g = starter(), cat = g.catalog, t = (id: string) => cat.car_types.find(c => c.id === id)!;
    const liburna = trainPlumbing(cat, ['liburna'], []), withManifold = trainPlumbing(cat, ['liburna'], ['cryo_manifold']);
    expect(reach(cat, t('mail_10'), 'food', liburna)).toBe('hatch');
    expect(reach(cat, t('crew_24'), 'crew', liburna)).toBe('hatch');
    expect(reach(cat, t('bulk_100'), 'metals', liburna)).toBeUndefined(); // only a shunter, or with the car
    expect(reach(cat, t('tender_lh2_60'), 'lh2', liburna)).toBe('hose'); // what a Liburna burns
    expect(reach(cat, t('tender_mx_40'), 'methalox', liburna)).toBeUndefined(); // a tender of something else is cargo
    expect(reach(cat, t('cryo_tank_40'), 'deuterium', liburna)).toBeUndefined();
    expect(reach(cat, t('cryo_tank_40'), 'deuterium', withManifold)).toBe('hose'); // the manifold plumbs the train
    const rockhopperHold = { ...cat.mover_classes.find(m => m.id === 'rockhopper')!.hold!, kind: 'hold' };
    expect(reach(cat, rockhopperHold, 'crew', liburna)).toBe('hatch');
    expect(reach(cat, rockhopperHold, 'metals', liburna)).toBeUndefined(); // its bulk still needs a station
    // Ice is bulk, and lies loose without trouble; water is a fluid, plumbable, and the manifold covers it.
    expect(reach(cat, t('bulk_100'), 'ice', withManifold)).toBeUndefined();
    expect(reach(cat, t('water_tank_40'), 'water', liburna)).toBeUndefined();
    expect(reach(cat, t('water_tank_40'), 'water', withManifold)).toBe('hose');
    expect(cat.cargo_types.find(c => c.id === 'ice')!.tags).toContain('scoopable');
    const melter = cat.facility_types!.find(e => e.id === 'ice_melter')!;
    expect([melter.inputs, melter.outputs]).toEqual([{ ice: 10 }, { water: 10 }]);
  });
  it("a pump needs plumbing at both ends: the Chert pair brings a cryo manifold for the Dragon's methane", async () => {
    const { phlogistonRyuguCarbon } = await import('../src/demo');
    const g = starter();
    const v = phlogistonRyuguCarbon();
    expect(checkPlan(g, new L0Model(g.world), v).hardwareProblems).toEqual([]);
    const ops = (v.setup!.phases[0] as { ops: Op[] }).ops;
    (v.setup!.phases[0] as { ops: Op[] }).ops = ops.filter(o => !(o.op === 'couple' && o.car_type === 'cryo_manifold'));
    expect(checkPlan(g, new L0Model(g.world), v).hardwareProblems.join()).toContain("pump: the 40 t cryo tank isn't plumbed for methane");
  });
});
