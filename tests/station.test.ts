import { describe, expect, it } from 'vitest';
import { checkPlan } from '../src/planner/walk';
import { L0Model } from '../src/model/l0';
import { validate } from '../src/data/validate';
import { couple, voyage } from '../src/demo';
import { starter } from './helpers';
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
