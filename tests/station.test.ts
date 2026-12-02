import { describe, expect, it } from 'vitest';
import { checkPlan } from '../src/planner/walk';
import { L0Model } from '../src/model/l0';
import { validate } from '../src/data/validate';
import { couple, voyage } from '../src/demo';
import { starter } from './helpers';
import { cryoCapacity, heldAt, isInSpace, stationAt } from '../src/data/stations';
import type { Game, MoverClass, Voyage } from '../src/data/schema';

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

  it('a station\'s standing stay names a station mover, and lists what each other owner may do', () => {
    const g = starter();
    expect(g.catalog.facility_types.find(f => f.id === 'cargo_shunter')!.kind).toBe('shunter');
    const station: MoverClass = { id: 'test_station', name: 'Test Station', category: 'station', dry_t: 100, max_cars: 12, coupler: 'large', equipment: ['cargo_shunter'], modes: [] };
    g.catalog.mover_classes.push(station);
    g.snapshot.movers.push({ id: 'stn_01', class: 'test_station', owner: 'player', tanks: {}, at: { node: 'leo' } });
    g.plans.stations = [{ id: 'leo_station', mover: 'stn_01', allows: [{ owner: 'Ixion Lines', ops: ['refuel', 'load'], cargo: ['lh2'] }] }];
    expect(validate(g).filter(i => i.where.startsWith('plans.stations'))).toEqual([]);
    // Unknown orders and cargo are errors; a mover that isn't a station, or has no shunter, is worth a look.
    g.plans.stations = [
      { id: 'bad', mover: 'stn_01', allows: [{ owner: 'Ixion Lines', ops: ['teleport' as never], cargo: ['unobtainium'] }] },
      { id: 'lib', mover: 'lib_01' },
      { id: 'ghost', mover: 'nobody' },
    ];
    const issues = validate(g).filter(i => i.where.startsWith('plans.stations')).map(i => `${i.level}: ${i.message}`);
    expect(issues).toEqual(expect.arrayContaining([
      'error: unknown station order "teleport" (known: load, unload, pump, refuel, couple, decouple)',
      'error: unknown cargo "unobtainium"',
      'warning: lib_01 is a Liburna, not a station',
      'warning: lib_01 has no cargo shunter, so nothing can be moved between its cars',
      'error: no mover "nobody" in the snapshot',
    ]));
  });
});

describe('stations in space are movers', () => {
  it('the orbital stations became station movers holding their stock in large cars, and Rebis Station One an installation', () => {
    const g = starter();
    const where = (cls: string) => g.snapshot.movers.filter(m => m.class === cls).map(m => m.at.node);
    expect(where('station')).toEqual(['leo', 'luna_l2', 'callisto_l2']);
    expect(where('solar_power_station')).toEqual(['geo']);
    expect(g.snapshot.requests!.find(r => r.id === 'rebis_station_expansion')!.from).toBe('rebis_station_one');
    // Nothing stands in space but assists and beams, and nothing lies in store there outside a station's cars.
    const inSpace = g.world.structures.filter(s => isInSpace(g.world, s.node) && !s.hypothetical);
    expect(inSpace.map(s => s.type).sort()).toEqual(['mass_catcher', 'orbital_tug']);
    expect(Object.keys(g.snapshot.stocks).filter(n => isInSpace(g.world, n))).toEqual([]);
    expect(heldAt(g, 'leo')).toMatchObject({ lh2: 500, hydrolox: 5, methalox: 80, xenon: 40, argon: 60, sail_film: 3, electronics: 10 });
    expect(heldAt(g, 'callisto_l2')).toMatchObject({ water: 340, crew: 6, food: 12.5 });
    expect(g.plans.stations!.map(s => [s.mover, s.allows])).toEqual([['leo_station_1', []], ['l2_station_1', []], ['callisto_station_1', []]]);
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
    car('car_0007').at = { mover: 'l2_station_1' }; // a standard bulk car on a station's large couplers
    car('car_0045').contents = { lh2: 600 }; // more than the tank holds
    car('car_0047').contents.metals = 5; // metals in a propellant tank
    const errs = validate(g).filter(i => i.level === 'error').map(i => i.message);
    expect(errs).toEqual(expect.arrayContaining([
      "a standard car can't be coupled to l2_station_1, whose couplers are large",
      '600 t in a 500 t station cryo tank that holds 500 t',
      "a 200 t station propellant tank can't hold metals",
    ]));
    for (let i = 0; i < 7; i++) g.snapshot.cars.push({ id: `extra_${i}`, type: 'station_hold_500', owner: 'player', at: { mover: 'l2_station_1' }, contents: {} });
    expect(validate(g).map(i => i.message)).toContain('14 cars coupled, but a Station takes 12');
  });

  it('a station\'s cryogenic store is pooled across its cryo tanks, and a node with only a catcher stores nothing', () => {
    const g = starter();
    expect(cryoCapacity(g, 'leo')).toBe(1000);
    expect(stationAt(g, 'luna_l4')).toBe(false); // hypothetical catcher and laser only, both limited
    g.snapshot.movers = g.snapshot.movers.filter(m => m.id !== 'leo_station_1');
    expect(stationAt(g, 'leo')).toBe(false); // the tug alone doesn't make LEO a station
  });
});
